import assert from 'node:assert/strict';
import test from 'node:test';
import { calibrate, fuse, mirrorSides, TwoCameraFusion, FADE_MS } from '../src/pose/fusion.js';

// A body in metres, hip-centred, y down (MediaPipe world). Avatar space: 11/13/15 right arm, 12/14/16 left.
const T_POSE = {
  0: [0, -0.62, -0.05], 11: [0.18, -0.48, 0], 12: [-0.18, -0.48, 0], 13: [0.46, -0.48, 0], 14: [-0.46, -0.48, 0],
  15: [0.72, -0.48, 0], 16: [-0.72, -0.48, 0], 23: [0.12, 0, 0], 24: [-0.12, 0, 0],
  25: [0.13, 0.43, 0.02], 26: [-0.13, 0.43, 0.02], 27: [0.13, 0.86, 0], 28: [-0.13, 0.86, 0]
};
// Both arms punching toward the S22: the depth a front camera reads worst.
const PUNCH = { ...T_POSE, 13: [0.2, -0.46, -0.27], 14: [-0.2, -0.46, -0.27], 15: [0.2, -0.44, -0.55], 16: [-0.2, -0.44, -0.55] };

const SIDE = (60 * Math.PI) / 180;
const turn = (angle, [x, y, z]) => [Math.cos(angle) * x + Math.sin(angle) * z, y, -Math.sin(angle) * x + Math.cos(angle) * z];
// Repeatable noise in [-1, 1]. One camera reads its image plane to about ±1.5 cm and its own depth to ±12 cm.
const noise = (n) => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return (v - Math.floor(v)) * 2 - 1;
};
const PLANE = 0.015, DEPTH = 0.12;
const GUESS = ([x, y, z]) => [x * 0.6, y + 0.25, z + 0.35];

/** What one camera reports: the body turned into its frame, plus noise, with per-landmark visibility. */
function view(body, { angle = 0, at = 0, hidden = [], quiet = false } = {}) {
  const world = Array.from({ length: 33 }, (_, i) => {
    // A landmark the camera can't see is MediaPipe's guess: confidently placed, but wrong.
    const [x, y, z] = turn(angle, (hidden.includes(i) ? GUESS(body[i]) : body[i]) ?? [0, -0.3, 0]);
    const seed = i * 101 + at * 0.37 + angle * 1000, k = quiet ? 0 : 1;
    return { x: x + k * PLANE * noise(seed + 1), y: y + k * PLANE * noise(seed + 2), z: z + k * DEPTH * noise(seed + 3),
      visibility: !(i in body) ? 0.2 : hidden.includes(i) ? 0.05 : 0.95 };
  });
  const image = world.map((p) => ({ x: 0.5 + p.x / 2, y: 0.5 + p.y / 2, z: p.z, visibility: p.visibility }));
  const limbs = (present) => Object.fromEntries(['rightArm', 'leftArm', 'rightLeg', 'leftLeg'].map((name) => [name, { present: present(name), epoch: 1 }]));
  const leftArmHidden = [12, 14, 16].some((i) => hidden.includes(i));
  return { at, world, image, presence: { present: true, epoch: 1, limbs: limbs((name) => !(name === 'leftArm' && leftArmHidden)) } };
}

const degrees = (r, angle) => {
  // Angle between the solved rotation and a turn about y by `angle`.
  const t = [Math.cos(angle), 0, Math.sin(angle), 0, 1, 0, -Math.sin(angle), 0, Math.cos(angle)];
  const trace = r[0] * t[0] + r[1] * t[1] + r[2] * t[2] + r[3] * t[3] + r[4] * t[4] + r[5] * t[5] + r[6] * t[6] + r[7] * t[7] + r[8] * t[8];
  return (Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2))) * 180) / Math.PI;
};
const scanPairs = (secondary = (b) => b) => Array.from({ length: 20 }, (_, k) => ({
  primary: view(T_POSE, { at: k * 33 }),
  secondary: secondary(view(T_POSE, { angle: -SIDE, at: k * 33 + 5 }))
}));
const err = (p, truth) => Math.hypot(p.x - truth[0], p.y - truth[1], p.z - truth[2]);

test('calibration recovers the S25 turned 60° from the S22', () => {
  const cal = calibrate(scanPairs());
  assert.ok(cal, 'calibrated');
  assert.equal(cal.swap, false);
  assert.ok(degrees(cal.rotation, SIDE) < 3, `rotation off by ${degrees(cal.rotation, SIDE).toFixed(1)}°`);
  assert.ok(cal.rms < 0.12, `rms ${cal.rms.toFixed(3)} m (noise floor ~0.10 m)`);
  assert.equal(cal.frames, 20);
});

test('calibration notices the S25 labelled his sides the other way', () => {
  const cal = calibrate(scanPairs((s) => ({ ...s, world: mirrorSides(s.world) })));
  assert.equal(cal?.swap, true);
  assert.ok(degrees(cal.rotation, SIDE) < 3);
});

test('calibration refuses views that do not agree or too few frames', () => {
  assert.equal(calibrate(scanPairs().slice(0, 3)), null);
  const scrambled = scanPairs((s) => ({ ...s, world: s.world.map((p, i) => ({ ...p, x: p.x + ((i * 37) % 11) * 0.06 })) }));
  assert.equal(calibrate(scrambled), null);
});

test('a limb the S22 cannot see is filled from the S25 and counts as present', () => {
  const cal = calibrate(scanPairs());
  const s22 = view(PUNCH, { hidden: [12, 14, 16] });
  const fused = fuse(s22, view(PUNCH, { angle: -SIDE }), cal);
  assert.equal(s22.presence.limbs.leftArm.present, false);
  assert.equal(fused.presence.limbs.leftArm.present, true);
  assert.ok(fused.image[16].visibility > 0.9, 'the rig gets a confident suggestion for the hidden wrist');
  assert.ok(err(fused.world[16], [-0.2, -0.44, -0.55]) < err(s22.world[16], [-0.2, -0.44, -0.55]));
  assert.ok(err(fused.world[16], [-0.2, -0.44, -0.55]) < 0.12);
  assert.equal(fused.presence.limbs.rightArm.present, true);
  assert.equal(fused.presence.epoch, s22.presence.epoch, 'no tracking restart from fusion');
});

test('two views read punch depth better than the S22 alone', () => {
  const cal = calibrate(scanPairs());
  let single = 0, both = 0;
  for (let at = 0; at < 1000; at += 33) {
    const s22 = view(PUNCH, { at });
    const fused = fuse(s22, view(PUNCH, { angle: -SIDE, at: at + 5 }), cal);
    single += Math.abs(s22.world[15].z - PUNCH[15][2]);
    both += Math.abs(fused.world[15].z - PUNCH[15][2]);
  }
  assert.ok(both < single / 2, `mean wrist depth error: fused ${(both / 31).toFixed(3)} m vs S22 ${(single / 31).toFixed(3)} m`);
});

test('no calibration or no S25 leaves the S22 sample untouched', () => {
  const s22 = view(PUNCH);
  assert.equal(fuse(s22, null, calibrate(scanPairs())), s22);
  assert.equal(fuse(s22, view(PUNCH, { angle: -SIDE }), null), s22);
  assert.equal(fuse(null, view(PUNCH), calibrate(scanPairs())), null);
});

test('without an S25 the game never waits: the S22 sample comes straight through', () => {
  const fusion = new TwoCameraFusion();
  for (let at = 0; at < 500; at += 33) {
    const s22 = view(PUNCH, { at });
    assert.equal(fusion.update(s22, null, calibrate(scanPairs()), at), s22);
  }
});

test('the S25 dropping mid-stream fades back to the S22 with no snap', () => {
  const cal = calibrate(scanPairs());
  const fusion = new TwoCameraFusion();
  const frames = [];
  for (let at = 0; at <= 2000; at += 33) {
    const s22 = view(PUNCH, { at, hidden: [12, 14, 16], quiet: true });
    const s25 = at < 1000 ? view(PUNCH, { angle: -SIDE, at: at - 10, quiet: true }) : null; // S25 gone at 1 s
    frames.push({ at, s22, out: fusion.update(s22, s25, cal, at), weight: fusion.weight });
  }
  assert.ok(frames.every(({ out }) => out), 'tracking never drops while the S22 has him');
  const steps = frames.slice(1).map((f, k) => err(f.out.world[16], [frames[k].out.world[16].x, frames[k].out.world[16].y, frames[k].out.world[16].z]));
  const jump = Math.max(...steps);
  const total = err(frames.at(-1).out.world[16], [frames[25].out.world[16].x, frames[25].out.world[16].y, frames[25].out.world[16].z]);
  assert.ok(total > 0.05, 'the hidden wrist really moves back to the S22 guess');
  assert.ok(jump < total / 4, `largest per-frame step ${jump.toFixed(3)} m of ${total.toFixed(3)} m`);
  // The rig's confidence follows visibility, so it must fade too, never drop in one frame.
  const visJump = Math.max(...frames.slice(1).map((f, k) => Math.abs(f.out.image[16].visibility - frames[k].out.image[16].visibility)));
  assert.ok(visJump < 0.15, `largest per-frame visibility step ${visJump.toFixed(2)}`);
  const back = frames.find((f) => f.at > 1000 && f.weight === 0);
  assert.ok(back && back.at <= 1000 + FADE_MS + 66, `S22-only by ${back?.at} ms`);
  assert.equal(back.out, back.s22, 'after the fade the S22 sample passes through untouched');
  // Arrival eases in too: the first S25 frame does not take over.
  assert.ok(frames[1].weight < 0.2 && frames[12].weight === 1);
});

test('a stale S25 frame (camera stalled) is not fused', () => {
  const cal = calibrate(scanPairs());
  const fusion = new TwoCameraFusion();
  fusion.update(view(PUNCH, { at: 0 }), null, cal, 0);
  const s22 = view(PUNCH, { at: 600 });
  assert.equal(fusion.update(s22, view(PUNCH, { angle: -SIDE, at: 100 }), cal, 600), s22);
});
