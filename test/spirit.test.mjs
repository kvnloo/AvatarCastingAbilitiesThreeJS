import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, BoxGeometry, Float32BufferAttribute, Group, MeshStandardMaterial, Quaternion, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { SpiritAang, limbGlow, spiritSample } from '../src/tutorial/spirit.js';
import { LAYER } from '../src/core/Layers.js';

/** A small Mixamo-named rig standing in for the loaded FBX: CharacterController's model, sitting snapshot and root. */
function playerAang() {
  const names = ['Hips', 'Spine', 'RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftForeArm', 'LeftHand'];
  const parent = { Spine: 'Hips', RightArm: 'Spine', RightForeArm: 'RightArm', RightHand: 'RightForeArm', LeftArm: 'Spine', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm' };
  const bones = new Map(names.map((n) => { const b = new Bone(); b.name = `mixamorig:${n}`; return [n, b]; }));
  for (const [child, p] of Object.entries(parent)) {
    bones.get(p).add(bones.get(child));
    bones.get(child).position.set(child.startsWith('Right') ? -0.2 : child.startsWith('Left') ? 0.2 : 0, 0.3, 0);
  }
  const geometry = new BoxGeometry(0.4, 1.7, 0.3, 1, 8, 1);
  const count = geometry.attributes.position.count;
  // Every vertex follows the right forearm (index 3) so its glow is easy to read back.
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Array(count).fill([3, 0, 0, 0]).flat(), 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(new Array(count).fill([1, 0, 0, 0]).flat(), 4));
  const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial());
  mesh.castShadow = mesh.receiveShadow = true; // as CharacterController prepares it
  mesh.layers.set(LAYER.WORLD);
  mesh.layers.enable(LAYER.CONTACT);
  const model = new Group();
  model.add(bones.get('Hips'), mesh);
  mesh.bind(new Skeleton([...bones.values()]));
  model.animations = [];
  const rest = new Map([...bones.values()].map((b) => [b, { quaternion: b.quaternion.clone(), position: b.position.clone(), world: new Quaternion() }]));
  const axes = { forward: new Vector3(0, 0, 1), up: new Vector3(0, 1, 0), left: new Vector3(1, 0, 0) };
  const root = new Group();
  root.add(model);
  return { model, mesh, root, albedo: null, sitting: { bones, rest, axes } };
}

const skinned = (object) => { const out = []; object.traverse((n) => { if (n.isSkinnedMesh) out.push(n); }); return out; };
const standing = () => Array.from({ length: 33 }, (_, i) => [i % 2 ? 0.2 : -0.2, i < 23 ? -1 : 0.5, 0]);

test('the spirit is a clone of the player\'s Aang: same mesh asset, its own skeleton', () => {
  const player = playerAang();
  const spirit = new SpiritAang(player);
  const meshes = skinned(spirit.root);
  assert.ok(meshes.length >= 1);
  for (const mesh of meshes) {
    assert.equal(mesh.geometry, player.mesh.geometry, 'shares the loaded FBX geometry, no new asset');
    assert.deepEqual(mesh.skeleton.bones.map((b) => b.name), player.mesh.skeleton.bones.map((b) => b.name), 'same rig');
    assert.ok(mesh.skeleton.bones.every((b, i) => b !== player.mesh.skeleton.bones[i]), 'posing the spirit never moves his Aang');
  }
  assert.equal(player.mesh.material.isMeshStandardMaterial, true, 'his Aang keeps its own material');
});

test('the spirit casts and receives no shadow and stays out of the depth and contact-shadow passes', () => {
  const spirit = new SpiritAang(playerAang());
  spirit.root.traverse((node) => {
    if (!node.isMesh) return;
    assert.equal(node.castShadow, false, `${node.name || node.type} casts no shadow`);
    assert.equal(node.receiveShadow, false);
    assert.ok(!node.layers.isEnabled(LAYER.WORLD) && !node.layers.isEnabled(LAYER.CONTACT), 'VFX layer only');
  });
});

test('it stands beside him on his floor, performs the guide, and fades out without one', () => {
  const player = playerAang();
  player.root.position.set(3, 0, -2);
  const spirit = new SpiritAang(player);
  const forearm = () => spirit.skins[0].limbs[3];
  // matchScore keys are his landmarks; 14/16 land on the avatar's 13/15, the rig's right forearm (as for his Aang).
  const guide = { points: standing(), joints: { 14: 1, 16: 1 } };
  for (let i = 0; i < 30; i++) spirit.update(1 / 30, guide, i * 33);
  assert.ok(spirit.root.visible);
  assert.equal(spirit.root.position.y, 0, 'same floor');
  assert.ok(spirit.root.position.x > 3.5 && Math.abs(spirit.root.position.z + 2) < 1, 'beside him, not on top of him');
  assert.ok(forearm() > 0.8, 'matched limb glows brighter');
  for (let i = 0; i < 30; i++) spirit.update(1 / 30, { ...guide, joints: { 14: 0.1, 16: 1 } }, 1000 + i * 33);
  assert.ok(forearm() < -0.5, 'the limb he has wrong turns warm');
  for (let i = 0; i < 60; i++) spirit.update(1 / 30, null, 3000 + i * 33);
  assert.equal(spirit.root.visible, false);
});

test('the form goes through the same avatar-space mapping as his Aang\'s live pose', () => {
  const points = standing();
  points[15] = [0.4, -2, 0.1]; // his left wrist raised
  const sample = spiritSample(points, 0);
  assert.deepEqual([sample.world[16].x, sample.world[16].y], [-0.4, -2], 'toAvatarSpace: twin landmark, x reflected');
  assert.ok(sample.smoothing < 0.1, 'authored form is barely filtered');
  const bones = ['RightForeArm', 'LeftForeArm', 'Spine'].map((n) => Object.assign(new Bone(), { name: `mixamorig:${n}` }));
  assert.deepEqual(limbGlow(bones, { 15: 0 }), [0, -1, 0], 'his wrist 15 is avatar 16: the rig\'s left forearm');
});
