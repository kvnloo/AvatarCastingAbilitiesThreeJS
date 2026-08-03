import { LIMBS } from './presence.js';

/**
 * Two-camera body fusion. The S22 is the anchor view; the S25 is a second view that adds
 * depth and fills limbs the S22 can't see. The output is still one PoseSource sample, so the
 * rig treats it like any other: a suggestion it clamps to joint limits and blends by confidence.
 *
 *   Sample       PoseSource avatar-space sample { at, image[33], world[33], presence },
 *                landmarks { x, y, z, visibility }.
 *   Calibration  { v: 1, rotation: number[9], swap: boolean, rms: metres, frames: number }.
 *                `rotation` (row-major) turns the S25's avatar-world frame into the S22's;
 *                `swap` says MediaPipe labelled the S25's sides opposite to the S22's.
 *
 * MediaPipe world landmarks are metric and hip-centred, so the two views differ by a rotation
 * (hip-centre noise is removed per frame). Each view is weak along its own depth axis, so it
 * counts DEPTH_TRUST as much there: a side camera supplies most of the front camera's depth.
 */
export const DEPTH_TRUST = 0.25;
export const FADE_MS = 300;
export const MAX_SKEW_MS = 150;
export const CALIBRATION = { minFrames: 8, maxRms: 0.15, minVisibility: 0.7 };

const KEY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const PAIRS = [[1,4],[2,5],[3,6],[7,8],[9,10],[11,12],[13,14],[15,16],[17,18],[19,20],[21,22],[23,24],[25,26],[27,28],[29,30],[31,32]];
const twin = Array.from({ length: 33 }, (_, i) => i);
for (const [a, b] of PAIRS) [twin[a], twin[b]] = [b, a];

/** The same body with left and right labels exchanged (PoseSource's `swap` lock, after the fact). */
export const mirrorSides = (points) => twin.map((t) => points[t]);

const vis = (p) => p?.visibility ?? 0;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const rotate = (r, p) => ({ ...p, x: r[0] * p.x + r[1] * p.y + r[2] * p.z, y: r[3] * p.x + r[4] * p.y + r[5] * p.z, z: r[6] * p.x + r[7] * p.y + r[8] * p.z });

/** Eigenvector of the largest eigenvalue of a symmetric 4×4 (cyclic Jacobi). */
function topEigenvector(matrix) {
  const m = matrix.map((row) => [...row]);
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += m[p][q] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      if (Math.abs(m[p][q]) < 1e-15) continue;
      const theta = (m[q][q] - m[p][p]) / (2 * m[p][q]);
      const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (const rows of [m, v]) for (let k = 0; k < 4; k++) {
        const a = rows[k][p], b = rows[k][q];
        rows[k][p] = c * a - s * b;
        rows[k][q] = s * a + c * b;
      }
      for (let k = 0; k < 4; k++) {
        const a = m[p][k], b = m[q][k];
        m[p][k] = c * a - s * b;
        m[q][k] = s * a + c * b;
      }
    }
  }
  const best = [0, 1, 2, 3].reduce((i, j) => (m[j][j] > m[i][i] ? j : i));
  return v.map((row) => row[best]);
}

/** Least-squares rotation taking each `from` point onto its `to` point (Horn's quaternion method). */
export function solveRotation(matches) {
  const s = { xx: 0, xy: 0, xz: 0, yx: 0, yy: 0, yz: 0, zx: 0, zy: 0, zz: 0 };
  for (const [a, b] of matches) for (const i of 'xyz') for (const j of 'xyz') s[i + j] += a[i] * b[j];
  const [w, x, y, z] = topEigenvector([
    [s.xx + s.yy + s.zz, s.yz - s.zy, s.zx - s.xz, s.xy - s.yx],
    [s.yz - s.zy, s.xx - s.yy - s.zz, s.xy + s.yx, s.zx + s.xz],
    [s.zx - s.xz, s.xy + s.yx, -s.xx + s.yy - s.zz, s.yz + s.zy],
    [s.xy - s.yx, s.zx + s.xz, s.yz + s.zy, -s.xx - s.yy + s.zz]
  ]);
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)
  ];
}

/**
 * Two-camera calibration from the body scan's T-pose hold: `pairs` are { primary, secondary }
 * samples taken at the same moment. `primarySwap` is the scan's left/right lock for the S22
 * (its samples were taken unlocked). Returns a Calibration, or null when the views don't agree.
 */
export function calibrate(pairs, { primarySwap = false } = {}) {
  const fits = [];
  for (const swap of [false, true]) {
    const matches = [];
    let frames = 0;
    for (const { primary, secondary } of pairs) {
      const p = primarySwap ? mirrorSides(primary.world) : primary.world;
      const q = swap ? mirrorSides(secondary.world) : secondary.world;
      const both = KEY.filter((i) => vis(p[i]) >= CALIBRATION.minVisibility && vis(q[i]) >= CALIBRATION.minVisibility);
      if (both.length < 6) continue;
      frames++;
      const centre = (points) => mid(mid(points[23], points[24]), mid(points[11], points[12]));
      const pc = centre(p), qc = centre(q);
      for (const i of both) {
        matches.push([{ x: q[i].x - qc.x, y: q[i].y - qc.y, z: q[i].z - qc.z }, { x: p[i].x - pc.x, y: p[i].y - pc.y, z: p[i].z - pc.z }]);
      }
    }
    if (frames < CALIBRATION.minFrames) continue;
    const rotation = solveRotation(matches);
    const rms = Math.sqrt(matches.reduce((sum, [a, b]) => {
      const r = rotate(rotation, a);
      return sum + (r.x - b.x) ** 2 + (r.y - b.y) ** 2 + (r.z - b.z) ** 2;
    }, 0) / matches.length);
    if (rms <= CALIBRATION.maxRms) fits.push({ v: 1, rotation, swap, rms, frames });
  }
  // A T-pose is mirror-symmetric and nearly flat, so swapped labels plus a half turn fit too.
  // Both phones film his front, so prefer the fit that keeps his forward axis forward (R[8] > 0).
  return fits.sort((a, b) => (b.rotation[8] > 0) - (a.rotation[8] > 0) || a.rms - b.rms)[0] ?? null;
}

/** A view's information about a point: full in its image plane, DEPTH_TRUST along its axis `a`. */
function information(a, weight) {
  const k = (1 - DEPTH_TRUST) * weight;
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? weight : 0) - k * a[i] * a[j]));
}

/** det of the 3×3 with these columns: c0 · (c1 × c2). */
const det3 = (c0, c1, c2) => c0[0] * (c1[1] * c2[2] - c1[2] * c2[1]) + c0[1] * (c1[2] * c2[0] - c1[0] * c2[2]) + c0[2] * (c1[0] * c2[1] - c1[1] * c2[0]);

/** Solve m·x = b by Cramer's rule; null when m is singular (neither view knows the point). */
function solve3(m, b) {
  const cols = [0, 1, 2].map((j) => m.map((row) => row[j]));
  const det = det3(...cols);
  if (Math.abs(det) < 1e-9) return null;
  return [0, 1, 2].map((j) => det3(...cols.map((c, k) => (k === j ? b : c))) / det);
}

/**
 * Fuse one S22 sample with one S25 sample. `weight` (0..1) scales the S25's say; 0 (or no
 * secondary or calibration) returns the S22 sample itself, untouched.
 */
export function fuse(primary, secondary, calibration, weight = 1) {
  if (!primary || !secondary || !calibration || !(weight > 0)) return primary;
  const r = calibration.rotation;
  const q = (calibration.swap ? mirrorSides(secondary.world) : secondary.world).map((p) => rotate(r, p));
  const hp = mid(primary.world[23], primary.world[24]), hq = mid(q[23], q[24]);
  const front = [0, 0, 1], side = [r[2], r[5], r[8]];
  // The two-view answer, then `weight` of the way from the S22 toward it: linear in weight, so a
  // fading S25 moves each point evenly (fading its information instead jumps at the very end).
  const lerp = (from, to) => from + (to - from) * Math.min(1, weight);
  const world = primary.world.map((a, i) => {
    const b = q[i], va = vis(a), vb = vis(b);
    const wa = information(front, va), wb = information(side, vb);
    const bx = b.x - hq.x + hp.x, by = b.y - hq.y + hp.y, bz = b.z - hq.z + hp.z;
    const rhs = [0, 1, 2].map((row) => wa[row][0] * a.x + wa[row][1] * a.y + wa[row][2] * a.z + wb[row][0] * bx + wb[row][1] * by + wb[row][2] * bz);
    const x = solve3(wa.map((row, n) => row.map((v, m) => v + wb[n][m])), rhs);
    if (!x) return a;
    // Visibility fades with position: the rig's confidence is continuous in it, so a limb only the
    // S25 saw eases back to the character's own pose as the S25 fades, never in one frame.
    return { ...a, x: lerp(a.x, x[0]), y: lerp(a.y, x[1]), z: lerp(a.z, x[2]), visibility: lerp(va, 1 - (1 - va) * (1 - vb)) };
  });
  const image = primary.image.map((p, i) => ({ ...p, visibility: world[i].visibility }));
  // A limb the S22 lost but the fused view sees counts as present; the S22's epochs are kept.
  const presence = primary.presence && {
    ...primary.presence,
    limbs: Object.fromEntries(Object.entries(primary.presence.limbs).map(([name, limb]) =>
      [name, limb.present || !LIMBS[name].key.every((i) => image[i].visibility >= 0.5) ? limb : { ...limb, present: true }]))
  };
  return { ...primary, world, image, presence, fusion: weight };
}

/**
 * Runtime blend. The S25's weight eases toward 1 while it has a fresh view and toward 0 when it
 * drops, over FADE_MS, so a lost S25 never snaps the body. The S22 is never waited on: with no
 * S25 at all, update() returns the S22 sample as is.
 */
export class TwoCameraFusion {
  weight = 0;
  held = null;
  last = null;

  update(primary, secondary, calibration, now) {
    const dt = this.last === null ? 0 : Math.max(0, now - this.last);
    this.last = now;
    const fresh = !!(primary && secondary && calibration && Math.abs(primary.at - secondary.at) <= MAX_SKEW_MS);
    if (fresh) this.held = secondary;
    this.weight = Math.min(1, Math.max(0, this.weight + (fresh ? 1 : -1) * dt / FADE_MS));
    if (!this.weight) this.held = null;
    return fuse(primary, this.held, calibration, this.weight);
  }
}
