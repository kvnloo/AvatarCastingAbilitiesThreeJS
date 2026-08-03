import test from 'node:test';
import assert from 'node:assert/strict';
import { HandPointer, handShape } from '../src/input/HandPointer.js';
import { hand, tutorialFixture } from './fixtures/hand-point-tutorial.mjs';

const W = 1920, H = 1080;
const run = (frames, p = new HandPointer()) => frames.map((f) => p.push(f.hands, f.at, W, H));

test('hand shapes match the desktop classifier', () => {
  assert.equal(handShape(hand(.5, .5, 'open').points).open, true);
  assert.equal(handShape(hand(.5, .5, 'point').points).pointing, true);
  assert.equal(handShape(hand(.5, .5, 'pinch').points).pinching, true);
  assert.equal(handShape(hand(.5, .5, 'fist').points).fist, true);
});

test('fixture: arm, point to the Tutorial button, dwell-click, pinch-click, disarm', () => {
  const out = run(tutorialFixture());
  const arm = out.findIndex((r) => r.event === 'arm');
  assert.ok(arm >= 29 && arm <= 35, `arms after ~1 s of a still raised palm (frame ${arm})`);
  const clicks = out.filter((r) => r.click);
  assert.deepEqual(clicks.map((c) => c.click.by), ['dwell', 'pinch']);
  for (const c of clicks) {
    assert.ok(c.click.x > W * 0.85 && c.click.y < H * 0.1, `click lands top-right: ${Math.round(c.click.x)},${Math.round(c.click.y)}`);
  }
  assert.equal(out.at(-1).armed, false);
  assert.ok(out.some((r) => r.event === 'disarm'));
});

test('not armed: pointing and pinching never click', () => {
  const frames = tutorialFixture().slice(30);   // skip the arming hold
  assert.equal(run(frames).filter((r) => r.click).length, 0);
});

test('a moving open palm (a push cast) does not arm', () => {
  const frames = Array.from({ length: 60 }, (_, i) => ({ at: 1000 + i * 33, hands: [hand(0.3 + (i % 20) * 0.02, 0.35, 'open')] }));
  assert.equal(run(frames).some((r) => r.event === 'arm'), false);
});

test('a lowered open palm (bending stance) does not arm', () => {
  const frames = Array.from({ length: 60 }, (_, i) => ({ at: 1000 + i * 33, hands: [hand(0.5, 0.7, 'open')] }));
  assert.equal(run(frames).some((r) => r.event === 'arm'), false);
});

test('disarms after 20 s idle', () => {
  const p = new HandPointer();
  run(tutorialFixture().slice(0, 40), p);
  assert.equal(p.armed, true);
  const r = p.push([], 60000, W, H);
  assert.equal(r.event, 'disarm');
});
