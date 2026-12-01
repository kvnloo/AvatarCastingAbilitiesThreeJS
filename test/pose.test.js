import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Vector3 } from 'three';
import { PoseGestures } from '../src/pose/PoseGestures.js';
import { TrackedPose } from '../src/animation/TrackedPose.js';

function pose(at, joints = {}, hidden = []) {
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const points = {
    11: [0.18,-0.5,0], 12: [-0.18,-0.5,0], 13: [0.22,-0.29,0], 14: [-0.22,-0.29,0],
    15: [0.20,-0.22,-0.12], 16: [-0.20,-0.22,-0.12], 23: [0.13,0,0], 24: [-0.13,0,0],
    25: [0.13,0.43,0], 26: [-0.13,0.43,0], 27: [0.13,0.86,0], 28: [-0.13,0.86,0], ...joints
  };
  for (const [i, [x,y,z]] of Object.entries(points)) Object.assign(world[i], { x, y, z });
  const image = world.map(({ x, y, z }, i) => ({ x: 0.5 + x/2, y: 0.5 + y/2, z, visibility: hidden.includes(i) ? 0 : 1 }));
  return { at, aspect: 16/9, world, image };
}

const jab = {13: [0.18,-0.48,-0.23], 15: [0.18,-0.46,-0.46]};
const twoHands = { ...jab, 14: [-0.18,-0.48,-0.23], 16: [-0.18,-0.46,-0.46] };
for (const [label, before, after, element, gesture] of [
  ['single punch', {}, jab, 'fire', 'punch'],
  ['two-hand push', {}, twoHands, 'water', 'push'],
  ['two-hand pull', twoHands, {}, 'water', 'pull'],
  ['foot lift', {}, {27:[0.13,0.64,0]}, 'earth', 'lift'],
  ['stomp', {27:[0.13,0.64,0]}, {}, 'earth', 'lift'],
  ['lateral arm sweep', {13:[0.06,-0.47,-0.1],15:[-0.18,-0.45,-0.1]},
    {13:[0.42,-0.47,-0.1],15:[0.64,-0.45,-0.1]}, 'wind', 'push']
]) {
  test(`${label} casts only ${element}`, () => {
    const classify = new PoseGestures();
    assert.equal(classify.update(pose(0, before)), null);
    const cast = classify.update(pose(145, after));
    assert.equal(cast?.element, element);
    assert.equal(cast?.gesture, gesture);
    for (let at = 160; at < 1250; at += 40) assert.equal(classify.update(pose(at, after)), null);
  });
}

test('two-arm cues select distinct catalog forms and cast paths', () => {
  const spread = {15:[0.48,-0.7,-0.12],16:[-0.48,-0.7,-0.12]};
  const lowSpread = {15:[0.48,-0.2,-0.12],16:[-0.48,-0.2,-0.12]};
  const closeHigh = {15:[0.2,-0.55,-0.2],16:[-0.2,-0.55,-0.2]};
  const openHigh = {15:[0.52,-0.55,-0.2],16:[-0.52,-0.55,-0.2]};
  const crossHigh = {15:[-0.12,-0.55,-0.2],16:[0.12,-0.55,-0.2]};
  const paths = [];
  for (const [before, after, id] of [
    [{}, spread, 'water-octopus'], [openHigh, crossHigh, 'air-shield'], [closeHigh, lowSpread, 'fire-flame-ring']
  ]) {
    const classifier = new PoseGestures();
    assert.equal(classifier.update(pose(0, before)), null);
    const cast = classifier.update(pose(145, after));
    assert.equal(cast?.id, id);
    assert.ok(cast.path.length > 5);
    paths.push(JSON.stringify(cast.path));
  }
  assert.equal(new Set(paths).size, 3);
});

test('occlusion or tracking loss does not trigger an old punch', () => {
  const classify = new PoseGestures();
  classify.update(pose(0));
  assert.equal(classify.update(pose(145, jab, [15])), null);
  classify.update(null);
  assert.equal(classify.update(pose(185, jab)), null);
  const stale = new PoseGestures();
  stale.update(pose(0));
  assert.equal(stale.update(pose(400, jab)), null);
});

test('rig drives the right arm from avatar-space landmarks 11/13/15 and returns to idle on loss', () => {
  const tilt = new Group();
  const arm = new Bone(), forearm = new Bone(), hand = new Bone();
  tilt.add(arm);
  arm.add(forearm);
  forearm.add(hand);
  forearm.position.y = hand.position.y = -1;
  const bones = new Map([['RightArm', arm], ['RightForeArm', forearm], ['RightHand', hand]]);
  const rest = new Map([...bones.values()].map((bone) => [bone, { quaternion: bone.quaternion.clone() }]));
  const rig = new TrackedPose({ bones, rest, axes: { left: new Vector3(1,0,0), up: new Vector3(0,1,0), forward: new Vector3(0,0,1) } }, tilt);
  // Full follow: the arm goes all the way to the suggestion (the default leaves some of the idle clip in).
  const raised = { ...pose(20, {13:[0.18,-0.72,0],15:[0.18,-0.94,0]}), follow: 1 };
  for (let i = 0; i < 30; i++) { rig.restore(); rig.apply(raised, 1/60); }
  assert.ok(rig.hand(0).y > 1.95);
  for (let i = 0; i < 30; i++) { rig.restore(); rig.apply(null, 1/60); }
  assert.ok(rig.hand(0).y < -1.95);
});
