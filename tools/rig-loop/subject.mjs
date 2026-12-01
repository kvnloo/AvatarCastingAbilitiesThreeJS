/**
 * A synthetic player for tests and the rig loop's synthetic clips: 33 MediaPipe-style world
 * landmarks (metres, hip-centred, x = his left, y down, -z toward the camera) plus a matching
 * image (a simple orthographic camera at chest height). Joint angles in degrees:
 *   pelvis   whole-body turn, + to his left;   twist  chest turn over the pelvis
 *   legs     { left, right }: flex (thigh forward), abduct (thigh out), knee (bend), toe (toe yaw, + to his left), pitch (+ toes down)
 *   arms     { left, right }: raise (out to the side, 0 = hanging)
 * Every clip labelled synthetic by the loop comes from here.
 */
const DEG = Math.PI / 180;
const THIGH = 0.43, SHIN = 0.43, UPPER = 0.29, FORE = 0.27;

function turn([l, d, f], yaw) {
  // Body-local (left, down, forward) → camera (x, y, z) after turning `yaw` toward his left.
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [l * c + f * s, d, l * s - f * c];
}
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const rotAbout = (v, axis, angle) => {
  const [x, y, z] = v, [u, w, t] = axis, c = Math.cos(angle), s = Math.sin(angle), d = (u * x + w * y + t * z) * (1 - c);
  return [u * d + x * c + (-t * y + w * z) * s, w * d + y * c + (t * x - u * z) * s, t * d + z * c + (-w * x + u * y) * s];
};

export function subject({ pelvis = 0, twist = 0, legs = {}, arms = {}, crouch = 0 } = {}, { at = 0, visibility = () => 0.95, noise = 0, rand = Math.random } = {}) {
  const pts = Array.from({ length: 33 }, () => [0, -0.62, 0]);
  const P = pelvis * DEG, C = (pelvis + twist) * DEG;
  const local = (side) => (side === 'left' ? 1 : -1);
  for (const side of ['left', 'right']) {
    const s = local(side), L = { flex: 0, abduct: 0, knee: 0, toe: 0, pitch: 0, ...legs[side] }, A = { raise: 0, ...arms[side] };
    const [hip, knee, ankle, heel, toe] = side === 'left' ? [23, 25, 27, 29, 31] : [24, 26, 28, 30, 32];
    const [sh, el, wr] = side === 'left' ? [11, 13, 15] : [12, 14, 16];
    // Legs in pelvis-local (left, down, forward).
    const h = [0.1 * s, crouch, 0];
    let thigh = [0, 1, 0];
    thigh = rotAbout(thigh, [1, 0, 0], L.flex * DEG); // forward
    thigh = rotAbout(thigh, [0, 0, 1], -L.abduct * DEG * s); // out to his side
    const k = add(h, thigh, THIGH);
    const lateral = [1, 0, 0];
    const shin = rotAbout(thigh, lateral, -L.knee * DEG); // the shin folds back
    const a = add(k, shin, SHIN);
    const yaw = L.toe * DEG, lift = L.pitch * DEG;
    const fwd = [Math.sin(yaw), 0, Math.cos(yaw)];
    const toeDir = [fwd[0] * Math.cos(lift), Math.sin(lift), fwd[2] * Math.cos(lift)];
    const he = add(add(a, [0, 0.06, 0]), fwd, -0.05);
    pts[hip] = turn(h, P); pts[knee] = turn(k, P); pts[ankle] = turn(a, P);
    pts[heel] = turn(he, P); pts[toe] = turn(add(he, toeDir, 0.21), P);
    // Arms in chest-local.
    const shoulder = [0.18 * s, -0.5, 0];
    const r = A.raise * DEG, armDir = [Math.sin(r) * s, Math.cos(r), 0];
    pts[sh] = turn(shoulder, C); pts[el] = turn(add(shoulder, armDir, UPPER), C); pts[wr] = turn(add(shoulder, armDir, UPPER + FORE), C);
  }
  pts[0] = turn([0, -0.68, 0.08], C);
  const jitter = () => (noise ? (rand() * 2 - 1) * noise : 0);
  const world = pts.map(([x, y, z], i) => ({ x: x + jitter(), y: y + jitter(), z: z + jitter(), visibility: visibility(i) }));
  const image = world.map(({ x, y, z }, i) => ({ x: 0.5 + x / 2.4, y: 0.42 + y / 2.4, z, visibility: visibility(i) }));
  return { at, aspect: 16 / 9, world, image };
}
