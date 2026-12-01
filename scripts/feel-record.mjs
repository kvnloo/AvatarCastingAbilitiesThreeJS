import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const [executable, output, ...selection] = process.argv.slice(2);
assert(executable && output, 'Usage: node scripts/feel-record.mjs CHROME OUTPUT_DIRECTORY');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(output, 'chrome-'));
const elements = ['fire', 'water', 'earth', 'wind'];
assert(selection.every(element => elements.includes(element)), 'Unknown element');
const receive = async (req, res, next) => {
  if (req.method !== 'POST' || !req.url.startsWith('/feel-capture/')) return next();
  const element = req.url.slice('/feel-capture/'.length);
  if (!elements.includes(element)) return res.writeHead(404).end();
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 24_000_000) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  const clip = Buffer.concat(chunks);
  if (clip.length < 1024 || clip.readUInt32BE(0) !== 0x1a45dfa3) return res.writeHead(415).end();
  await writeFile(join(output, `${element}.webm`), clip);
  res.writeHead(204).end();
};
const server = await createServer({
  plugins: [{ name: 'cast-capture', configureServer: ({ middlewares }) => { middlewares.use(receive); } }],
  server: { host: '127.0.0.1', port: 5189, open: false, hmr: false, watch: null }
});
await server.listen();
const mode = process.env.CHROME_SOFTWARE === '1' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=metal'];
const chrome = spawn(executable, ['--headless=new', '--no-sandbox', ...mode, '--no-first-run',
  '--disable-background-networking', '--disable-renderer-backgrounding', '--remote-debugging-port=0', '--autoplay-policy=no-user-gesture-required',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore'] });
let ws;
try {
  const poll = async (probe, timeout = 60000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const result = await probe();
      if (result) return result;
      await delay(200);
    }
    throw new Error('Browser did not reach expected state');
  };
  const port = await poll(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0], () => null));
  const [page] = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(target => target.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const issues = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') issues.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') issues.push(msg.params.args.map(a => a.description ?? a.value).join(' '));
    if (msg.id) pending.get(msg.id)?.(msg);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 75000);
    pending.set(id, (msg) => { clearTimeout(timer); pending.delete(id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 500, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/` });
  try { await poll(() => run('!!window.app')); }
  catch (error) { throw new Error(`${await run('document.querySelector("#loader-status")?.textContent')}\n${issues.join('\n')}`, { cause: error }); }
  const renderer = await run(`(() => { const gl = app.renderer.gl.getContext(), d = gl.getExtension('WEBGL_debug_renderer_info'); return gl.getParameter(d?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER); })()`);
  console.log(renderer);
  await run(`app.setMode('casting'); document.querySelector('[data-sound]').click(); undefined`);
  await poll(() => run('app.audio.enabled'));
  await delay(400);
  const still = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(output, 'studio-hud.png'), Buffer.from(still.data, 'base64'));
  const report = { renderer, viewport: [800, 500], input: 'Scripted gesture calls, not camera', clips: {} };
  for (const element of selection.length ? selection : elements) {
    console.log(`Recording ${element}`);
    const result = await run(`(async () => {
      const element = ${JSON.stringify(element)};
      const canvas = document.createElement('canvas');
      canvas.width = app.canvas.width; canvas.height = app.canvas.height;
      const ctx = canvas.getContext('2d');
      const video = canvas.captureStream(0);
      const track = video.getVideoTracks()[0];
      const recorder = new MediaRecorder(new MediaStream([...video.getVideoTracks(), ...app.audio.capture.stream.getAudioTracks()]),
        { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 2100000 });
      const chunks = [];
      recorder.ondataavailable = e => chunks.push(e.data);
      const ended = new Promise((resolve, reject) => { recorder.onstop = resolve; recorder.onerror = e => reject(e.error); });
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const frame = app.frame.bind(app);
      let current, previous = performance.now();
      const forms = [];
      app.frame = () => {
        const now = performance.now();
        const phase = app.abilities.active.at(-1)?.phase ?? 'idle';
        current?.frames.push([Math.round(now - current.start), +(now - previous).toFixed(2), phase]);
        previous = now;
        frame();
        ctx.drawImage(app.canvas, 0, 0);
        ctx.font = '18px sans-serif';
        ctx.fillStyle = '#141b27'; ctx.fillRect(0, 0, canvas.width, 32);
        ctx.fillStyle = 'white';
        ctx.fillText(element.toUpperCase() + '  ·  ' + (current?.gesture ?? 'ready') + '  ·  ' + phase, 12, 22);
        track.requestFrame();
      };
      app.selectElement(element);
      recorder.start();
      const start = performance.now();
      try {
        for (const gesture of ['punch', 'push', 'lift', 'pull']) {
          app.clearEffects();
          await wait(220);
          current = { gesture, start: performance.now(), offset: performance.now() - start, frames: [] };
          forms.push(current);
          app.castGesture(gesture, { x: -0.18, y: 0.06 }, { speed: 2.4, focus: 0.7, heartRate: 92 });
          const deadline = performance.now() + 12500;
          while (!current.frames.some(frame => frame[2] === 'aftermath') && performance.now() < deadline) await wait(100);
          await wait(720);
          current = null;
        }
      } finally {
        app.frame = frame;
        recorder.stop();
      }
      await ended;
      track.stop();
      if (!chunks.some(chunk => chunk.size > 1024)) throw new Error('Empty recording');
      const response = await fetch('/feel-capture/' + element, { method: 'POST', body: new Blob(chunks) });
      if (!response.ok) throw new Error('Could not save recording: ' + response.status);
      return forms;
    })()`);
    report.clips[element] = result;
    await writeFile(join(output, 'frame-times.json'), JSON.stringify(report, null, 2));
    for (const form of result) {
      for (const phase of ['charge', 'release', 'impact', 'aftermath']) {
        assert(form.frames.some(frame => frame[2] === phase), `${element} ${form.gesture} did not show ${phase}`);
      }
    }
  }
  assert.deepEqual(issues, []);
} finally {
  ws?.close();
  chrome.kill();
  await server.close();
}
