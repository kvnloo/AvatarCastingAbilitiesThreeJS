import { Vector3, Quaternion } from 'three';
import { visible } from '../pose/PoseSource.js';

const arms = [
  ['RightArm', 'RightForeArm', 11, 13], ['RightForeArm', 'RightHand', 13, 15],
  ['LeftArm', 'LeftForeArm', 12, 14], ['LeftForeArm', 'LeftHand', 14, 16]
];
const legs = [
  ['RightUpLeg', 'RightLeg', 23, 25], ['RightLeg', 'RightFoot', 25, 27], ['RightFoot', 'RightToeBase', 29, 31],
  ['LeftUpLeg', 'LeftLeg', 24, 26], ['LeftLeg', 'LeftFoot', 26, 28], ['LeftFoot', 'LeftToeBase', 30, 32]
];
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

export class TrackedPose {
  weight = 0;
  constructor({ bones, rest, axes }, tilt) {
    this.tilt = tilt;
    this.bones = bones;
    this.axes = axes;
    this.entries = [['Spine', 'Spine1', null, null], ...arms, ...legs].flatMap(([name, child, a, b]) => {
      const bone = bones.get(name);
      const next = bones.get(child);
      if (!bone || next?.parent !== bone) return [];
      const bind = rest.get(bone).quaternion;
      return [{ bone, bind, axis: next.position.clone().normalize().applyQuaternion(bind), a, b,
        smoothed: new Quaternion(), idle: new Quaternion(), tracked: false }];
    });
  }

  restore() {
    for (const e of this.entries) if (e.tracked) e.bone.quaternion.copy(e.idle);
  }

  apply(sample, dt) {
    const alpha = 1 - Math.exp(-dt / 0.042);
    this.weight += ((sample ? 1 : 0) - this.weight) * alpha;
    if (!sample && this.weight < 0.005) {
      this.weight = 0;
      for (const e of this.entries) e.tracked = false;
      return;
    }
    const rotation = this.tilt.getWorldQuaternion(new Quaternion());
    const desired = new Vector3(), target = new Quaternion(), inv = new Quaternion();
    for (const e of this.entries) {
      const { bone, a, b } = e;
      e.idle.copy(bone.quaternion);
      const tracked = sample && (a === null || visible(sample.image[a]) && visible(sample.image[b]));
      if (tracked) {
        const p = sample.world;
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
