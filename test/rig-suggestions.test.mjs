import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Vector3 } from 'three';
import { TrackedPose, RANGE } from '../src/animation/TrackedPose.js';
import { authoredMove, moveSample } from '../src/animation/authoredMoves.js';
import { toAvatarSpace } from '../src/pose/PoseSource.js';

// Tracking suggests the avatar's pose; it never breaks the character. A small avatar facing +z
// (its left is +x), limbs hanging straight down at rest, segments 0.3 (arms) and 0.45 (legs).
function avatar() {
  const tilt = new Group();
  const bones = new Map();
  const chain = (names, offsets) => {
    let parent = tilt;
    names.forEach((name, i) => {
      const bone = new Bone();
      bone.position.set(...offsets[i]);
      parent.add(bone);
      bones.set(name, bone);
      parent = bone;
    });
  };
  for (const [side, x] of [['Right', -0.2], ['Left', 0.2]]) {
    chain([`${side}Arm`, `${side}ForeArm`, `${side}Hand`], [[x, 1.5, 0], [0, -0.3, 0], [0, -0.3, 0]]);
    chain([`${side}UpLeg`, `${side}Leg`, `${side}Foot`], [[x / 2, 1, 0], [0, -0.45, 0], [0, -0.45, 0]]);
  }
  tilt.updateMatrixWorld(true);
  const rest = new Map([...bones.values()].map((bone) => [bone, { quaternion: bone.quaternion.clone() }]));
  const rig = new TrackedPose({ bones, rest, axes: { left: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, 0, 1) } }, tilt);
  const at = (name) => bones.get(name).getWorldPosition(new Vector3());
  // Hold one pose for a second of frames at 60 fps (fresh timestamps, so the landmark filters settle on it).
  let clock = 0;
  const hold = (sample, frames = 60) => {
    for (let i = 0; i < frames; i++) {
      rig.restore();
      rig.apply({ ...sample, at: clock += 1000 / 60 }, 1 / 60);
      tilt.updateMatrixWorld(true);
    }
  };
  const dir = (from, to) => at(to).sub(at(from)).normalize();
  return { rig, at, hold, dir };
}

// A camera frame of a player standing square to the lens (MediaPipe world: x = player's left,
// y down, -z toward the camera, so a hand reaching forward has a smaller z). Player 12/14/16
// is his right arm, which drives the avatar's right arm.
function player(at, joints = {}, visibility = () => 1) {
  const points = {
    11: [0.18, -0.5, 0], 12: [-0.18, -0.5, 0], 13: [0.18, -0.25, 0], 14: [-0.18, -0.25, 0],
    15: [0.18, 0, 0], 16: [-0.18, 0, 0], 23: [0.1, 0, 0], 24: [-0.1, 0, 0],
    25: [0.1, 0.45, 0], 26: [-0.1, 0.45, 0], 27: [0.1, 0.9, 0], 28: [-0.1, 0.9, 0], ...joints
  };
  const world = Array.from({ length: 33 }, (_, i) => {
    const [x, y, z] = points[i] ?? [0, -0.7, 0];
    return { x, y, z, visibility: 1 };
  });
  const image = world.map(({ x, y, z }, i) => ({ x: 0.5 + x / 2, y: 0.45 + y / 2, z, visibility: visibility(i) }));
  return { ...toAvatarSpace({ at, aspect: 16 / 9, world, image }), follow: 1 };
}

const degrees = (a, b) => a.angleTo(b) * 180 / Math.PI;
const forward = new Vector3(0, 0, 1);

test('elbows fold only to the front: a reading bent backwards comes out straight', () => {
  const { hold, dir } = avatar();
  hold(player(0, { 16: [-0.18, -0.05, 0.2] })); // his right wrist swung 40° behind the elbow
  const fore = dir('RightForeArm', 'RightHand');
  assert.ok(degrees(dir('RightArm', 'RightForeArm'), fore) < 2, 'right elbow straight, not hyperextended');
  assert.ok(fore.dot(forward) > -0.02, `forearm not pointing back (${fore.dot(forward).toFixed(3)})`);

  hold(player(40, { 16: [-0.18, -0.05, -0.2] })); // the same bend, to the front, is a real elbow bend
  assert.ok(degrees(dir('RightArm', 'RightForeArm'), dir('RightForeArm', 'RightHand')) > 35, 'a forward bend still follows him');
});

test('knees fold only to the back: a shin kicked forward past straight comes out straight', () => {
  const { hold, dir } = avatar();
  hold(player(0, { 27: [0.1, 0.85, -0.2] })); // his left shin pointing forward of the thigh
  assert.ok(degrees(dir('LeftUpLeg', 'LeftLeg'), dir('LeftLeg', 'LeftFoot')) < 2, 'left knee straight');
  hold(player(40, { 27: [0.1, 0.85, 0.2] })); // heel back: a real knee bend
  const shin = dir('LeftLeg', 'LeftFoot');
  assert.ok(degrees(dir('LeftUpLeg', 'LeftLeg'), shin) > 20 && shin.dot(forward) < 0, 'knee bends backwards like a knee');
});

test('shoulders stay in their natural range: an arm reading straight behind the back is pulled in', () => {
  const { hold, dir } = avatar();
  hold(player(0, { 14: [-0.18, -0.5, 0.25], 16: [-0.18, -0.5, 0.5] })); // his right arm horizontal, behind him
  const upper = dir('RightArm', 'RightForeArm');
  const neutral = new Vector3(-Math.cos(Math.PI / 6), 0, Math.sin(Math.PI / 6));
  assert.ok(degrees(upper, neutral) <= RANGE.arm.cone + 0.5, `upper arm ${degrees(upper, neutral).toFixed(1)}° from neutral`);
  assert.ok(upper.dot(forward) >= -Math.sin(RANGE.arm.back * Math.PI / 180) - 1e-3, `at most ${RANGE.arm.back}° behind the body (${upper.dot(forward).toFixed(3)})`);
});

test('bones keep their length however stretched the landmarks are', () => {
  const { hold, at } = avatar();
  const length = (a, b) => at(a).distanceTo(at(b));
  const segments = [['RightArm', 'RightForeArm', 0.3], ['RightForeArm', 'RightHand', 0.3], ['LeftUpLeg', 'LeftLeg', 0.45], ['LeftLeg', 'LeftFoot', 0.45]];
  // His right arm three times too long and his left knee far off to the side.
  hold(player(0, { 14: [-0.9, -0.5, -0.3], 16: [-1.6, -0.4, -0.9], 25: [0.6, 0.3, -0.2], 27: [0.7, 1.4, 0.3] }));
  assert.ok(at('RightHand').distanceTo(new Vector3(-0.2, 0.9, 0)) > 0.1, 'the arm did move');
  for (const [a, b, rest] of segments) assert.ok(Math.abs(length(a, b) - rest) < 1e-6, `${a}→${b} ${length(a, b)} vs ${rest}`);
});

test('a limb the camera barely sees keeps the character\'s own pose', () => {
  const { hold, at } = avatar();
  const rest = at('RightHand');
  hold(player(0, { 14: [-0.18, -0.75, 0], 16: [-0.18, -1, 0] }, (i) => [12, 14, 16].includes(i) ? 0.3 : 1));
  assert.ok(at('RightHand').distanceTo(rest) < 1e-6, 'low-confidence right arm stays at its idle pose');
});

test('an impossible reading is ignored, not obeyed: an arm through the chest keeps its idle pose', () => {
  const { hold, at } = avatar();
  const rest = at('RightHand');
  // His right arm straight across to his left side, through the torso: 150° from a natural reach.
  hold(player(0, { 14: [0.07, -0.5, 0], 16: [0.32, -0.5, 0] }));
  assert.ok(at('RightHand').distanceTo(rest) < 1e-6, 'implausible right arm stays at idle');
});

test('the default follow is a suggestion: a raised arm rises most of the way, with some of the idle clip left in', () => {
  const full = avatar(), suggested = avatar();
  const raised = player(0, { 14: [-0.18, -0.75, 0], 16: [-0.18, -1, 0] });
  full.hold(raised);
  suggested.hold({ ...raised, follow: undefined });
  const rise = (a) => a.at('RightHand').y - 0.9;
  assert.ok(rise(suggested) > 0.75 * rise(full) && rise(suggested) < rise(full) - 0.01,
    `suggested rise ${rise(suggested).toFixed(3)} vs full ${rise(full).toFixed(3)}`);
});

test('a recognized form plays its authored move with the casting hand, whatever his bones were doing', () => {
  const strike = (side) => {
    const { hold, at } = avatar();
    const move = authoredMove('fire-blast', side, 0);
    hold(moveSample(move, 0));
    return { right: at('RightHand'), left: at('LeftHand') };
  };
  assert.equal(authoredMove('not-a-move', 0, 0), null);
  const right = strike(0), left = strike(1);
  assert.ok(right.right.z > right.left.z + 0.05, 'cast with the right hand: the right hand leads');
  assert.ok(left.left.z > left.right.z + 0.05, 'cast with the left hand: the left hand leads');
  assert.ok(Math.abs(right.right.z - left.left.z) < 1e-6, 'one move, mirrored');
});
