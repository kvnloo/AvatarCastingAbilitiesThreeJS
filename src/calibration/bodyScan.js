import { calibrate } from '../pose/fusion.js';

/**
 * Body scan: stand in frame → raise your LEFT hand → hold a T-pose. Pure; BodyScanView drives it.
 *
 * Input samples are PoseSource avatar-space samples ({ at, image, world }, landmarks as
 * { x, y, z, visibility }). Avatar 15 is the player's RIGHT wrist and 16 their LEFT
 * (toAvatarSpace), so raising the left hand must lift 16; if 15 rises instead MediaPipe has the
 * sides reversed and the profile locks `swap` so PoseSource swaps them back.
 *
 * BodyProfile = {
 *   v: 1, at: ISO time, facing: 'camera' | 'away', swap: boolean,
 *   torso, shoulderWidth, hipWidth,                  metres (MediaPipe world)
 *   segments: { upperArm, forearm, thigh, shin },    metres, left/right averaged
 *   floor, center, height                            image fractions (feet y, hips x, nose→ankle)
 *   s25?                                             two-camera calibration (pose/fusion.js), when the S25 saw the hold
 * }
 * A sample may carry `secondary`, the S25's sample from the same moment; the T-pose hold
 * calibrates the S25 against the S22 from those pairs.
 */
export const PROFILE_KEY = 'bending.body.profile.v1';
export const DISTANCE = { min: 0.5, max: 0.9 };
export const HOLD_MS = { frame: 800, left: 500, hold: 1500 };
export const SCAN_STEPS = ['frame', 'left', 'hold', 'done'];

const SEGMENTS = { upperArm: [[11, 13], [12, 14]], forearm: [[13, 15], [14, 16]], thigh: [[23, 25], [24, 26]], shin: [[25, 27], [26, 28]] };
const NEEDED = { head: [0], hands: [15, 16], body: [11, 12, 23, 24], feet: [27, 28] };
const seen = (p) => !!p && p.visibility >= 0.55 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Is the whole body in frame at a usable distance? Returns the one cue that fixes it. */
export function framing(image) {
  if (image?.length !== 33) return { ok: false, cue: 'Step into the camera view' };
  const missing = Object.keys(NEEDED).filter((part) => !NEEDED[part].every((i) => seen(image[i])));
  if (missing.includes('body')) return { ok: false, cue: 'Step into the camera view' };
  if (missing.includes('feet') || missing.includes('head')) return { ok: false, cue: `Step back until your ${missing.includes('feet') ? 'feet' : 'head'} are in view` };
  if (missing.includes('hands')) return { ok: false, cue: 'Keep both hands in view' };
  const height = Math.max(image[27].y, image[28].y) - image[0].y;
  if (height < DISTANCE.min) return { ok: false, cue: 'Come a step closer', height };
  if (height > DISTANCE.max) return { ok: false, cue: 'Step back a little', height };
  return { ok: true, cue: 'Hold still', height };
}

/** Both eyes visible means he faces the camera (the nose is estimated even from behind). */
export const facingOf = (image) => [2, 5].every((i) => image[i]?.visibility >= 0.5) ? 'camera' : 'away';

/** Which avatar wrist is clearly above the head: 16 (left as labelled), 15, or null. */
export function raisedWrist(image) {
  const up = [15, 16].filter((i) => seen(image[i]) && image[i].y < image[0].y - 0.03);
  return up.length === 1 ? up[0] : null;
}

const angle = (a, b, c) => {
  const u = [a.x - b.x, a.y - b.y, a.z - b.z], v = [c.x - b.x, c.y - b.y, c.z - b.z];
  const d = Math.hypot(...u) * Math.hypot(...v);
  return d > 1e-9 ? Math.acos(Math.max(-1, Math.min(1, u.reduce((s, x, i) => s + x * v[i], 0) / d))) * 180 / Math.PI : 0;
};

/** Both arms straight and level with the shoulders (a T; arms within ~25° of level). */
export function isTPose(world) {
  return [[11, 13, 15], [12, 14, 16]].every(([s, e, w]) => {
    const dx = Math.hypot(world[w].x - world[s].x, world[w].z - world[s].z);
    return angle(world[s], world[e], world[w]) > 145 && Math.abs(world[w].y - world[s].y) < 0.47 * dx;
  });
}

/** Median measurements over the held T-pose samples. */
export function measure(samples) {
  const per = (fn) => median(samples.map(fn));
  const segments = Object.fromEntries(Object.entries(SEGMENTS).map(([name, pairs]) =>
    [name, per(({ world: w }) => pairs.reduce((sum, [a, b]) => sum + dist(w[a], w[b]), 0) / pairs.length)]));
  return {
    segments,
    shoulderWidth: per(({ world: w }) => dist(w[11], w[12])),
    hipWidth: per(({ world: w }) => dist(w[23], w[24])),
    torso: per(({ world: w }) => dist(mid(w[11], w[12]), mid(w[23], w[24]))),
    floor: per(({ image: i }) => Math.max(...[27, 28, 29, 30, 31, 32].filter((k) => seen(i[k])).map((k) => i[k].y))),
    center: per(({ image: i }) => (i[23].x + i[24].x) / 2),
    height: per(({ image: i }) => Math.max(i[27].y, i[28].y) - i[0].y)
  };
}

export const freshScan = () => ({ step: 'frame', since: null, cue: 'Step into the camera view', progress: 0, facing: null, swap: null, samples: [], profile: null });

const CUES = { left: 'Raise your LEFT hand above your head', hold: 'Arms straight out in a T · hold' };

/** One scan tick. `sample` is the newest avatar-space pose sample or null; returns the next state. */
export function advanceScan(scan, sample, now) {
  if (scan.step === 'done') return scan;
  const frame = framing(sample?.image);
  if (!frame.ok) return { ...scan, since: null, progress: 0, samples: [], cue: frame.cue };
  const hold = (passed, cue) => {
    if (!passed) return { ...scan, since: null, progress: 0, samples: [], cue: CUES[scan.step] ?? cue };
    const since = scan.since ?? now;
    return { ...scan, since, progress: Math.min(1, (now - since) / HOLD_MS[scan.step]), cue };
  };
  if (scan.step === 'frame') {
    const next = hold(true, 'Hold still · checking your frame');
    return next.progress < 1 ? next : { ...next, step: 'left', since: null, progress: 0, cue: CUES.left };
  }
  if (scan.step === 'left') {
    const wrist = raisedWrist(sample.image);
    const next = hold(wrist !== null, 'Keep it up');
    if (next.progress < 1) return next;
    return { ...next, step: 'hold', since: null, progress: 0, cue: CUES.hold, facing: facingOf(sample.image), swap: wrist === 15 };
  }
  const next = hold(isTPose(sample.world), 'Hold the T');
  if (!next.since) return next;
  const samples = [...scan.samples, sample];
  if (next.progress < 1) return { ...next, samples };
  const pairs = samples.filter((s) => s.secondary).map(({ secondary, ...primary }) => ({ primary, secondary }));
  const s25 = pairs.length ? calibrate(pairs, { primarySwap: scan.swap }) : null;
  const profile = { v: 1, at: new Date().toISOString(), facing: scan.facing, swap: scan.swap, ...measure(samples), ...(s25 && { s25 }) };
  return { ...next, samples: [], step: 'done', cue: 'Scan saved', profile, s25Missed: pairs.length > 0 && !s25 };
}

const positive = (n) => Number.isFinite(n) && n > 0;
const calibrated = (c) => c?.v === 1 && c.rotation?.length === 9 && c.rotation.every(Number.isFinite) && typeof c.swap === 'boolean' && Number.isFinite(c.rms);
const fraction = (n) => Number.isFinite(n) && n >= 0 && n <= 1.5;

/** Validate a stored profile; anything malformed reads as "no profile". */
export function parseProfile(value) {
  const p = value;
  const ok = p?.v === 1 && ['camera', 'away'].includes(p.facing) && typeof p.swap === 'boolean' &&
    [p.torso, p.shoulderWidth, p.hipWidth].every(positive) && Object.keys(SEGMENTS).every((k) => positive(p.segments?.[k])) &&
    [p.floor, p.center, p.height].every(fraction);
  if (!ok) return null;
  // A bad two-camera calibration costs only the S25, never his proportions.
  return p.s25 === undefined || calibrated(p.s25) ? p : { ...p, s25: undefined };
}

export function loadProfile(storage) {
  try { return parseProfile(JSON.parse(storage.getItem(PROFILE_KEY))); } catch { return null; }
}

export function saveProfile(storage, profile) {
  try { storage.setItem(PROFILE_KEY, JSON.stringify(profile)); return true; } catch { return false; }
}

const RIG_BONES = [[11, 13, 'upperArm'], [13, 15, 'forearm'], [12, 14, 'upperArm'], [14, 16, 'forearm'],
  [23, 25, 'thigh'], [25, 27, 'shin'], [24, 26, 'thigh'], [26, 28, 'shin']];

/**
 * Rig targets from his proportions: MediaPipe's image-plane (x, y) per bone is trusted and its
 * weak depth is replaced by the depth his measured segment length implies. Only directions
 * leave here; the rig keeps its own bone lengths.
 */
export function fitToProfile(points, profile) {
  if (!profile) return points;
  const out = points.map((p) => ({ ...p }));
  for (const [a, b, name] of RIG_BONES) {
    const length = profile.segments[name];
    const dx = points[b].x - points[a].x, dy = points[b].y - points[a].y, dz = points[b].z - points[a].z;
    const flat = Math.hypot(dx, dy);
    const depth = flat < length ? Math.sign(dz || 1) * Math.sqrt(length * length - flat * flat) : 0;
    out[b] = { ...out[b], x: out[a].x + dx, y: out[a].y + dy, z: out[a].z + depth };
  }
  return out;
}

/** Back on his mark? A cue from the scanned centre and floor, or '' when he is on it. */
export function markCue(image, profile) {
  if (!profile || !image?.[23] || !image?.[24]) return '';
  const center = (image[23].x + image[24].x) / 2;
  const feet = Math.max(image[27]?.y ?? 0, image[28]?.y ?? 0);
  if (feet > profile.floor + 0.08 || feet > 1) return 'Step back to your scan mark';
  if (Math.abs(center - profile.center) > 0.15) return 'Move back to the centre of your scan mark';
  return '';
}
