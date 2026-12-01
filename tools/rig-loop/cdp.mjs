// A private Vite dev server (its own port, no game plugins) plus a private headless Chrome.
// Never touches the live game (5180) or its Chrome (9333).
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function openHarness({ root, port = 5291, allow = [] }) {
  if ([5180, 9333].includes(port)) throw new Error('refusing the live game ports');
  const server = await createServer({ configFile: false, root, logLevel: 'error', publicDir: join(root, 'public'),
    server: { host: '127.0.0.1', port, strictPort: false, hmr: false, watch: null, fs: { allow: [root, ...allow] } } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/tools/rig-loop/harness.html`;
  const profile = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), 'rigloop-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--enable-gpu', '--use-angle=metal', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const errors = [];
  let ws;
  const poll = async (fn, tries = 300) => {
    for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await delay(200); }
    throw new Error(`timed out ${errors.join(' | ')}`);
  };
  const port2 = await poll(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((s) => s.split('\n')[0], () => null));
  const [page] = (await (await fetch(`http://127.0.0.1:${port2}/json/list`)).json()).filter((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let serial = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    pending.get(msg.id)?.(msg);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timeout ${errors.join(' | ')}`)); }, 600000);
    pending.set(id, (msg) => { clearTimeout(timer); pending.delete(id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 480, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await poll(() => run('!!window.rig').catch(() => false));
  await run('window.rig.ready');
  const close = async () => {
    try { ws.close(); } catch {}
    chrome.kill('SIGTERM');
    await server.close();
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  };
  return { run, send, errors, close, url };
}
