import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { settings } from '../src/config/settings.js';
import { castIntent } from '../src/abilities/moves.js';
import { simulatedHand } from '../src/force/BodySim.js';
import { ForceTrainer } from '../src/force/ForceTrainer.js';

function fakeMuse(t) {
  let socket;
  const originalSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'http:', host: 'test.invalid' } });
  // A configured, verified daemon: the dev server's one-time availability check says yes.
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ available: true }) }));
  globalThis.WebSocket = class {
    constructor() { socket = this; }
    send() {}
    close() {}
  };
  t.after(() => {
    delete globalThis.location;
    if (originalSocket) Object.defineProperty(globalThis, 'WebSocket', originalSocket);
    else delete globalThis.WebSocket;
  });
  return (type, payload) => socket.onmessage({ data: JSON.stringify({ type, payload }) });
}

function trainerFor(t) {
  const { eegSource } = settings.force;
  t.after(() => { settings.force.eegSource = eegSource; });
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 2, 5);
  camera.lookAt(0, 0, -4);
  camera.updateMatrixWorld();
  const scene = new Scene();
  const casts = [];
  const trainer = new ForceTrainer({
    camera, scene, environment: { registerShadowCasterWithPatch() {} },
    input: { keys: new Set(), pointer: { x: 0.8, y: 0.7 } },
    character: { setPose() {}, setFacing() {} }, lights: { acquire() {}, set() {}, release() {} },
    particles: { get: () => ({ uniforms: {
      uGravity: { value: new Vector3() }, uDrag: {}, uEndSize: {}, uFadeIn: {}, uFadeOut: {}
    }, setGradient() {}, emit() {} }) },
    cast: (gesture, aim, motion) => casts.push({ aim, intent: castIntent('fire', gesture, motion) }),
    toast() {}, shake: { add() {} }, decals: { spawn() {} }
  });
  t.after(() => trainer.dispose());
  return { trainer, casts, stone: scene.getObjectByName('ForceTrainer').children[1] };
}

test('a camera palm lifts and pushes without any biosignals, then an empty frame releases the stone', (t) => {
  fakeMuse(t);
  const { trainer, casts, stone } = trainerFor(t);
  trainer.setActive(true);
  const rest = stone.position.y;
  const step = (options, at = performance.now()) => {
    trainer.body.bus.push('hands', options ? [simulatedHand(options)] : [], 'live', at);
    trainer.update(1 / 60, 0);
  };
  step(null);
  assert.equal(stone.position.y, rest);
  const now = performance.now();
  step({ size: 0.08 }, now - 90);
  step({ size: 0.12 }, now);
  for (let i = 0; i < 30; i++) step({ size: 0.12 });
  assert.ok(stone.position.y > rest + 0.3);
  assert.equal(casts.length, 1);
  assert.equal(casts[0].intent.move.name, 'Flame fan');
  assert.equal(casts[0].aim.x, 0);
  assert.equal(casts[0].intent.warmth, 0.5);
  for (let i = 0; i < 120; i++) step(null);
  assert.equal(stone.position.y, rest);
});

test('Auto uses valid NeuroSkill samples, but not malformed data or a disconnected headset', async (t) => {
  const send = fakeMuse(t);
  const { trainer } = trainerFor(t);
  trainer.setActive(true);
  const step = () => trainer.update(1 / 60, 0);
  step();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(trainer.readout.phase, 'hands');
  send('EegBands', { focus: 'not a number' });
  step();
  assert.equal(trainer.readout.phase, 'hands');
  send('EegBands', { focus: 40 });
  step();
  assert.equal(trainer.readout.phase, 'calibrating');
  send('DeviceDisconnected');
  step();
  assert.equal(trainer.readout.phase, 'hands');
});

test('explicit simulator keeps the EEG lift gate; Hands-only toggles back to the simulator', (t) => {
  const { trainer, stone } = trainerFor(t);
  settings.force.eegSource = 'sim';
  trainer.setActive(true);
  const rest = stone.position.y;
  const step = () => {
    trainer.body.bus.push('hands', [simulatedHand({})], 'live');
    for (let i = 0; i < 30; i++) trainer.update(1 / 60, 0);
  };
  step();
  assert.equal(stone.position.y, rest);
  trainer.toggleHandsOnly();
  step();
  assert.ok(stone.position.y > rest + 0.3);
  trainer.toggleHandsOnly();
  step();
  assert.equal(trainer.readout.eegKind, 'sim');
});

test('Force mode connects the camera hands by itself, once, and respects turning the camera off', (t) => {
  fakeMuse(t);
  const { trainer } = trainerFor(t);
  const calls = [];
  trainer.body.hand = { session: null, start(emit) { calls.push('start'); this.session = {}; this.emit = emit; }, stop() { calls.push('stop'); this.session = null; } };
  trainer.update(1 / 60, 0);
  assert.deepEqual(calls, [], 'not in Force mode: no camera');
  trainer.setActive(true);
  trainer.update(1 / 60, 0);
  trainer.update(1 / 60, 0);
  assert.deepEqual(calls, ['start'], 'Force mode starts the camera hands once');
  trainer.body.hand.emit([{ side: 'Right', points: [] }], performance.now());
  assert.equal(trainer.body.bus.latest.get('hands')?.origin, 'live', 'camera frames reach the Force bus');
  trainer.body.toggleCamera();
  trainer.update(1 / 60, 0);
  assert.deepEqual(calls, ['start', 'stop'], 'the camera button still turns it off and it stays off');
});
