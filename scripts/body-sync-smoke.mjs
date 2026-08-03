import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as httpServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const [chromePath, outPath, jpgPath] = process.argv.slice(2);
if (!chromePath || !outPath || !jpgPath) throw new Error('Usage: npm run test:camera -- CHROME OUTPUT_DIR RECORDED_JPEG');
const output = resolve(outPath);
await mkdir(output, { recursive: true });
const errors = [];
let fixture, vite, chrome, ws;
const readers = new Set();
let peakReaders = 0, allowFrames = true;
const poll = async (fn, timeout = 35_000) => {
  const limit = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await delay(100);
  } while (Date.now() < limit);
  throw new Error(`Timed out: ${fn.toString()}\n${errors.join('\n')}`);
};
try {
  if (jpgPath) {
    const picture = await readFile(jpgPath);
    fixture = httpServer((req, res) => {
      if (!allowFrames) { res.writeHead(503).end(); return; }
      readers.add(res);
      peakReaders = Math.max(peakReaders, readers.size);
      res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=bodyfixture' });
      const frame = () => {
        res.write(`--bodyfixture\r\nContent-Type: image/jpeg\r\nContent-Length: ${picture.length}\r\n\r\n`);
        res.write(picture);
        res.write('\r\n');
      };
      frame();
      const interval = setInterval(frame, 90);
      res.on('close', () => { readers.delete(res); clearInterval(interval); });
    });
    await new Promise((ok) => fixture.listen(0, '127.0.0.1', ok));
    process.env.BODY_MJPEG_URL = `http://127.0.0.1:${fixture.address().port}/video`;
  } else delete process.env.BODY_MJPEG_URL;
  const viteErrors = [];
  const { createLogger, createServer } = await import('vite');
  const logger = createLogger('warn');
  const error = logger.error;
  logger.error = (...args) => { viteErrors.push(args[0]); error(...args); };
  const portProbe = httpServer();
  await new Promise((ok) => portProbe.listen(0, '127.0.0.1', ok));
  const vitePort = portProbe.address().port;
  await new Promise((ok) => portProbe.close(ok));
  vite = await createServer({ customLogger: logger, cacheDir: join(output, 'vite-cache'), resolve: { preserveSymlinks: true }, server: { port: vitePort, strictPort: true, host: '127.0.0.1', hmr: false, watch: null } });
  await vite.listen();
  const profile = await mkdtemp(join(tmpdir(), 'body-sync-chrome-'));
  const renderer = process.env.CHROME_SOFTWARE === '1' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];
  chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', ...renderer,
    '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    '--window-size=960,650', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.on('data', (chunk) => { if (errors.length < 25) errors.push(String(chunk)); });
  const port = await poll(async () => readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((s) => s.split('\n')[0], () => null));
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let serial = 0;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails);
    const handler = pending.get(msg.id);
    if (handler) {
      pending.delete(msg.id);
      if (msg.error) handler.reject(new Error(JSON.stringify(msg.error)));
      else handler.resolve(msg.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timed out: ${method}`)); }, 45_000);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (error) => { clearTimeout(timer); reject(error); }
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalPage = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const screenshot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.localCameraRequests = 0;
    navigator.mediaDevices.getUserMedia = () => {
      ++window.localCameraRequests;
      throw new Error('Unexpected local camera request');
    };
  ` });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  await send('Page.navigate', { url: `${origin}/` });
  await poll(() => evalPage('!!window.app'));
  assert.equal(await evalPage('window.localCameraRequests'), 0);
  if (fixture) {
    assert.equal(await evalPage("!!document.getElementById('s22-preview')"), true, 'Mounted game must include the S22 preview');
    await poll(() => evalPage("document.getElementById('s22-preview').dataset.state === 'live'"));
    if (await evalPage("!!document.querySelector('#scene-picker')")) {
      assert.equal(await evalPage(`(() => {
        const picker = document.querySelector('#scene-picker');
        picker.value = 'siege-of-the-north';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        const view = document.getElementById('s22-preview');
        return picker.value === 'siege-of-the-north' && getComputedStyle(view).display !== 'none';
      })()`), true, 'Camera must remain visible after switching the arena');
    }
  }
  await evalPage("app.setMode('force'); app.selectElement('fire'); true");
  await screenshot('force-neutral');
  console.log('Neutral scene rendered');
  await evalPage(`document.querySelector('[data-a="demo"]').click(); app.force.body.bus.startRecording(performance.now()); true`);
  await poll(() => evalPage("app.abilities.active.length > 0 && app.rig.headPose.w < 0.998 && app.force.body.hands.length === 2"));
  await screenshot('force-demo');
  const demo = await evalPage(`({ gesture: app.force.body.lastGesture, ability: app.abilities.active[0]?.element,
    head: app.rig.headPose.toArray(), sensor: app.force.readout })`);
  console.log('Demo cast and head pose verified');
  const recording = await evalPage('app.force.body.bus.stopRecording()');
  await writeFile(join(output, 'demo-samples.json'), JSON.stringify(recording));
  await evalPage(`app.clearEffects(); app.force.play(${JSON.stringify(recording)}); true`);
  await poll(() => evalPage("app.abilities.active.length > 0 && app.rig.headPose.w < 0.998 && app.force.body.hands.length === 2"));
  await screenshot('force-replay');
  const replay = await evalPage(`({ gesture: app.force.body.lastGesture, ability: app.abilities.active[0]?.element,
    head: app.rig.headPose.toArray(), sensor: app.force.readout })`);
  console.log('Replay cast and head pose verified');
  let camera = null;
  let viewport = null;
  if (fixture) {
    await evalPage(`app.force.body.stop(); document.querySelector('[data-a="camera"]').click(); true`);
    const inspectCamera = () => evalPage(`(() => {
      const s = app.force.body.bus.latest.get('hands');
      return { status: app.force.body.hand.status, mode: s?.mode, points: s?.data.map((h) => h.points.length),
        ageMs: s ? Math.round(performance.now() - s.at) : null };
    })()`);
    try {
      camera = await poll(async () => {
        const state = await inspectCamera();
        return state.status === 'MJPEG live' && state.mode === 'live' && state.points?.length === 2 ? state : null;
      });
    } catch (error) {
      console.error('Camera state:', await inspectCamera());
      throw error;
    }
    assert.deepEqual(camera.points, [21, 21]);
    const view = (js) => evalPage(`(() => { const el = document.getElementById('s22-preview'); ${js} })()`);
    const isVisible = () => view("return getComputedStyle(el).display !== 'none';");
    const toggle = async () => {
      const key = { key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86 };
      await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown' });
      await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
    };
    assert.equal(await isVisible(), true);
    await poll(() => view(`const data = el.querySelector('canvas').getContext('2d').getImageData(0,0,320,180).data;
      let marked = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i+1] - data[i] > 65 && data[i+2] - data[i] > 45) marked++;
      return marked > 30;`));
    await screenshot('s22-preview-fixture');
    await toggle();
    assert.equal(await isVisible(), false);
    assert.equal(readers.size, 1);
    await toggle();
    assert.equal(await isVisible(), true);
    allowFrames = false;
    for (const reader of readers) reader.destroy();
    await poll(() => view("return el.dataset.state === 'reconnecting' && el.querySelector('[role=status]').innerText === 'Camera reconnecting';"));
    const gameTime = await evalPage('app.elapsed');
    await poll(() => evalPage(`app.elapsed > ${gameTime}`));
    await screenshot('s22-reconnecting-fixture');
    allowFrames = true;
    await poll(() => view("return el.dataset.state === 'live';"));
    assert.equal(peakReaders, 1);
    assert.equal(await evalPage('window.localCameraRequests'), 0);
    viewport = { visibleByDefault: true, landmarkPixels: true, toggles: true, gameContinues: true, reconnects: true, peakReaders, localCameraRequests: 0 };
    await screenshot('force-mjpeg');
    await evalPage(`document.querySelector('[data-a="camera"]').click(); true`);
  }
  await evalPage(`(async () => {
    app.force.body.stop();
    const { settings } = await import('/src/config/settings.js');
    settings.force.eegSource = 'sim';
    const characteristic = (id) => Object.assign(new EventTarget(), {
      uuid: '273e' + id + '-4c4d-454d-96be-f03bac821358',
      async startNotifications() {}, async writeValue() {}
    });
    const wire = characteristic('0013');
    const gatt = {
      disconnect() {},
      async connect() { return { getPrimaryService: async () => ({ getCharacteristics: async () => [characteristic('0001'), wire] }) }; }
    };
    let pairs = 0;
    Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => {
      pairs++;
      return Object.assign(new EventTarget(), { name: 'Muse S Athena replay', gatt });
    } } });
    window.museReplay = { wire, pairs: () => pairs, settings };
    const input = document.querySelector('[data-a="eeg"]');
    input.value = 'muse';
    input.dispatchEvent(new Event('change'));
  })()`);
  await poll(() => evalPage("app.force.body.muse.eegStatus.includes('waiting for EEG')"));
  const eegCapture = await readFile(new URL('../test/fixtures/athena-fw3.1.19-p1041.hex', import.meta.url), 'utf8');
  const muse = await evalPage(`(async () => {
    for (const packet of ${JSON.stringify(eegCapture.trim().split('\n'))}) {
      museReplay.wire.value = new DataView(Uint8Array.from(packet.match(/../g), (pair) => parseInt(pair, 16)).buffer);
      museReplay.wire.dispatchEvent(new Event('characteristicvaluechanged'));
    }
    await new Promise(resolve => requestAnimationFrame(resolve));
    return { pairs: museReplay.pairs(), source: app.force.readout.eegKind, focus: app.force.model.focus,
      input: app.force.body.bus.latest.get('eeg')?.origin, imu: app.force.body.muse.status,
      hud: document.querySelector('[data-f="eeg"]').textContent };
  })()`);
  assert.equal(muse.pairs, 1);
  assert.equal(muse.source, 'muse');
  assert.equal(muse.input, 'live', JSON.stringify(muse));
  assert.ok(muse.imu.includes('Athena') && Number.isFinite(muse.focus), JSON.stringify(muse));
  if ((await (await fetch(`${origin}/neuro/availability`)).json()).available === false) {
    await evalPage("museReplay.settings.force.eegSource = 'neuroskill'; true");
    await poll(() => evalPage("document.querySelector('[data-f=eeg]').textContent.includes('not installed')"));
    await delay(3250);
    assert.equal(await evalPage("app.force.eeg.status"), 'not installed');
  }
  assert.ok(!viteErrors.some((line) => /ws proxy|EPIPE/.test(line)), viteErrors.join('\n'));
  assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  const result = { origin, demo, replay, camera, viewport, muse, neuroSkill: await evalPage('app.force.eeg?.status'),
    viteErrors, recordedSamples: recording.samples.length, uncaughtExceptions: exceptions.length };
  await writeFile(join(output, 'browser-report.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  ws?.close();
  chrome?.kill('SIGTERM');
  fixture?.closeAllConnections();
  fixture?.close();
  await vite?.close();
}
