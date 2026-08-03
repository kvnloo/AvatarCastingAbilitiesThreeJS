import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Vector3 } from 'three';
import { BODY_JOINTS, bodySkeleton } from '../src/pose/bodySkeleton.js';
import { TrackedPose } from '../src/animation/TrackedPose.js';

const twelve = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

function landmarks(hidden = []) {
  const world = Array.from({ length: 33 }, (_, i) => ({ x: (i % 2 ? -0.15 : 0.15), y: i < 23 ? -0.4 : 0.4 + (i - 23) * 0.1, z: 0, visibility: 1 }));
  const image = world.map(({ x, y, z }, i) => ({ x: 0.5 + x / 2, y: 0.5 + y / 2, z, visibility: hidden.includes(i) ? 0.1 : 0.95 }));
  return { at: 0, aspect: 16 / 9, world, image };
}

test('pose landmarks produce the 12 body joints in the camera overlay', () => {
  const { joints, links } = bodySkeleton(landmarks().image);
  assert.deepEqual(joints.map((j) => j.index), twelve);
  assert.deepEqual(new Set(joints.map((j) => j.name)), new Set(Object.values(BODY_JOINTS)));
  for (const name of ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'])
    assert.equal(joints.filter((j) => j.name.endsWith(name)).length, 2, name);
  assert.equal(links.length, 12);
  for (const [a, b] of links) assert.ok(twelve.includes(a) && twelve.includes(b));
});

test('occluded joints and their bones are left off the overlay', () => {
  const { joints, links } = bodySkeleton(landmarks([25]).image);
  assert.equal(joints.length, 11);
  assert.ok(!joints.some((j) => j.name === 'left knee'));
  assert.ok(!links.some((link) => link.includes(25)));
  assert.deepEqual(bodySkeleton(undefined), { joints: [], links: [] });
});

test('pose landmarks drive all 12 body joints on the avatar rig', () => {
  const tilt = new Group();
  const bones = new Map();
  const chain = (parent, ...names) => names.reduce((up, name, i) => {
    const bone = new Bone();
    if (i) bone.position.y = -1;
    up.add(bone);
    bones.set(name, bone);
    return bone;
  }, parent);
  chain(tilt, 'Spine', 'Spine1');
  for (const side of ['Right', 'Left']) {
    chain(tilt, `${side}Arm`, `${side}ForeArm`, `${side}Hand`);
    chain(tilt, `${side}UpLeg`, `${side}Leg`, `${side}Foot`, `${side}ToeBase`);
  }
  const rest = new Map([...bones.values()].map((bone) => [bone, { quaternion: bone.quaternion.clone() }]));
  const rig = new TrackedPose({ bones, rest, axes: { left: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, 0, 1) } }, tilt);
  const driven = new Set(rig.entries.flatMap(({ a, b }) => [a, b]));
  for (const joint of twelve) assert.ok(driven.has(joint), `rig ignores ${BODY_JOINTS[joint]}`);
  const sample = landmarks();
  for (let i = 0; i < 20; i++) { rig.restore(); rig.apply(sample, 1 / 60); }
  for (const { bone } of rig.entries) assert.ok(Number.isFinite(bone.quaternion.w));
});
