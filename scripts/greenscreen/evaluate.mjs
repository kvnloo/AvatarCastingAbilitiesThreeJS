// Per-clip evaluation for the green-screen integration test (run.mjs records, this scores).
// Three skeletons per frame:
//   ref  the performer, from an independent MediaPipe IMAGE-mode pass (his anatomical sides)
//   in   what the game's PoseSource saw (its avatar-space sample, read back into his sides)
//   rig  the in-game character's bones after TrackedPose (the "suggestions" layer) posed it
// so an error can be placed: ref→in is the pose model/tracking, in→rig is the retarget.
// After a recognised cast the character plays an authored move for MOVE_HOLD ms (src/animation/authoredMoves.js):
// the rig follows the move, not him. Those frames are scored apart from tracking.
const MOVE_HOLD = 650, MOVE_SLACK = 80;
import { jointAngles, fromLandmarks, fromBones, visibleAngles, swapCheck, events, jitter, jitter3, formSegments, mean, percentile, ANGLES, ARM, LEG } from './analyze.mjs';

// MediaPipe left/right twins (as in src/pose/PoseSource.js): avatar space swaps sides and flips x.
const twin = Array.from({ length: 33 }, (_, i) => i);
for (const [a, b] of [[1,4],[2,5],[3,6],[7,8],[9,10],[11,12],[13,14],[15,16],[17,18],[19,20],[21,22],[23,24],[25,26],[27,28],[29,30],[31,32]]) [twin[a], twin[b]] = [b, a];
const P = ([x, y, z]) => ({ x, y, z });
/** The game's avatar-space sample, back in the performer's own sides (inverse of toAvatarSpace with no scan lock). */
const personWorld = (world) => twin.map((t) => { const [x, y, z] = world[t]; return { x: -x, y, z }; });
const personVis = (vis) => twin.map((t) => vis[t]);
const KEY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

function lastAtOrBefore(sends, epoch) {
  let lo = 0, hi = sends.length - 1, best = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (sends[m].epoch <= epoch) { best = m; lo = m + 1; } else hi = m - 1; }
  return best;
}

export function analyzeClip({ clip, fps, ref, sends, ticks, bends, casts }) {
  const frames = clip.frames;
  const refOf = (k) => { const r = frames[k] && ref[frames[k].file]; return r ? { world: r.world.map(P), vis: r.image.map((p) => p[2]), image: r.image } : null; };
  const base = ticks.map((t) => lastAtOrBefore(sends, t.epoch));
  // Which frame each sample came from: the last frame sent before it, plus the pipeline lag that best
  // lines the game's own landmarks up with the reference (searched over -2..+4 frames).
  let lag = 0, bestD = Infinity;
  for (let L = -2; L <= 4; L++) {
    const ds = [];
    ticks.forEach((t, i) => {
      const r = refOf(base[i] - L);
      if (!r || base[i] < 0) return;
      const w = personWorld(t.world);
      ds.push(mean(KEY.map((j) => Math.hypot(w[j].x - r.world[j].x, w[j].y - r.world[j].y, w[j].z - r.world[j].z))));
    });
    const d = mean(ds);
    if (d < bestD) { bestD = d; lag = L; }
  }
  const rows = ticks.map((t, i) => {
    const k = base[i] - lag;
    const frame = frames[k];
    if (!frame) return null;
    const r = refOf(k);
    const body = t.weight > 0.5 && t.fresh;
    const rig = jointAngles(fromBones(t.bones));
    const inp = jointAngles(fromLandmarks(personWorld(t.world)));
    const authored = bends.some((b) => b.epoch <= t.epoch + 20 && t.epoch - b.epoch <= MOVE_HOLD + MOVE_SLACK);
    const row = { k, file: frame.file, t: frame.t, epoch: t.epoch, body, authored, weight: t.weight, element: t.element, scores: t.scores, rig, inp, limbs: t.limbs,
      ankles: { L: t.bones.LeftFoot && P(t.bones.LeftFoot), R: t.bones.RightFoot && P(t.bones.RightFoot) } };
    if (!r) return row;
    row.ref = jointAngles(fromLandmarks(r.world));
    // Which way he faces the camera: his left shoulder on image right is front-on (MediaPipe sides are least sure from behind).
    const dx = r.image[11][0] - r.image[12][0], h = Math.abs((r.image[23][1] + r.image[24][1] - r.image[11][1] - r.image[12][1]) / 2) || 1;
    row.facing = dx / h > 0.25 ? 'front' : dx / h < -0.25 ? 'back' : 'side';
    row.torso = t.torso;
    row.seen = visibleAngles(r.vis);
    row.inSeen = visibleAngles(personVis(t.vis));
    row.refAnkles = { L: r.world[27], R: r.world[28] };
    row.swapArm = swapCheck(rig, row.ref, row.seen, ARM);
    row.swapLeg = swapCheck(rig, row.ref, row.seen, LEG);
    row.inSwapArm = swapCheck(inp, row.ref, row.seen, ARM);
    row.inSwapLeg = swapCheck(inp, row.ref, row.seen, LEG);
    return row;
  }).filter(Boolean);

  const scored = rows.filter((r) => r.body && r.ref && !r.authored);
  const authoredRows = rows.filter((r) => r.body && r.ref && r.authored);
  const err = (a, b, seenKey = 'seen') => (r, side, k) => r[seenKey][side][k] ? Math.abs(r[a][side][k] - r[b][side][k]) : NaN;
  const pool = (fn, keys = ANGLES, list = scored) => list.flatMap((r) => ['L', 'R'].flatMap((s) => keys.map((k) => fn(r, s, k))));
  const rigErr = err('rig', 'ref'), inErr = err('inp', 'ref');
  const retErr = (r, s, k) => r.inSeen[s][k] ? Math.abs(r.rig[s][k] - r.inp[s][k]) : NaN;
  const perAngle = Object.fromEntries(ANGLES.map((k) => [k, { rig: mean(pool(rigErr, [k])), input: mean(pool(inErr, [k])), retarget: mean(pool(retErr, [k])) }]));
  // Limb tracking weight: how much the rig actually followed him (0 = character's own animation).
  const limbFollow = Object.fromEntries(['LeftArm', 'RightArm', 'LeftUpLeg', 'RightUpLeg'].map((n) => [n, mean(rows.filter((r) => r.body).map((r) => r.limbs?.[n]))]));
  // Where the suggestions layer let go: frames where the performer's limb is plainly visible but the rig
  // limb followed under half-weight (gate, implausible-range drop or out-of-frame), and the error either way.
  const LIMB_KEYS = { LeftArm: ['L', ARM], RightArm: ['R', ARM], LeftUpLeg: ['L', LEG], RightUpLeg: ['R', LEG] };
  const limbs = Object.fromEntries(Object.entries(LIMB_KEYS).map(([n, [side, keys]]) => {
    const seenRows = scored.filter((r) => keys.every((k) => r.seen[side][k]));
    const followed = seenRows.filter((r) => (r.limbs?.[n] ?? 0) >= 0.5), dropped = seenRows.filter((r) => (r.limbs?.[n] ?? 0) < 0.5);
    const e = (list) => mean(list.flatMap((r) => keys.map((k) => Math.abs(r.rig[side][k] - r.ref[side][k]))));
    return [n, { seen: seenRows.length, droppedShare: seenRows.length ? dropped.length / seenRows.length : NaN, errFollowed: e(followed), errDropped: e(dropped) }];
  }));

  const swapEv = (key) => events(scored.map((r) => r[key].swapped));
  // One-arm casts (punch, sweep): did the cast come from the arm he struck with? side 0 = his right.
  // His striking arm = the wrist that travelled more over the 300 ms before the cast (reference poses).
  const castHand = bends.filter((b) => b.gesture === 'punch' || (b.element === 'wind' && b.gesture === 'push' && b.id === 'air-blast')).map((b) => {
    const at = rows.filter((r) => r.ref && r.epoch <= b.epoch + 20);
    const now = at.at(-1), before = at.filter((r) => r.epoch <= b.epoch - 300).at(-1);
    if (!now || !before) return null;
    const ra = refOf(now.k), rb = refOf(before.k);
    if (!ra || !rb) return null;
    const moved = (i) => Math.hypot(ra.world[i].x - rb.world[i].x, ra.world[i].y - rb.world[i].y, ra.world[i].z - rb.world[i].z);
    const right = moved(16), left = moved(15);
    if (Math.max(right, left) < 1.3 * Math.min(right, left)) return null;
    return { side: b.side, his: right > left ? 0 : 1 };
  }).filter(Boolean);
  const judgedShare = (key) => scored.filter((r) => r[key].judged).length / Math.max(1, scored.length);
  const unique = [...new Map(rows.filter((r) => r.ref).map((r) => [r.k, r])).values()].sort((a, b) => a.k - b.k);
  const bodyRows = rows.filter((r) => r.body);
  const legJitter = mean(['L', 'R'].map((s) => jitter(bodyRows.map((r) => r.rig[s].knee))));
  const refLegJitter = mean(['L', 'R'].map((s) => jitter(unique.map((r) => r.ref[s].knee))));
  const ankleJitterMm = mean(['L', 'R'].map((s) => jitter3(bodyRows.map((r) => r.ankles[s])))) * 1000;
  const refAnkleJitterMm = mean(['L', 'R'].map((s) => jitter3(unique.map((r) => r.refAnkles[s])))) * 1000;
  const segments = formSegments(rows.map((r) => ({ t: r.t - clip.frames[0].t, body: r.body, element: r.element, scores: r.scores })), clip.accept ?? [clip.label]);
  const refFrames = frames.filter((f) => ref[f.file]).length;
  const bodyFrames = new Set(bodyRows.map((r) => r.k)).size;
  const elements = {};
  for (const r of bodyRows) elements[r.element] = (elements[r.element] ?? 0) + 1;
  const bendCount = {};
  for (const b of bends) bendCount[`${b.element}/${b.gesture}${b.id ? `:${b.id}` : ''}`] = (bendCount[`${b.element}/${b.gesture}${b.id ? `:${b.id}` : ''}`] ?? 0) + 1;

  const summary = {
    id: clip.id, title: clip.title, label: (clip.accept ?? [clip.label]).join('|'), performer: clip.performer, style: clip.style,
    frames: frames.length, refFrames, samples: ticks.length, sampleHz: ticks.length / Math.max(1, frames.length / fps), lagFrames: lag,
    alignErrorCm: bestD * 100,
    // Share of the time a body was in the reference that the game was tracking him.
    coverage: rows.filter((r) => r.ref).length ? rows.filter((r) => r.ref && r.body).length / rows.filter((r) => r.ref).length : 0,
    framesWithSample: bodyFrames / Math.max(1, refFrames),
    jointError: { mean: mean(pool(rigErr)), p90: percentile(pool(rigErr), 0.9), arms: mean(pool(rigErr, ARM)), legs: mean(pool(rigErr, LEG)) },
    inputError: { mean: mean(pool(inErr)), arms: mean(pool(inErr, ARM)), legs: mean(pool(inErr, LEG)) },
    retargetError: { mean: mean(pool(retErr)), arms: mean(pool(retErr, ARM)), legs: mean(pool(retErr, LEG)) },
    perAngle, limbFollow, limbs,
    byFacing: Object.fromEntries(['front', 'side', 'back'].map((f) => {
      const list = scored.filter((r) => r.facing === f);
      return [f, { share: list.length / Math.max(1, scored.length), jointError: mean(pool(rigErr, ANGLES, list)), inputError: mean(pool(inErr, ANGLES, list)),
        armSwapFrames: list.filter((r) => r.swapArm.swapped).length, legSwapFrames: list.filter((r) => r.swapLeg.swapped).length }];
    })),
    authored: { share: authoredRows.length / Math.max(1, authoredRows.length + scored.length), jointError: mean(pool(rigErr, ANGLES, authoredRows)),
      armSwapEvents: events(authoredRows.map((r) => r.swapArm.swapped)).length },
    castHand: { judged: castHand.length, correct: castHand.filter((c) => c.side === c.his).length },
    swaps: { armEvents: swapEv('swapArm').length, legEvents: swapEv('swapLeg').length, armJudged: judgedShare('swapArm'), legJudged: judgedShare('swapLeg'),
      armFrames: scored.filter((r) => r.swapArm.swapped).length, legFrames: scored.filter((r) => r.swapLeg.swapped).length,
      inputArmEvents: swapEv('inSwapArm').length, inputLegEvents: swapEv('inSwapLeg').length },
    jitter: { legDeg: legJitter, refLegDeg: refLegJitter, ankleMm: ankleJitterMm, refAnkleMm: refAnkleJitterMm },
    form: { segments: segments.length, matchShown: segments.filter((s) => s.matchShown).length, matchTop: segments.filter((s) => s.matchTop).length,
      shownShare: segments.length ? segments.filter((s) => s.matchShown).length / segments.length : NaN, elements, bends: bendCount, casts: casts.length }
  };
  return { summary, rows, segments };
}

export function summarize(results) {
  const seg = results.reduce((a, r) => ({ n: a.n + r.summary.form.segments, shown: a.shown + r.summary.form.matchShown, top: a.top + r.summary.form.matchTop }), { n: 0, shown: 0, top: 0 });
  return {
    clips: results.length,
    jointError: mean(results.map((r) => r.summary.jointError.mean)),
    swapEvents: results.reduce((s, r) => s + r.summary.swaps.armEvents + r.summary.swaps.legEvents, 0),
    legJitter: mean(results.map((r) => r.summary.jitter.legDeg)),
    formSegments: seg.n, formMatchShown: seg.n ? seg.shown / seg.n : NaN, formMatchTop: seg.n ? seg.top / seg.n : NaN
  };
}

export function judge(summary, results, t) {
  const checks = [];
  const add = (name, clip, value, limit, ok) => checks.push({ name, clip, value, limit, pass: ok });
  for (const r of results) {
    const s = r.summary;
    add('coverage', s.id, s.coverage, t.minCoverage, s.coverage >= t.minCoverage);
    add('mean joint error (deg)', s.id, s.jointError.mean, t.maxMeanJointErrorDeg, s.jointError.mean <= t.maxMeanJointErrorDeg);
    add('left/right swap events', s.id, s.swaps.armEvents + s.swaps.legEvents, t.maxSwapEvents, s.swaps.armEvents + s.swaps.legEvents <= t.maxSwapEvents);
    add('leg jitter (deg/sample^2)', s.id, s.jitter.legDeg, t.maxLegJitterDeg, s.jitter.legDeg <= t.maxLegJitterDeg);
  }
  const slow = results.map((r) => r.summary.sampleHz).filter((hz) => hz < t.minSampleHz);
  if (slow.length) return { pass: false, inconclusive: Math.min(...slow).toFixed(1), checks, failed: checks.filter((c) => !c.pass) };
  add('form match (shown element, all labelled segments)', 'all', summary.formMatchShown, t.minFormMatch, summary.formMatchShown >= t.minFormMatch);
  return { pass: checks.every((c) => c.pass), checks, failed: checks.filter((c) => !c.pass) };
}

const f1 = (v) => Number.isFinite(v) ? v.toFixed(1) : '';
export function toCsv(results) {
  const cols = ['clip', 'frame', 'file', 'video_t', 'epoch_ms', 'body', 'weight', 'element', 'label', 'facing', 'rig_pelvis_yaw_deg'];
  for (const s of ['L', 'R']) for (const k of ANGLES) cols.push(`${s}_${k}_ref`, `${s}_${k}_input`, `${s}_${k}_rig`, `${s}_${k}_err`);
  cols.push('authored_move', 'swap_arm', 'swap_leg', 'input_swap_arm', 'input_swap_leg');
  const lines = [cols.join(',')];
  for (const r of results) for (const row of r.rows) {
    const v = [r.summary.id, row.k, row.file, row.t, Math.round(row.epoch), row.body ? 1 : 0, row.weight, row.element, r.summary.label, row.facing ?? '', row.torso ? f1(row.torso.pelvis * 57.2958) : ''];
    for (const s of ['L', 'R']) for (const k of ANGLES) {
      const seen = row.seen?.[s][k];
      v.push(f1(row.ref?.[s][k]), f1(row.inp[s][k]), f1(row.rig[s][k]), seen && row.body && !row.authored ? f1(Math.abs(row.rig[s][k] - row.ref[s][k])) : '');
    }
    v.push(row.authored ? 1 : 0, row.swapArm?.swapped ? 1 : 0, row.swapLeg?.swapped ? 1 : 0, row.inSwapArm?.swapped ? 1 : 0, row.inSwapLeg?.swapped ? 1 : 0);
    lines.push(v.join(','));
  }
  return lines.join('\n') + '\n';
}

export function report({ stamp, results, summary, verdict, thresholds, out }) {
  const pct = (v) => Number.isFinite(v) ? `${Math.round(v * 100)}%` : 'n/a';
  const L = [`# Green-screen pose-mapping integration · ${stamp}`, '', `**${verdict.pass ? 'PASS' : 'FAIL'}** · thresholds: joint error ≤ ${thresholds.maxMeanJointErrorDeg}°, swaps ≤ ${thresholds.maxSwapEvents}, leg jitter ≤ ${thresholds.maxLegJitterDeg}°/sample², form match ≥ ${pct(thresholds.minFormMatch)}, coverage ≥ ${pct(thresholds.minCoverage)}`, '',
    '| clip | label | coverage | joint err (rig) | arms / legs | input err | retarget err | swaps arm/leg | leg jitter (ref) | form match |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const { summary: s } of results) {
    L.push(`| ${s.title.slice(0, 34)} | ${s.label} | ${pct(s.coverage)} | ${f1(s.jointError.mean)}° (p90 ${f1(s.jointError.p90)}) | ${f1(s.jointError.arms)} / ${f1(s.jointError.legs)} | ${f1(s.inputError.mean)}° | ${f1(s.retargetError.mean)}° | ${s.swaps.armEvents}/${s.swaps.legEvents} | ${f1(s.jitter.legDeg)} (${f1(s.jitter.refLegDeg)}) | ${s.form.matchShown}/${s.form.segments} (${pct(s.form.shownShare)}) |`);
  }
  L.push('', `All clips: mean joint error ${f1(summary.jointError)}°, swap events ${summary.swapEvents}, leg jitter ${f1(summary.legJitter)}, form match shown ${pct(summary.formMatchShown)} / top-score ${pct(summary.formMatchTop)} of ${summary.formSegments} segments.`, '');
  L.push('## Per angle (rig vs performer · input vs performer · rig vs input), degrees', '', '| clip | ' + ANGLES.join(' | ') + ' |', '|---|' + ANGLES.map(() => '---').join('|') + '|');
  for (const { summary: s } of results) L.push(`| ${s.id} | ` + ANGLES.map((k) => `${f1(s.perAngle[k].rig)} · ${f1(s.perAngle[k].input)} · ${f1(s.perAngle[k].retarget)}`).join(' | ') + ' |');
  L.push('', '## Detail');
  for (const { summary: s } of results) {
    L.push(`- **${s.id}** (${s.style}; ${s.performer}): ${s.samples} pose samples at ${f1(s.sampleHz)} Hz, lag ${s.lagFrames} frames (align ${f1(s.alignErrorCm)} cm). Limb follow: ${Object.entries(s.limbFollow).map(([k, v]) => `${k} ${f1(v * 100)}%`).join(', ')}. ` +
      `Swap-judgeable frames arm ${pct(s.swaps.armJudged)}, leg ${pct(s.swaps.legJudged)}; swapped frames arm ${s.swaps.armFrames}, leg ${s.swaps.legFrames}; input-side swap events ${s.swaps.inputArmEvents}/${s.swaps.inputLegEvents}. ` +
      `Authored-move frames ${pct(s.authored.share)} (rig err there ${f1(s.authored.jointError)}°, arm swap-like events ${s.authored.armSwapEvents}); one-arm cast hand correct ${s.castHand.correct}/${s.castHand.judged}. ` +
      `Limbs (seen frames dropped to idle · err followed / dropped): ${Object.entries(s.limbs).map(([n, v]) => `${n} ${pct(v.droppedShare)} · ${f1(v.errFollowed)}°/${f1(v.errDropped)}°`).join('; ')}. ` +
      `By facing (share · joint err · input err · swapped arm/leg frames): ${Object.entries(s.byFacing).map(([f, v]) => `${f} ${pct(v.share)} · ${f1(v.jointError)}° · ${f1(v.inputError)}° · ${v.armSwapFrames}/${v.legSwapFrames}`).join('; ')}. ` +
      `Ankle jitter ${f1(s.jitter.ankleMm)} mm (performer ${f1(s.jitter.refAnkleMm)}). Elements shown: ${JSON.stringify(s.form.elements)}. Pose casts: ${JSON.stringify(s.form.bends)}.`);
  }
  if (verdict.failed.length) {
    L.push('', '## Failed checks');
    for (const c of verdict.failed) L.push(`- ${c.clip}: ${c.name} = ${typeof c.value === 'number' ? c.value.toFixed(3) : c.value} (limit ${c.limit})`);
  }
  L.push('', `Artifacts: ${out} (frames.csv, summary.json, side-by-side/, raw-recording.json).`);
  return L.join('\n');
}
