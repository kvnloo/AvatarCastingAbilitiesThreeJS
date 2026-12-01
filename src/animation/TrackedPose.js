import { Vector3, Quaternion } from 'three';
import { OneEuro } from '../pose/oneEuro.js';
import { settings } from '../config/settings.js';
import { LIMB_OF, limbPresent } from '../pose/presence.js';
import { fitToProfile } from '../calibration/bodyScan.js';

// Landmarks arrive in avatar space (PoseSource.toAvatarSpace): 11/13/15 are the
// avatar's right shoulder/elbow/wrist.
const arms = [
  ['RightArm', 'RightForeArm', 11, 13], ['RightForeArm', 'RightHand', 13, 15],
  ['LeftArm', 'LeftForeArm', 12, 14], ['LeftForeArm', 'LeftHand', 14, 16]
];
const legs = [
  ['RightUpLeg', 'RightLeg', 23, 25, 27], ['RightLeg', 'RightFoot', 25, 27], ['RightFoot', 'RightToeBase', 29, 31],
  ['LeftUpLeg', 'LeftLeg', 24, 26, 28], ['LeftLeg', 'LeftFoot', 26, 28], ['LeftFoot', 'LeftToeBase', 30, 32]
];
// Legs are the noisy, often half-out-of-frame part: they need a surer, in-frame
// sighting to take over from rest, and smoother positions. Enter/exit thresholds
// differ (hysteresis) so a joint hovering at the cutoff can't flicker. A leg whose
// ankle is out of frame stays at rest: thigh-only guesses are mostly noise.
const gates = { arm: [0.55, 0.4], leg: [0.7, 0.5] };
// Tuned on a ±2 cm noise fixture: still hands/feet jitter about a third/half as
// much as before, with the same 250 ms arm-raise response (legs +70 ms).
const filters = { arm: { minCutoff: 0.3, beta: 2 }, body: { minCutoff: 0.3, beta: 5 } };
const armPoints = new Set([13, 14, 15, 16]);
const inFrame = (p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

export class TrackedPose {
  weight = 0;
  at = null;
  points = null;
  /** Body scan profile: his segment lengths become depth targets; the rig keeps its own lengths. */
  profile = null;
  constructor({ bones, rest, axes }, tilt) {
    this.tilt = tilt;
    this.bones = bones;
    this.axes = axes;
    this.filters = Array.from({ length: 33 }, (_, i) =>
      [0, 1, 2].map(() => new OneEuro(filters[armPoints.has(i) ? 'arm' : 'body'])));
    let above = null;
    this.entries = [['Spine', 'Spine1', null, null], ...arms, ...legs].flatMap(([name, child, a, b, ankle]) => {
      const bone = bones.get(name);
      const next = bones.get(child);
      if (!bone || next?.parent !== bone) return [];
      const bind = rest.get(bone).quaternion;
      const kind = a === null ? 'spine' : legs.some(([leg]) => leg === name) ? 'leg' : 'arm';
      const entry = { bone, bind, axis: next.position.clone().normalize().applyQuaternion(bind), a, b, kind,
        need: [a, b, ankle].filter((i) => i != null),
        // A leg segment only tracks while the segment above it does.
        parent: kind === 'leg' && above?.kind === 'leg' && above.bone === bone.parent ? above : null,
        seen: false, smoothed: new Quaternion(), idle: new Quaternion(), tracked: false };
      above = entry;
      return [entry];
    });
  }

  restore() {
    for (const e of this.entries) if (e.tracked) e.bone.quaternion.copy(e.idle);
  }

  /** One-euro filtered world landmarks, advanced once per new sample. */
  smooth(sample) {
    if (sample.at === this.at) return this.points;
    if (this.at === null || sample.at - this.at > 500) for (const axes of this.filters) for (const f of axes) f.reset();
    this.resetReturning(sample.presence);
    // A sample may say how noisy it is: the tutorial's spirit Aang plays a clean authored form.
    this.applySmoothing(sample.smoothing ?? settings.tracking.smoothing);
    this.at = sample.at;
    this.points = fitToProfile(sample.world.map((p, i) => {
      const [fx, fy, fz] = this.filters[i];
      return { x: fx.filter(p.x, sample.at), y: fy.filter(p.y, sample.at), z: fz.filter(p.z, sample.at) };
    }), this.profile);
    return this.points;
  }

  /** Live smoothing strength (settings.tracking.smoothing): divides the tuned cutoffs, so 2 is twice as steady. */
  applySmoothing(strength) {
    if (strength === this.strength) return;
    this.strength = strength;
    this.filters.forEach((axes, i) => {
      const base = filters[armPoints.has(i) ? 'arm' : 'body'];
      for (const f of axes) { f.minCutoff = base.minCutoff / strength; f.beta = base.beta / strength; }
    });
  }

  /** A body or limb back in frame starts its filters fresh: no ease-in from where it left. */
  resetReturning(presence) {
    if (!presence) return;
    const last = this.epochs ?? presence;
    this.epochs = presence;
    this.filters.forEach((axes, i) => {
      const limb = LIMB_OF[i];
      if (presence.epoch !== last.epoch || limb && presence.limbs[limb].epoch !== last.limbs[limb].epoch) {
        for (const f of axes) f.reset();
      }
    });
  }

  sees(e, image) {
    if (e.a === null) return true;
    const floor = gates[e.kind][e.seen ? 1 : 0];
    const good = e.need.map((i) => image[i]).every((p) => p?.visibility >= floor && (e.kind !== 'leg' || inFrame(p)));
    return good && (!e.parent || e.parent.seen);
  }

  apply(sample, dt) {
    const alpha = 1 - Math.exp(-dt / 0.042);
    this.weight += ((sample ? 1 : 0) - this.weight) * alpha;
    if (!sample && this.weight < 0.005) {
      this.weight = 0;
      for (const e of this.entries) e.tracked = e.seen = false;
      return;
    }
    const p = sample && this.smooth(sample);
    const rotation = this.tilt.getWorldQuaternion(new Quaternion());
    const desired = new Vector3(), target = new Quaternion(), inv = new Quaternion();
    for (const e of this.entries) {
      const { bone, a, b } = e;
      e.idle.copy(bone.quaternion);
      // An out-of-frame limb eases back to its idle pose instead of guessing.
      e.seen = !!sample && limbPresent(sample, LIMB_OF[e.b]) && this.sees(e, sample.image);
      if (e.seen) {
        const from = a === null ? midpoint(p[23], p[24]) : p[a];
        const to = b === null ? midpoint(p[11], p[12]) : p[b];
        desired.copy(this.axes.left).multiplyScalar(from.x - to.x)
          .addScaledVector(this.axes.up, from.y - to.y)
          .addScaledVector(this.axes.forward, from.z - to.z)
          .applyQuaternion(rotation);
        bone.parent.getWorldQuaternion(inv).invert();
        desired.applyQuaternion(inv).normalize();
        target.setFromUnitVectors(e.axis, desired).multiply(e.bind);
      } else {
        target.copy(e.idle);
      }
      if (!e.tracked) e.smoothed.copy(e.idle);
      e.smoothed.slerp(target, alpha);
      e.tracked = true;
      bone.quaternion.slerp(e.smoothed, this.weight);
    }
  }

  hand(side) {
    const name = side === 0 ? 'RightHand' : 'LeftHand';
    return this.bones.get(name)?.getWorldPosition(new Vector3());
  }
}
