// Re-score a finished run without replaying it: node scripts/greenscreen/reanalyze.mjs RUN_DIR
// Reads RUN_DIR/raw-recording.json plus the cached reference poses, rewrites the CSV, summary and report.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureDir } from './fixtures.mjs';
import { analyzeClip, summarize, judge, toCsv, report } from './evaluate.mjs';

const out = resolve(process.argv[2]);
const dir = fixtureDir();
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
const thresholds = JSON.parse(await readFile(join(repo, 'scripts/greenscreen/thresholds.json'), 'utf8'));
const rec = JSON.parse(await readFile(join(out, 'raw-recording.json'), 'utf8'));
const results = [];
for (const c of manifest.clips) {
  const sends = rec.sendLog.filter((s) => s.clip === c.id);
  if (!sends.length) continue;
  const index = JSON.parse(await readFile(join(dir, 'frames', c.id, 'index.json'), 'utf8'));
  const frames = index.frames.filter((f) => f.valid);
  const refPath = join(dir, 'cache', `ref-${c.id}-${frames.length}.json`);
  if (!existsSync(refPath)) { console.warn(`no reference cache for ${c.id}`); continue; }
  const ref = JSON.parse(await readFile(refPath, 'utf8'));
  const start = sends[0].epoch - 70, end = sends.at(-1).epoch + 600;
  const inClip = (e) => e.epoch >= start && e.epoch <= end;
  results.push(analyzeClip({ clip: { ...c, index, frames }, fps: manifest.fps, ref, sends, ticks: rec.ticks.filter(inClip), bends: rec.bends.filter(inClip), casts: rec.casts.filter(inClip) }));
}
const summary = summarize(results);
const verdict = judge(summary, results, thresholds);
const stamp = out.split('/').pop();
await writeFile(join(out, 'frames.csv'), toCsv(results));
await writeFile(join(out, 'summary.json'), JSON.stringify({ stamp, thresholds, summary, verdict, clips: results.map((r) => r.summary) }, null, 2));
const md = report({ stamp, manifest, results, summary, verdict, thresholds, out });
await writeFile(join(out, 'report.md'), md);
console.log(md);
process.exit(verdict.inconclusive ? 3 : verdict.pass ? 0 : 1);
