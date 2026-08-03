// Synthetic pose clips of each element's form, in PoseSource sample shape (avatar space,
// world metres, hip-centred, y down). Used by the classifier tests and by the labelled
// in-game replay when nobody is performing in front of the camera.

const STAND = {
  11: [0.18, -0.5, 0], 12: [-0.18, -0.5, 0], 13: [0.22, -0.29, 0], 14: [-0.22, -0.29, 0],
  15: [0.2, -0.1, -0.05], 16: [-0.2, -0.1, -0.05], 23: [0.13, 0, 0], 24: [-0.13, 0, 0],
  25: [0.13, 0.43, 0], 26: [-0.13, 0.43, 0], 27: [0.13, 0.86, 0], 28: [-0.13, 0.86, 0]
};
const HORSE = { 25: [0.3, 0.3, -0.1], 26: [-0.3, 0.3, -0.1], 27: [0.32, 0.62, 0], 28: [-0.32, 0.62, 0] };
const HALF = { 25: [0.22, 0.37, -0.05], 26: [-0.22, 0.37, -0.05], 27: [0.22, 0.75, 0], 28: [-0.22, 0.75, 0] };

/** Deterministic jitter, like MediaPipe's frame-to-frame wobble (~5 mm). */
function noise(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.01;
}

/** Build one sample from joint overrides; hands get pinky/index/thumb points `spread` apart. */
export function poseSample(at, joints = {}, { spread = 0.015, jitter = null } = {}) {
  const points = { ...STAND, ...joints };
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: -0.7, z: 0, visibility: 1 }));
  for (const [i, [x, y, z]] of Object.entries(points)) Object.assign(world[i], { x, y, z });
  for (const [wrist, pinky, index, thumb, side] of [[15, 17, 19, 21, 1], [16, 18, 20, 22, -1]]) {
    const w = world[wrist];
    Object.assign(world[pinky], { x: w.x + side * spread, y: w.y + 0.07, z: w.z });
    Object.assign(world[index], { x: w.x - side * spread, y: w.y + 0.07, z: w.z });
    Object.assign(world[thumb], { x: w.x - side * 0.04, y: w.y + 0.03, z: w.z });
  }
  if (jitter) for (const p of world) { p.x += jitter(); p.y += jitter(); p.z += jitter(); }
  const image = world.map(({ x, y, z }) => ({ x: 0.5 + x / 2, y: 0.5 + y / 2, z, visibility: 1 }));
  return { at, world, image };
}

const circle = (cx, cy, cz, r, phase) => [cx + r * Math.cos(phase), cy + r * Math.sin(phase), cz - 0.15 * Math.sin(phase)];
const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);

/** Per-element motion: t in seconds -> joint overrides (+ hand spread). */
export const FORM_MOTIONS = {
  // Tai chi: both palms trace slow, soft circles in front; feet still, upright.
  water: (t) => ({ joints: {
    15: circle(0.15, -0.25, -0.3, 0.18, t * Math.PI),
    16: circle(-0.15, -0.25, -0.3, 0.18, t * Math.PI + Math.PI)
  } }),
  // Hung gar: deep, wide horse; palms press out and stop dead, then hold.
  earth: (t) => {
    const k = t % 1.4;
    const push = k < 0.2 ? k / 0.2 : k < 0.9 ? 1 : Math.max(0, 1 - (k - 0.9) / 0.5);
    return { joints: { ...HORSE,
      15: lerp([0.18, -0.2, -0.05], [0.18, -0.3, -0.5], push),
      16: lerp([-0.18, -0.2, -0.05], [-0.18, -0.3, -0.5], push) } };
  },
  // Long fist: alternating straight punches, out in 0.1 s, hold, back.
  fire: (t) => {
    const k = t % 1.2, right = k >= 0.6, p = k % 0.6;
    const out = p < 0.1 ? p / 0.1 : p < 0.3 ? 1 : Math.max(0, 1 - (p - 0.3) / 0.2);
    const chamber = (s) => [0.2 * s, -0.2, -0.05], strike = (s) => [0.15 * s, -0.45, -0.55];
    return { joints: {
      15: lerp(chamber(1), strike(1), right ? 0 : out),
      16: lerp(chamber(-1), strike(-1), right ? out : 0)
    } };
  },
  // Bagua: palms circle faster while the feet walk the circle; palms open.
  wind: (t) => {
    const step = (phase) => 0.2 * Math.sin(t * Math.PI * 1.5 + phase);
    return { spread: 0.04, joints: {
      15: circle(0.2, -0.35, -0.3, 0.25, t * Math.PI * 1.4),
      16: circle(-0.2, -0.35, -0.3, 0.25, t * Math.PI * 1.4 + Math.PI),
      27: [0.13 + step(0) * 0.5, 0.86, step(0)], 28: [-0.13 - step(Math.PI) * 0.5, 0.86, step(Math.PI)]
    } };
  },
  // Ambiguous: half-deep stance, held, with tracking jitter only.
  heldHalf: () => ({ joints: { ...HALF } }),
  // Ambiguous: small, slow circles while shifting weight — between water and air.
  between: (t) => ({ spread: 0.03, joints: {
    15: circle(0.15, -0.25, -0.3, 0.09, t * Math.PI * 0.8),
    16: circle(-0.15, -0.25, -0.3, 0.09, t * Math.PI * 0.8 + Math.PI),
    27: [0.13, 0.86, 0.08 * Math.sin(t * 2)], 28: [-0.13, 0.86, -0.08 * Math.sin(t * 2)]
  } }),
  still: () => ({ joints: {} })
};

/** A clip: `seconds` of `form` sampled at `fps`, starting at `start` ms. */
export function formClip(form, { seconds = 3, fps = 30, start = 0, seed = 7 } = {}) {
  const jitter = noise(seed);
  return Array.from({ length: Math.round(seconds * fps) }, (_, i) => {
    const t = start / 1000 + i / fps;
    const { joints, spread } = FORM_MOTIONS[form](t);
    return poseSample(t * 1000, joints, { spread, jitter });
  });
}
