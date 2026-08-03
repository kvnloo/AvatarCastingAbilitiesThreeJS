// Record a real clip from the camera hub (read-only snapshots of its fan-out, never the phones),
// or take existing frames, then run MediaPipe pose (game's lite model, plus full) and save
// clip JSON plus a per-joint confidence report.
//   node tools/rig-loop/record.mjs NAME --cams=s22,s25 --seconds=15 --fps=6
//   node tools/rig-loop/record.mjs NAME --files=s22:/path/a.png,/path/b.png
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { openHarness } from './cdp.mjs';
const STATE = `${process.env.HOME}/.local/state/dream-loop/rig`;
const HUB = 'http://127.0.0.1:18790';
const [name] = process.argv.slice(2);
const opt = Object.fromEntries(process.argv.slice(3).map((a) => a.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)));
const dir = `${STATE}/clips/${name}`;
await mkdir(dir, { recursive: true });
const sets = {};
if (opt.files) {
  const [cam, list] = opt.files.split(':');
  sets[cam] = [];
  await mkdir(`${dir}/${cam}`, { recursive: true });
  for (const [i, f] of list.split(',').entries()) { const to = `${dir}/${cam}/${String(i).padStart(4, '0')}.${f.split('.').pop()}`; await copyFile(f, to); sets[cam].push(to); }
} else {
  const cams = (opt.cams ?? 's22,s25').split(','), fps = Number(opt.fps ?? 6), n = Math.round(Number(opt.seconds ?? 15) * fps);
  for (const cam of cams) { sets[cam] = []; await mkdir(`${dir}/${cam}`, { recursive: true }); }
  for (let i = 0; i < n; i++) {
    const t0 = Date.now();
    await Promise.all(cams.map(async (cam) => {
      const r = await fetch(`${HUB}/${cam}.jpg`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
      if (!r?.ok) return;
      const to = `${dir}/${cam}/${String(i).padStart(4, '0')}.jpg`;
      await writeFile(to, Buffer.from(await r.arrayBuffer()));
      sets[cam].push(to);
    }));
    await delay(Math.max(0, 1000 / fps - (Date.now() - t0)));
  }
}
const root = new URL('../..', import.meta.url).pathname;
const h = await openHarness({ root, allow: [STATE] });
const JOINTS = { 11: 'shoulder', 13: 'elbow', 15: 'wrist', 23: 'hip', 25: 'knee', 27: 'ankle', 29: 'heel', 31: 'foot_index' };
const report = {};
try {
  await h.run(`window.RIG_STATE = ${JSON.stringify(STATE)}`);
  for (const [cam, files] of Object.entries(sets)) {
    if (!files.length) continue;
    for (const model of ['lite', 'full']) {
      const lm = await h.run(`rig.landmarks(${JSON.stringify(files.map((f) => '/@fs' + f))}, { model: '${model}' })`);
      const found = lm.filter((f) => f.image);
      const stats = {};
      for (const [i, joint] of Object.entries(JOINTS)) for (const [side, k] of [['L', Number(i)], ['R', Number(i) + 1]]) {
        const v = found.map((f) => f.image[k]);
        const vis = v.map((p) => p.visibility ?? 0);
        stats[`${joint}.${side}`] = {
          mean: +(vis.reduce((a, b) => a + b, 0) / Math.max(1, vis.length)).toFixed(2),
          over50: +(vis.filter((x) => x >= 0.5).length / Math.max(1, vis.length)).toFixed(2),
          over70: +(vis.filter((x) => x >= 0.7).length / Math.max(1, vis.length)).toFixed(2),
          inFrame: +(v.filter((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).length / Math.max(1, v.length)).toFixed(2)
        };
      }
      report[`${cam}/${model}`] = { frames: files.length, person: found.length, stats };
      if (model === 'lite') await writeFile(`${dir}/${cam}.json`, JSON.stringify({ name: `${name}-${cam}`, synthetic: false, camera: cam, fps: Number(opt.fps ?? 6), frames: lm.map((f) => ({ ...f, frame: f.frame })) }));
    }
  }
} finally { await h.close(); }
await writeFile(`${dir}/confidence.json`, JSON.stringify(report, null, 1));
for (const [k, r] of Object.entries(report)) {
  console.log(`${k}: ${r.person}/${r.frames} frames with a person`);
  if (r.person) console.log('  ' + Object.entries(r.stats).map(([j, s]) => `${j} ${s.mean}/${s.over50}/${s.inFrame}`).join('  '));
}
