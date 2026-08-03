/**
 * The ghost: him, performing the current form in motion.
 *
 * Points are tutorial space (lesson.js): 33 × [x, y, z], hips at the origin, torso length 1,
 * x = player's left, y down. A Track is { duration, keys: [{ at, points }] } played on a loop
 * (or held at the end) at a tempo multiplier. Authored forms become tracks with his scanned
 * proportions; a recorded rep is already his body and replays as recorded.
 */
const BONES = [[11, 13, 'upperArm'], [13, 15, 'forearm'], [12, 14, 'upperArm'], [14, 16, 'forearm'],
  [23, 25, 'thigh'], [25, 27, 'shin'], [24, 26, 'thigh'], [26, 28, 'shin']];
export const TEMPOS = [0.5, 0.75, 1, 1.25, 1.5];
export const REP_KEY = 'bending.ghost.reps.v1';
const HOLD = 600, RETURN = 1800; // HOLD: the pause on each key pose (at 1×)

const sub = (a, b) => a.map((v, i) => v - b[i]);
const unit = (a) => { const n = Math.hypot(...a) || 1; return a.map((v) => v / n); };

/** His body in torso lengths, from a BodyProfile; null keeps the authored proportions. */
export function bodyRatios(profile) {
  if (!profile) return null;
  const t = profile.torso;
  return { shoulder: profile.shoulderWidth / t, hip: profile.hipWidth / t,
    ...Object.fromEntries(Object.entries(profile.segments).map(([k, v]) => [k, v / t])) };
}

/** One authored keyframe re-built on his skeleton: same bone directions, his bone lengths. */
export function scaleKeyframe(points, ratios) {
  if (!ratios) return points;
  const out = points.map((p) => [...p]);
  for (const [i, width] of [[11, ratios.shoulder], [12, ratios.shoulder], [23, ratios.hip], [24, ratios.hip]]) {
    out[i][0] = Math.sign(points[i][0]) * width / 2;
  }
  for (const [a, b, name] of BONES) {
    const dir = unit(sub(points[b], points[a]));
    out[b] = out[a].map((v, k) => v + dir[k] * ratios[name]);
  }
  return out;
}

/** A form's steps as a looping track: hold each beat, ease to the next, ease home at the end. */
export function formTrack(steps, ratios) {
  const poses = steps.map((s) => scaleKeyframe(s.points, ratios));
  const keys = steps.flatMap((s, i) => [{ at: s.at, points: poses[i] }, { at: s.at + HOLD, points: poses[i] }]);
  const end = steps.at(-1).at + RETURN;
  keys.push({ at: end, points: poses[0] });
  return { duration: end, keys };
}

const ease = (t) => t * t * (3 - 2 * t);
const tween = (a, b, t) => a.map((p, i) => p.map((x, k) => x + (b[i][k] - x) * t));

/** Ghost pose at wall time `ms` since it started. */
export function ghostPose(track, ms, { tempo = 1, loop = true } = {}) {
  const raw = ms * tempo;
  const time = loop ? raw % track.duration : Math.min(raw, track.duration);
  const keys = track.keys;
  if (time <= keys[0].at) return keys[0].points;
  for (let i = 1; i < keys.length; i++) {
    if (time < keys[i].at) {
      const a = keys[i - 1], b = keys[i];
      return tween(a.points, b.points, ease((time - a.at) / Math.max(1, b.at - a.at)));
    }
  }
  return keys.at(-1).points;
}

/** Player-space world sample → tutorial space (hips at origin, torso 1), or null if the torso is missing. */
export function normalizePose(world) {
  if (![11, 12, 23, 24].every((i) => world?.[i]?.slice(0, 3).every(Number.isFinite))) return null;
  const hip = [0, 1, 2].map((k) => (world[23][k] + world[24][k]) / 2);
  const shoulder = [0, 1, 2].map((k) => (world[11][k] + world[12][k]) / 2);
  const torso = Math.hypot(...sub(shoulder, hip));
  if (!(torso > 0.05)) return null;
  return world.map((p) => [0, 1, 2].map((k) => +(((p[k] ?? 0) - hip[k]) / torso).toFixed(3)));
}

/** A finished recording: frames [{ at, points }] with `at` from 0, and its mean match score. */
export function makeRep(formId, frames, score) {
  const start = frames[0].at;
  const keys = frames.map(({ at, points }) => ({ at: Math.round(at - start), points }));
  return { v: 1, formId, score: Math.round(score), duration: Math.max(1, keys.at(-1).at), keys };
}

const finitePoint = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
/** Validate a stored rep; malformed reads as null so the authored form plays instead. */
export function parseRep(value) {
  const r = value;
  const ok = r?.v === 1 && typeof r.formId === 'string' && Number.isFinite(r.score) && r.duration > 0 &&
    Array.isArray(r.keys) && r.keys.length >= 2 &&
    r.keys.every((k, i) => Number.isFinite(k.at) && (i === 0 || k.at >= r.keys[i - 1].at) &&
      Array.isArray(k.points) && k.points.length === 33 && k.points.every(finitePoint));
  return ok ? r : null;
}

export function loadReps(storage) {
  try {
    const all = JSON.parse(storage.getItem(REP_KEY) ?? '{}');
    return new Map(Object.entries(all).map(([id, rep]) => [id, parseRep(rep)]).filter(([, rep]) => rep));
  } catch { return new Map(); }
}

/** Keep his best rep per form: a new rep replaces the stored one only if it scored at least as well. */
export function keepBest(storage, reps, rep) {
  const old = reps.get(rep.formId);
  if (old && old.score > rep.score) return false;
  reps.set(rep.formId, rep);
  try { storage.setItem(REP_KEY, JSON.stringify(Object.fromEntries(reps))); } catch { /* session-only */ }
  return true;
}
