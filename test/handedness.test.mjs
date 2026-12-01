import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { Bone, Group, Vector3 } from 'three';
import { TrackedPose } from '../src/animation/TrackedPose.js';
import { toAvatarSpace } from '../src/pose/PoseSource.js';

// Kevin faces the unmirrored S22 lens: his left side (MediaPipe 11, 13, 15, 23, ...)
// is on image-right with positive world x. The preview is mirrored by CSS only.
function camera(joints = {}) {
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
  const image = world.map(({ x, y, z }) => ({ x: 0.5 + x / 2, y: 0.45 + y / 2, z, visibility: 1 }));
  return { at: 0, world, image };
}

// Avatar facing +z with its left at +x; limbs hang straight down at rest.
function avatar() {
  const tilt = new Group();
  const bones = new Map();
  for (const [side, x] of [['Right', -0.2], ['Left', 0.2]]) {
    for (const [names, root, offsets] of [
      [[`${side}Arm`, `${side}ForeArm`, `${side}Hand`], [x, 1.5, 0], [0, -0.3, 0]],
      [[`${side}UpLeg`, `${side}Leg`, `${side}Foot`, `${side}ToeBase`], [x / 2, 1, 0], [0, -0.45, 0]]
    ]) {
      let parent = tilt;
      names.forEach((name, i) => {
        const bone = new Bone();
        bone.position.set(...(i === 0 ? root : i === 3 ? [0, 0, 0.15] : offsets));
        parent.add(bone);
        bones.set(name, bone);
        parent = bone;
      });
    }
  }
  tilt.updateMatrixWorld(true);
  const rest = new Map([...bones.values()].map((bone) => [bone, { quaternion: bone.quaternion.clone() }]));
  const rig = new TrackedPose({ bones, rest, axes: { left: new Vector3(1,0,0), up: new Vector3(0,1,0), forward: new Vector3(0,0,1) } }, tilt);
  const y = (name) => bones.get(name).getWorldPosition(new Vector3()).y;
  const run = (raw) => {
    for (let i = 0; i < 30; i++) {
      const sample = toAvatarSpace({ ...raw, at: i * 17 });
      rig.restore(); rig.apply(sample, 1/60); tilt.updateMatrixWorld(true);
    }
  };
  return { y, run };
}

test("the player's LEFT wrist above the left shoulder raises the avatar's LeftHand above its LeftArm", () => {
  const { y, run } = avatar();
  run(camera({ 13: [0.18,-0.75,0], 15: [0.18,-1,0] }));
  assert.ok(y('LeftHand') > y('LeftArm') + 0.4, `LeftHand ${y('LeftHand').toFixed(2)} vs LeftArm ${y('LeftArm').toFixed(2)}`);
  assert.ok(y('RightHand') < y('RightArm') - 0.4, 'RightHand stays down');
});

test("the player's LEFT knee raised lifts the avatar's LeftFoot, not the right", () => {
  const { y, run } = avatar();
  run(camera({ 25: [0.1,-0.05,-0.4], 27: [0.1,0.4,-0.4], 29: [0.1,0.45,-0.4], 31: [0.1,0.45,-0.55] }));
  assert.ok(y('LeftFoot') > y('RightFoot') + 0.2, `LeftFoot ${y('LeftFoot').toFixed(2)} vs RightFoot ${y('RightFoot').toFixed(2)}`);
});

test("a hand MediaPipe labels 'Left' on the unmirrored S22 frame stays Left, on pose wrist 15's side", async () => {
  // Run the real worker script with a stub landmarker. tasks-vision >= 0.10.5 labels
  // the subject's own hands on unmirrored input (mediapipe#6376): the player's left
  // hand sits image-right (x 0.6), next to pose landmark 15, and is labelled 'Left'.
  const posted = [];
  const left = Array.from({ length: 21 }, () => ({ x: 0.6, y: 0.3, z: 0 }));
  const right = Array.from({ length: 21 }, () => ({ x: 0.4, y: 0.3, z: 0 }));
  const self = {
    exports: {
      FilesetResolver: { forVisionTasks: async () => ({}) },
      HandLandmarker: { createFromOptions: async () => ({
        detectForVideo: () => ({ landmarks: [left, right], handedness: [[{ categoryName: 'Left' }], [{ categoryName: 'Right' }]] })
      }) }
    },
    postMessage: (message) => posted.push(message)
  };
  vm.runInNewContext(readFileSync(new URL('../src/force/sources/hand.worker.js', import.meta.url), 'utf8'),
    { self, OffscreenCanvas: class {} });
  await self.onmessage({ data: {} });
  await self.onmessage({ data: { bitmap: { close() {} }, at: 1 } });
  const { hands } = posted.at(-1);
  assert.deepEqual(hands.map((h) => [h.side, h.points[0][0]]), [['Left', 0.6], ['Right', 0.4]]);
  // The left-labelled hand sits on the same side as pose landmark 15, which drives LeftHand.
  assert.ok(Math.abs(hands[0].points[0][0] - camera().image[15].x) < 0.1);
});
