// Rig dream loop: hill-climb TrackedPose's TUNE against the frozen critic, in the headless copy only.
// Each accepted win is committed on dream/rig-loop, cherry-picked into the live game (hot-swap) as
// its own commit, and posted to the Dash feed ($DREAM_STATE/wins.jsonl; see state.mjs) with Undo.
//   nice -n 10 node tools/rig-loop/loop.mjs [--iterations=N] [--dry]
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { openHarness } from './cdp.mjs';
import { HOME, STATE, RIG, stateRef, commitMessage, checkIdentity } from './state.mjs';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const LIVE = process.env.DREAM_LIVE || `${HOME}/workspace/sandbox/wt/bending-test`;
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)));
const ITER = Number(opt.iterations ?? Infinity);
const DRY = 'dry' in opt;
const SEEDS = [1, 2, 3, 4];
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

// The critic is frozen: refuse to climb against a changed one.
const criticHash = createHash('sha256').update(await readFile(`${ROOT}/tools/rig-loop/critic.js`)).digest('hex');
const frozen = (await readFile(`${RIG}/critic.sha256`, 'utf8')).split(/\s/)[0];
if (criticHash !== frozen) throw new Error(`critic.js changed (${criticHash.slice(0, 12)} vs frozen ${frozen.slice(0, 12)}); refusing to run`);

// Spec items each metric speaks for (game_spec.md numbering).
const SPEC = { sink: '#4', float: '#4', slide: '#4', pelvisYaw: '#11', chestYaw: '#11', knee: '#12', footYaw: '#12', jitter: '#5' };
const SPEC_WORDS = { '#4': 'avatar sinks into the floor', '#11': 'body does not turn', '#12': 'legs and toes do not track', '#5': 'legs shake while standing still' };

// Search space: [path, min, max, kind].
const SPACE = [
  ['torso.full', 0, 1, 'bool'], ['torso.twist', 25, 60], ['torso.yaw', 70, 120],
  ['foot.kneeFollow', 0, 1], ['foot.pitch0', -12, 12], ['foot.yaw', 35, 75],
  ['hold', 0, 900, 'int'], ['ground.rate', 0.05, 1], ['ground.max', 0.2, 0.6],
  // Visibility gates are left out: synthetic visibility can't tell good gates from bad (real clips set them).
  ['filters.arm.minCutoff', 0.05, 2], ['filters.arm.beta', 0, 8], ['filters.body.minCutoff', 0.05, 2], ['filters.body.beta', 0, 12]
];
const get = (o, path) => path.split('.').reduce((x, k) => x[k], o);
const set = (o, path, v) => { const ks = path.split('.'); const last = ks.pop(); ks.reduce((x, k) => x[k], o)[last] = v; };
const round = (v, kind) => (kind === 'int' ? Math.round(v) : kind === 'bool' ? (v ? 1 : 0) : Math.round(v * 1000) / 1000);

function perturb(tune) {
  const next = structuredClone(tune);
  const changed = [];
  const n = Math.random() < 0.6 ? 1 : 2;
  for (let i = 0; i < n; i++) {
    const [path, lo, hi, kind] = SPACE[Math.floor(Math.random() * SPACE.length)];
    const now = get(next, path);
    let v = kind === 'bool' ? 1 - now : now + (hi - lo) * 0.18 * gauss();
    v = round(Math.min(hi, Math.max(lo, v)), kind);
    if (v !== now) { set(next, path, v); changed.push(`${path} ${now} -> ${v}`); }
  }
  // Exit gates must sit below enter gates (hysteresis).
  for (const g of ['leg', 'foot']) if (next.gates[g][1] > next.gates[g][0] - 0.05) return null;
  return changed.length ? { tune: next, changed } : null;
}
function gauss() { return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()); }

const MERGE_MS = Number(opt.mergeMinutes ?? 15) * 60000;
/** Net parameter changes between two tunes. */
function summarize(from, to) {
  return SPACE.map(([path]) => [path, get(from, path), get(to, path)]).filter(([, a, b]) => a !== b).map(([p, a, b]) => `${p} ${a} -> ${b}`);
}
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const se = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length); };

/** A real win: lower composite beyond noise (paired over clip × seed), at least one spec metric clearly better, none clearly worse. */
function judge(base, cand) {
  const d = cand.map((c, i) => c.score - base[i].score);
  const m = mean(d), s = se(d);
  const baseMean = mean(base.map((b) => b.score));
  const metrics = {};
  for (const k of Object.keys(SPEC)) {
    const dk = cand.map((c, i) => c.metrics[k] - base[i].metrics[k]);
    metrics[k] = { delta: mean(dk), se: se(dk), base: mean(base.map((b) => b.metrics[k])) };
  }
  const better = Object.entries(metrics).filter(([, v]) => v.delta < -2 * v.se && v.delta < -0.01 * Math.max(v.base, 0.05)).map(([k]) => k);
  const worse = Object.entries(metrics).filter(([, v]) => v.delta > 2 * v.se && v.delta > 0.05 * Math.max(v.base, 0.05)).map(([k]) => k);
  const ok = m < -2 * s && -m > 0.01 * baseMean && better.length > 0 && worse.length === 0;
  return { ok, delta: m, se: s, baseMean, better, worse, metrics };
}

/** Write `tune` as the TUNE literal in a TrackedPose.js. */
async function writeTune(file, tune) {
  const src = await readFile(file, 'utf8');
  const fmt = (v) => JSON.stringify(v).replace(/"(\w+)":/g, '$1: ').replace(/,/g, ', ').replace(/\{/g, '{ ').replace(/\}/g, ' }');
  const body = Object.entries(tune).map(([k, v]) => `  ${k}: ${fmt(v)}`).join(',\n');
  const next = src.replace(/export const TUNE = \{[\s\S]*?\n\};/, `export const TUNE = {\n${body}\n};`);
  if (next === src) throw new Error('TUNE block not found');
  await writeFile(file, next);
}

async function vlmTurnVeto(dir) {
  // Frozen rubric, calibrated 12-01: the 3B model reads "is the chest square to the camera" reliably enough
  // on the torso-turn frame; it cannot judge floor contact (the geometric critic does that).
  const M = `${RIG}/models`;
  const frame = execFileSync('bash', ['-c', `ls ${dir}/torso-turn/f*_74.jpg | head -1`], { encoding: 'utf8' }).trim();
  if (!frame) return { veto: false, note: 'no torso-turn frame' };
  const answers = {};
  for (const [row, y] of [['before', 0], ['after', 480]]) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', frame, '-vf', `crop=960:480:480:${y}`, `${dir}/vlm-${row}.jpg`]);
    answers[row] = execFileSync('nice', ['llama-mtmd-cli', '-m', `${M}/Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf`, '--mmproj', `${M}/mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf`,
      '--image', `${dir}/vlm-${row}.jpg`, '-p', 'Two views of the same 3D character. In the left view, is the character facing the viewer with its chest square to the camera? Answer yes or no.',
      '-n', '5', '--temp', '0'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().toLowerCase();
  }
  // The subject is turned 90° on that frame: "square" means the body does not turn.
  const square = (a) => a.startsWith('yes');
  return { veto: !square(answers.before) && square(answers.after), answers };
}

async function main() {
  await mkdir(`${RIG}/wins`, { recursive: true });
  const curve = `${RIG}/curve.csv`;
  try { await readFile(curve); } catch { await writeFile(curve, `ts,iter,accepted,score,${Object.keys(SPEC).join(',')},change\n`); }
  // The baseline TrackedPose for the harness's 'baseline' impl: whatever the live game runs now.
  await writeFile(`${ROOT}/src/animation/TrackedPose.baseline.js`, git(LIVE, 'show', 'HEAD:src/animation/TrackedPose.js') + '\n');
  let h = await openHarness({ root: ROOT, port: 5292 });
  let tune = await h.run('JSON.parse(JSON.stringify(rig.defaults))');
  const evalTune = async (t) => h.run(`rig.evalSet({ tune: ${JSON.stringify(t)}, seeds: ${JSON.stringify(SEEDS)} })`);
  let base = await evalTune(tune);
  const row = async (iter, accepted, res, change) => {
    const m = Object.keys(SPEC).map((k) => mean(res.map((r) => r.metrics[k])).toFixed(3));
    await appendFile(curve, `${new Date().toISOString().slice(0, 19)},${iter},${accepted ? 1 : 0},${mean(res.map((r) => r.score)).toFixed(3)},${m.join(',')},"${change}"\n`);
  };
  await row(0, 1, base, 'baseline');
  let liveTune = tune, liveRes = base, lastMerge = 0, changes = [];
  log('baseline', mean(base.map((r) => r.score)).toFixed(3));
  for (let iter = 1; iter <= ITER; iter++) {
    const cand = perturb(tune);
    if (!cand) continue;
    let res;
    try { res = await evalTune(cand.tune); } catch (e) {
      log('harness error, reopening', e.message.slice(0, 200));
      await h.close().catch(() => {}); h = await openHarness({ root: ROOT, port: 5292 }); continue;
    }
    const verdict = judge(base, res);
    await row(iter, verdict.ok, res, cand.changed.join('; '));
    if (!verdict.ok) { if (iter % 25 === 0) log(`iter ${iter} best ${mean(base.map((r) => r.score)).toFixed(3)}`); continue; }
    log(`iter ${iter} accepted ${cand.changed.join('; ')} Δ${verdict.delta.toFixed(3)}±${verdict.se.toFixed(3)} better ${verdict.better}`);
    tune = cand.tune; base = res;
    changes.push(...cand.changed);
    // Merge live at most every MERGE_MS, as one win carrying everything accepted since the last merge,
    // and only if it still beats what the live game runs by the same noise test.
    if (DRY || Date.now() - lastMerge < MERGE_MS) continue;
    const overall = judge(liveRes, base);
    if (!overall.ok) continue;
    const merged = await land(h, liveTune, { tune, changed: summarize(liveTune, tune) }, overall, liveRes, base).catch((e) => { log('land failed', e.message.slice(0, 300)); return null; });
    lastMerge = Date.now();
    if (merged) { liveTune = tune; liveRes = base; changes = []; } else { tune = liveTune; base = liveRes; changes = []; }
  }
  await h.close();
}

/** Commit on the loop branch, verify, render before/after, merge live, post to the feed. */
async function land(h, oldTune, cand, verdict, base, res) {
  const file = `${ROOT}/src/animation/TrackedPose.js`;
  const original = await readFile(file, 'utf8');
  // Kevin may have pressed Undo in the Dash feed: if the live file no longer matches ours, adopt it and restart.
  const liveSrc = git(LIVE, 'show', 'HEAD:src/animation/TrackedPose.js') + '\n';
  if (liveSrc.trim() !== original.trim()) {
    await writeFile(file, liveSrc);
    checkIdentity(ROOT);
    git(ROOT, 'commit', '-q', '-am', 'dream(rig): sync TrackedPose.js from the live game (an Undo or another change landed there)\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>');
    log('live TrackedPose.js diverged; adopted it, restarting');
    process.exit(0);
  }
  await writeTune(file, cand.tune);
  try { execFileSync('npm', ['test', '--silent'], { cwd: ROOT, stdio: 'ignore' }); } catch {
    await writeFile(file, original); log('tests failed, candidate dropped'); return null;
  }
  const specs = [...new Set(verdict.better.map((k) => SPEC[k]))];
  const id = `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-rig`;
  const dir = `${RIG}/wins/${id}`;
  await mkdir(dir, { recursive: true });
  // Before/after frames on the clips the moved metrics speak for.
  const clips = [...new Set(specs.flatMap((s) => ({ '#4': ['squat', 'step-lunge'], '#11': ['torso-turn'], '#12': ['toes-left-right', 'step-lunge'], '#5': ['walk-in-place'] })[s]))];
  if (!clips.includes('torso-turn')) clips.push('torso-turn');
  execFileSync('nice', ['node', `${ROOT}/tools/rig-loop/render.mjs`, dir, clips.join(','), `--before=${JSON.stringify(oldTune)}`, `--tune=${JSON.stringify(cand.tune)}`], { cwd: ROOT, stdio: 'ignore' });
  const vlm = await vlmTurnVeto(dir).catch((e) => ({ veto: false, note: e.message.slice(0, 100) }));
  // Advisory only: on 12-01 it called two identical frames differently, so it is recorded, not obeyed.
  if (vlm.veto) log('vision check (advisory) says the body stopped turning', JSON.stringify(vlm.answers));
  const lines = verdict.better.map((k) => `${k} ${verdict.metrics[k].base.toFixed(2)} -> ${(verdict.metrics[k].base + verdict.metrics[k].delta).toFixed(2)}`);
  // Public repo: the frames dir is named relative to the state root ($DREAM_STATE/rig/wins/<id>), never expanded.
  const msg = commitMessage(`dream(rig): ${cand.changed.join(', ')} (spec ${specs.join(' ')})`,
    `Spec items: ${specs.map((s) => `${s} ${SPEC_WORDS[s]}`).join('; ')}.\n` +
    `Critic composite ${verdict.baseMean.toFixed(3)} -> ${(verdict.baseMean + verdict.delta).toFixed(3)} (paired over ${res.length} clip x seed runs, ` +
    `delta ${verdict.delta.toFixed(3)} +/- ${verdict.se.toFixed(3)} SE).\nMetrics: ${lines.join('; ')}.\nVision check: ${JSON.stringify(vlm.answers ?? vlm.note)}.\n` +
    `Frames: ${stateRef(dir)}`);
  checkIdentity(ROOT); checkIdentity(LIVE);
  git(ROOT, 'add', 'src/animation/TrackedPose.js');
  git(ROOT, 'commit', '-q', '-m', msg);
  const sha = git(ROOT, 'rev-parse', 'HEAD');
  // Live merge under the shared lock: only this commit's file.
  const live = execFileSync('python3', ['-c', `
import fcntl,subprocess,sys
fh=open('${STATE}/live-git.lock','w'); fcntl.flock(fh,fcntl.LOCK_EX)
r=subprocess.run(['git','-C','${LIVE}','cherry-pick','${sha}'],capture_output=True,text=True)
if r.returncode: subprocess.run(['git','-C','${LIVE}','cherry-pick','--abort']); print('FAIL', r.stderr[-300:]); sys.exit(1)
print(subprocess.run(['git','-C','${LIVE}','rev-parse','--short','HEAD'],capture_output=True,text=True).stdout.strip())`], { encoding: 'utf8' }).trim();
  const sheet = execFileSync('bash', ['-c', `ls ${dir}/torso-turn/f*_74.jpg | head -1`], { encoding: 'utf8' }).trim();
  await appendFile(`${STATE}/wins.jsonl`, JSON.stringify({
    id, lane: 'rig', commit: live, file: 'src/animation/TrackedPose.js', files: ['src/animation/TrackedPose.js'],
    before: sheet, after: sheet, score_before: +verdict.baseMean.toFixed(3), score_after: +(verdict.baseMean + verdict.delta).toFixed(3),
    metric: 'rig critic composite (lower is better); frames stacked top BEFORE, bottom AFTER', change: cand.changed, moved: lines,
    dir, spec: `game_spec ${specs.join(', ')}`, ts: new Date().toISOString().slice(0, 19)
  }) + '\n');
  log(`merged live ${live} (loop ${sha.slice(0, 7)}) spec ${specs.join(' ')}`);
  return live;
}

await main();
