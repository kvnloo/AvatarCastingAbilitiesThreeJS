import { Vector3, Quaternion, MathUtils } from 'three';
import { OneEuro } from '../pose/oneEuro.js';
import { settings } from '../config/settings.js';
import { LIMB_OF, limbPresent } from '../pose/presence.js';
import { fitToProfile } from '../calibration/bodyScan.js';
import { bodyVector, footAim, legIK, torsoYaw, wrap } from './retarget.js';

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

/**
 * Live-tunable retarget knobs (the rig dream loop hill-climbs these; tests pin the defaults).
 * torso: how far the whole body turns from the camera (yaw) and the chest from the pelvis (twist), degrees;
 *   full = 1 lets a seen turn win completely instead of only `follow` of the way.
 * foot: toe-out/in from the pelvis (yaw), toes up/down (up/down), the flat-foot heel→toe pitch (pitch0),
 *   and how much of the toe direction rolls a straight leg's knee with it (kneeFollow).
 * hold: ms a joint that drops below its gate keeps its last good suggestion before easing to idle.
 * ground: keep the lowest foot where the idle pose has it (no sinking or floating); rate is the
 *   per-frame catch-up, max the largest hip shift in metres.
 */
export const TUNE = {
  torso: { yaw: 96.934, twist: 45, full: 0 },
  foot: { yaw: 60, up: 25, down: 45, pitch0: 0, kneeFollow: 0.6 },
  hold: 400,
  ground: { on: 1, rate: 0.71, max: 0.5 },
  gates: { arm: [0.55, 0.4], leg: [0.7, 0.5], foot: [0.6, 0.45] },
  filters: { arm: { minCutoff: 0.3, beta: 0.51 }, body: { minCutoff: 0.05, beta: 3.19 } }
};
/** A suggestion this far outside its range is a bad landmark, not a pose: the bone keeps the character's own animation. */
export const IMPLAUSIBLE = 30;

// Legs are the noisy, often half-out-of-frame part: they need a surer, in-frame
// sighting to take over from rest, and smoother positions. Enter/exit thresholds
// differ (hysteresis) so a joint hovering at the cutoff can't flicker. A leg whose
// ankle is out of frame stays at rest: thigh-only guesses are mostly noise.
const gates = TUNE.gates;
// Tuned on a ±2 cm noise fixture: still hands/feet jitter about a third/half as
// much as before, with the same 250 ms arm-raise response (legs +70 ms).
const filters = TUNE.filters;
const armPoints = new Set([13, 14, 15, 16]);
const inFrame = (p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const DEG = Math.PI / 180;
const _q = new Quaternion(), _v = new Vector3(), _w = new Vector3(), _c = new Vector3();
const _p = new Vector3(), _k = new Vector3(), _r = new Vector3(), _h = new Quaternion(), _y = new Quaternion();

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
export function limitLimb(upper, lower, { rest, restFlex, range, hint = 0 }) {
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
  // Too straight to read: roll toward the hint (a leg's knee follows his toes) instead of the rest roll.
  roll += MathUtils.clamp(hint, -range.twist * DEG, range.twist * DEG) * (1 - sure);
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
  /** Pelvis turn and waist twist (radians), how sure the camera is of them, and the last good reading. */
  torso = { pelvis: 0, twist: 0, conf: 0, held: null, goodAt: -Infinity, weight: 0, seen: false };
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
        length: next.getWorldPosition(new Vector3()).distanceTo(bone.getWorldPosition(new Vector3())),
        held: new Vector3(), heldConf: 0, heldRoll: 0, goodAt: -Infinity,
        suggestion: new Vector3(), smoothed: new Quaternion(), idle: new Quaternion(), tracked: false };
    };
    // The pelvis carries the whole body's turn; the spine bones above it share the waist twist.
    this.hips = bones.get('Hips') ?? null;
    if (this.hips && !this.hips.parent) this.hips = null;
    this.hipsState = { idle: new Quaternion(), idlePos: new Vector3(), smoothed: new Quaternion(), tracked: false, shift: 0 };
    const spine = entry('Spine', 'Spine1', null, null, 'spine');
    if (spine) spine.neutral = axes.up.clone();
    this.spine = spine;
    this.twistBones = ['Spine1', 'Spine2'].map((name) => {
      const bone = bones.get(name);
      const child = bone?.children.find((c) => c.isBone && c.position.lengthSq() > 1e-10);
      return bone && child ? { bone, axis: child.position.clone().normalize(), idle: new Quaternion() } : null;
    }).filter(Boolean);
    this.twist = 0;
    this.limbs = limbs.flatMap(([upper, lower, end, root, joint, tip, side, kind]) => {
      const top = entry(upper, lower, root, joint, kind);
      if (!top) return [];
      const { range } = top;
      const centre = kind === 'arm' ? axes.left.clone().multiplyScalar(side) : axes.up.clone().negate();
      top.neutral = centre.multiplyScalar(Math.cos(range.lean * DEG)).addScaledVector(axes.forward, Math.sin(range.lean * DEG)).normalize();
      top.restFlex = axes.forward.clone().multiplyScalar(range.flex).projectOnPlane(top.restDir).normalize();
      // A thigh-only guess is mostly noise: the thigh needs the ankle too.
      if (kind === 'leg') top.need.push(tip);
      return [{ top, bottom: entry(lower, end, joint, tip, kind, top), kind, root, joint, tip }];
    });
    this.feet = feet.flatMap(([name, child, a, b]) => {
      const limb = this.limbs.find((l) => l.bottom && l.bottom.bone === bones.get(name)?.parent);
      const e = entry(name, child, a, b, 'foot', limb?.bottom ?? null);
      if (!e) return [];
      e.neutral = e.restDir.clone();
      e.yaw = 0;
      // The whole foot turns (toes and heel together), so it is posed as a rotation of its bind frame, not an aimed axis.
      e.restWorld = (rest.get(bones.get(name).parent)?.world ?? bones.get(name).parent.getWorldQuaternion(new Quaternion())).clone().multiply(e.bind);
      e.turn = new Quaternion();
      e.heldTurn = new Quaternion();
      if (limb) limb.foot = e;
      return [e];
    });
    this.entries = [spine, ...this.limbs.flatMap((l) => [l.top, l.bottom]), ...this.feet].filter(Boolean);
    // The lowest points of the feet: kept where the idle pose has them, so he never sinks into or floats above the floor.
    this.soles = ['RightFoot', 'RightToeBase', 'RightToe_End', 'LeftFoot', 'LeftToeBase', 'LeftToe_End']
      .map((name) => bones.get(name)).filter((bone) => bone && this.hips && isBelow(bone, this.hips));
  }

  restore() {
    if (this.hipsState.tracked) {
      this.hips.quaternion.copy(this.hipsState.idle);
      this.hips.position.copy(this.hipsState.idlePos);
    }
    if (this.hipsState.tracked) for (const t of this.twistBones) t.bone.quaternion.copy(t.idle);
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
    const key = `${strength}|${filters.arm.minCutoff}|${filters.arm.beta}|${filters.body.minCutoff}|${filters.body.beta}`;
    if (key === this.strength) return;
    this.strength = key;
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

  /** How much the camera vouches for the shoulder and hip lines (the torso's turn). */
  torsoConfidence(sample) {
    if (sample.authored) return 1;
    const worst = Math.min(...[11, 12, 23, 24].map((i) => sample.image[i]?.visibility ?? 0));
    return MathUtils.smoothstep(worst, 0.5, 0.85);
  }

  /** Body-space unit direction of the bone from landmarks a→b, or false if they collapse to one point. */
  direction(p, { a, b, suggestion }) {
    const from = a === null ? midpoint(p[23], p[24]) : p[a];
    const to = b === null ? midpoint(p[11], p[12]) : p[b];
    bodyVector(this.axes, from, to, suggestion);
    const length = suggestion.length();
    return length > 1e-4 && !!suggestion.divideScalar(length);
  }

  /** The turn about the body's up axis, as a quaternion (into `out`). */
  yaw(angle, out) {
    return out.setFromAxisAngle(this.axes.up, angle);
  }

  /**
   * Read the torso's turn, then each bone's suggested direction, and pull it into its natural range
   * (or drop it if it is implausible). Ranges are in the body's own frame, so each suggestion is
   * judged after undoing the turn of the part it hangs from: arms the chest, legs and feet the pelvis.
   */
  suggest(sample, p) {
    const now = sample?.at ?? 0;
    const torso = this.torso;
    torso.conf = sample ? this.torsoConfidence(sample) : 0;
    if (torso.conf) {
      const read = torsoYaw(p, this.axes, TUNE.torso);
      Object.assign(torso, { pelvis: read.pelvis, twist: read.twist, held: { ...read, conf: torso.conf }, goodAt: now });
    } else if (sample && torso.held && now - torso.goodAt < TUNE.hold) {
      Object.assign(torso, { pelvis: torso.held.pelvis, twist: torso.held.twist, conf: torso.held.conf });
    }
    const pelvisTurn = torso.conf ? torso.pelvis : 0, chestTurn = torso.conf ? torso.pelvis + torso.twist : 0;
    const undo = { pelvis: this.yaw(-pelvisTurn, new Quaternion()), chest: this.yaw(-chestTurn, new Quaternion()) };
    const redo = { pelvis: this.yaw(pelvisTurn, new Quaternion()), chest: this.yaw(chestTurn, new Quaternion()) };
    const frameOf = (e) => (e.kind === 'arm' ? 'chest' : 'pelvis');

    for (const e of this.entries) {
      e.conf = sample ? this.confidence(e, sample) : 0;
      e.roll = 0;
      if (e.conf && !this.direction(p, e)) e.conf = 0;
    }
    // Legs: two-bone IK to his ankle, in proportion, with the knee in front.
    for (const limb of this.limbs) {
      const { top, bottom } = limb;
      if (limb.kind !== 'leg' || !top.conf || !bottom?.conf) continue;
      const reach = bodyVector(this.axes, p[limb.root], p[limb.tip], _r);
      const knee = bodyVector(this.axes, p[limb.root], p[limb.joint], _k);
      const his = knee.length() + bodyVector(this.axes, p[limb.joint], p[limb.tip], _p).length();
      const front = this.axes.forward.clone().applyQuaternion(redo.pelvis);
      const solved = legIK(reach, knee, { upper: top.length, lower: bottom.length, his, front, pole: front });
      if (!solved) continue;
      top.suggestion.copy(solved.thigh);
      bottom.suggestion.copy(solved.shin);
    }
    // Feet: his heel→toe yaw and pitch, relative to the pelvis, applied to the rig's own foot.
    for (const e of this.feet) {
      e.yaw = 0;
      if (!e.conf) continue;
      const aim = footAim(p[e.a], p[e.b], this.axes, TUNE.foot.pitch0 * DEG);
      if (aim.length < 0.03) { e.conf = 0; continue; }
      e.yaw = MathUtils.clamp(wrap(aim.yaw - pelvisTurn), -TUNE.foot.yaw * DEG, TUNE.foot.yaw * DEG);
      const pitch = MathUtils.clamp(aim.pitch, -TUNE.foot.up * DEG, TUNE.foot.down * DEG);
      e.suggestion.copy(e.restDir).applyAxisAngle(this.axes.left, pitch).applyAxisAngle(this.axes.up, e.yaw);
      e.turn.setFromAxisAngle(this.axes.up, pelvisTurn + e.yaw).multiply(_y.setFromAxisAngle(this.axes.left, pitch));
    }
    for (const e of this.entries) {
      if (!e.conf || e.kind === 'foot') continue;
      e.suggestion.applyQuaternion(undo[frameOf(e)]);
      if (e.neutral && clampCone(e.suggestion, e.neutral, e.range.cone) > IMPLAUSIBLE) e.conf = 0;
      if (e.conf && e.neutral && e.range.back) clampBehind(e.suggestion, this.axes.forward, e.range.back);
    }
    for (const { top, bottom, foot } of this.limbs) {
      if (!top.conf || !bottom?.conf) continue;
      const hint = foot?.conf ? foot.yaw * TUNE.foot.kneeFollow : 0;
      top.roll = limitLimb(top.suggestion, bottom.suggestion, { rest: top.restDir, restFlex: top.restFlex, range: top.range, hint });
    }
    if (this.spine) this.spine.roll = torso.conf ? torso.twist / (1 + this.twistBones.length) : 0;
    for (const e of this.entries) {
      if (e.conf) {
        e.suggestion.applyQuaternion(redo[frameOf(e)]);
        e.held.copy(e.suggestion);
        e.heldConf = e.conf;
        e.heldRoll = e.roll;
        e.heldTurn?.copy(e.turn);
        e.goodAt = now;
      } else if (sample && e.goodAt > -Infinity && now - e.goodAt < TUNE.hold && limbPresent(sample, LIMB_OF[e.b])) {
        // A joint that just dropped below its gate holds its last good pose instead of snapping to idle.
        e.suggestion.copy(e.held);
        e.conf = e.heldConf;
        e.roll = e.heldRoll;
        e.turn?.copy(e.heldTurn);
      }
    }
  }

  apply(sample, dt) {
    const alpha = 1 - Math.exp(-dt / 0.042);
    this.weight += ((sample ? 1 : 0) - this.weight) * alpha;
    if (!sample && this.weight < 0.005) {
      this.weight = 0;
      for (const e of this.entries) { e.tracked = e.seen = false; e.weight = 0; e.goodAt = -Infinity; }
      Object.assign(this.torso, { weight: 0, seen: false, goodAt: -Infinity, held: null });
      this.hipsState.tracked = false;
      this.hipsState.shift = 0;
      this.twist = 0;
      return;
    }
    this.suggest(sample, sample && this.smooth(sample));
    // How strongly a fully trusted suggestion wins over the character's own animation.
    const follow = sample?.follow ?? settings.tracking.follow;
    const rotation = this.tilt.getWorldQuaternion(new Quaternion());
    const ground = TUNE.ground.on && this.soles.length > 0;
    const floor = ground ? this.lowestSole() : 0;
    this.applyTorso(alpha, follow, rotation);
    const desired = new Vector3(), target = new Quaternion(), inv = new Quaternion(), roll = new Quaternion();
    for (const e of this.entries) {
      const { bone } = e;
      e.idle.copy(bone.quaternion);
      // A bone the camera can't vouch for eases back to the character's own pose instead of guessing.
      e.seen = e.conf > 0 && (!e.parent || e.parent.seen);
      if (e.seen && e.turn) {
        target.copy(rotation).multiply(e.turn).multiply(e.restWorld).premultiply(bone.parent.getWorldQuaternion(inv).invert());
      } else if (e.seen) {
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
      if (e === this.spine) this.applyTwist();
    }
    if (!this.spine) this.applyTwist();
    if (ground) this.plantFeet(floor);
  }

  /** Turn the pelvis (and so the whole character) to face where his hips face. */
  applyTorso(alpha, follow, rotation) {
    const { torso, hips, hipsState: state } = this;
    if (!hips) return;
    state.idle.copy(hips.quaternion);
    state.idlePos.copy(hips.position);
    for (const t of this.twistBones) t.idle.copy(t.bone.quaternion);
    torso.seen = torso.conf > 0;
    torso.weight += ((torso.seen ? (TUNE.torso.full ? 1 : follow) * torso.conf : 0) - torso.weight) * alpha;
    // The up axis in the pelvis's parent frame.
    const up = _w.copy(this.axes.up).applyQuaternion(rotation).applyQuaternion(hips.parent.getWorldQuaternion(_h).invert()).normalize();
    // His turn replaces the idle clip's own pelvis yaw (Mixamo's idle stands ~60° off square); its sway and tilt stay.
    const target = torso.seen ? _q.setFromAxisAngle(up, torso.pelvis).multiply(withoutTwist(state.idle, up, _y)) : _q.copy(state.idle);
    if (!state.tracked) state.smoothed.copy(state.idle);
    state.smoothed.slerp(target, alpha);
    state.tracked = true;
    hips.quaternion.slerp(state.smoothed, this.weight * torso.weight);
    this.twist += ((torso.seen ? torso.twist : 0) - this.twist) * alpha;
  }

  /** Spread the waist twist over the spine bones above the first, each about its own length. */
  applyTwist() {
    if (!this.twistBones.length || !this.hipsState.tracked) return;
    const w = this.weight * this.torso.weight, share = this.twist / (1 + this.twistBones.length);
    for (const t of this.twistBones) {
      // Each bone's own twist becomes his share of the waist twist (the idle clip's twist is dropped while he is seen).
      const own = withoutTwist(_q.copy(t.bone.quaternion).invert(), t.axis, _h).invert();
      _q.copy(own).multiply(_y.setFromAxisAngle(t.axis, share));
      t.bone.quaternion.slerp(_q, w);
    }
  }

  /** Height of the lowest sole point along the body's up axis, in the tilt's frame. */
  lowestSole() {
    this.hips.updateWorldMatrix(true, true);
    let low = Infinity;
    for (const bone of this.soles) low = Math.min(low, this.tilt.worldToLocal(bone.getWorldPosition(_p)).dot(this.axes.up));
    return low;
  }

  /** Raise or lower the pelvis so the lowest foot stays on the floor the idle pose stands on. */
  plantFeet(floor) {
    const state = this.hipsState;
    const gap = MathUtils.clamp(floor - this.lowestSole(), -TUNE.ground.max, TUNE.ground.max);
    state.shift += (gap - state.shift) * TUNE.ground.rate;
    const shift = state.shift * this.weight;
    if (Math.abs(shift) < 1e-6) return;
    const parent = this.hips.parent;
    const from = parent.worldToLocal(this.hips.getWorldPosition(_p).clone());
    const to = parent.worldToLocal(this.tilt.localToWorld(this.tilt.worldToLocal(this.hips.getWorldPosition(_k)).addScaledVector(this.axes.up, shift)));
    this.hips.position.add(to.sub(from));
  }

  hand(side) {
    const name = side === 0 ? 'RightHand' : 'LeftHand';
    return this.bones.get(name)?.getWorldPosition(new Vector3());
  }
}

/** `q` with its twist about unit `axis` (in q's outer frame) removed, written into `out`: swing-twist decomposition q = twist · swing. */
function withoutTwist(q, axis, out) {
  const d = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  const twist = new Quaternion(axis.x * d, axis.y * d, axis.z * d, q.w);
  if (twist.lengthSq() < 1e-12) return out.copy(q);
  return out.copy(twist.normalize().invert().multiply(q));
}

function isBelow(bone, ancestor) {
  for (let node = bone.parent; node; node = node.parent) if (node === ancestor) return true;
  return false;
}
