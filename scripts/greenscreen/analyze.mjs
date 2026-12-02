// Pure metrics for the green-screen integration test: the in-game character's pose against the
// performer's pose, frame by frame. Every angle is a dot-product angle between two body segments,
// so it doesn't depend on either skeleton's coordinate frame, facing or handedness convention.
//
// A skeleton is { L: { shoulder, elbow, wrist, hip, knee, ankle }, R: {...} } of {x,y,z} points,
// sides being the body's OWN left/right (the performer's anatomical left; the rig's Left* bones).

const DEG = 180 / Math.PI;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const len = (v) => Math.hypot(v.x, v.y, v.z);
export function angle(u, v) {
  const n = len(u) * len(v);
  if (!(n > 1e-9)) return NaN;
  return Math.acos(Math.min(1, Math.max(-1, (u.x * v.x + u.y * v.y + u.z * v.z) / n))) * DEG;
}

/** The joint angles compared per side, in degrees. */
export const ANGLES = ['armDown', 'armOut', 'elbow', 'legDown', 'legOut', 'knee'];
export const ARM = ['armDown', 'armOut', 'elbow'];
export const LEG = ['legDown', 'legOut', 'knee'];
/** Which joints each angle needs to be visible (keys of a side). */
export const NEEDS = {
  armDown: ['shoulder', 'elbow', 'hip'], armOut: ['shoulder', 'elbow'], elbow: ['shoulder', 'elbow', 'wrist'],
  legDown: ['hip', 'knee', 'shoulder'], legOut: ['hip', 'knee'], knee: ['hip', 'knee', 'ankle']
};

/**
 * armDown: upper arm against the torso's down line (0 = arm hanging, 90 = raised to horizontal, 180 = overhead).
 * armOut: upper arm against the outward shoulder line (0 = straight out to the side, 90 = forward/down, 180 = across the chest).
 * elbow / knee: flexion (0 = straight). legDown / legOut: the thigh, as for the arm.
 */
export function jointAngles(s) {
  const down = sub(mid(s.L.hip, s.R.hip), mid(s.L.shoulder, s.R.shoulder));
  const out = {};
  for (const [side, other] of [['L', 'R'], ['R', 'L']]) {
    const j = s[side], o = s[other];
    const upper = sub(j.elbow, j.shoulder), fore = sub(j.wrist, j.elbow);
    const thigh = sub(j.knee, j.hip), shin = sub(j.ankle, j.knee);
    out[side] = {
      armDown: angle(upper, down), armOut: angle(upper, sub(j.shoulder, o.shoulder)), elbow: angle(upper, fore),
      legDown: angle(thigh, down), legOut: angle(thigh, sub(j.hip, o.hip)), knee: angle(thigh, shin)
    };
  }
  return out;
}

/** MediaPipe Pose landmark indices for each side (the person's own sides). */
export const MP = { L: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 }, R: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 } };
/** The rig's bones at those joints (Mixamo: LeftArm is the shoulder joint, LeftFoot the ankle). */
export const RIG = { L: { shoulder: 'LeftArm', elbow: 'LeftForeArm', wrist: 'LeftHand', hip: 'LeftUpLeg', knee: 'LeftLeg', ankle: 'LeftFoot' },
  R: { shoulder: 'RightArm', elbow: 'RightForeArm', wrist: 'RightHand', hip: 'RightUpLeg', knee: 'RightLeg', ankle: 'RightFoot' } };

/** Skeleton from MediaPipe landmarks (array of 33 {x,y,z}). */
export function fromLandmarks(world) {
  const pick = (side) => Object.fromEntries(Object.entries(MP[side]).map(([k, i]) => [k, world[i]]));
  return { L: pick('L'), R: pick('R') };
}

/** Skeleton from rig bone positions ({ LeftArm: [x,y,z], ... }). */
export function fromBones(bones) {
  const p = (name) => bones[name] && { x: bones[name][0], y: bones[name][1], z: bones[name][2] };
  const pick = (side) => Object.fromEntries(Object.entries(RIG[side]).map(([k, n]) => [k, p(n)]));
  return { L: pick('L'), R: pick('R') };
}

/** Per angle, whether the performer's joints are visible enough to judge it. */
export function visibleAngles(vis, min = 0.5) {
  const out = {};
  for (const side of ['L', 'R']) {
    out[side] = Object.fromEntries(ANGLES.map((a) => [a, NEEDS[a].every((k) => (vis[MP[side][k]] ?? 0) >= min)]));
  }
  return out;
}

/**
 * Left/right check on one frame. `direct` pairs the rig's left with his left; `crossed` pairs it
 * with his right. Only frames where his two sides clearly differ can show a swap.
 * Returns { judged, swapped, direct, crossed } for the given angle set (ARM or LEG).
 */
export function swapCheck(rig, ref, seen, keys, { asym = 30, margin = 20 } = {}) {
  const usable = keys.filter((k) => seen.L[k] && seen.R[k] && [rig.L[k], rig.R[k], ref.L[k], ref.R[k]].every(Number.isFinite));
  if (!usable.length) return { judged: false, swapped: false };
  const asymmetry = Math.max(...usable.map((k) => Math.abs(ref.L[k] - ref.R[k])));
  let direct = 0, crossed = 0;
  for (const k of usable) {
    direct += Math.abs(rig.L[k] - ref.L[k]) + Math.abs(rig.R[k] - ref.R[k]);
    crossed += Math.abs(rig.L[k] - ref.R[k]) + Math.abs(rig.R[k] - ref.L[k]);
  }
  direct /= usable.length; crossed /= usable.length;
  const judged = asymmetry >= asym;
  return { judged, swapped: judged && crossed + margin < direct, direct, crossed, asymmetry };
}

/** Runs of at least `min` consecutive true values: a sustained swap, not a one-frame blip. */
export function events(flags, min = 3) {
  const out = [];
  let start = -1;
  flags.forEach((f, i) => {
    if (f && start < 0) start = i;
    if ((!f || i === flags.length - 1) && start >= 0) {
      const end = f ? i : i - 1;
      if (end - start + 1 >= min) out.push({ start, end, length: end - start + 1 });
      start = -1;
    }
  });
  return out;
}

/** Mean absolute second difference of a series (NaN entries break the chain). */
export function jitter(series) {
  let sum = 0, n = 0;
  for (let i = 2; i < series.length; i++) {
    const [a, b, c] = [series[i - 2], series[i - 1], series[i]];
    if ([a, b, c].every(Number.isFinite)) { sum += Math.abs(c - 2 * b + a); n++; }
  }
  return n ? sum / n : NaN;
}

/** Same, for a series of 3D points; result in the points' units. */
export function jitter3(points) {
  let sum = 0, n = 0;
  for (let i = 2; i < points.length; i++) {
    const [a, b, c] = [points[i - 2], points[i - 1], points[i]];
    if (a && b && c) { sum += Math.hypot(c.x - 2 * b.x + a.x, c.y - 2 * b.y + a.y, c.z - 2 * b.z + a.z); n++; }
  }
  return n ? sum / n : NaN;
}

/**
 * Form segments: split rows (each { t, element, scores, body }) into `seconds`-long windows of video time.
 * A window counts when the body was tracked in at least `minShare` of its rows. Its shown element is
 * the most frequent `element`; its top element is the one with the highest mean score. `label` is one
 * element or a list of accepted ones (a mixed style, e.g. Shaolin strikes from deep stances).
 */
export function formSegments(rows, label, { seconds = 2, minShare = 0.5 } = {}) {
  const buckets = new Map();
  for (const r of rows) {
    const k = Math.floor(r.t / seconds);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(r);
  }
  const ok = new Set([label].flat());
  const segments = [];
  for (const [k, list] of [...buckets].sort((a, b) => a[0] - b[0])) {
    const body = list.filter((r) => r.body);
    if (body.length < Math.max(3, list.length * minShare)) continue;
    const counts = {}, scores = {};
    for (const r of body) {
      counts[r.element] = (counts[r.element] ?? 0) + 1;
      for (const [e, v] of Object.entries(r.scores ?? {})) scores[e] = (scores[e] ?? 0) + v / body.length;
    }
    const shown = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    const top = Object.entries(scores).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    segments.push({ start: k * seconds, shown, top, scores, matchShown: ok.has(shown), matchTop: ok.has(top) });
  }
  return segments;
}

export const mean = (xs) => { const v = xs.filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; };
export const percentile = (xs, q) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.round(q * (v.length - 1)))] : NaN; };
