import { Vector3, MathUtils } from 'three';

/**
 * Pure retargeting math for TrackedPose. Landmarks are avatar-space MediaPipe world points
 * (metres, hip-centred, y down, z away from the camera; PoseSource.toAvatarSpace already
 * mirrored them). `axes` is the rig's body frame { left, up, forward } in the tilt's space.
 *
 * Depth matters: yaw comes from where the shoulder and hip lines point in x AND z, so a turn
 * reads as a turn even though the shoulders barely move sideways in the image.
 */
const DEG = Math.PI / 180;
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Body-space vector from landmark `from` to landmark `to`, written into `out`. */
export function bodyVector(axes, from, to, out = new Vector3()) {
  return out.copy(axes.left).multiplyScalar(from.x - to.x)
    .addScaledVector(axes.up, from.y - to.y)
    .addScaledVector(axes.forward, from.z - to.z);
}

/** Signed turn (radians) about `up` that carries `left` onto the horizontal part of `across` (a right→left line). */
export function lineYaw(across, axes) {
  return Math.atan2(-across.dot(axes.forward), across.dot(axes.left));
}

/** Signed turn (radians) about `up` that carries `forward` onto the horizontal part of `dir`. */
export function aimYaw(dir, axes) {
  return Math.atan2(dir.dot(axes.left), dir.dot(axes.forward));
}

/**
 * Pelvis yaw from the hip line, chest yaw from the shoulder line, and the waist twist between
 * them, all in radians and clamped to the body's range: `yaw` bounds how far the whole body
 * turns from the camera, `twist` how far the chest turns from the pelvis.
 * Avatar-space 11/23 are the avatar's right shoulder/hip, 12/24 its left.
 */
export function torsoYaw(p, axes, { yaw = 100, twist = 45 } = {}) {
  const hips = lineYaw(bodyVector(axes, p[23], p[24]), axes);
  const shoulders = lineYaw(bodyVector(axes, p[11], p[12]), axes);
  const pelvis = MathUtils.clamp(hips, -yaw * DEG, yaw * DEG);
  const waist = MathUtils.clamp(wrap(shoulders - pelvis), -twist * DEG, twist * DEG);
  return { pelvis, twist: waist, chest: pelvis + waist };
}

/**
 * Two-bone IK in body space. `reach` is hip→ankle and `knee` hip→knee, both from his landmarks;
 * `upper`/`lower` are the rig's thigh and shin lengths, which never change. His hip→ankle reach
 * is rescaled by the rig's leg length over his, so stance width, step length and lunge depth keep
 * their proportion. The knee bends in the plane his knee shows, but always to the front of the
 * leg (`front`, the pelvis-turned forward): a reading with the knee behind the leg, or a leg
 * too straight to show a bend plane, falls back to `pole`. Returns unit thigh and shin directions.
 */
export function legIK(reach, knee, { upper, lower, his, front, pole }) {
  const length = reach.length();
  if (length < 1e-4) return null;
  const aim = reach.clone().divideScalar(length);
  let d = MathUtils.clamp(length * (upper + lower) / Math.max(his, 1e-4), Math.abs(upper - lower) + 1e-4, (upper + lower) * 0.9995);
  // The knee's offset from the hip→ankle line: its bend plane.
  const bend = knee.clone().addScaledVector(aim, -knee.dot(aim));
  const fallback = pole.clone().addScaledVector(aim, -pole.dot(aim));
  if (fallback.dot(front) < 0.15 || fallback.lengthSq() < 1e-8) fallback.copy(front).addScaledVector(aim, -front.dot(aim));
  if (fallback.lengthSq() < 1e-8) fallback.set(front.y, front.z, front.x).projectOnPlane(aim);
  fallback.normalize();
  // How readable his bend plane is: ~0 for a straight leg, 1 once the knee is clearly off the line.
  const sure = MathUtils.smoothstep(bend.length() / Math.max(knee.length(), 1e-4), 0.04, 0.15);
  if (bend.lengthSq() > 1e-10) bend.normalize();
  // A knee read behind the hip→ankle line is past straight: the leg comes out straight, aimed at his ankle.
  if (sure > 0 && bend.dot(front) < 0) d = upper + lower;
  // Knees bend one way: never toward the back of the leg.
  if (bend.dot(front) < 0.15) bend.projectOnPlane(front).addScaledVector(front, 0.15).normalize();
  bend.multiplyScalar(sure).addScaledVector(fallback, 1 - sure).projectOnPlane(aim);
  if (bend.lengthSq() < 1e-8) bend.copy(fallback);
  bend.normalize();
  const angle = Math.acos(MathUtils.clamp((upper * upper + d * d - lower * lower) / (2 * upper * d), -1, 1));
  const thigh = aim.clone().multiplyScalar(Math.cos(angle)).addScaledVector(bend, Math.sin(angle));
  const shin = aim.clone().multiplyScalar(d).addScaledVector(thigh, -upper).normalize();
  return { thigh, shin, reach: d };
}

/**
 * Where his toes point, from heel (29/30) to foot_index (31/32): yaw about up (radians, + toward
 * the avatar's left) and pitch (+ toes down), measured against `pitch0` (a flat standing foot).
 */
export function footAim(heel, toe, axes, pitch0 = 0) {
  const dir = bodyVector(axes, heel, toe);
  const flat = Math.hypot(dir.dot(axes.left), dir.dot(axes.forward));
  return { yaw: aimYaw(dir, axes), pitch: Math.atan2(-dir.dot(axes.up), flat) - pitch0, length: dir.length() };
}
