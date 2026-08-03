export const MASTERY_REPS = 3;
const rad = Math.PI / 180;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const plus = (a, b) => a.map((v, i) => v + b[i]);
const scale = (a, n) => a.map(v => v * n);
const norm = a => Math.hypot(...a);
const unit = a => scale(a, 1 / norm(a));
const mid = (a, b) => scale(plus(a, b), .5);
export function degrees(a, b) {
  const d = norm(a) * norm(b);
  if (!(d > 1e-8)) return NaN;
  return Math.acos(Math.min(1, Math.max(-1, a.reduce((sum, x, i) => sum + x * b[i], 0) / d))) / rad;
}
const jointAngle = (points, [a, b, c]) => degrees(sub(points[a], points[b]), sub(points[c], points[b]));

const arms = {
  low: [[.1, 1, 0], [.15, 1, -.15]], gather: [[.15, 1, -.06], [-.14, 0, -1]],
  send: [[.13, .85, -.85], [0, -.06, -1]], scoop: [[.24, 1, -.28], [-.23, -.38, -1]],
  rise: [[.45, .28, -.75], [-.23, -1, -.35]], high: [[.82, -.68, -.36], [-.12, -1, -.12]],
  side: [[1, .15, -.18], [1, -.12, -.28]], down: [[.26, .88, -.55], [.05, .83, -.65]],
  cross: [[.42, .64, -.56], [-1, -.46, -.57]]
};
// Stance geometry in torso lengths, in the camera coordinate convention (y down, z toward camera negative).
const stances = {
  center: [.43, .08, 0, 0, 0], wide: [.64, .12, 0, 0, 0],
  root: [.63, .13, 0, 0, 0], sink: [.66, .34, 0, 0, 0],
  left: [.53, .22, .17, -.38, .10], right: [.53, .22, -.17, .10, -.38],
  tap: [.62, .12, .22, -.12, -.04]
};
const stanceCues = {
  center: 'Feet under hips · Weight centered', wide: 'Feet comfortably wide · Weight centered',
  root: 'Heels down · Hips centered', sink: 'Heels down · Soften both knees',
  left: 'Small step left · Shift left', right: 'Small step right · Shift right',
  tap: 'Slide the right toes low · Weight on the left'
};
const bodyIds = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const angleTriples = [[11, 13, 15], [12, 14, 16], [23, 25, 27], [24, 26, 28]];
const segments = [[23, 11], [24, 12], [11, 13], [12, 14], [13, 15], [14, 16]];
/** Joint similarity (1 - error/45°) at or above this counts as matched: within 15°. */
export const MATCHED = 2 / 3;
export const JOINTS = {11:'Left shoulder',12:'Right shoulder',13:'Left elbow',14:'Right elbow',15:'Left wrist',16:'Right wrist',25:'Left knee',26:'Right knee',27:'Left foot',28:'Right foot'};

function bend(a, b, angle) {
  const u = unit(a), v = unit(b);
  const dot = u.reduce((sum, x, i) => sum + x * v[i], 0);
  const tangent = unit(sub(v, scale(u, dot)));
  const turn = (180 - angle) * rad;
  return plus(scale(u, Math.cos(turn)), scale(tangent, Math.sin(turn)));
}

function target(stance, left, right, hand, authoredAngles) {
  const [width, dip, shift, lz, rz] = stances[stance];
  const points = Array.from({length: 33}, () => [0, 0, 0]);
  const exact = idx => authoredAngles.find(a => a.model === 'pose' && a.indices[1] === idx)?.degrees;
  points[0] = [0, -1.48, -.11];
  for (let i = 0; i < 2; i++) {
    const sign = i ? -1 : 1;
    const [upper, fore] = arms[i ? right : left].map(d => [d[0] * sign, d[1], d[2]]);
    points[11 + i] = [.43 * sign, -1, 0];
    points[13 + i] = plus(points[11 + i], scale(unit(upper), .66));
    const elbow = exact(13 + i);
    points[15 + i] = plus(points[13 + i], scale(elbow ? bend(upper, fore, elbow) : unit(fore), .57));
    const hip = points[23 + i] = [.31 * sign, 0, 0];
    const thigh = [(width - .31) * sign - shift / 2, .94 - dip / 2, (i ? rz : lz) / 2 - dip * .65];
    points[25 + i] = plus(hip, thigh);
    const shin = [-shift / 2, .94 - dip / 2, (i ? rz : lz) / 2 + dip * .65];
    const knee = exact(25 + i);
    points[27 + i] = plus(points[25 + i], knee ? scale(bend(thigh, shin, knee), norm(shin)) : shin);
  }
  const fingerAngle = hand === 'soft' ? 138 : 170;
  const angle = (points, indices) => ({ indices, degrees: jointAngle(points, indices) });
  const angles = angleTriples.map(indices => ({ model: 'pose', ...angle(points, indices) }));
  for (const model of ['leftHand', 'rightHand']) {
    angles.push(authoredAngles.find(a => a.model === model) ?? { model, indices:[5,6,7], degrees:fingerAngle });
  }
  return { points, angles };
}

export function makeLessons(moves, forms) {
  return new Map(moves.map(move => {
    const form = forms[move.id];
    if (!form) return [move.id, { ...move, steps: [] }];
    const cues = typeof form.at(-1) === 'string' ? form.at(-1).split(' | ') : [];
    const beats = typeof form.at(-1) === 'string' ? form.slice(0, -1) : form;
    const steps = beats.map(([stance, left, right, hand, cue], i) => {
      const original = move.keyPoses?.[i];
      return { ...target(stance, left, right, hand, original?.angles ?? []),
        at: original?.timeMs ?? i * 1500,
        label: original?.label ?? ['Set up', 'Shape', 'Follow through'][i],
        cue: cue ?? cues[i], stance: stanceCues[stance], hand: hand === 'soft' ? 'Softly curved fingers' : 'Open, relaxed fingers',
        breath: i === 1 ? 'Exhale gently' : 'Breathe normally' };
    });
    return [move.id, { ...move, choreography: 'editorial', steps }];
  }));
}

const lerp = (a, b, t) => a + (b - a) * t;
export function lessonRules(precision, assisted) {
  const t = Math.min(100, Math.max(0, precision)) / 100;
  return {
    angle: lerp(37, 9, t) + (assisted ? 14 : 0),
    stance: lerp(.65, .18, t) + (assisted ? .22 : 0),
    timing: assisted ? Infinity : lerp(1450, 290, t),
    dwell: assisted ? 110 : lerp(150, 300, t),
    quorum: assisted ? .74 : 1
  };
}

export function scorePose(sample, step, rules) {
  const points = sample?.world;
  const tracked = points && bodyIds.every(i => points[i]?.slice(0, 3).every(Number.isFinite) && points[i][3] >= .55);
  if (!tracked) return { tracked: false, pass: false, joints: {} };
  const body = points.map(p => p.slice(0, 3));
  const hips = mid(body[23], body[24]);
  const torso = norm(sub(mid(body[11], body[12]), hips));
  if (torso < .05) return { tracked: false, pass: false, joints: {} };
  const joints = {};
  const add = (idx, error, limit) => {
    const ratio = Number.isFinite(error) ? error / limit : Infinity;
    joints[idx] = Math.max(joints[idx] ?? 0, ratio);
  };
  for (const { model, indices, degrees: wanted } of step.angles) {
    const source = model === 'pose' ? body : sample[model];
    const idx = model === 'pose' ? indices[1] : model === 'leftHand' ? 15 : 16;
    add(idx, source ? Math.abs(jointAngle(source, indices) - wanted) : Infinity, rules.angle);
  }
  for (const [a, b] of segments) add(b, degrees(sub(body[b], body[a]), sub(step.points[b], step.points[a])), rules.angle);
  for (const i of [27, 28]) {
    add(i, norm(sub(scale(sub(body[i], hips), 1 / torso), step.points[i])), rules.stance);
  }
  const ratios = Object.values(joints);
  const quality = ratios.filter(r => r <= 1).length / ratios.length;
  const core = [13, 14, 15, 16].every(i => joints[i] <= (rules.quorum < 1 ? 1.65 : 1));
  return { tracked: true, joints, quality, pass: quality >= rules.quorum && core };
}

export const freshRep = () => ({ phase: 'matching', step: 0, heldSince: null, anchor: null, focus: null, lastAt: -Infinity });
export function advanceRep(rep, { at, score, focus, focusRequired, steps, rules }) {
  if (rep.phase === 'complete' || at <= rep.lastAt) return rep;
  let state = { ...rep, lastAt: at };
  if (!score.tracked || at - rep.lastAt > 350) state.heldSince = null;
  if (state.step === 0 && focusRequired !== null && !(Number.isFinite(focus) && focus >= focusRequired)) {
    return { ...state, phase: 'focus', heldSince: null };
  }
  const end = state.anchor === null ? Infinity : state.anchor + steps[state.step].at + rules.timing;
  if (at > end) return { ...freshRep(), phase: 'retry', lastAt: at };
  state.phase = 'matching';
  if (!score.pass) return { ...state, heldSince: null };
  state.heldSince ??= at;
  const ready = state.anchor === null ? -Infinity : state.anchor + steps[state.step].at - rules.timing;
  if (at < ready || at - state.heldSince < rules.dwell) return state;
  if (state.step === 0) {
    state.anchor = at;
    state.focus = focusRequired === null ? null : focus;
  }
  state.heldSince = null;
  if (state.step < steps.length - 1) return { ...state, step: state.step + 1 };
  return { ...state, phase: 'complete', power: state.focus === null ? 1 : state.focus / 100 };
}

export function practiceSample(points, angles, at) {
  const hand = model => {
    const a = angles.find(value => value.model === model)?.degrees ?? 170;
    const theta = (180 - a) * rad;
    const hand = Array.from({length: 21}, () => [0,0,0]);
    hand[6] = [0, -1, 0];
    hand[7] = [Math.sin(theta), -1 - Math.cos(theta), 0];
    return hand;
  };
  return { at, world: points.map(p => [...p, 1]), leftHand: hand('leftHand'), rightHand: hand('rightHand') };
}

/* ---- Four-nations intro forms: authored joint angles -> ghost points and a 0-100 match score ---- */
const rest = { arm: .62, fore: .55, thigh: .85, shin: .82 };
const boneDir = ([elevation, azimuth], sign) => {
  const e = elevation * rad, a = azimuth * rad;
  return [sign * Math.sin(e) * Math.cos(a), Math.cos(e), -Math.sin(e) * Math.sin(a)];
};

/** Forward kinematics: hips at the origin, torso length 1, MediaPipe world axes (x = player's left, y down, -z toward camera). */
export function introPoints({ L, R }) {
  const points = Array.from({ length: 33 }, () => [0, 0, 0]);
  points[0] = [0, -1.48, -.11];
  [L, R].forEach((side, i) => {
    const sign = i ? -1 : 1;
    const chain = (root, a, b, c, d) => {
      points[a] = plus(root, scale(boneDir(side[c], sign), rest[c]));
      points[b] = plus(points[a], scale(boneDir(side[d], sign), rest[d]));
    };
    points[11 + i] = [.43 * sign, -1, 0];
    points[23 + i] = [.31 * sign, 0, 0];
    chain(points[11 + i], 13 + i, 15 + i, 'arm', 'fore');
    chain(points[23 + i], 25 + i, 27 + i, 'thigh', 'shin');
  });
  return points;
}

export function makeIntroLessons(forms) {
  return new Map(forms.map(form => [form.id, {
    id: form.id, element: form.element, name: { label: form.name }, appearances: [], intro: true, choreography: 'editorial',
    martialArtBasis: { elementContext: { style: form.basis } },
    steps: form.poses.map((pose, i) => {
      const points = introPoints(pose);
      const angles = angleTriples.map(indices => ({ model: 'pose', indices, degrees: jointAngle(points, indices) }));
      for (const model of ['leftHand', 'rightHand']) angles.push({ model, indices: [5, 6, 7], degrees: pose.hand === 'soft' ? 138 : 170 });
      return { points, angles, at: i * 1800, label: pose.label, cue: pose.cue, stance: pose.stance,
        hand: pose.hand === 'soft' ? 'Softly curved fingers' : 'Open, relaxed fingers', breath: i % 2 ? 'Exhale as you move' : 'Inhale as you set' };
    })
  }]));
}

const scoredBones = [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];
const legIds = [23, 24, 25, 26, 27, 28];
export const SCORE_TOLERANCE = 45; // degrees of error that drop a joint to zero

/**
 * Per-joint angle similarity, 0-100. Each bone direction and each elbow/knee angle scores
 * 1 - error/45deg (floored at 0); the score is their weighted mean. Legs count only when the
 * camera sees them confidently, so a waist-up frame still gets an honest arm score.
 */
export function matchScore(sample, step) {
  const points = sample?.world;
  if (!points || !step?.points) return null;
  const seen = i => points[i]?.slice(0, 3).every(Number.isFinite) && points[i][3] >= .55;
  const legs = legIds.every(seen);
  const body = points.map(p => p?.slice(0, 3));
  const joints = {};
  const add = (i, error) => { joints[i] = Math.min(joints[i] ?? 1, Math.max(0, 1 - error / SCORE_TOLERANCE)); };
  for (const [a, b] of scoredBones) {
    if (!seen(a) || !seen(b) || (a >= 23 && !legs)) continue;
    add(b, degrees(sub(body[b], body[a]), sub(step.points[b], step.points[a])));
  }
  for (const triple of angleTriples) {
    if (!triple.every(seen) || (triple[0] >= 23 && !legs)) continue;
    add(triple[1], Math.abs(jointAngle(body, triple) - jointAngle(step.points, triple)));
  }
  const ids = Object.keys(joints).map(Number);
  if (ids.length < 4) return null;
  // Arms carry the form and track reliably; single-camera legs count half as much.
  const weight = i => i < 23 ? 2 : 1;
  const total = ids.reduce((sum, i) => sum + weight(i), 0);
  return { score: Math.round(100 * ids.reduce((sum, i) => sum + weight(i) * joints[i], 0) / total), joints, legs };
}
