import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { preview } from 'vite';
import { fights } from '../src/scenes/fights.js';

const [executable, output, mode = 'capture'] = process.argv.slice(2);
assert(executable && output, 'Usage: node scripts/scenes-chrome.mjs CHROME OUTPUT [capture|benchmark|smoke]');
const [width, height] = mode === 'benchmark' ? [1920, 1080] : [1280, 720];
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(output, 'chrome-'));
const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
const chrome = spawn(executable, ['--headless=new', '--no-sandbox', '--enable-gpu', '--use-angle=metal',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--no-first-run',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let ws;
const errors = [];
const poll = async fn => {
  for (let i = 0; i < 200; i++) {
    const value = await fn();
    if (value) return value;
    await delay(150);
  }
  throw Error(`Timed out: ${errors.join('\n')}`);
};
try {
  const port = await poll(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0], () => null));
  const meta = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const [page] = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let serial = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map(a => a.value ?? a.description).join(' '));
    if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) errors.push(`${msg.params.response.status} ${msg.params.response.url}`);
    pending.get(msg.id)?.(msg);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(method + ' timeout')); }, 48000);
    pending.set(id, msg => { clearTimeout(timer); pending.delete(id); msg.error ? reject(Error(msg.error.message)) : resolve(msg.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const size = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const shot = async name => writeFile(join(output, name), Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 86 })).data, 'base64'));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await size(width, height);
  await send('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/` });
  await poll(() => run('!!window.load_scene'));
  await poll(() => run(`getComputedStyle(document.querySelector('.loader')).visibility === 'hidden'`));
  const machine = await run(`(() => {
    const gl = app.renderer.gl.getContext(), d = gl.getExtension('WEBGL_debug_renderer_info');
    return {renderer:gl.getParameter(d?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), viewport:[innerWidth,innerHeight], buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight]};
  })()`);
  assert.deepEqual(machine.viewport, [width, height]);
  assert.deepEqual(machine.buffer, [width, height]);
  console.log(meta.Browser, machine);
  assert.equal(await run(`window.load_scene('bad')`), false);
  assert.equal(await run(`document.querySelector('#scene-picker').value`), 'final-agni-kai');
  const click = s => run(`(document.querySelector(${JSON.stringify(s)}).click(), true)`);
  const load = (id, state) => run(`load_scene(${JSON.stringify(id)}, ${JSON.stringify(state)})`).then(ok => assert.equal(ok, true));
  await shot('desktop.jpg');

  if (mode === 'smoke') {
    await click('[data-play="duel"]');
    await poll(() => run(`app.scenes.clock.time > 1 && app.scenes.clock.time < 2`));
    await click('.scene-forms button:nth-child(1)');
    await poll(() => run(`/Wrong counter/.test(app.scenes.cue.textContent)`));
    await run(`(document.querySelector('[data-play="duel"]').focus(), true)`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV' });
    await poll(() => run(`/Counter landed/.test(app.scenes.cue.textContent)`));
    await run(`const picker=document.querySelector('#scene-picker'); picker.value='earth-rumble'; picker.dispatchEvent(new Event('change')); true`);
    assert.equal(await run(`app.scenes.fight.id`), 'earth-rumble');
    await click('[data-play="watch"]');
    await poll(() => run(`app.scenes.clock.done`));
    assert.match(await run(`app.scenes.beatLine.textContent`), /Sequence complete/);
    await size(390, 844, true);
    await load('siege-of-the-north', 'duel');
    await delay(1000);
    assert.ok(await run(`innerWidth===390 && document.documentElement.scrollWidth===390 && document.querySelector('.scene-panel').getBoundingClientRect().right <= innerWidth`));
    await shot('phone.jpg');
  }

  if (mode === 'benchmark') {
    const results = [];
    for (const { id } of fights) {
      await load(id, 'watch');
      const record = await run(`(async () => {
        const samples = [], clock = app.scenes.clock, start = performance.now();
        let last = 0, calls = 0;
        const next = () => new Promise(requestAnimationFrame);
        while (!clock.done && performance.now() - start < 35000) {
          const now = await next();
          if (last && now - start > 450) samples.push(now - last);
          last = now;
          calls = Math.max(calls, app.renderer.gl.info.render.calls);
        }
        samples.sort((a,b)=>a-b);
        return {frames:samples.length,p50:samples[Math.ceil(samples.length*.5)-1],p95:samples[Math.ceil(samples.length*.95)-1],max:samples.at(-1),wallMs:performance.now()-start,done:clock.done,calls};
      })()`);
      assert.ok(record.done && record.frames > 40 && record.calls > 10, JSON.stringify(record));
      results.push({ id, ...record });
      console.log(id, record);
    }
    await writeFile(join(output, 'frame-times.json'), JSON.stringify({chrome:meta.Browser,...machine,results}, null, 2));
  }

  if (mode === 'capture') {
    const seen = new Set();
    for (const { id, arena } of fights) {
      for (const state of seen.has(arena) ? ['watch'] : ['explore', 'watch']) {
        const name = state === 'watch' ? 'fight-' + id : 'arena-' + arena;
        await run(`(() => {
          const canvas = document.querySelector('canvas#viewport');
          const stream = canvas.captureStream(30);
          const recorder = new MediaRecorder(stream, {mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:3500000});
          const chunks=[];
          recorder.ondataavailable=e=>chunks.push(e.data);
          window.sceneRecording=new Promise(resolve=>recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop()); resolve(new Blob(chunks,{type:'video/webm'}));});
          recorder.start();
          load_scene(${JSON.stringify(id)}, ${JSON.stringify(state)});
          const start=performance.now();
          const frame=()=>{
            const time=(performance.now()-start)/1000;
            if (${state === 'explore'}) {
              const c=app.rig.controls, target=c.target, p=app.camera.position;
              p.x=target.x+Math.sin(time*.22)*11.4; p.z=target.z+Math.cos(time*.22)*11.4;
            }
            if (${state === 'explore'} ? time>4.2 : app.scenes.clock.done && time>8 || time>32) recorder.stop();
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
          return true;
        })()`);
        const base64 = await run(`(async () => {
          const blob=await window.sceneRecording;
          return await new Promise(resolve=>{const reader=new FileReader(); reader.onload=()=>resolve(reader.result.split(',')[1]); reader.readAsDataURL(blob);});
        })()`);
        const clip = Buffer.from(base64, 'base64');
        assert.ok(clip.length > 10000 && clip.readUInt32BE(0) === 0x1a45dfa3, name);
        if (state === 'watch') assert.equal(await run('app.scenes.clock.done'), true, name);
        await writeFile(join(output, `${name}.webm`), clip);
        console.log(name, clip.length);
      }
      seen.add(arena);
    }
  }
  assert.deepEqual(errors, []);
} finally {
  ws?.close();
  chrome.kill();
  await new Promise(resolve => server.httpServer.close(resolve));
}
