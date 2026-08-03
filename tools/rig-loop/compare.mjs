// node tools/rig-loop/compare.mjs [clip...] — baseline (HEAD's TrackedPose) vs current on synthetic clips.
import { openHarness } from './cdp.mjs';
import { syntheticClip, MOVES } from './clips.mjs';
const root = new URL('../..', import.meta.url).pathname;
const tuneArg = process.argv.find((a) => a.startsWith('{')) ?? 'null'; const impls = process.env.IMPLS?.split(',') ?? ['baseline', 'current'];
const rest = process.argv.slice(2).filter((a) => !a.startsWith('{')); const names = rest.length ? rest : Object.keys(MOVES);
const h = await openHarness({ root });
try {
  for (const name of names) {
    const clip = syntheticClip(name);
    for (const impl of impls) {
      const r = await h.run(`window.rig.run(${JSON.stringify(clip)}, { impl: '${impl}', tune: ${tuneArg} }).then(({score, metrics}) => ({score, metrics}))`);
      console.log(name.padEnd(16), impl.padEnd(9), r.score.toFixed(1).padStart(6), Object.entries(r.metrics).map(([k, v]) => `${k}=${v.toFixed(1)}`).join(' '));
    }
  }
} finally { await h.close(); }
