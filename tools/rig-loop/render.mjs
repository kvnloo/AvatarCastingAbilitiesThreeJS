// node tools/rig-loop/render.mjs OUTDIR clip[,clip] [--frames=0,40,75] [--tune={...}] [--before=baseline|{tune json}]
// Writes before/after stacked frames (top: before, bottom: after) and an mp4 per clip.
import { openHarness } from './cdp.mjs';
import { syntheticClip } from './clips.mjs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const root = new URL('../..', import.meta.url).pathname;
const [out, clipsArg] = process.argv.slice(2);
const opt = Object.fromEntries(process.argv.slice(4).map((a) => a.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)));
const before = opt.before ?? 'baseline';
const tune = opt.tune ?? 'null';
await mkdir(out, { recursive: true });
const h = await openHarness({ root, allow: [process.env.HOME + '/.local/state/dream-loop/rig'] });
const load = async (name) => name.endsWith('.json') ? JSON.parse(await readFile(name, 'utf8')) : syntheticClip(name);
try {
  for (const name of clipsArg.split(',')) {
    const clip = await load(name);
    const n = clip.frames.length;
    const frames = opt.frames ? opt.frames.split(',').map(Number) : Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === 0);
    const b = before === 'baseline' ? `{ impl: 'baseline', frames: ${JSON.stringify(frames)}, label: '(before)' }` : `{ tune: ${before}, frames: ${JSON.stringify(frames)}, label: '(before)' }`;
    const shots = await h.run(`(async () => {
      const clip = ${JSON.stringify(clip)};
      const a = await rig.run(clip, ${b});
      const c = await rig.run(clip, { tune: ${tune}, frames: ${JSON.stringify(frames)}, label: '(after)' });
      const out = {};
      for (const i of Object.keys(c.shots)) {
        const canvas = document.createElement('canvas'); canvas.width = 1440; canvas.height = 960;
        const g = canvas.getContext('2d');
        for (const [k, url] of [[0, a.shots[i]], [1, c.shots[i]]]) { const img = new Image(); img.src = url; await img.decode(); g.drawImage(img, 0, k * 480); }
        g.fillStyle = '#ffd23c'; g.font = 'bold 18px monospace'; g.fillText('BEFORE', 1340, 470); g.fillText('AFTER', 1350, 950);
        out[i] = canvas.toDataURL('image/jpeg', 0.85);
      }
      return { out, before: { score: a.score, metrics: a.metrics }, after: { score: c.score, metrics: c.metrics } };
    })()`);
    const base = `${out}/${(clip.name ?? name).replace(/[^\w-]/g, '_')}`;
    await mkdir(base, { recursive: true });
    let k = 0;
    for (const i of Object.keys(shots.out).map(Number).sort((x, y) => x - y)) await writeFile(`${base}/f${String(k++).padStart(4, '0')}_${i}.jpg`, Buffer.from(shots.out[i].split(',')[1], 'base64'));
    await writeFile(`${base}/scores.json`, JSON.stringify({ before: shots.before, after: shots.after }, null, 1));
    if (k > 4) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String((clip.fps ?? 30) / 2), '-pattern_type', 'glob', '-i', `${base}/f*.jpg`, '-vf', 'scale=1440:960', '-pix_fmt', 'yuv420p', `${base}.mp4`]);
    console.log(name, 'before', shots.before.score.toFixed(1), 'after', shots.after.score.toFixed(1), base);
  }
} finally { await h.close(); }
