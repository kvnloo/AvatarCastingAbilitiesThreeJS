import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Vector3 } from 'three';
import { TrackedPose } from '../src/animation/TrackedPose.js';
import { PoseGestures } from '../src/pose/PoseGestures.js';
import { toAvatarSpace } from '../src/pose/PoseSource.js';

// A small avatar facing +z (its left is +x), every limb hanging straight down
// at rest, feet pointing forward.
function avatar() {
  const tilt = new Group();
  const bones = new Map();
  const chain = (names, root, offsets) => {
    let parent = root;
    names.forEach((name, i) => {
      const bone = new Bone();
      bone.position.set(...offsets[i]);
      parent.add(bone);
      bones.set(name, bone);
      parent = bone;
    });
  };
  for (const [side, x] of [['Right', -0.2], ['Left', 0.2]]) {
    chain([`${side}Arm`, `${side}ForeArm`, `${side}Hand`], tilt, [[x, 1.5, 0], [0, -0.3, 0], [0, -0.3, 0]]);
    chain([`${side}UpLeg`, `${side}Leg`, `${side}Foot`, `${side}ToeBase`], tilt,
      [[x / 2, 1, 0], [0, -0.45, 0], [0, -0.45, 0], [0, 0, 0.15]]);
  }
  tilt.updateMatrixWorld(true);
  const rest = new Map([...bones.values()].map((bone) => [bone, { quaternion: bone.quaternion.clone() }]));
  const rig = new TrackedPose({ bones, rest, axes: { left: new Vector3(1,0,0), up: new Vector3(0,1,0), forward: new Vector3(0,0,1) } }, tilt);
  const at = (name) => bones.get(name).getWorldPosition(new Vector3());
  const frame = (sample) => { rig.restore(); rig.apply(sample, 1/60); tilt.updateMatrixWorld(true); };
  return { rig, at, frame };
}

// A raw MediaPipe frame from an unmirrored camera: the player faces the lens, so
// their right side (12, 14, 16, ...) is on image-left with negative world x.
function camera(at, joints = {}, visibility = () => 1) {
  const points = {
    11: [0.18,-0.5,0], 12: [-0.18,-0.5,0], 13: [0.18,-0.25,0], 14: [-0.18,-0.25,0],
    15: [0.18,0,0], 16: [-0.18,0,0], 23: [0.1,0,0], 24: [-0.1,0,0],
    25: [0.1,0.45,0], 26: [-0.1,0.45,0], 27: [0.1,0.9,0], 28: [-0.1,0.9,0],
    29: [0.1,0.95,0], 30: [-0.1,0.95,0], 31: [0.1,0.95,-0.15], 32: [-0.1,0.95,-0.15], ...joints
  };
  const world = Array.from({ length: 33 }, (_, i) => {
    const [x, y, z] = points[i] ?? [0, -0.7, 0];
    return { x, y, z, visibility: 1 };
  });
  const image = world.map(({ x, y, z }, i) => ({ x: 0.5 + x / 2, y: 0.45 + y / 2, z, visibility: visibility(i) }));
  return { at, aspect: 16/9, world, image };
}

test('mirrored camera fixture: the player raising their RIGHT arm raises the avatar RIGHT arm and casts from its right hand', () => {
  const { rig, at, frame } = avatar();
  const right = at('RightHand').y, left = at('LeftHand').y;
  const raised = toAvatarSpace(camera(0, { 14: [-0.18,-0.75,0], 16: [-0.18,-1,0] }));
  for (let i = 0; i < 30; i++) frame(raised);
  assert.ok(at('RightHand').y > right + 1.1, `avatar right hand raised (${at('RightHand').y.toFixed(2)})`);
  assert.ok(Math.abs(at('LeftHand').y - left) < 0.01, 'avatar left hand stays down');

  const classify = new PoseGestures();
  const forward = { 14: [-0.18,-0.48,-0.23], 16: [-0.18,-0.46,-0.46] };
  classify.update(toAvatarSpace(camera(0, { 14: [-0.22,-0.29,0], 16: [-0.2,-0.22,-0.12] })));
  const cast = classify.update(toAvatarSpace(camera(145, forward)));
  assert.equal(cast?.gesture, 'punch');
  assert.equal(rig.hand(cast.side).x, at('RightHand').x, 'punch anchors on the avatar right hand');
  assert.ok(cast.aim.x < 0, 'aim follows the avatar right hand (screen left, avatar faces the viewer)');
});

// Deterministic noise so the fixture is stable run to run.
function noise(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

function standStill({ legVisibility, legsOutOfFrame = false }) {
  const { at, frame } = avatar();
  const rest = Object.fromEntries(['RightFoot', 'LeftFoot', 'RightToeBase', 'LeftToeBase', 'RightHand', 'LeftHand'].map((n) => [n, at(n)]));
  const rand = noise(7);
  const legs = new Set([25,26,27,28,29,30,31,32]);
  const track = {};
  // 3 s at the live ~15 Hz sample rate, rendered at 60 fps; ±2 cm landmark noise.
  let sample;
  for (let tick = 0; tick < 180; tick++) {
    if (tick % 4 === 0) {
      const raw = camera(tick / 4 * 66, {}, (i) => legs.has(i) ? legVisibility(rand) : 1);
      for (const p of raw.world) { p.x += 0.02 * rand(); p.y += 0.02 * rand(); p.z += 0.02 * rand(); }
      if (legsOutOfFrame) for (const i of [27,28,29,30,31,32]) raw.image[i].y = 1.05;
      sample = toAvatarSpace(raw);
    }
    frame(sample);
    if (tick >= 60) for (const n of Object.keys(rest)) (track[n] ??= []).push(at(n));
  }
  const spread = (points) => {
    const mean = points.reduce((s, p) => s.add(p), new Vector3()).divideScalar(points.length);
    return Math.sqrt(points.reduce((s, p) => s + p.distanceToSquared(mean), 0) / points.length);
  };
  const drift = (n) => Math.max(...track[n].map((p) => p.distanceTo(rest[n])));
  return { spread: (n) => spread(track[n]), drift };
}

test('jitter fixture: low-visibility or out-of-frame legs stay at rest while the player stands still', () => {
  // Visibility hovering around the old 0.55 cutoff used to flip each leg between tracked and idle every frame.
  const flicker = standStill({ legVisibility: (rand) => 0.5 + 0.15 * rand() });
  for (const n of ['RightFoot', 'LeftFoot', 'RightToeBase', 'LeftToeBase']) {
    assert.ok(flicker.drift(n) < 1e-6, `${n} held at rest (drift ${flicker.drift(n)})`);
  }
  // Confident knees but ankles below the frame edge: the legs are out of frame.
  const cropped = standStill({ legVisibility: () => 0.95, legsOutOfFrame: true });
  for (const n of ['RightFoot', 'LeftFoot', 'RightToeBase', 'LeftToeBase']) {
    assert.ok(cropped.drift(n) < 1e-6, `${n} held at rest when out of frame (drift ${cropped.drift(n)})`);
  }
});

test('jitter fixture: tracked joints of a still player stay within about 1 cm', () => {
  // Unfiltered, this fixture shakes hands ~2.3 cm and toes ~2.4 cm.
  const still = standStill({ legVisibility: () => 0.95 });
  for (const [n, cm] of [['RightHand', 1], ['LeftHand', 1], ['RightFoot', 1], ['LeftFoot', 1], ['RightToeBase', 1.5], ['LeftToeBase', 1.5]]) {
    assert.ok(still.spread(n) < cm / 100, `${n} spread ${(still.spread(n) * 100).toFixed(2)} cm`);
  }
});
