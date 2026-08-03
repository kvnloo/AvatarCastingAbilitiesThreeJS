import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Quaternion, Vector3 } from 'three';
import { TrackedPose, TUNE } from '../src/animation/TrackedPose.js';
import { torsoYaw, legIK, footAim } from '../src/animation/retarget.js';
import { toAvatarSpace } from '../src/pose/PoseSource.js';
import { subject } from '../tools/rig-loop/subject.mjs';

// A Mixamo-shaped avatar facing +z (its left is +x): Hips → Spine → Spine1 → Spine2 → arms,
// Hips → thighs → shins → feet → toes. Segments match the synthetic player (subject.mjs).
function avatar() {
  const tilt = new Group();
  const bones = new Map();
  const add = (name, parent, offset) => {
    const bone = new Bone();
    bone.position.set(...offset);
    (parent ? bones.get(parent) : tilt).add(bone);
    bones.set(name, bone);
  };
  add('Hips', null, [0, 0.95, 0]);
  add('Spine', 'Hips', [0, 0.1, 0]); add('Spine1', 'Spine', [0, 0.15, 0]); add('Spine2', 'Spine1', [0, 0.15, 0]);
  add('Neck', 'Spine2', [0, 0.1, 0]);
  for (const [side, x] of [['Right', -1], ['Left', 1]]) {
    add(`${side}Arm`, 'Spine2', [0.18 * x, 0.1, 0]); add(`${side}ForeArm`, `${side}Arm`, [0, -0.29, 0]); add(`${side}Hand`, `${side}ForeArm`, [0, -0.27, 0]);
    add(`${side}UpLeg`, 'Hips', [0.1 * x, 0, 0]); add(`${side}Leg`, `${side}UpLeg`, [0, -0.43, 0]); add(`${side}Foot`, `${side}Leg`, [0, -0.43, 0]);
    add(`${side}ToeBase`, `${side}Foot`, [0, -0.07, 0.12]); add(`${side}Toe_End`, `${side}ToeBase`, [0, 0, 0.06]);
  }
  tilt.updateMatrixWorld(true);
  const rest = new Map([...bones.values()].map((bone) => [bone, { quaternion: bone.quaternion.clone() }]));
  const axes = { left: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, 0, 1) };
  const rig = new TrackedPose({ bones, rest, axes }, tilt);
  const at = (name) => bones.get(name).getWorldPosition(new Vector3());
  let clock = 0;
  // Hold one pose at 60 fps; the idle "clip" resets every bone first, as the mixer does.
  const hold = (pose, frames = 60, options = {}) => {
    for (let i = 0; i < frames; i++) {
      rig.restore();
      clock += 1000 / 60;
      rig.apply(pose && { ...toAvatarSpace(subject(pose, { at: clock, ...options })), follow: 1 }, 1 / 60);
      tilt.updateMatrixWorld(true);
    }
  };
  const dir = (from, to) => at(to).sub(at(from)).normalize();
  const turn = (name) => {
    const q = bones.get(name).quaternion.clone().multiply(rest.get(bones.get(name)).quaternion.clone().invert());
    return 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI * Math.sign(q.y || 1);
  };
  return { rig, at, hold, dir, turn, bones, axes };
}

const flatYaw = (v) => Math.atan2(v.x, v.z) * 180 / Math.PI; // + toward the avatar's left
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a.toFixed(1)} vs ${b.toFixed(1)}`);
const avatarPoints = (pose) => toAvatarSpace(subject(pose)).world;
const axes = { left: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, 0, 1) };

test('torso yaw comes from the depth of the shoulder and hip lines, not image x alone', () => {
  for (const pelvis of [-80, -45, 0, 30, 60, 90]) {
    const read = torsoYaw(avatarPoints({ pelvis }), axes);
    near(Math.abs(read.pelvis * 180 / Math.PI), Math.abs(pelvis), 0.5, `pelvis turn ${pelvis}°`);
    near(read.twist * 180 / Math.PI, 0, 0.5, 'no waist twist when the whole body turns');
  }
  const twisted = torsoYaw(avatarPoints({ pelvis: 10, twist: 35 }), axes);
  near(Math.abs(twisted.twist * 180 / Math.PI), 35, 0.5, 'waist twist from shoulders against hips');
  const over = torsoYaw(avatarPoints({ twist: 80 }), axes);
  near(Math.abs(over.twist * 180 / Math.PI), TUNE.torso.twist, 0.01, 'twist clamped to the spine\'s range');
});

test('turning his whole body turns the character; twisting at the waist twists only the spine', () => {
  const body = avatar();
  body.hold({ pelvis: 60 });
  near(Math.abs(body.turn('Hips')), 60, 3, 'pelvis follows a 60° turn');
  // He turned to his left: his right shoulder came toward the camera, so the avatar's (mirrored) right shoulder comes forward too.
  assert.ok(body.at('RightArm').z > body.at('LeftArm').z + 0.2, 'avatar right shoulder forward');
  const facing = flatYaw(body.dir('LeftUpLeg', 'RightUpLeg').cross(new Vector3(0, 1, 0)).negate());
  near(Math.abs(facing), 60, 3, 'the character faces 60° away from the camera');

  const waist = avatar();
  waist.hold({ twist: 40 });
  near(waist.turn('Hips'), 0, 1.5, 'the pelvis stays square when only the chest turns');
  const shoulders = waist.dir('LeftArm', 'RightArm');
  near(Math.abs(flatYaw(shoulders) - flatYaw(new Vector3(-1, 0, 0))) % 360, 40, 4, 'shoulder line twists 40°');
  const hipsLine = waist.dir('LeftUpLeg', 'RightUpLeg');
  near(Math.abs(hipsLine.z), 0, 0.03, 'hip line still square to the camera');
});

test('leg IK: knees bend forward only and every bone keeps its length through a lunge, a step and a squat', () => {
  const { hold, at, dir } = avatar();
  const length = (a, b) => at(a).distanceTo(at(b));
  const rest = { thigh: length('LeftUpLeg', 'LeftLeg'), shin: length('LeftLeg', 'LeftFoot') };
  for (const pose of [
    { legs: { left: { flex: 60, knee: 80 }, right: { flex: -15, knee: 20 } } }, // lunge
    { legs: { left: { flex: 25, knee: 10 }, right: { abduct: 15 } } }, // step and wide stance
    { crouch: 0, legs: { left: { flex: 70, knee: 110 }, right: { flex: 70, knee: 110 } } } // squat
  ]) {
    hold(pose);
    for (const side of ['Left', 'Right']) {
      near(length(`${side}UpLeg`, `${side}Leg`), rest.thigh, 1e-6, `${side} thigh length`);
      near(length(`${side}Leg`, `${side}Foot`), rest.shin, 1e-6, `${side} shin length`);
      const thigh = dir(`${side}UpLeg`, `${side}Leg`), shin = dir(`${side}Leg`, `${side}Foot`);
      // The knee is ahead of the hip→ankle line: the shin turns back from the thigh, never forward.
      const kneeAhead = at(`${side}Leg`).sub(at(`${side}UpLeg`)).projectOnPlane(at(`${side}Foot`).sub(at(`${side}UpLeg`)).normalize());
      assert.ok(kneeAhead.z >= -1e-3, `${side} knee in front of the leg (${kneeAhead.z.toFixed(3)})`);
      assert.ok(thigh.angleTo(shin) < 2.7, `${side} knee within its bend`);
    }
  }
  // The lunge's front knee is clearly bent (over 60°), the stance foot out to the side.
  hold({ legs: { left: { flex: 60, knee: 80 } } });
  assert.ok(dir('LeftUpLeg', 'LeftLeg').angleTo(dir('LeftLeg', 'LeftFoot')) * 180 / Math.PI > 60, 'lunge knee bends');
  hold({ legs: { right: { abduct: 20 } } });
  assert.ok(at('RightFoot').x < at('RightUpLeg').x - 0.08, 'wide stance: the foot goes out');
});

test('two-bone IK solves to the rig\'s lengths in proportion and never bends the knee backwards', () => {
  const front = new Vector3(0, 0, 1);
  const reach = new Vector3(0, -0.7, 0.2), knee = new Vector3(0, -0.4, 0.25);
  const { thigh, shin, reach: d } = legIK(reach, knee, { upper: 0.5, lower: 0.4, his: 0.86, front, pole: front });
  const ankle = thigh.clone().multiplyScalar(0.5).addScaledVector(shin, 0.4);
  near(ankle.length(), d, 1e-6, 'ankle lands at the solved reach');
  near(ankle.clone().normalize().angleTo(reach.clone().normalize()), 0, 1e-6, 'ankle on his hip→ankle line');
  assert.ok(thigh.z > ankle.clone().normalize().z * thigh.dot(ankle.clone().normalize()), 'knee forward');
  // His knee read behind the leg: the leg comes out straight, not bent backwards.
  const back = legIK(reach, new Vector3(0, -0.4, 0.02), { upper: 0.5, lower: 0.4, his: 0.86, front, pole: front });
  near(back.thigh.angleTo(back.shin), 0, 1e-6, 'hyperextended reading → straight leg');
});

test('foot yaw and pitch come from heel and foot_index: toes point where his do', () => {
  for (const toe of [-40, -15, 0, 20, 45]) {
    const p = avatarPoints({ legs: { left: { toe }, right: { toe: -toe } } });
    // Avatar 30/32 are the avatar's left heel/toe = his left foot, mirrored.
    const aim = footAim(p[30], p[32], axes);
    near(Math.abs(aim.yaw * 180 / Math.PI), Math.abs(toe), 0.5, `toe yaw ${toe}°`);
    near(aim.pitch * 180 / Math.PI, 0, 0.5, 'flat foot');
  }
  near(footAim(...[30, 32].map((i) => avatarPoints({ legs: { left: { pitch: 30 } } })[i]), axes).pitch * 180 / Math.PI, 30, 0.5, 'toes down');

  const { hold, at, bones } = avatar();
  const toeYaw = (side) => flatYaw(at(`${side}Toe_End`).sub(at(`${side}Foot`)));
  hold({ legs: { left: { toe: 35 }, right: { toe: -30 } } }); // both toes out
  near(Math.abs(toeYaw('Left')), 35, 3, 'left toes turn 35°');
  near(Math.abs(toeYaw('Right')), 30, 3, 'right toes turn 30°');
  assert.ok(Math.sign(toeYaw('Left')) === -Math.sign(toeYaw('Right')), 'toes out on both sides, not both one way');
  hold({ legs: { left: { toe: 0 }, right: { toe: 0 } } });
  near(toeYaw('Left'), 0, 2, 'toes back to front');
  hold({ legs: { left: { toe: 90 } } });
  near(Math.abs(toeYaw('Left')), TUNE.foot.yaw, 3, 'toe-out clamped to the ankle and hip range');
  assert.ok(bones.get('LeftFoot'));
});

test('a joint whose confidence drops holds its last good pose, then eases back to idle', () => {
  const { hold, at } = avatar();
  hold(null, 5);
  const idle = at('LeftHand');
  const raised = { arms: { left: { raise: 90 } } };
  hold(raised);
  const up = at('LeftHand');
  assert.ok(up.distanceTo(idle) > 0.3, 'the arm rose');
  // His left arm's visibility collapses (avatar 12/14/16 = his raw 11/13/15).
  const blind = (i) => ([11, 13, 15].includes(i) ? 0.2 : 0.95);
  hold(raised, 12, { visibility: blind }); // 200 ms
  assert.ok(at('LeftHand').distanceTo(up) < 0.02, `held, not snapped (${at('LeftHand').distanceTo(up).toFixed(3)})`);
  hold(raised, 60, { visibility: blind }); // a second later
  assert.ok(at('LeftHand').distanceTo(idle) < 0.02, 'eases back to the idle pose once the hold runs out');
});

test('feet stay on the floor: a squat lowers the pelvis instead of lifting the feet, a straight leg never sinks', () => {
  const { hold, at } = avatar();
  hold(null, 5);
  const sole = () => Math.min(at('LeftToe_End').y, at('RightToe_End').y, at('LeftFoot').y, at('RightFoot').y);
  const floor = sole();
  hold({ legs: { left: { flex: 70, knee: 110 }, right: { flex: 70, knee: 110 } } }, 120);
  near(sole(), floor, 0.01, 'squat: feet on the floor');
  assert.ok(at('Hips').y < 0.95 - 0.15, 'the pelvis dropped');
  hold({ legs: { left: { flex: 50, knee: 90 }, right: {} } }, 120); // one knee up
  near(sole(), floor, 0.01, 'one leg lifted: the standing foot carries the floor');
  hold({}, 120);
  near(at('Hips').y, 0.95, 0.01, 'standing: the pelvis is back at its height');
});
