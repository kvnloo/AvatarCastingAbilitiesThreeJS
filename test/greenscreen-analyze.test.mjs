// Metric math for the green-screen integration test (the test itself: npm run test:integration:greenscreen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { jointAngles, swapCheck, events, jitter, formSegments, ARM, visibleAngles } from '../scripts/greenscreen/analyze.mjs';

const P = (x, y, z = 0) => ({ x, y, z });
// y up. His left arm raised straight out to the side, right arm hanging; left knee bent 90°.
const body = (leftUp = true) => {
  const out = (side, sx) => ({
    shoulder: P(sx * 0.2, 1.5), hip: P(sx * 0.1, 1.0),
    elbow: leftUp === (side === 'L') ? P(sx * 0.5, 1.5) : P(sx * 0.2, 1.2),
    wrist: leftUp === (side === 'L') ? P(sx * 0.8, 1.5) : P(sx * 0.2, 0.9),
    knee: side === 'L' ? P(sx * 0.1, 1.0, 0.5) : P(sx * 0.1, 0.5), ankle: side === 'L' ? P(sx * 0.1, 0.5, 0.5) : P(sx * 0.1, 0.0)
  });
  return { L: out('L', 1), R: out('R', -1) };
};

test('joint angles read raised, hanging and bent limbs', () => {
  const a = jointAngles(body());
  assert.ok(Math.abs(a.L.armDown - 90) < 1e-6);
  assert.ok(Math.abs(a.L.armOut) < 1e-6);
  assert.ok(Math.abs(a.R.armDown) < 1e-6);
  assert.ok(Math.abs(a.L.elbow) < 1e-6);
  assert.ok(Math.abs(a.L.knee - 90) < 1e-6);
  assert.ok(Math.abs(a.R.knee) < 1e-6);
});

test('angles do not depend on the coordinate frame or a mirror', () => {
  const mirror = (s) => Object.fromEntries(Object.entries(s).map(([k, j]) => [k, Object.fromEntries(Object.entries(j).map(([n, p]) => [n, P(-p.x, p.y, p.z)]))]));
  const a = jointAngles(body()), b = jointAngles(mirror(body()));
  for (const side of ['L', 'R']) for (const k of Object.keys(a[side])) assert.ok(Math.abs(a[side][k] - b[side][k]) < 1e-9);
});

test('a rig that raises the wrong arm is a swap; the right arm is not', () => {
  const ref = jointAngles(body(true));
  const seen = visibleAngles(Array(33).fill(1));
  assert.equal(swapCheck(jointAngles(body(true)), ref, seen, ARM).swapped, false);
  assert.equal(swapCheck(jointAngles(body(false)), ref, seen, ARM).swapped, true);
});

test('swap events need a sustained run', () => {
  assert.deepEqual(events([0, 1, 1, 0, 1, 1, 1, 1, 0].map(Boolean)), [{ start: 4, end: 7, length: 4 }]);
});

test('jitter is zero for steady motion and grows with noise', () => {
  assert.equal(jitter([0, 1, 2, 3, 4]), 0);
  assert.equal(jitter([0, 2, 0, 2, 0]), 4);
});

test('form segments vote by window', () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ t: i / 10, body: true, element: i < 20 ? 'fire' : 'water', scores: { fire: i < 20 ? 0.8 : 0.1, water: i < 20 ? 0.1 : 0.7 } }));
  const s = formSegments(rows, 'fire');
  assert.equal(s.length, 2);
  assert.deepEqual(s.map((x) => x.matchShown), [true, false]);
});
