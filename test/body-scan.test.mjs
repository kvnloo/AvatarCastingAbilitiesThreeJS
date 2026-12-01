import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group, Vector3 } from 'three';
import { freshScan, advanceScan, framing, loadProfile, saveProfile, parseProfile, fitToProfile, markCue, PROFILE_KEY } from '../src/calibration/bodyScan.js';
import { TrackedPose } from '../src/animation/TrackedPose.js';
import { toAvatarSpace } from '../src/pose/PoseSource.js';

// An avatar-space body with known proportions (metres): shoulders 0.40 wide, hips 0.30, torso 0.50,
// upper arm 0.30, forearm 0.25, thigh 0.45, shin 0.45. Image = 0.5 + world × 0.45 (head to feet ≈ 0.74 of frame).
const L = { upperArm: 0.3, forearm: 0.25, thigh: 0.45, shin: 0.45 };
function body({ arms = 'down', raise = null, face = true, scale = 0.45, feet = true } = {}) {
  const p = { 0: [0, -0.75, -0.1], 2: [0.03, -0.78, -0.1], 5: [-0.03, -0.78, -0.1],
    11: [0.2, -0.5, 0], 12: [-0.2, -0.5, 0], 23: [0.15, 0, 0], 24: [-0.15, 0, 0],
    25: [0.15, 0.45, 0], 26: [-0.15, 0.45, 0], 27: [0.15, 0.9, 0], 28: [-0.15, 0.9, 0],
    29: [0.15, 0.95, 0], 30: [-0.15, 0.95, 0], 31: [0.15, 0.95, -0.1], 32: [-0.15, 0.95, -0.1] };
  for (const [s, e, w, sign] of [[11, 13, 15, 1], [12, 14, 16, -1]]) {
    if (arms === 't') { p[e] = [sign * 0.5, -0.5, 0]; p[w] = [sign * 0.75, -0.5, 0]; }
    else { p[e] = [sign * 0.2, -0.2, 0]; p[w] = [sign * 0.2, 0.05, 0]; }
    if (raise === w) { p[e] = [sign * 0.2, -0.8, 0]; p[w] = [sign * 0.2, -1.05, 0]; }
  }
  const world = Array.from({ length: 33 }, (_, i) => {
    const [x, y, z] = p[i] ?? [0, -0.7, 0];
    const hidden = (!face && [2, 5].includes(i)) || (!feet && i >= 25);
    return { x, y, z, visibility: hidden ? 0.1 : 1 };
  });
  const image = world.map(({ x, y, z, visibility }) => ({ x: 0.5 + x * scale, y: 0.5 + y * scale, z, visibility }));
  return { world, image };
}

function run(scan, frames, ms, from) {
  let t = from;
  for (const end = from + ms; t < end; t += 33) scan = advanceScan(scan, { at: t, ...frames() }, t);
  return [scan, t];
}

test('scan from a fixture: frame check, left side, T-pose hold → lengths, shoulder width, facing, floor, centre', () => {
  let scan = freshScan(), t = 0;
  [scan, t] = run(scan, () => body(), 900, t);
  assert.equal(scan.step, 'left');
  [scan, t] = run(scan, () => body({ raise: 16 }), 600, t);
  assert.equal(scan.step, 'hold');
  assert.equal(scan.swap, false, 'raising his left lifted avatar-left 16: labels already match');
  assert.equal(scan.facing, 'camera');
  [scan, t] = run(scan, () => body({ arms: 't' }), 1600, t);
  assert.equal(scan.step, 'done');
  const p = scan.profile;
  for (const [k, v] of Object.entries(L)) assert.ok(Math.abs(p.segments[k] - v) < 1e-9, `${k} ${p.segments[k]}`);
  assert.ok(Math.abs(p.shoulderWidth - 0.4) < 1e-9);
  assert.ok(Math.abs(p.hipWidth - 0.3) < 1e-9);
  assert.ok(Math.abs(p.torso - 0.5) < 1e-9);
  assert.ok(Math.abs(p.floor - (0.5 + 0.95 * 0.45)) < 1e-9, `floor ${p.floor}`);
  assert.ok(Math.abs(p.center - 0.5) < 1e-9);
  assert.ok(parseProfile(p), 'the scan result is a valid stored profile');
});

test('raising the left hand lifts the other label: the scan locks a side swap; a hidden face reads as facing away', () => {
  let scan = freshScan(), t = 0;
  [scan, t] = run(scan, () => body(), 900, t);
  [scan, t] = run(scan, () => body({ raise: 15, face: false }), 600, t);
  assert.equal(scan.step, 'hold');
  assert.equal(scan.swap, true, 'his left hand arrived labelled as avatar-right 15');
  assert.equal(scan.facing, 'away');
});

test('framing tells him exactly what to fix, and a broken hold restarts', () => {
  assert.match(framing(body({ feet: false }).image).cue, /feet/);
  assert.equal(framing(body({ scale: 0.55 }).image).cue, 'Step back a little');
  assert.equal(framing(body({ scale: 0.3 }).image).cue, 'Come a step closer');
  assert.equal(framing(body().image).ok, true);
  let scan = freshScan(), t = 0;
  [scan, t] = run(scan, () => body(), 500, t);
  [scan, t] = run(scan, () => body({ feet: false }), 100, t);
  assert.equal(scan.progress, 0);
  assert.equal(scan.step, 'frame');
});

test('profile persists: save → load round-trips; garbage reads as no profile', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  let scan = freshScan(), t = 0;
  [scan, t] = run(scan, () => body(), 900, t);
  [scan, t] = run(scan, () => body({ raise: 16 }), 600, t);
  [scan, t] = run(scan, () => body({ arms: 't' }), 1600, t);
  assert.ok(saveProfile(storage, scan.profile));
  assert.deepEqual(loadProfile(storage), scan.profile);
  store.set(PROFILE_KEY, '{"v":1,"torso":-1}');
  assert.equal(loadProfile(storage), null);
  store.set(PROFILE_KEY, 'not json');
  assert.equal(loadProfile(storage), null);
});

const profile = { v: 1, at: 'x', facing: 'camera', swap: false, torso: 0.5, shoulderWidth: 0.4, hipWidth: 0.3,
  segments: { upperArm: 0.3, forearm: 0.25, thigh: 0.45, shin: 0.45 }, floor: 0.93, center: 0.5, height: 0.74 };

test('fitToProfile keeps the image-plane motion and takes depth from his segment lengths', () => {
  const { world } = body();
  // Upper arm reaching toward the camera: MediaPipe shows 0.2 m in x/y and a weak z.
  world[13] = { ...world[13], x: 0.2, y: -0.3, z: -0.02 };
  const out = fitToProfile(world, profile);
  const d = (a, b) => Math.hypot(out[a].x - out[b].x, out[a].y - out[b].y, out[a].z - out[b].z);
  assert.ok(Math.abs(d(11, 13) - 0.3) < 1e-9, 'upper arm is his length');
  assert.ok(out[13].z < -0.2, 'the missing length becomes depth toward the camera');
  assert.equal(out[13].y, world[13].y);
  assert.equal(fitToProfile(world, null), world);
});

test('the rig consumes the stored profile as targets and keeps its own bone lengths', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  saveProfile(storage, profile);
  const tilt = new Group(), bones = new Map();
  for (const [side, x] of [['Right', -0.2], ['Left', 0.2]]) {
    let parent = tilt;
    [`${side}Arm`, `${side}ForeArm`, `${side}Hand`].forEach((name, i) => {
      const bone = new Bone();
      bone.position.set(...(i === 0 ? [x, 1.5, 0] : [0, -0.3, 0]));
      parent.add(bone); bones.set(name, bone); parent = bone;
    });
  }
  tilt.updateMatrixWorld(true);
  const rest = new Map([...bones.values()].map((b) => [b, { quaternion: b.quaternion.clone() }]));
  const rig = new TrackedPose({ bones, rest, axes: { left: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, 0, 1) } }, tilt);
  rig.profile = loadProfile(storage);
  const { world, image } = body();
  world[13] = { ...world[13], x: 0.2, y: -0.3, z: -0.02 }; // avatar right elbow, foreshortened toward the camera
  const sample = { at: 0, world, image };
  for (let i = 0; i < 40; i++) { rig.restore(); rig.apply({ ...sample, at: i * 16 }, 1 / 60); tilt.updateMatrixWorld(true); }
  const at = (n) => bones.get(n).getWorldPosition(new Vector3());
  assert.ok(Math.abs(at('RightArm').distanceTo(at('RightForeArm')) - 0.3) < 1e-6, 'rig upper arm keeps its 0.3 length');
  const dir = at('RightForeArm').sub(at('RightArm')).normalize();
  assert.ok(dir.z > 0.6, `the elbow reaches toward the viewer from his proportions (z ${dir.z.toFixed(2)})`);
  rig.profile = null;
  const raw = rig.smooth({ ...sample, at: 10_000 });
  assert.ok(Math.abs(raw[13].z - -0.02) < 1e-6, 'no profile: depth stays what MediaPipe said');
});

test('the side lock: swap keeps MediaPipe labels while still flipping x; no swap mirrors sides', () => {
  const data = { world: body().world, image: body().image };
  data.world[15] = { ...data.world[15], x: 0.5 };
  assert.equal(toAvatarSpace(data).world[16].x, -0.5);
  assert.equal(toAvatarSpace(data, true).world[15].x, -0.5);
});

test('markCue sends him back to the scanned mark', () => {
  assert.equal(markCue(body().image, profile), '');
  const off = body().image.map((p) => ({ ...p, x: p.x + 0.3 }));
  assert.match(markCue(off, profile), /centre/);
  assert.equal(markCue(body().image, null), '');
});

test('a T-pose hold seen by both phones saves an S25 calibration; one phone saves none', () => {
  const side = (sample) => {
    const a = -Math.PI / 3; // the S25 sits 60° round from the S22
    const world = sample.world.map((p) => ({ ...p, x: Math.cos(a) * p.x + Math.sin(a) * p.z, z: -Math.sin(a) * p.x + Math.cos(a) * p.z }));
    return { ...sample, world };
  };
  const scanWith = (secondary) => {
    let scan = freshScan(), t = 0;
    [scan, t] = run(scan, () => body(), 900, t);
    [scan, t] = run(scan, () => body({ raise: 16 }), 600, t);
    [scan, t] = run(scan, () => ({ ...body({ arms: 't' }), ...(secondary && { secondary: { at: t, ...side(body({ arms: 't' })) } }) }), 1600, t);
    return scan;
  };
  const both = scanWith(true);
  assert.equal(both.step, 'done');
  const { s25 } = both.profile;
  assert.ok(s25 && s25.rms < 1e-6, 'calibrated');
  assert.ok(Math.abs(Math.atan2(s25.rotation[2], s25.rotation[8]) - Math.PI / 3) < 1e-6, 'the S25 is 60° round');
  assert.ok(parseProfile(both.profile)?.s25, 'the calibration survives storage');
  assert.equal(scanWith(false).profile.s25, undefined);
  const broken = parseProfile({ ...both.profile, s25: { v: 1, rotation: [1, 2] } });
  assert.ok(broken && broken.s25 === undefined, 'a bad calibration drops only the S25, not his proportions');
});
