import { Quaternion, Vector3 } from 'three';

const up = new Vector3(0, 1, 0);
const radians = Math.PI / 180;
const interval = 1 / 52;

export class BodyFusion {
  pose = new Quaternion();
  headBase = null;
  phoneBase = null;
  gravity = null;
  museMode = null;
  phoneMode = null;
  lastMuse = -Infinity;

  pushMuse({ data, at, mode }) {
    if (this.museMode !== mode || at - this.lastMuse > 350) {
      this.pose.identity();
      this.headBase = null;
      this.gravity = null;
    }
    this.museMode = mode;
    this.lastMuse = at;
    if (data.kind === 'accel') {
      const measured = new Vector3(...data.values.at(-1));
      const g = measured.length();
      this.gravity = g > 0.85 && g < 1.15 ? measured.normalize() : null;
      if (!this.headBase && this.gravity) this.pose.setFromUnitVectors(this.gravity, up);
    } else {
      for (const value of data.values) {
        const axis = new Vector3(...value);
        const magnitude = axis.length();
        if (magnitude) {
          this.pose.multiply(new Quaternion().setFromAxisAngle(axis.divideScalar(magnitude), magnitude * radians * interval)).normalize();
        }
        if (this.gravity) {
          const observed = this.gravity.clone().applyQuaternion(this.pose);
          const correction = new Quaternion().setFromUnitVectors(observed, up);
          this.pose.premultiply(new Quaternion().slerp(correction, 0.02)).normalize();
        }
      }
      this.headBase ??= this.pose.clone().invert();
    }
  }

  recenter(phone) {
    this.headBase = this.pose.clone().invert();
    this.phoneBase = phone ? new Quaternion().fromArray(phone.data).invert() : null;
  }

  head(muse) {
    return muse && this.headBase ? this.headBase.clone().multiply(this.pose) : new Quaternion();
  }

  aim(hand, phone, pointer) {
    if (!phone) {
      this.phoneBase = null;
      return hand ?? pointer;
    }
    const pose = new Quaternion().fromArray(phone.data).normalize();
    if (!this.phoneBase || this.phoneMode !== phone.mode) this.phoneBase = pose.clone().invert();
    this.phoneMode = phone.mode;
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.phoneBase.clone().multiply(pose));
    const z = Math.max(0.4, -forward.z);
    const base = hand ?? { x: 0, y: 0 };
    const clamp = (x) => Math.max(-1, Math.min(1, x));
    return { x: clamp(base.x + forward.x / z), y: clamp(base.y + forward.y / z) };
  }
}

export function handPose({ side, points }) {
  const wrist = points[0];
  const palm = points[9];
  const distance = (p) => Math.hypot(p[0] - wrist[0], p[1] - wrist[1]);
  const size = Math.max(0.001, distance(palm));
  const fingers = [8, 12, 16, 20].filter((index) => distance(points[index]) / size > 1.55).length;
  return { side, x: 1 - palm[0] * 2, y: 1 - palm[1] * 2, size, open: fingers >= 3, fist: fingers <= 1 };
}

export class GestureClassifier {
  history = new Map();
  last = -Infinity;
  recentered = false;
  motion = null;
  windup = null;

  update(hands, at) {
    this.motion = null;
    this.windup = null;
    const twoPalms = hands.length === 2 && hands.every((hand) => hand.open && hand.y > 0.55);
    if (twoPalms) {
      this.history.clear();
      if (!this.recentered) {
        this.recentered = true;
        return 'recenter';
      }
      return null;
    }
    this.recentered = false;
    for (const side of this.history.keys()) {
      if (!hands.some((hand) => hand.side === side)) this.history.delete(side);
    }
    let gesture = null;
    for (const hand of hands) {
      const poses = this.history.get(hand.side) ?? [];
      while (poses.length && at - poses[0].at > 240) poses.shift();
      const start = poses[0];
      poses.push({ ...hand, at });
      this.history.set(hand.side, poses);
      if (!start || at - this.last < 600) continue;
      const depth = hand.size / start.size;
      const rise = hand.y - start.y;
      const fist = hand.fist && start.fist;
      const open = hand.open && start.open;
      if ((fist && depth > 1.08) || (open && (rise > 0.07 || depth > 1.08 || depth < 0.92))) this.windup ??= hand.side;
      if (at - start.at < 60) continue;
      if (fist && depth > 1.27) gesture = 'punch';
      else if (open && rise > 0.22) gesture = 'lift';
      else if (open && depth > 1.23) gesture = 'push';
      else if (open && depth < 0.79) gesture = 'pull';
      if (gesture) {
        const travel = gesture === 'lift' ? Math.abs(hand.y - start.y) : Math.abs(Math.log(depth));
        this.motion = { hand, speed: travel / ((at - start.at) / 1000) };
        break;
      }
    }
    if (gesture) {
      this.last = at;
      this.windup = null;
      this.history.clear();
    }
    return gesture;
  }
}
