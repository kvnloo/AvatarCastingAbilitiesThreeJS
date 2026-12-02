// Green-screen pose-mapping integration test: npm run test:integration:greenscreen
//
// Plays keyed green-screen clips of a performer (prepared by prepare.mjs, kept on scratch, never in
// the repo) as an MJPEG stream at BODY_MJPEG_URL, into the real game in a private Vite + headless
// Chrome (never the live :5180 / :9333). The game runs its own camera path end to end: MJPEG
// parser, CameraFeed, PoseSource worker (MediaPipe full), toAvatarSpace, fusion, TrackedPose rig,
// form classifier, PoseGestures. Every new pose sample, the rig's bone positions, form and casts are
// recorded. Independently, the same frames go through MediaPipe in IMAGE mode as the performer
// reference (his anatomical left/right, untouched by the game's mirroring). Then per frame:
// joint-angle error, left/right swaps, leg jitter and form match, against thresholds.json.
//
// Skips cleanly (exit 0) when the fixtures are absent. Env: GREENSCREEN_DIR, GREENSCREEN_CLIPS=id,id.
import { spawn, execFileSync } from 'node:child_process';
import { createServer as httpServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { fixtureDir, fixturesPresent } from './fixtures.mjs';
import { analyzeClip, summarize, judge, toCsv, report } from './evaluate.mjs';

function quietLogger() {
  const noise = /proxy error|ECONNREFUSED|source ?map/i;
  const say = (fn) => (msg, opts) => { if (!noise.test(String(msg)) && !noise.test(String(opts?.error ?? ''))) fn(msg); };
  return { info() {}, warn: say(console.warn), warnOnce: say(console.warn), error: say(console.error), clearScreen() {}, hasErrorLogged: () => false, hasWarned: false };
}
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dir = fixtureDir();
if (!fixturesPresent(dir)) {
  console.log(`SKIP green-screen integration: no fixtures at ${dir} (see "fixtures" in scripts/greenscreen/thresholds.json)`);
  process.exit(0);
}
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
const thresholds = JSON.parse(await readFile(join(repo, 'scripts/greenscreen/thresholds.json'), 'utf8'));
const only = process.env.GREENSCREEN_CLIPS ? new Set(process.env.GREENSCREEN_CLIPS.split(',')) : null;
const clips = [];
for (const c of manifest.clips) {
  if (only && !only.has(c.id)) continue;
  const indexPath = join(dir, 'frames', c.id, 'index.json');
  if (!existsSync(indexPath)) { console.warn(`skip ${c.id}: not prepared`); continue; }
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  const frames = index.frames.filter((f) => f.valid);
  for (const f of frames) f.buf = await readFile(join(dir, 'frames', c.id, f.file));
  clips.push({ ...c, index, frames });
}
if (!clips.length) { console.log('SKIP green-screen integration: no prepared clips'); process.exit(0); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = join(dir, 'runs', stamp);
const cache = join(dir, 'cache');
await mkdir(join(out, 'side-by-side'), { recursive: true });
await mkdir(cache, { recursive: true });
const now = () => performance.timeOrigin + performance.now();
const fps = manifest.fps;
const log = (...a) => console.log(`[greenscreen ${((performance.now()) / 1000).toFixed(0)}s]`, ...a);

// ---- fixture MJPEG server: pushes the current frame to every reader at the clip's fps ----
const blankPath = join(cache, 'blank.jpg');
if (!existsSync(blankPath)) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x7a7a7a:s=432x540', '-frames:v', '1', '-y', blankPath]);
const blank = await readFile(blankPath);
const readers = new Set();
const sendLog = [];
let playing = false;
const push = (buf) => {
  for (const res of readers) {
    res.write(`--gsfixture\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`);
    res.write(buf);
    res.write('\r\n');
  }
};
const byClip = new Map(clips.map((c) => [c.id, c]));
const fixture = httpServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/video') {
    readers.add(res);
    res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=gsfixture', 'cache-control': 'no-store' });
    res.on('close', () => readers.delete(res));
    return;
  }
  const m = /^\/frames\/([\w-]+)\/(\d+\.jpg)$/.exec(url.pathname);
  const f = m && byClip.get(m[1])?.index.frames.find((x) => x.file === m[2]);
  if (f) {
    readFile(join(dir, 'frames', m[1], m[2])).then((b) => res.writeHead(200, { 'content-type': 'image/jpeg', 'access-control-allow-origin': '*' }).end(b));
    return;
  }
  res.writeHead(404).end();
});
const idle = setInterval(() => { if (!playing) push(blank); }, 1000 / fps);
await new Promise((ok) => fixture.listen(0, '127.0.0.1', ok));
const fixtureUrl = `http://127.0.0.1:${fixture.address().port}`;
process.env.BODY_MJPEG_URL = `${fixtureUrl}/video`;
delete process.env.BODY_MJPEG_URL_S25;

let vite, chrome, ws, profile;
const errors = [];
const exitCode = await (async () => {
  try {
    // ---- the game's own production build, served with the dev server's camera proxy ----
    // A cold Vite dev server serves one module at a time and re-optimises deps mid-load (a full reload);
    // on a loaded machine that takes minutes. The build is the same source modules, bundled once.
    process.chdir(repo);
    const { build } = await import('vite');
    const dist = join(cache, 'dist');
    log('building the game');
    await build({ root: repo, configFile: join(repo, 'vite.config.js'), logLevel: 'error', customLogger: quietLogger(),
      build: { outDir: dist, emptyOutDir: true, sourcemap: false, reportCompressedSize: false } });
    const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
      '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.hdr': 'application/octet-stream' };
    const mediapipe = join(repo, 'node_modules/@mediapipe/tasks-vision');
    vite = httpServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (/^\/body-camera(\?|$)/.test(url.pathname)) {
        // Same as the dev proxy: the game's S22 feed is BODY_MJPEG_URL.
        const upstream = await fetch(process.env.BODY_MJPEG_URL).catch(() => null);
        if (!upstream?.ok) { res.writeHead(502).end(); return; }
        res.writeHead(200, { 'content-type': upstream.headers.get('content-type'), 'cache-control': 'no-store' });
        const reader = upstream.body.getReader();
        res.on('close', () => reader.cancel().catch(() => {}));
        for (;;) { const { value, done } = await reader.read().catch(() => ({ done: true })); if (done) break; res.write(value); }
        res.end();
        return;
      }
      // The reference pass imports MediaPipe from node_modules; everything else is the build.
      const root = url.pathname.startsWith('/node_modules/@mediapipe/tasks-vision/') ? mediapipe : dist;
      const rel = root === mediapipe ? url.pathname.slice('/node_modules/@mediapipe/tasks-vision/'.length) : url.pathname.replace(/^\//, '') || 'index.html';
      const file = resolve(root, decodeURIComponent(rel));
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      readFile(file).then((body) => res.writeHead(200, { 'content-type': TYPES[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream' }).end(body),
        () => res.writeHead(404).end());
    });
    await new Promise((ok) => vite.listen(0, '127.0.0.1', ok));
    const origin = `http://127.0.0.1:${vite.address().port}`;
    log('game build served at', origin, 'fixture', fixtureUrl);

    // ---- private headless Chrome ----
    profile = await mkdtemp(join(cache, 'chrome-'));
    chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--enable-gpu', '--use-angle=metal', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', '--window-size=960,600', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const chromeLog = [];
    chrome.stderr.on('data', (d) => { if (chromeLog.length < 40) chromeLog.push(String(d).slice(0, 300)); });
    const poll = async (fn, timeout = 60_000, what = fn.toString()) => {
      const limit = Date.now() + timeout;
      do { const v = await fn().catch(() => null); if (v) return v; await delay(150); } while (Date.now() < limit);
      throw new Error(`Timed out: ${what}\n${errors.slice(-8).join('\n')}\n${chromeLog.slice(-5).join('\n')}`);
    };
    const port = await poll(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((s) => s.split('\n')[0]));
    // Under load the first tab can take a while to register as a page; open one if it never does.
    const page = await poll(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'), 20_000, 'first tab')
      .catch(async () => (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json());
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let serial = 0;
    const pending = new Map();
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error' && !/XNNPACK|source ?map/i.test(JSON.stringify(msg.params.args))) errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
      const h = pending.get(msg.id);
      if (h) { pending.delete(msg.id); msg.error ? h.reject(new Error(JSON.stringify(msg.error))) : h.resolve(msg.result); }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timed out: ${method}`)); }, 300_000);
      pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalPage = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'navigator.mediaDevices.getUserMedia = () => { throw new Error("no local camera in the green-screen test"); };' });
    await send('Page.navigate', { url: `${origin}/` });
    await poll(() => evalPage('!!window.app?.character?.trackedPose'), 120_000, 'game loaded with the rig');
    await poll(() => evalPage("/Step back|Out of frame|Tracking/.test(app.pose.status)"), 60_000, 'pose model loaded on the fixture feed');
    // A first visit starts the body scan; skip it like a returning player (no profile: no left/right lock).
    await evalPage("app.scan.active && document.querySelector('[data-s=\"cancel\"]')?.click(); true");
    await poll(() => evalPage('!app.scan.active'), 10_000, 'body scan skipped');
    // Diagnostic only: GREENSCREEN_FOLLOW=1 lets tracked bones win fully over the idle animation.
    // The live settings object, via the editor's 'mode' control (bound to it in dev and build alike).
    await evalPage("window.__settings = app.editor.gui.controllersRecursive().find((c) => c.property === 'mode' && c.object.tracking).object; true");
    if (process.env.GREENSCREEN_FOLLOW) await evalPage(`__settings.tracking.follow = ${Number(process.env.GREENSCREEN_FOLLOW)}; true`);
    log('game up; pose status:', await evalPage('app.pose.status'), '· tracking settings:', JSON.stringify(await evalPage('__settings.tracking')));

    // ---- performer reference: same model family, IMAGE mode, on the same frames (cached) ----
    await evalPage(`(async () => {
      const { PoseLandmarker, FilesetResolver } = await import('/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks('/node_modules/@mediapipe/tasks-vision/wasm');
      window.__ref = await PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: ${JSON.stringify(MODEL)}, delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1 });
      return true;
    })()`);
    for (const c of clips) {
      const refPath = join(cache, `ref-${c.id}-${c.frames.length}.json`);
      if (existsSync(refPath)) { c.ref = JSON.parse(await readFile(refPath, 'utf8')); continue; }
      c.ref = {};
      for (let k = 0; k < c.frames.length; k += 100) {
        const files = c.frames.slice(k, k + 100).map((f) => f.file);
        Object.assign(c.ref, await evalPage(`(async () => {
          const out = {}, r4 = (v) => Math.round(v * 1e4) / 1e4;
          for (const file of ${JSON.stringify(files)}) {
            const bitmap = await createImageBitmap(await (await fetch(${JSON.stringify(`${fixtureUrl}/frames/${c.id}/`)} + file)).blob());
            const res = window.__ref.detect(bitmap);
            bitmap.close();
            const w = res.worldLandmarks[0], im = res.landmarks[0];
            out[file] = w ? { world: w.map((p) => [r4(p.x), r4(p.y), r4(p.z)]), image: im.map((p) => [r4(p.x), r4(p.y), r4(p.visibility ?? 0)]) } : null;
          }
          return out;
        })()`));
      }
      await writeFile(refPath, JSON.stringify(c.ref));
      log(`reference ${c.id}: ${Object.values(c.ref).filter(Boolean).length}/${c.frames.length} frames with a body`);
    }
    await evalPage('window.__ref.close(); delete window.__ref; true');

    // ---- recorder: every new pose sample, the rig's bones, form and casts ----
    await evalPage(`(() => {
      const app = window.app, tp = app.character.trackedPose;
      const names = ['LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand','LeftUpLeg','LeftLeg','LeftFoot','RightUpLeg','RightLeg','RightFoot','Hips','Head'];
      const V = tp.bones.get('Hips').position.constructor, v = new V();
      const r4 = (x) => Math.round(x * 1e4) / 1e4;
      const rec = window.__gs = { on: false, ticks: [], casts: [], bends: [], frames: 0, bodyFrames: 0 };
      const cast = app.castGesture.bind(app);
      app.castGesture = (gesture, aim, motion, element) => {
        if (rec.on) rec.casts.push({ epoch: performance.timeOrigin + performance.now(), gesture, element: element ?? app.abilities.selected, form: motion?.form?.id ?? null });
        return cast(gesture, aim, motion, element);
      };
      const pg = app.poseGestures, update = pg.update.bind(pg);
      pg.update = (s) => {
        const r = update(s);
        if (r && rec.on) rec.bends.push({ epoch: performance.timeOrigin + performance.now(), element: r.element, gesture: r.gesture, id: r.id, side: r.side });
        return r;
      };
      let last = null;
      const short = (b) => b?.name.replace(/^mixamorig:?/, '');
      const limbWeights = () => Object.fromEntries(tp.limbs.flatMap((l) => [[short(l.top.bone), r4(l.top.weight)], [short(l.bottom?.bone), r4(l.bottom?.weight ?? 0)]]));
      const loop = () => {
        requestAnimationFrame(loop);
        if (!rec.on) return;
        rec.frames++;
        if (tp.weight > 0.5) rec.bodyFrames++;
        const s = app.pose.sample;
        if (!s || s.at === last) return;
        last = s.at;
        const bones = {};
        for (const n of names) { const b = tp.bones.get(n); if (b) { b.getWorldPosition(v); bones[n] = [r4(v.x), r4(v.y), r4(v.z)]; } }
        rec.ticks.push({ epoch: performance.timeOrigin + s.at, weight: r4(tp.weight), fresh: app.pose.presence.body.present && performance.now() - s.at < 350,
          world: s.world.map((p) => [r4(p.x), r4(p.y), r4(p.z)]), vis: s.image.map((p) => r4(p.visibility ?? 0)),
          bones, limbs: limbWeights(), torso: { pelvis: r4(tp.torso.pelvis), twist: r4(tp.torso.twist), conf: r4(tp.torso.conf) }, element: app.form.element, scores: app.form.scores, shown: app.abilities.selected });
      };
      requestAnimationFrame(loop);
      return true;
    })()`);

    // ---- playback ----
    const shots = [];
    for (const c of clips) {
      // Start the classifier on an element this clip does not accept, so a match has to be detected.
      const start = ['earth', 'water', 'wind', 'fire'].find((e) => !(c.accept ?? [c.label]).includes(e));
      await evalPage(`app.clearEffects(); app.forms.reset('${start}'); app.applyForm(app.forms.update(null)); true`);
      // Two seconds of empty backdrop between clips: the body leaves, presence and filters reset.
      await delay(2000);
      await evalPage('window.__gs.on = true');
      c.startEpoch = now();
      playing = true;
      const shotAt = new Set([0.2, 0.45, 0.7, 0.9].map((q) => Math.floor(q * c.frames.length)));
      const t0 = performance.now();
      for (let k = 0; k < c.frames.length; k++) {
        const wait = t0 + k * 1000 / fps - performance.now();
        if (wait > 1) await delay(wait);
        push(c.frames[k].buf);
        sendLog.push({ clip: c.id, k, epoch: now() });
        if (shotAt.has(k)) {
          const epoch = now(), frame = k;
          shots.push(delay(250).then(() => send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }))
            .then(({ data }) => ({ clip: c.id, frame, epoch, data })).catch(() => null));
        }
      }
      playing = false;
      await delay(600);
      c.endEpoch = now();
      await evalPage('window.__gs.on = false');
      log(`played ${c.id}: ${c.frames.length} frames in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
    }
    const rec = await evalPage('JSON.parse(JSON.stringify({ ticks: __gs.ticks, casts: __gs.casts, bends: __gs.bends, frames: __gs.frames, bodyFrames: __gs.bodyFrames }))');
    log(`recorded ${rec.ticks.length} pose samples, ${rec.bends.length} pose casts`);

    // ---- per-clip analysis ----
    const results = clips.map((c) => {
      const inClip = (e) => e.epoch >= c.startEpoch && e.epoch <= c.endEpoch;
      return analyzeClip({ clip: c, fps, ref: c.ref, sends: sendLog.filter((s) => s.clip === c.id), ticks: rec.ticks.filter(inClip),
        bends: rec.bends.filter(inClip), casts: rec.casts.filter(inClip) });
    });
    const summary = summarize(results);
    const verdict = judge(summary, results, thresholds);

    // ---- side-by-side images: performer + reference skeleton | the game at that moment ----
    const shotList = (await Promise.all(shots)).filter(Boolean);
    const nearest = (epoch) => rec.ticks.reduce((best, t) => (!best || Math.abs(t.epoch - epoch) < Math.abs(best.epoch - epoch) ? t : best), null);
    for (const [n, s] of shotList.entries()) {
      const c = byClip.get(s.clip), f = c.frames[s.frame], ref = c.ref[f.file];
      const overlay = await evalPage(`(async () => {
        const img = await createImageBitmap(await (await fetch(${JSON.stringify(`${fixtureUrl}/frames/${c.id}/${f.file}`)})).blob());
        const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d');
        g.drawImage(img, 0, 0);
        const ref = ${JSON.stringify(ref)};
        if (ref) {
          const P = (i) => [ref.image[i][0] * img.width, ref.image[i][1] * img.height];
          const line = (a, b, color) => { g.strokeStyle = color; g.lineWidth = 4; g.beginPath(); g.moveTo(...P(a)); g.lineTo(...P(b)); g.stroke(); };
          for (const [a, b] of [[11,12],[23,24],[11,23],[12,24]]) line(a, b, '#ffffff');
          for (const [a, b] of [[11,13],[13,15],[23,25],[25,27]]) line(a, b, '#2f80ff');
          for (const [a, b] of [[12,14],[14,16],[24,26],[26,28]]) line(a, b, '#ff5a36');
        }
        g.fillStyle = '#000a'; g.fillRect(0, 0, img.width, 30); g.fillStyle = '#fff'; g.font = '16px sans-serif';
        g.fillText('performer · blue = his LEFT, red = his RIGHT', 8, 20);
        // Third panel: the rig's bones from game state, seen from the front (his left on screen right, like the performer).
        const bones = ${JSON.stringify(nearest(s.epoch + 250)?.bones ?? null)};
        if (bones) {
          const W = Math.round(img.height * 0.75), panel = new OffscreenCanvas(W, img.height), q = panel.getContext('2d');
          q.fillStyle = '#1c1d26'; q.fillRect(0, 0, W, img.height);
          const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
          const lat = sub(bones.LeftArm, bones.RightArm), n = Math.hypot(...lat), u = lat.map((v) => v / n);
          const hips = bones.Hips, head = bones.Head ?? bones.LeftArm;
          const scale = img.height * 0.42 / Math.max(0.3, head[1] - Math.min(bones.LeftFoot[1], bones.RightFoot[1]) || 1);
          const X = (p) => W / 2 + dot(sub(p, hips), u) * scale, Y = (p) => img.height * 0.55 - (p[1] - hips[1]) * scale;
          const seg = (a, b, color) => { if (!bones[a] || !bones[b]) return; q.strokeStyle = color; q.lineWidth = 5; q.beginPath(); q.moveTo(X(bones[a]), Y(bones[a])); q.lineTo(X(bones[b]), Y(bones[b])); q.stroke(); };
          for (const [a, b] of [['LeftArm','RightArm'],['LeftUpLeg','RightUpLeg'],['LeftArm','LeftUpLeg'],['RightArm','RightUpLeg']]) seg(a, b, '#ffffff');
          for (const [a, b] of [['LeftArm','LeftForeArm'],['LeftForeArm','LeftHand'],['LeftUpLeg','LeftLeg'],['LeftLeg','LeftFoot']]) seg(a, b, '#2f80ff');
          for (const [a, b] of [['RightArm','RightForeArm'],['RightForeArm','RightHand'],['RightUpLeg','RightLeg'],['RightLeg','RightFoot']]) seg(a, b, '#ff5a36');
          q.fillStyle = '#fff'; q.font = '16px sans-serif'; q.fillText('in-game rig · blue = its LEFT', 8, 20);
          const both = new OffscreenCanvas(img.width + W, img.height), b2 = both.getContext('2d');
          b2.drawImage(cv, 0, 0); b2.drawImage(panel, img.width, 0);
          const blob2 = await both.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
          const bytes2 = new Uint8Array(await blob2.arrayBuffer());
          let s2 = ''; for (let i = 0; i < bytes2.length; i += 0x8000) s2 += String.fromCharCode(...bytes2.subarray(i, i + 0x8000));
          return btoa(s2);
        }
        const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(s);
      })()`);
      const a = join(out, 'side-by-side', `.a${n}.jpg`), b = join(out, 'side-by-side', `.b${n}.jpg`);
      await writeFile(a, Buffer.from(overlay, 'base64'));
      await writeFile(b, Buffer.from(s.data, 'base64'));
      const name = `${c.id}-${String(s.frame).padStart(5, '0')}.jpg`;
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', a, '-i', b, '-filter_complex', '[0]scale=-2:540[l];[1]scale=-2:540[r];[l][r]hstack', join(out, 'side-by-side', name)]);
      await rm(a); await rm(b);
    }

    await writeFile(join(out, 'frames.csv'), toCsv(results));
    await writeFile(join(out, 'summary.json'), JSON.stringify({ stamp, thresholds, summary, verdict, clips: results.map((r) => r.summary) }, null, 2));
    await writeFile(join(out, 'raw-recording.json'), JSON.stringify({ sendLog, ...rec }));
    const md = report({ stamp, manifest, results, summary, verdict, thresholds, out });
    await writeFile(join(out, 'report.md'), md);
    console.log(md);
    console.log(`\nartifacts: ${out}`);
    if (errors.length) console.log(`page errors (${errors.length}):\n  ${errors.slice(0, 6).join('\n  ')}`);
    if (verdict.inconclusive) { console.log(`INCONCLUSIVE: the game sampled pose at ${verdict.inconclusive} Hz (< ${thresholds.minSampleHz}); the machine is too loaded to judge the mapping. Rerun when it is quieter.`); return 3; }
    return verdict.pass ? 0 : 1;
  } catch (error) {
    console.error('green-screen integration failed to run:', error);
    if (errors.length) console.error(errors.slice(-10).join('\n'));
    return 2;
  } finally {
    clearInterval(idle);
    for (const r of readers) r.destroy();
    try { ws?.close(); } catch {}
    chrome?.kill('SIGTERM');
    vite?.closeAllConnections?.();
    vite?.close();
    fixture.close();
    if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
})();
console.log(`exit code ${exitCode}`);
process.exit(exitCode);
