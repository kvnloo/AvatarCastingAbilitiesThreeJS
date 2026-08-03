import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validCommand } from '../src/control/commands.js';
import { TUNABLES } from '../src/control/tunables.js';
import { settings, DEFAULT_SETTINGS } from '../src/config/settings.js';
import { CameraFeed } from '../src/force/sources/CameraFeed.js';

test('tune accepts only known keys inside their bounds', () => {
  assert.ok(validCommand({ command: 'tune', key: 'smoothing', value: 2 }));
  assert.ok(validCommand({ command: 'tune', key: 'pathSmoothing', value: 0 }));
  assert.ok(!validCommand({ command: 'tune', key: 'smoothing', value: 4.01 }));
  assert.ok(!validCommand({ command: 'tune', key: 'glow', value: -1 }));
  assert.ok(!validCommand({ command: 'tune', key: 'smoothing', value: '2' }));
  assert.ok(!validCommand({ command: 'tune', key: 'smoothing', value: Infinity }));
  assert.ok(!validCommand({ command: 'tune', key: 'post.bloom', value: 1 }));
  assert.ok(!validCommand({ command: 'tune', key: 'smoothing', value: 1, extra: true }));
});

test('every tunable points at a real setting whose default sits inside its bounds', () => {
  for (const [key, { path, min, max }] of Object.entries(TUNABLES)) {
    const value = path.reduce((node, part) => node[part], DEFAULT_SETTINGS);
    assert.equal(typeof value, 'number', key);
    assert.ok(value >= min && value <= max, key);
    assert.equal(path.reduce((node, part) => node[part], settings), value, key);
  }
});

test('tutorial, camera and reset commands are shape-checked', () => {
  assert.ok(validCommand({ command: 'tutorial', action: 'show' }));
  assert.ok(validCommand({ command: 'tutorial', action: 'step', step: 2 }));
  assert.ok(validCommand({ command: 'tutorial', action: 'select', element: 'fire' }));
  assert.ok(validCommand({ command: 'tutorial', action: 'set', precision: 80, assist: false }));
  assert.ok(!validCommand({ command: 'tutorial', action: 'step', step: 0 }));
  assert.ok(!validCommand({ command: 'tutorial', action: 'set', precision: 101 }));
  assert.ok(!validCommand({ command: 'tutorial', action: 'reload' }));
  assert.ok(validCommand({ command: 'set_camera', source: 's25' }));
  assert.ok(!validCommand({ command: 'set_camera', source: 'http://evil' }));
  assert.ok(validCommand({ command: 'reset' }));
  assert.ok(validCommand({ command: 'reset', scope: 'all' }));
  assert.ok(!validCommand({ command: 'reset', scope: 'disk' }));
});

test('switching the camera source drops the old stream and opens exactly one new one', async () => {
  const opened = [];
  const feed = new CameraFeed((onFrame, signal, source) => new Promise((resolve) => {
    opened.push({ source, signal });
    signal.addEventListener('abort', resolve, { once: true });
  }), 5);
  const stop = new AbortController();
  feed.subscribe(() => {}, stop.signal);
  assert.deepEqual(opened.map((o) => o.source), ['s22']);
  feed.setSource('s25');
  assert.ok(opened[0].signal.aborted);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(opened.map((o) => o.source), ['s22', 's25']);
  assert.equal(opened.filter((o) => !o.signal.aborted).length, 1);
  stop.abort();
});
