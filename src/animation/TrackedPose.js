import { Vector3, Quaternion, MathUtils } from 'three';
import { OneEuro } from '../pose/oneEuro.js';
import { settings } from '../config/settings.js';
import { LIMB_OF, limbPresent } from '../pose/presence.js';
import { fitToProfile } from '../calibration/bodyScan.js';

// Landmarks arrive in avatar space (PoseSource.toAvatarSpace): 11/13/15 are the avatar's right
// shoulder/elbow/wrist. A limb is [upper, lower, end bone, root, joint, end landmark, side (+1 = avatar left)].
const limbs = [
  ['RightArm', 'RightForeArm', 'RightHand', 11, 13, 15, -1, 'arm'], ['LeftArm', 'LeftForeArm', 'LeftHand', 12, 14, 16, 1, 'arm'],
  ['RightUpLeg', 'RightLeg', 'RightFoot', 23, 25, 27, -1, 'leg'], ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 24, 26, 28, 1, 'leg']
];
const feet = [['RightFoot', 'RightToeBase', 29, 31], ['LeftFoot', 'LeftToeBase', 30, 32]];

/**
 * Natural ranges in degrees, in the body's own frame. Tracking only suggests a pose: each
 * suggestion is pulled into these before it reaches a bone. `lean` tilts the cone's centre
 * forward from straight out (arms) or straight down (legs), because both reach further
 * forward than back; `cone` bounds the swing from that centre; `back` bounds how far behind
 * the body's plane an upper arm reaches (a cone that allows overhead and down can't); `twist` bounds upper-arm and
 * thigh roll; `bend` bounds elbow and knee flexion. Elbows fold to the front, knees to the
 * back, and neither goes past straight.
 */
export const RANGE = {
  spine: { cone: 35 },
  arm: { lean: 30, cone: 115, back: 55, twist: 90, bend: 150, flex: 1 },
  leg: { lean: 35, cone: 65, twist: 45, bend: 150, flex: -1 },
  foot: { cone: 45 }
};
/** A suggestion this far outside its range is a bad landmark, not a pose: the bone keeps the character's own animation. */
export const IMPLAUSIBLE = 30;

// Legs are the noisy, often half-out-of-frame part: they need a surer, in-frame
// sighting to take over from rest, and smoother positions. Enter/exit thresholds
// differ (hysteresis) so a joint hovering at the cutoff can't flicker. A leg whose
// ankle is out of frame stays at rest: thigh-only guesses are mostly noise.
const gates = { arm: [0.55, 0.4], leg: [0.7, 0.5], foot: [0.7, 0.5] };
// Tuned on a ±2 cm noise fixture: still hands/feet jitter about a third/half as
// much as before, with the same 250 ms arm-raise response (legs +70 ms).
const filters = { arm: { minCutoff: 0.3, beta: 2 }, body: { minCutoff: 0.3, beta: 5 } };
const armPoints = new Set([13, 14, 15, 16]);
const inFrame = (p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const DEG = Math.PI / 180;
const _q = new Quaternion(), _v = new Vector3(), _w = new Vector3(), _c = new Vector3();

/** Pull unit `dir` to within `cone`° of `neutral`, in place; returns how many degrees outside it was. */
export function clampCone(dir, neutral, cone) {
  const angle = dir.angleTo(neutral) / DEG;
  if (angle <= cone) return 0;
  _v.copy(dir).addScaledVector(neutral, -dir.dot(neutral));
  if (_v.lengthSq() < 1e-8) _v.set(neutral.y, neutral.z, neutral.x).cross(neutral);
  dir.copy(neutral).multiplyScalar(Math.cos(cone * DEG)).addScaledVector(_v.normalize(), Math.sin(cone * DEG));
  return angle - cone;
}

/** Keep unit `dir` within `back`° behind the plane `forward` is normal to, in place. */
export function clampBehind(dir, forward, back) {
  const floor = -Math.sin(back * DEG), ahead = dir.dot(forward);
  if (ahead >= floor) return;
  _v.copy(dir).addScaledVector(forward, -ahead);
  if (_v.lengthSq() < 1e-8) _v.set(forward.y, forward.z, forward.x).cross(forward);
  dir.copy(forward).multiplyScalar(floor).addScaledVector(_v.normalize(), Math.cos(back * DEG));
}

/**
 * Bend a two-bone limb the way it was built. `upper` and `lower` are unit body-space directions;
 * `lower` is rewritten. With zero roll the elbow/knee folds toward `restFlex` carried along with
 * the upper bone; the measured bend may roll that within `twist`, and only the part of the bend
 * on the natural side counts, so a reading past straight comes out straight. Returns the roll, radians.
 */
export function limitLimb(upper, lower, { rest, restFlex, range }) {
  const bendDir = _w.copy(restFlex).applyQuaternion(_q.setFromUnitVectors(rest, upper));
  const across = _v.copy(lower).addScaledVector(upper, -lower.dot(upper));
  // A nearly straight limb has no readable bend plane: keep the rest roll instead of spinning on noise.
  const sure = MathUtils.smoothstep(Math.atan2(across.length(), lower.dot(upper)) / DEG, 8, 25);
  let roll = 0;
  if (sure > 0) {
    across.normalize();
    roll = Math.atan2(_c.crossVectors(bendDir, across).dot(upper), bendDir.dot(across));
    roll = MathUtils.clamp(roll, -range.twist * DEG, range.twist * DEG) * sure;
  }
  bendDir.applyAxisAngle(upper, roll);
  const side = _c.crossVectors(upper, bendDir);
  // In the hinge's frame: never past straight, and off the hinge plane only while the limb is too straight to read one.
  const along = lower.dot(upper), flex = Math.max(0, lower.dot(bendDir)), off = lower.dot(side) * (1 - sure);
  const bend = Math.min(range.bend * DEG, Math.atan2(Math.hypot(flex, off), along));
  const out = Math.hypot(flex, off) || 1;
  lower.copy(upper).multiplyScalar(Math.cos(bend))
    .addScaledVector(bendDir, Math.sin(bend) * flex / out).addScaledVector(side, Math.sin(bend) * off / out);
  return roll;
}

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
    // One rotated bone: the landmarks a→b it follows, and which bone must be tracked first.
    const entry = (name, child, a, b, kind, parent = null) => {
      const bone = bones.get(name);
      const next = bones.get(child);
      if (!bone || next?.parent !== bone) return null;
      const bind = rest.get(bone).quaternion;
      const axis = next.position.clone().normalize().applyQuaternion(bind);
      // The bind direction in body space. The rig may be built mid-animation (the spirit clone): prefer the bind snapshot.
      const parentWorld = rest.get(bone.parent)?.world ?? bone.parent.getWorldQuaternion(new Quaternion());
      return { bone, bind, axis, range: RANGE[kind], restDir: axis.clone().applyQuaternion(parentWorld).normalize(), a, b, kind, parent,
        neutral: null, need: [a, b].filter((i) => i != null), conf: 0, seen: false, weight: 0, roll: 0,
        suggestion: new Vector3(), smoothed: new Quaternion(), idle: new Quaternion(), tracked: false };
    };
    const spine = entry('Spine', 'Spine1', null, null, 'spine');
    if (spine) spine.neutral = axes.up.clone();
    this.limbs = limbs.flatMap(([upper, lower, end, root, joint, tip, side, kind]) => {
      const top = entry(upper, lower, root, joint, kind);
      if (!top) return [];
      const { range } = top;
      const centre = kind === 'arm' ? axes.left.clone().multiplyScalar(side) : axes.up.clone().negate();
      top.neutral = centre.multiplyScalar(Math.cos(range.lean * DEG)).addScaledVector(axes.forward, Math.sin(range.lean * DEG)).normalize();
      top.restFlex = axes.forward.clone().multiplyScalar(range.flex).projectOnPlane(top.restDir).normalize();
      // A thigh-only guess is mostly noise: the thigh needs the ankle too.
      if (kind === 'leg') top.need.push(tip);
      return [{ top, bottom: entry(lower, end, joint, tip, kind, top) }];
    });
    const footEntries = feet.flatMap(([name, child, a, b]) => {
      const shin = this.limbs.find((l) => l.bottom && l.bottom.bone === bones.get(name)?.parent)?.bottom;
      const e = entry(name, child, a, b, 'foot', shin ?? null);
      if (e) e.neutral = e.restDir.clone();
      return e ? [e] : [];
    });
    this.entries = [spine, ...this.limbs.flatMap((l) => [l.top, l.bottom]), ...footEntries].filter(Boolean);
  }

  restore() {
    for (const e of this.entries) if (e.tracked) e.bone.quaternion.copy(e.idle);
  }

  /** One-euro filtered world landmarks, advanced once per new sample. An authored move is clean: it skips his filters. */
  smooth(sample) {
    if (sample.authored) return sample.world;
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

  /** How much the camera vouches for this bone: 0 (keep the character's animation) to 1. */
  confidence(e, sample) {
    if (!limbPresent(sample, LIMB_OF[e.b])) return 0;
    if (e.a === null) return 1;
    const [enter, exit] = gates[e.kind];
    const points = e.need.map((i) => sample.image[i]);
    if (!points.every((p) => p && (e.kind === 'arm' || inFrame(p)))) return 0;
    const worst = Math.min(...points.map((p) => p.visibility ?? 0));
    if (worst < (e.seen ? exit : enter)) return 0;
    return MathUtils.smoothstep(worst, exit, 0.9);
  }

  /** Body-space unit direction of the bone from landmarks a→b, or false if they collapse to one point. */
  direction(p, { a, b, suggestion }) {
    const from = a === null ? midpoint(p[23], p[24]) : p[a];
    const to = b === null ? midpoint(p[11], p[12]) : p[b];
    suggestion.copy(this.axes.left).multiplyScalar(from.x - to.x)
      .addScaledVector(this.axes.up, from.y - to.y)
      .addScaledVector(this.axes.forward, from.z - to.z);
    const length = suggestion.length();
    return length > 1e-4 && !!suggestion.divideScalar(length);
  }

  /** Read each bone's suggested direction and pull it into its natural range (or drop it if it is implausible). */
  suggest(sample, p) {
    for (const e of this.entries) {
      e.conf = sample ? this.confidence(e, sample) : 0;
      e.roll = 0;
      if (e.conf && !this.direction(p, e)) e.conf = 0;
      if (e.conf && e.neutral && clampCone(e.suggestion, e.neutral, e.range.cone) > IMPLAUSIBLE) e.conf = 0;
      if (e.conf && e.neutral && e.range.back) clampBehind(e.suggestion, this.axes.forward, e.range.back);
    }
    for (const { top, bottom } of this.limbs) {
      if (top.conf && bottom?.conf) top.roll = limitLimb(top.suggestion, bottom.suggestion, { rest: top.restDir, restFlex: top.restFlex, range: top.range });
    }
  }

  apply(sample, dt) {
    const alpha = 1 - Math.exp(-dt / 0.042);
    this.weight += ((sample ? 1 : 0) - this.weight) * alpha;
    if (!sample && this.weight < 0.005) {
      this.weight = 0;
      for (const e of this.entries) { e.tracked = e.seen = false; e.weight = 0; }
      return;
    }
    this.suggest(sample, sample && this.smooth(sample));
    // How strongly a fully trusted suggestion wins over the character's own animation.
    const follow = sample?.follow ?? settings.tracking.follow;
    const rotation = this.tilt.getWorldQuaternion(new Quaternion());
    const desired = new Vector3(), target = new Quaternion(), inv = new Quaternion(), roll = new Quaternion();
    for (const e of this.entries) {
      const { bone } = e;
      e.idle.copy(bone.quaternion);
      // A bone the camera can't vouch for eases back to the character's own pose instead of guessing.
      e.seen = e.conf > 0 && (!e.parent || e.parent.seen);
      if (e.seen) {
        desired.copy(e.suggestion).applyQuaternion(rotation);
        bone.parent.getWorldQuaternion(inv).invert();
        desired.applyQuaternion(inv).normalize();
        target.setFromUnitVectors(e.axis, desired).multiply(e.bind);
        // Roll the upper bone so its own hinge faces the bend: the elbow or knee folds the way the rig was built.
        if (e.roll) target.premultiply(roll.setFromAxisAngle(desired, e.roll));
      } else {
        target.copy(e.idle);
      }
      if (!e.tracked) e.smoothed.copy(e.idle);
      e.smoothed.slerp(target, alpha);
      e.weight += ((e.seen ? follow * e.conf : 0) - e.weight) * alpha;
      e.tracked = true;
      bone.quaternion.slerp(e.smoothed, this.weight * e.weight);
    }
  }

  hand(side) {
    const name = side === 0 ? 'RightHand' : 'LeftHand';
    return this.bones.get(name)?.getWorldPosition(new Vector3());
  }
}
