import test from 'node:test';
import assert from 'node:assert/strict';
import { handPose } from '../src/force/BodyFusion.js';
import { simulatedHand } from '../src/force/BodySim.js';
import { ORBIT, readHand, freshOrbit, advanceOrbit } from '../src/tutorial/rockOrbit.js';
import { handShape, simulatedOrbitHands, rockOrbitLesson } from '../src/tutorial/rockOrbitView.js';

// A hand whose fingertips reach `ratio` x the wrist→knuckle distance; `open` of the 4 fingers extended.
function hand({ y = 0.4, ratio = 2, open = 4 } = {}) {
  const palmY = (1 - y) / 2, size = 0.06;
  const points = Array.from({ length: 21 }, () => [0.5, palmY, 0]);
  points[0] = [0.5, palmY + size, 0];
  [8, 12, 16, 20].forEach((tip, i) => { points[tip] = [0.5, palmY + size - size * (i < open ? ratio : 1.1), 0]; });
  return { side: 'Right', points };
}
const run = (frames, state = freshOrbit()) => frames.reduce((s, [hands, at]) => advanceOrbit(s, hands, at), state);
const hold = (h, from, ms, step = 33) => Array.from({ length: Math.floor(ms / step) + 1 }, (_, i) => [[h], from + i * step]);

test('tutorial reading agrees with the in-game open palm and is looser only in between', () => {
  for (const sim of [simulatedHand({ open: true }), simulatedHand({ open: false })]) {
    assert.equal(readHand(sim).gameOpen, handPose(sim).open);
  }
  const between = hand({ ratio: 1.45 }); // over the tutorial 1.35 but under the game's 1.55
  assert.equal(handPose(between).open, false);
  assert.equal(readHand(between).open, true);
  assert.equal(readHand(hand({ ratio: 1.2 })).open, false);
  assert.ok(ORBIT.looseRatio < 1.55);
});

test('stages walk raise → shape → orbit, and success needs the stones to orbit for the full hold', () => {
  assert.equal(run([[[], 0]]).stage, 'raise');
  assert.equal(run([[[hand({ y: -0.6 })], 0]]).stage, 'raise'); // hand seen but low
  assert.equal(run([[[hand({ open: 2 })], 0]]).stage, 'shape'); // up, fingers curled
  const almost = run(hold(hand(), 0, ORBIT.successSeconds * 1000 - 200));
  assert.equal(almost.stage, 'orbit');
  assert.ok(almost.progress > 0.9 && almost.progress < 1);
  const done = run(hold(hand(), 0, ORBIT.successSeconds * 1000 + 100));
  assert.equal(done.stage, 'success');
  assert.equal(done.progress, 1);
  assert.equal(advanceOrbit(done, [], 99999), done, 'success is sticky until restart');
});

test('forgiving meter: brief dropouts are free, longer drops drain slowly instead of resetting', () => {
  const half = run(hold(hand(), 0, 1500));
  const blip = run([[[], 1600], [[hand()], 1700]], half);
  assert.ok(blip.seconds >= half.seconds, 'a dropout inside the grace window costs nothing');
  const dropped = run(hold(hand({ open: 1 }), 1600, 1000), half);
  assert.ok(dropped.seconds > 0 && dropped.seconds < half.seconds, 'drains, but keeps partial credit');
  assert.equal(dropped.stage, 'shape');
});

test('simulated practice walks every stage and its open hand fires the real in-game trigger', () => {
  const stages = [];
  let s = freshOrbit();
  for (let ms = 0; ms <= 6000; ms += 33) {
    s = advanceOrbit(s, simulatedOrbitHands(ms), ms);
    if (stages.at(-1) !== s.stage) stages.push(s.stage);
  }
  assert.deepEqual(stages, ['raise', 'shape', 'orbit', 'success']);
  assert.equal(handPose({ side: 'Right', points: handShape(.5, .5, .1, true) }).open, true);
  assert.equal(handPose({ side: 'Right', points: handShape(.5, .5, .1, false) }).open, false);
  assert.equal(readHand({ side: 'Right', points: handShape(.5, .5, .1, false) }).open, false);
  assert.equal(rockOrbitLesson.steps.length, 3);
});

test('live feedback reports the strict in-game trigger separately from tutorial credit', () => {
  const loose = run([[[hand({ ratio: 1.45 })], 0]]);
  assert.equal(loose.stage, 'orbit');
  assert.equal(loose.gameDetected, false);
  assert.equal(run([[[hand({ ratio: 2 })], 0]]).gameDetected, true);
});
