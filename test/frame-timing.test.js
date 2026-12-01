import assert from 'node:assert/strict';
import test from 'node:test';
import { FrameTiming } from '../src/core/FrameTiming.js';

test('reports recent render intervals, including a stall longer than the simulation clamp', () => {
  const timing = new FrameTiming();
  timing.record(0, 11);
  for (let i = 1; i <= 20; i++) timing.record(i * 10, 20);
  timing.record(320, 31);
  timing.record(560, 45);
  const { p50Ms, p95Ms, fps, samples, drawCalls } = timing.snapshot(561);
  assert.equal(p50Ms, 10);
  assert.equal(p95Ms, 120);
  assert.ok(Math.abs(fps - 39.285714) < 0.00001);
  assert.equal(samples, 22);
  assert.equal(drawCalls, 45);
});

test('expires old frames even without a new render and waits for two fresh frames', () => {
  const timing = new FrameTiming();
  const idle = { windowMs: 5000, p50Ms: null, p95Ms: null, fps: null, samples: 0, drawCalls: null };
  assert.deepEqual(timing.snapshot(0), idle);
  timing.record(25, 10);
  timing.record(50, 20);
  assert.equal(timing.snapshot(5025).samples, 1);
  assert.deepEqual(timing.snapshot(5051), idle);
  timing.record(5100, 31);
  assert.deepEqual(timing.snapshot(5101), { ...idle, drawCalls: 31 });
  timing.record(5150, 32);
  assert.deepEqual(timing.snapshot(5151), {
    windowMs: 5000, p50Ms: 50, p95Ms: 50, fps: 20, samples: 1, drawCalls: 32
  });
});
