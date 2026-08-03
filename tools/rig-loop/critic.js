/**
 * FROZEN rig critic (dream loop, motion-rigging lane). The loop refuses to run if this file's
 * sha256 differs from the one recorded in ~/.local/state/dream-loop/rig/critic.sha256.
 * Change it only by hand, then re-record the hash and re-score the baseline.
 *
 * Per frame it compares the posed avatar (tilt-space bone positions) with his landmarks
 * (avatar-space world points, unsmoothed). Angles in degrees, distances in cm.
 */
import { Vector3 } from 'three';
import { bodyVector, lineYaw, aimYaw, wrap } from '../../src/animation/retarget.js';

export const WEIGHTS = {
  sink: 4, float: 2, slide: 0.5, // cm, cm, cm/s
  pelvisYaw: 0.25, chestYaw: 0.25, knee: 0.15, footYaw: 0.15, // degrees
  jitter: 2 // mm per frame², hands, feet and head
};
const VIS = 0.5;
const DEG = 180 / Math.PI;
const angle = (a, b) => a.angleTo(b) * DEG;

export class Critic {
  constructor({ bones, tilt, axes }) {
    Object.assign(this, { bones, tilt, axes });
    this.sum = {}; this.count = {};
    this.history = [];
    this.prevFeet = null;
    this.rest = null;
  }
  pos(name) {
    const bone = this.bones.get(name);
    return bone ? this.tilt.worldToLocal(bone.getWorldPosition(new Vector3())) : null;
  }
  soles() {
    return ['LeftFoot', 'LeftToeBase', 'LeftToe_End', 'RightFoot', 'RightToeBase', 'RightToe_End'].map((n) => this.pos(n)).filter(Boolean);
  }
  /** Call once on the bind pose: the rig's own foot direction counts as toes straight ahead. */
  calibrateBind() {
    this.bindFootYaw = Object.fromEntries(['Left', 'Right'].map((s) => [s, aimYaw(this.footDir(s), this.axes)]));
  }
  /** Call once on the idle pose, before any tracking: its lowest sole is the floor. */
  calibrate() {
    this.rest = { floor: Math.min(...this.soles().map((p) => p.dot(this.axes.up))), footYaw: this.bindFootYaw };
  }
  footDir(side) {
    const end = this.pos(`${side}Toe_End`) ?? this.pos(`${side}ToeBase`);
    return end.sub(this.pos(`${side}Foot`));
  }
  add(key, value) {
    if (!Number.isFinite(value)) return;
    this.sum[key] = (this.sum[key] ?? 0) + value;
    this.count[key] = (this.count[key] ?? 0) + 1;
  }
  /** One frame: `p` avatar-space world landmarks (raw), `vis` visibility per landmark, dt seconds. */
  frame(p, vis, dt) {
    const { axes } = this, up = axes.up;
    const seen = (...ids) => ids.every((i) => (vis[i] ?? 0) >= VIS);
    // Floor: the lowest sole against the idle pose's floor. One foot is always planted in these clips.
    const low = Math.min(...this.soles().map((q) => q.dot(up)));
    this.add('sink', Math.max(0, this.rest.floor - low) * 100);
    this.add('float', Math.max(0, low - this.rest.floor) * 100);
    // Foot slide: an avatar foot moving while his matching foot is planted (lowest and still).
    const feet = { Left: [28, 30, 32], Right: [27, 29, 31] }; // avatar-space: 28 = avatar left ankle
    const lowest = Math.max(p[27].y, p[28].y);
    const now = {};
    for (const [side, [ankle]] of Object.entries(feet)) {
      now[side] = { avatar: this.pos(`${side}Foot`), his: { ...p[ankle] } };
      const before = this.prevFeet?.[side];
      if (!before || !seen(ankle)) continue;
      const hisSpeed = Math.hypot(p[ankle].x - before.his.x, p[ankle].y - before.his.y, p[ankle].z - before.his.z) / dt;
      if (lowest - p[ankle].y < 0.03 && hisSpeed < 0.15) {
        const move = now[side].avatar.clone().sub(before.avatar).projectOnPlane(up).length() / dt;
        this.add('slide', move * 100);
      }
    }
    this.prevFeet = now;
    // Torso: avatar hip and shoulder lines against his.
    if (seen(23, 24)) {
      const his = lineYaw(bodyVector(axes, p[23], p[24]), axes);
      const avatar = lineYaw(this.pos('LeftUpLeg').sub(this.pos('RightUpLeg')), axes);
      this.add('pelvisYaw', Math.abs(wrap(avatar - his)) * DEG);
    }
    if (seen(11, 12)) {
      const his = lineYaw(bodyVector(axes, p[11], p[12]), axes);
      const avatar = lineYaw(this.pos('LeftArm').sub(this.pos('RightArm')), axes);
      this.add('chestYaw', Math.abs(wrap(avatar - his)) * DEG);
    }
    // Knees: avatar knee bend against his (avatar 23/25/27 = avatar right hip/knee/ankle).
    for (const [side, [h, k, a]] of [['Right', [23, 25, 27]], ['Left', [24, 26, 28]]]) {
      if (!seen(h, k, a)) continue;
      const his = angle(bodyVector(axes, p[h], p[k]), bodyVector(axes, p[k], p[a]));
      const thigh = this.pos(`${side}Leg`).sub(this.pos(`${side}UpLeg`)), shin = this.pos(`${side}Foot`).sub(this.pos(`${side}Leg`));
      this.add('knee', Math.abs(angle(thigh, shin) - his));
    }
    // Feet: toe direction from heel → foot_index against the avatar's foot.
    for (const [side, heel, toe] of [['Right', 29, 31], ['Left', 30, 32]]) {
      if (!seen(heel, toe)) continue;
      const his = aimYaw(bodyVector(axes, p[heel], p[toe]), axes);
      const avatar = aimYaw(this.footDir(side), axes) - this.rest.footYaw[side];
      this.add('footYaw', Math.abs(wrap(avatar - his)) * DEG);
    }
    // Jitter: second difference of the end effectors.
    const ends = ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot', 'Head'].map((n) => this.pos(n)).filter(Boolean);
    this.history.push(ends);
    if (this.history.length > 3) this.history.shift();
    if (this.history.length === 3) {
      const [a, b, c] = this.history;
      const j = a.reduce((s, q, i) => s + q.clone().add(c[i]).addScaledVector(b[i], -2).length(), 0) / a.length;
      this.add('jitter', j * 1000);
    }
  }
  result() {
    const metrics = Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, this.count[k] ? this.sum[k] / this.count[k] : 0]));
    const score = Object.entries(WEIGHTS).reduce((s, [k, w]) => s + w * metrics[k], 0);
    return { metrics, score };
  }
}
