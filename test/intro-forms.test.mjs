import test from 'node:test';
import assert from 'node:assert/strict';
import { introForms } from '../data/bending/intro-forms.js';
import { makeIntroLessons, introPoints, matchScore, practiceSample, scorePose, lessonRules, degrees } from '../src/tutorial/lesson.js';
import { playerSample } from '../src/tutorial/playerSample.js';
import { toAvatarSpace } from '../src/pose/PoseSource.js';

const lessons = makeIntroLessons(introForms);
const water = lessons.get('intro-water').steps;
const sampleOf = (points, visibility = 1) => ({ at: 0, world: points.map(p => [...p, visibility]) });
const neutral = introPoints({
  L: { arm: [5, 0], fore: [5, 0], thigh: [0, 0], shin: [0, 0] },
  R: { arm: [5, 0], fore: [5, 0], thigh: [0, 0], shin: [0, 0] }
});

test('the intro runs water, earth, fire, air on their martial-art bases', () => {
  assert.deepEqual([...lessons.values()].map(l => l.element), ['water', 'earth', 'fire', 'air']);
  assert.deepEqual(introForms.map(f => f.basis), ['Tai chi (Yang style)', 'Hung gar', 'Northern Shaolin', 'Baguazhang']);
  for (const lesson of lessons.values()) {
    assert.ok(lesson.steps.length >= 4, lesson.id);
    for (const step of lesson.steps) {
      assert.ok(step.points.slice(0, 29).every(p => p.every(Number.isFinite)), lesson.id);
      assert.ok(step.cue && step.label && step.stance);
    }
  }
});

test('authored angles survive forward kinematics', () => {
  const pose = introForms[0].poses[1];
  const points = introPoints(pose);
  // Left upper arm: 70 deg up from hanging, 80 deg toward the camera.
  const arm = points[13].map((v, i) => v - points[11][i]);
  assert.ok(Math.abs(degrees(arm, [0, 1, 0]) - 70) < 1e-6);
  // Mirror symmetry: the right side is the left reflected across x.
  assert.ok(Math.abs(points[15][0] + points[16][0]) < 1e-9 && Math.abs(points[15][1] - points[16][1]) < 1e-9);
});

test('a pose matching the target scores high', () => {
  for (const lesson of lessons.values()) {
    for (const step of lesson.steps) {
      const result = matchScore(sampleOf(step.points), step);
      assert.equal(result.score, 100, lesson.id);
      assert.equal(result.legs, true);
      assert.equal(scorePose(practiceSample(step.points, step.angles, 0), step, lessonRules(100, false)).pass, true, lesson.id);
    }
  }
  // Small natural wobble (8 deg on one forearm) still scores high.
  const wobble = structuredClone(water[1].points);
  wobble[15][1] += .08;
  assert.ok(matchScore(sampleOf(wobble), water[1]).score >= 90);
});

test('a wrong pose scores low', () => {
  const earthHorse = lessons.get('intro-earth').steps[0];
  const earthPress = lessons.get('intro-earth').steps[3];
  for (const wrong of [neutral, earthHorse.points, earthPress.points]) {
    const { score } = matchScore(sampleOf(wrong), water[1]);
    assert.ok(score < 45, `wrong pose scored ${score}`);
  }
  // Half right (one arm and the legs) lands in between: partial credit, not a pass.
  const fireRise = lessons.get('intro-fire').steps[3];
  const half = matchScore(sampleOf(fireRise.points), water[1]).score;
  assert.ok(half > 45 && half < 80, `half-right pose scored ${half}`);
  // Arms overhead against arms forward is a clear miss.
  const airChange = lessons.get('intro-air').steps[2];
  assert.ok(matchScore(sampleOf(airChange.points), water[1]).score < 40);
});

test('the score rises as the player moves toward the target', () => {
  const blend = t => neutral.map((p, i) => p.map((v, k) => v + (water[1].points[i][k] - v) * t));
  const scores = [0, .25, .5, .75, 1].map(t => matchScore(sampleOf(blend(t)), water[1]).score);
  for (let i = 1; i < scores.length; i++) assert.ok(scores[i] > scores[i - 1], scores.join(' < '));
});

test('live samples are scored on the player\'s own sides, with the rig\'s smoothing and leg gate', () => {
  const target = water[3]; // cloud hands: the two arms differ, so a left/right swap would show
  const raw = { at: 7, world: target.points.map(([x, y, z]) => ({ x, y, z, visibility: 1 })),
    image: target.points.map(([x, y]) => ({ x: .5 + x / 4, y: .5 + y / 4, z: 0, visibility: .99 })) };
  const avatar = toAvatarSpace(raw); // what PoseSource hands the app
  assert.equal(matchScore(playerSample(avatar, null, null), target).score, 100);
  const swapped = { world: avatar.world.map(({ x, y, z }) => [x, y, z, 1]) };
  assert.ok(matchScore(swapped, target).score < 60, 'avatar-space points must not be scored as player sides');
  // The rig's filtered points are used when they belong to this frame.
  const rig = { at: 7, points: avatar.world.map(p => ({ ...p })), entries: [{ kind: 'leg', b: 25, seen: false }, { kind: 'leg', b: 26, seen: true }] };
  rig.points[16].y += .2; // avatar 16 = the player's left wrist, nudged by the filter
  const body = playerSample(avatar, rig, null);
  assert.ok(Math.abs(body.world[15][1] - (target.points[15][1] + .2)) < 1e-9);
  // Avatar knee 25 (the player's right knee) failed the rig's gate, so it is hidden and legs drop out.
  assert.equal(body.world[26][3], 0);
  assert.equal(matchScore(body, target).legs, false);
  // Hands pair with the nearest wrist in camera space.
  const hand = ([x, y]) => ({ points: [[.5 + x / 4, .5 + y / 4, 0], ...Array(20).fill([0, 0, 0])] });
  const paired = playerSample(avatar, null, { at: 7, hands: [hand(target.points[16]), hand(target.points[15])] });
  assert.equal(paired.leftHand[0][0], .5 + target.points[15][0] / 4);
  assert.equal(paired.rightHand[0][0], .5 + target.points[16][0] / 4);
});

test('legs are confidence-gated: unseen legs drop out instead of dragging the score', () => {
  const points = water[1].points.map(p => [...p, 1]);
  for (const i of [25, 26, 27, 28]) { points[i] = [9, 9, 9, .1]; }
  const result = matchScore({ world: points }, water[1]);
  assert.equal(result.legs, false);
  assert.equal(result.score, 100);
  assert.ok(!(25 in result.joints) && !(27 in result.joints));
  assert.equal(matchScore({ world: points.map(p => [...p.slice(0, 3), .1]) }, water[1]), null);
});
