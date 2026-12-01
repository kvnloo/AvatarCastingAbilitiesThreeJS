import { Euler, Quaternion, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { MOVE } from './Rules.js';

// Torso yaw, pitch, bank; sidestep, crouch, advance; off-hand reach (out, up, forward).
const READY = [0, .08, 0, 0, .035, 0, .37, .96, .24];
const GUARD = [-.31, .27, -.12, .06, .13, -.02, .16, 1.30, .39];
const GRAB = [-.23, .19, -.16, -.08, .09, .08, .36, 1.46, .53];
const BODY_CLIPS = {
  right: [MOVE.right.duration, [[.42, .07, .2, .05, .07, 0, .33, 1.24, .3], [1.08, -.1, .31, .16, .10, -.06, .26, 1.35, .49], [-.87, .34, -.27, -.15, .15, .20, .52, 1.13, .1], READY]],
  left: [MOVE.left.duration, [[-.58, -.1, -.18, -.11, .03, -.03, .40, 1.32, .2], [-.97, -.23, -.33, -.16, .08, -.1, .52, 1.34, .11], [.92, .23, .27, .17, .16, .14, .17, 1.14, .58], READY]],
  overhead: [MOVE.overhead.duration, [[.27, -.24, .08, .04, 0, -.10, .32, 1.57, .32], [.14, -.46, .03, .02, 0, -.14, .22, 1.79, .26], [-.12, .59, .04, -.02, .22, .22, .22, 1.14, .61], READY]],
  guard: [MOVE.guard.duration, [GUARD], true],
  parry: [MOVE.parry.duration, [GUARD, [-.49, .35, -.23, .12, .16, .05, .16, 1.30, .51], [.66, .05, .24, -.14, .04, .18, .46, 1.02, .16], READY]],
  deflect: [MOVE.deflect.duration, [GUARD, [-.66, .05, -.31, .11, .11, -.10, .31, 1.40, .36], [-.49, -.36, -.17, .13, .025, .09, .53, 1.52, .18], READY]],
  push: [.62, [[-.30, -.27, .14, .05, .045, -.10, .22, 1.31, .23], [.64, .49, -.25, -.22, .15, .26, .47, 1.39, .79], [.46, .39, -.18, -.19, .12, .18, .48, 1.35, .68], READY]],
  pull: [.65, [[.54, .33, -.20, -.14, .14, .17, .45, 1.33, .76], [-.59, -.44, .29, .18, .08, -.11, .24, 1.21, .16], [-.48, -.21, .13, .12, .10, -.06, .28, 1.15, .22], READY]],
  grab: [.38, [[.06, .25, -.25, -.10, .08, .11, .50, 1.15, .63], GRAB], true],
  throw: [.72, [[-.91, -.29, .31, .14, .08, -.11, .53, 1.79, .14], [.87, .42, -.35, -.22, .16, .27, .49, 1.63, .77], [.51, .48, -.39, -.19, .15, .14, .40, 1.08, .64], READY]],
  drop: [.40, [[-.16, .21, -.17, -.08, .11, .06, .41, 1.02, .53], READY]]
};

function sampleBody(id, time, from, out) {
  const [duration, frames] = BODY_CLIPS[id];
  const t = Math.min(frames.length, Math.max(0, time / duration * frames.length));
  const i = Math.min(frames.length - 1, Math.floor(t));
  const a = i === 0 ? from : frames[i - 1], b = frames[i];
  const f = t - i, u = f*f*(3-2*f);
  for (let j=0;j<a.length;j++) out[j] = a[j] + (b[j]-a[j])*u;
  return out;
}

const X = new Vector3(1,0,0);
const Y = new Vector3(0,1,0);
const at = (bone) => bone.getWorldPosition(new Vector3());
const q = new Quaternion();
const e = new Euler();
const bend = new Vector3(), axis = new Vector3();

function pointBone(bone, localAxis, direction) {
  bone.parent.getWorldQuaternion(q).invert();
  const target = direction.clone().applyQuaternion(q).normalize();
  const current = localAxis.clone().applyQuaternion(bone.quaternion);
  bone.quaternion.premultiply(q.setFromUnitVectors(current, target));
}

function limb(a, b, c) {
  const ab = b.position.clone().normalize(), bc = c.position.clone().normalize();
  const upper = at(a).distanceTo(at(b)), lower = at(b).distanceTo(at(c));
  const reach = upper + lower - .001;
  const solve = (target, pole) => {
    const start = at(a);
    axis.subVectors(target, start);
    const distance = Math.max(.002, Math.min(axis.length(), reach));
    axis.normalize();
    bend.copy(pole).addScaledVector(axis, -pole.dot(axis)).normalize();
    const along = (upper*upper-lower*lower+distance*distance)/(2*distance);
    bend.multiplyScalar(Math.sqrt(Math.max(0, upper*upper-along*along))).addScaledVector(axis, along);
    pointBone(a, ab, bend);
    pointBone(b, bc, start.addScaledVector(axis, distance).sub(at(b)));
  };
  return { solve, reach, root:a };
}

export class DojoAvatar {
  constructor({model, forwardAxis}, arena) {
    this.model = clone(model);
    this.model.name = 'DojoAvatar';
    this.materials = new Map();
    const shade = (material) => {
      if (!this.materials.has(material)) {
        const copy = material.clone();
        copy.color.multiplyScalar(.39);
        copy.envMapIntensity = .24;
        this.materials.set(material,copy);
      }
      return this.materials.get(material);
    };
    this.model.traverse((node) => {
      if (!node.isSkinnedMesh) return;
      node.castShadow = node.receiveShadow = false;
      node.material = Array.isArray(node.material) ? node.material.map(shade) : shade(node.material);
    });
    this.position = this.model.position.clone();
    this.heading = Math.atan2(forwardAxis.x, forwardAxis.z);
    arena.add(this.model);
    this.model.updateMatrixWorld(true);
    this.bones = new Map();
    this.model.traverse((node) => {
      if (node.isBone) this.bones.set(node.name.split(':').pop().replace(/^mixamorig/i,''), node);
    });
    const bone = (name) => this.bones.get(name);
    this.rest = [...this.bones.values()].map((b) => [b,b.quaternion.clone()]);
    this.spine = bone('Spine2');
    this.arms = ['Right','Left'].map((side) => limb(bone(`${side}Arm`),bone(`${side}ForeArm`),bone(`${side}Hand`)));
    this.legs = ['Right','Left'].map((side) => limb(bone(`${side}UpLeg`),bone(`${side}Leg`),bone(`${side}Foot`)));
    this.hands = ['Right','Left'].map((side) => bone(`${side}Hand`));
    this.handAxis = ['Right','Left'].map((side) => bone(`${side}HandMiddle1`).position.clone().normalize());
    this.fingers = ['Right','Left'].map((side) => ['Index','Middle','Ring','Pinky'].flatMap((digit) => [1,2,3].map((n) => bone(`${side}Hand${digit}${n}`))).filter(Boolean));
    this.feet = ['Right','Left'].map((side) => bone(`${side}Foot`));
    this.footHeight = arena.worldToLocal(at(this.feet[0])).y;
    this.arena = arena;
    this.reset();
  }

  reset() {
    this.clip = null;
    this.pose = [...READY];
    this.ready = [...READY];
  }

  play(id, at) {
    this.clip = { id, at, from:[...this.pose] };
  }

  update({time,left,guard,grab,tracked,blade}) {
    const clip = this.clip;
    if (clip?.id) {
      const [duration,,hold] = BODY_CLIPS[clip.id];
      if (time-clip.at >= duration && (!hold || !(clip.id === 'guard' ? guard : grab))) {
        this.clip = { id:null, at:time, from:[...this.pose] };
      }
    } else if (!clip && (guard || grab)) this.play(grab ? 'grab' : 'guard', time);
    const active = this.clip;
    if (active?.id) sampleBody(active.id, time-active.at, active.from, this.pose);
    else {
      const f = active ? Math.min(1,(time-active.at)/.20) : 1;
      const u = f*f*(3-2*f);
      const breath = Math.sin(time*5)*.014;
      this.ready[1] = READY[1]+breath;
      this.ready[4] = READY[4]+breath*.45;
      if (active && f >= 1) this.clip = null;
      this.ready.forEach((v,i) => { this.pose[i] = active ? active.from[i]+(v-active.from[i])*u : v; });
    }
    const [yaw,pitch,bank,step,crouch,advance,out,up,reach] = this.pose;
    const side = left ? -1 : 1, hand = left ? 1 : 0, off = 1-hand;
    for (const [bone,r] of this.rest) bone.quaternion.copy(r);
    this.model.position.copy(this.position).add(new Vector3(side*(-.08+step*.50),-crouch,.37-advance*.52));
    const heading = Math.PI-this.heading;
    this.model.rotation.y = heading + side*(.61+yaw*.50);
    const follow = tracked ? .29*blade.dir.x : 0;
    this.spine.quaternion.multiply(q.setFromEuler(e.set(-pitch,yaw*.38*side-follow,bank*side+follow*.42)));
    this.model.updateMatrixWorld(true);
    const world = (x,y,z) => this.arena.localToWorld(new Vector3(x,y,z));
    const grip = blade.base.clone().addScaledVector(blade.dir,-.18);
    const across = new Vector3(side,.25,-.45);
    across.addScaledVector(blade.dir,-across.dot(blade.dir));
    if (across.lengthSq() < .02) across.copy(Y).addScaledVector(blade.dir,-blade.dir.y);
    across.normalize();
    const wrist = this.arena.localToWorld(grip.clone().addScaledVector(across,-.055));
    // Give the shoulder room to follow the hilt without moving the blade's collision path.
    const arm = this.arms[hand];
    const extension = wrist.clone().sub(at(arm.root));
    const excess = extension.length() - (arm.reach - .035);
    if (excess > 0) this.model.position.addScaledVector(extension.normalize(),excess);
    this.legs[hand].solve(world(side*(.17+Math.max(step,0)*.65),this.footHeight,.61+advance*.20),new Vector3(side*.20,0,-1));
    this.legs[off].solve(world(side*(-.39+Math.min(step,0)*.65),this.footHeight,.20-advance*.63),new Vector3(-side*.19,0,-1));
    for (const [i,foot] of this.feet.entries()) pointBone(foot,this.bones.get(i === 0 ? 'RightToeBase' : 'LeftToeBase').position.clone().normalize(),new Vector3(i === 0 ? .20 : -.26,-.26,-1));
    arm.solve(wrist,new Vector3(side, -.65,.25));
    this.arms[off].solve(world(-side*out,up,.37-reach),new Vector3(-side,-.65,.15));
    pointBone(this.hands[hand],this.handAxis[hand],across);
    pointBone(this.hands[off], this.handAxis[off],new Vector3(-side*.27,grab ? .37 : .20,-1));
    for (const finger of this.fingers[hand]) finger.quaternion.multiply(q.setFromAxisAngle(X,side*.72));
    if (grab) for (const finger of this.fingers[off]) finger.quaternion.multiply(q.setFromAxisAngle(Y,side*.48));
    this.gripCenter = this.arena.worldToLocal(at(this.hands[hand])).addScaledVector(across,.055);
    this.gripError = this.gripCenter.distanceTo(grip);
    this.offHand = this.arena.worldToLocal(at(this.hands[off]));
  }

  dispose() {
    this.model.removeFromParent();
    for (const material of this.materials.values()) material.dispose();
    const skeletons = new Set();
    this.model.traverse((node) => { if (node.isSkinnedMesh) skeletons.add(node.skeleton); });
    for (const skeleton of skeletons) skeleton.dispose();
  }
}
