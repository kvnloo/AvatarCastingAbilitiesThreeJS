import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Vector3 } from 'three';
import { Hysteresis, BodyPresence, HandPresence, presenceCue, PRESENCE_MS } from '../src/pose/presence.js';
import { PoseGestures } from '../src/pose/PoseGestures.js';
import { TrackedPose } from '../src/animation/TrackedPose.js';

// Avatar-space frame: everyone in frame unless `out` (indices pushed off-image).
function frame(at, joints = {}, out = []) {
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const points = {
    11: [0.18,-0.5,0], 12: [-0.18,-0.5,0], 13: [0.22,-0.29,0], 14: [-0.22,-0.29,0],
    15: [0.20,-0.22,-0.12], 16: [-0.20,-0.22,-0.12], 23: [0.13,0,0], 24: [-0.13,0,0],
    25: [0.13,0.43,0], 26: [-0.13,0.43,0], 27: [0.13,0.86,0], 28: [-0.13,0.86,0], ...joints
  };
  for (const [i, [x,y,z]] of Object.entries(points)) Object.assign(world[i], { x, y, z });
  const image = world.map(({ x, y, z }, i) => ({ x: out.includes(i) ? 1.2 : 0.5 + x/2, y: 0.5 + y/2, z, visibility: 1 }));
  return { at, aspect: 16/9, world, image };
}

test('presence flips only after the raw answer holds for ~300 ms, and counts each return', () => {
  const gate = new Hysteresis();
  assert.equal(PRESENCE_MS, 300);
  assert.equal(gate.update(true, 0), false);
  assert.equal(gate.update(true, 290), false);
  assert.equal(gate.update(true, 300), true);
  assert.equal(gate.epoch, 1);
  // A 250 ms dropout is ignored.
  gate.update(false, 400);
  assert.equal(gate.update(false, 650), true);
  assert.equal(gate.update(true, 680), true);
  // A sustained exit stops tracking at 300 ms; the return needs another 300 ms.
  gate.update(false, 1000);
  assert.equal(gate.update(false, 1290), true);
  assert.equal(gate.update(false, 1300), false);
  gate.update(true, 2000);
  assert.equal(gate.update(true, 2299), false);
  assert.equal(gate.update(true, 2300), true);
  assert.equal(gate.epoch, 2);
});

test('one arm leaving the frame gates only that limb; leaving entirely gates the body', () => {
  const presence = new BodyPresence();
  for (let at = 0; at <= 300; at += 30) presence.update(frame(at).image, at);
  assert.equal(presence.body.present, true);
  // The player's right wrist (avatar 15) leaves the frame.
  let state;
  for (let at = 330; at <= 660; at += 30) state = presence.update(frame(at, {}, [15]).image, at);
  assert.equal(state.present, true);
  assert.equal(state.limbs.rightArm.present, false);
  assert.equal(state.limbs.leftArm.present, true);
  assert.equal(presenceCue(state), 'Right arm out of frame');
  // Walk out: nothing tracked.
  for (let at = 690; at <= 1020; at += 30) state = presence.update(undefined, at);
  assert.equal(state.present, false);
  assert.equal(presenceCue(state), 'Out of frame');
});

test('a confident torso that is not upright (the dog on the live S22 feed) is not a player', () => {
  const presence = new BodyPresence();
  const dog = frame(0).image;
  // Landmarks MediaPipe reported on the empty room (11:11 live recording): hips above shoulders.
  for (const [i, x, y] of [[11, 0.63, 0.60], [12, 0.58, 0.61], [23, 0.58, 0.28], [24, 0.56, 0.28], [15, 0.58, 0.92], [16, 0.57, 0.94]]) {
    Object.assign(dog[i], { x, y, visibility: 0.99 });
  }
  for (let at = 0; at <= 1000; at += 30) presence.update(dog, at);
  assert.equal(presence.body.present, false);
});

test('an out-of-frame arm drives no moves', () => {
  const jab = {13: [0.18,-0.48,-0.23], 15: [0.18,-0.46,-0.46]};
  const gone = { present: true, epoch: 1, limbs: { rightArm: { present: false, epoch: 1 }, leftArm: { present: true, epoch: 1 },
    rightLeg: { present: true, epoch: 1 }, leftLeg: { present: true, epoch: 1 } } };
  const blind = new PoseGestures();
  blind.update({ ...frame(0), presence: gone });
  assert.equal(blind.update({ ...frame(145, jab), presence: gone }), null);
  const live = new PoseGestures();
  live.update(frame(0));
  assert.equal(live.update(frame(145, jab))?.gesture, 'punch');
});

test('rig restarts smoothing on return instead of easing in from where the player left', () => {
  const tilt = new Group();
  const arm = new Bone(), forearm = new Bone(), hand = new Bone();
  tilt.add(arm); arm.add(forearm); forearm.add(hand);
  forearm.position.y = hand.position.y = -1;
  const bones = new Map([['RightArm', arm], ['RightForeArm', forearm], ['RightHand', hand]]);
  const rest = new Map([...bones.values()].map((bone) => [bone, { quaternion: bone.quaternion.clone() }]));
  const rig = new TrackedPose({ bones, rest, axes: { left: new Vector3(1,0,0), up: new Vector3(0,1,0), forward: new Vector3(0,0,1) } }, tilt);
  const presence = (epoch, arm = epoch) => ({ present: true, epoch, limbs: { rightArm: { present: true, epoch: arm },
    leftArm: { present: true, epoch }, rightLeg: { present: true, epoch }, leftLeg: { present: true, epoch } } });
  const wrist = (at, y, p) => rig.smooth({ ...frame(at, { 15: [0.2, y, 0] }), presence: p })[15].y;
  wrist(0, -0.2, presence(1));
  wrist(33, -0.2, presence(1));
  // Same epoch: a jump is smoothed (one-euro lag).
  assert.ok(Math.abs(wrist(66, -0.9, presence(1)) + 0.9) > 0.05);
  // Arm came back (limb epoch bumped) within 500 ms: its filter starts at the raw point, no snap or drift.
  assert.equal(wrist(99, 0.4, presence(1, 2)), 0.4);
  // Whole body came back: every filter starts fresh too.
  assert.equal(wrist(132, -0.6, presence(2, 2)), -0.6);
});

test('a hand leaving the frame is held briefly, then dropped alone', () => {
  const hand = (side, x) => ({ side, points: Array.from({ length: 21 }, (_, i) => [x + i * 0.005, 0.5, 0]) });
  const hands = new HandPresence();
  let shown;
  for (let at = 0; at <= 300; at += 30) shown = hands.filter([hand('Left', 0.2), hand('Right', 0.6)], at);
  assert.deepEqual(shown.map((h) => h.side).sort(), ['Left', 'Right']);
  // Right hand slides off the edge: held (last in-frame reading) for the grace, then gone.
  const edge = hand('Right', 0.97);
  shown = hands.filter([hand('Left', 0.2), edge], 330);
  assert.equal(shown.find((h) => h.side === 'Right').points[0][0], 0.6);
  for (let at = 360; at <= 660; at += 30) shown = hands.filter([hand('Left', 0.2), edge], at);
  assert.deepEqual(shown.map((h) => h.side), ['Left']);
  // Back in frame: returns after ~300 ms.
  for (let at = 690; at < 990; at += 30) shown = hands.filter([hand('Left', 0.2), hand('Right', 0.6)], at);
  assert.deepEqual(shown.map((h) => h.side), ['Left']);
  shown = hands.filter([hand('Left', 0.2), hand('Right', 0.6)], 990);
  assert.deepEqual(shown.map((h) => h.side).sort(), ['Left', 'Right']);
});
