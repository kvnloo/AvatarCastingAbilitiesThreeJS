// Green-screen fixtures for the pose-mapping integration test (local only, never committed).
// For each clip in $GREENSCREEN_DIR/manifest.json: chroma-key the green, crop to the performer,
// put him on a neutral grey backdrop, and sample JPEG frames at the manifest fps.
//   node scripts/greenscreen/prepare.mjs [clipId ...]
// Output: $GREENSCREEN_DIR/frames/<id>/00001.jpg… plus index.json (time, valid flag per frame).
// A frame is invalid when less than half of it is green (title cards, outros).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixtureDir } from './fixtures.mjs';

const dir = fixtureDir();
const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
const only = new Set(process.argv.slice(2));
const OUT_H = 540;
const BACKDROP = '0x7a7a7a';

const keyChain = (c) => `format=yuv420p,chromakey=${c.key}:${c.similarity}:0.06,despill=type=green,format=rgba`;

function probe(file) {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file])
    .toString().trim().split(',').map(Number);
  return { w, h };
}

/** Raw 8-bit alpha frames at low resolution: what is performer (opaque) and what was green (transparent). */
async function alphaFrames(file, c, fps, w, h) {
  const args = ['-v', 'error', '-ss', String(c.start), '-to', String(c.end), '-i', file,
    '-vf', `fps=${fps},${keyChain(c)},alphaextract,scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'];
  const chunks = [];
  await new Promise((ok, fail) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout.on('data', (d) => chunks.push(d));
    p.on('close', (code) => code ? fail(new Error(`ffmpeg alpha pass ${code}`)) : ok());
  });
  const all = Buffer.concat(chunks), size = w * h, frames = [];
  for (let o = 0; o + size <= all.length; o += size) frames.push(all.subarray(o, o + size));
  return frames;
}

const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

for (const c of manifest.clips) {
  if (only.size && !only.has(c.id)) continue;
  const file = join(dir, 'clips', `${c.id}.mp4`);
  if (!existsSync(file)) { console.warn(`skip ${c.id}: ${file} missing`); continue; }
  const fps = manifest.fps;
  const src = probe(file);
  const lw = 320, lh = Math.round(320 * src.h / src.w / 2) * 2;
  // Optional [x0, y0, x1, y1] (0..1) region to ignore when finding him, e.g. a channel watermark.
  const ig = c.ignore && c.ignore.map((v, k) => v * (k % 2 ? lh : lw));
  const alphas = await alphaFrames(file, c, fps, lw, lh);
  // Per frame: is it a keyed green-screen frame, and where is the performer (2nd–98th percentile, so a watermark doesn't count).
  const boxes = alphas.map((a) => {
    const xs = [], ys = [];
    let bg = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] < 64) bg++;
      else if (a[i] > 192) {
        const px = i % lw, py = (i / lw) | 0;
        if (ig && px >= ig[0] && px < ig[2] && py >= ig[1] && py < ig[3]) continue;
        xs.push(px); ys.push(py);
      }
    }
    if (!(bg / a.length > 0.5 && xs.length / a.length > 0.004)) return null;
    xs.sort((p, q) => p - q); ys.sort((p, q) => p - q);
    return { x0: pct(xs, 0.02), x1: pct(xs, 0.98) + 1, y0: pct(ys, 0.02), y1: pct(ys, 0.98) + 1 };
  });
  const valid = boxes.map(Boolean);
  const seen = boxes.filter(Boolean);
  if (!seen.length) { console.warn(`skip ${c.id}: no keyed performer found`); continue; }
  // A panning camera that follows him at a fixed zoom: crop size from the 95th-percentile body box,
  // centre smoothed over ±1 s. World landmarks are metric and hip-centred, so a pan doesn't move them.
  const sx = src.w / lw, sy = src.h / lh;
  const sorted = (f) => seen.map(f).sort((p, q) => p - q);
  let ch = pct(sorted((b) => b.y1 - b.y0), 0.95) * sy * 1.2, cw = pct(sorted((b) => b.x1 - b.x0), 0.95) * sx * 1.3;
  cw = Math.max(cw, ch * 0.8);
  cw = Math.min(src.w, Math.round(cw / 2) * 2); ch = Math.min(src.h, Math.round(ch / 2) * 2);
  const centres = boxes.map((b) => b && { x: (b.x0 + b.x1) / 2 * sx, y: (b.y0 + b.y1) / 2 * sy });
  const R = fps;
  const pan = centres.map((_, i) => {
    let n = 0, x = 0, y = 0;
    for (let j = Math.max(0, i - R); j <= Math.min(centres.length - 1, i + R); j++) if (centres[j]) { n++; x += centres[j].x; y += centres[j].y; }
    if (!n) return null;
    return { x: Math.round(Math.min(Math.max(0, x / n - cw / 2), src.w - cw)), y: Math.round(Math.min(Math.max(0, y / n - ch / 2), src.h - ch)) };
  });
  for (let i = 0; i < pan.length; i++) pan[i] ??= pan[i - 1] ?? pan.find(Boolean);
  const outW = Math.round(cw * OUT_H / ch / 2) * 2;
  const out = join(dir, 'frames', c.id);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  // Per-frame crop offsets as ffmpeg commands (times are after the fps filter, relative to -ss).
  const cmds = join(out, 'pan.cmd');
  await writeFile(cmds, pan.map((p, i) => `${(i / fps).toFixed(4)} crop x ${p.x}, crop y ${p.y};`).join('\n') + '\n');
  execFileSync('ffmpeg', ['-v', 'error', '-ss', String(c.start), '-to', String(c.end), '-i', file,
    '-f', 'lavfi', '-i', `color=c=${BACKDROP}:s=${outW}x${OUT_H}:r=${fps}`,
    '-filter_complex', `[0:v]fps=${fps},setpts=PTS-STARTPTS,${keyChain(c)},sendcmd=f='${cmds}',crop=${cw}:${ch}:${pan[0].x}:${pan[0].y},scale=${outW}:${OUT_H}[fg];[1][fg]overlay=shortest=1,format=yuvj420p`,
    '-q:v', '3', join(out, '%05d.jpg')], { stdio: 'inherit' });
  const x = pan[0].x, y = pan[0].y;
  const index = valid.map((ok, i) => ({ i, file: `${String(i + 1).padStart(5, '0')}.jpg`, t: +(c.start + i / fps).toFixed(3), valid: ok }))
    .filter((f) => existsSync(join(out, f.file)));
  await writeFile(join(out, 'index.json'), JSON.stringify({ id: c.id, fps, width: outW, height: OUT_H, crop: { w: cw, h: ch, pan: 'tracking' }, frames: index }));
  console.log(`${c.id}: ${index.length} frames (${index.filter((f) => f.valid).length} valid), crop ${cw}x${ch} (tracking pan) -> ${outW}x${OUT_H}`);
}
