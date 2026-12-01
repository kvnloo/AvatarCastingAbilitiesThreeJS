import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BodySensors } from '../src/force/BodySensors.js';
import { BodyFusion } from '../src/force/BodyFusion.js';
import { simulatedHand } from '../src/force/BodySim.js';
import { SensorBus, SensorReplay } from '../src/force/SensorBus.js';
import { decodeAthena, decodeImu, museProtocol } from '../src/force/sources/MuseImuSource.js';
import { screenPose } from '../src/force/sources/PhoneGyroSource.js';
import { jpegFrames } from '../src/force/sources/MjpegCameraSource.js';

const pointer = { x: 0.7, y: 0 };
const frame = (at, options) => ({ source: 'hands', at, mode: 'sim', data: [simulatedHand(options)] });

for (const [gesture, start, end] of [
  ['push', {}, { size: 0.11 }],
  ['pull', {}, { size: 0.058 }],
  ['lift', {}, { y: 0.3 }],
  ['punch', { open: false }, { open: false, size: 0.12 }]
]) {
  test(`replay ${gesture} casts once, through the detected hand`, () => {
    const body = new BodySensors();
    body.replay = new SensorReplay({ version: 1, samples: [frame(0, start), frame(90, end), frame(180, end)] }, 1000);
    const casts = [];
    for (const at of [1000, 1090, 1180]) body.update(at, pointer, () => {}, (...args) => casts.push(args));
    assert.equal(casts.length, 1);
    assert.equal(casts[0][0], gesture);
    assert.equal(casts[0][1].x, 0);
  });
}

for (const scenario of ['recognition', 'loss', 'stale', 'backlog']) {
  test(`hand cue follows timed replay: ${scenario}`, () => {
    const body = new BodySensors();
    const samples = [frame(0, {}), frame(80, { size: 0.091 })];
    if (scenario === 'loss') samples.push({ ...frame(100, {}), data: [] });
    if (scenario !== 'stale') samples.push(frame(160, { size: 0.115 }));
    body.replay = new SensorReplay({ version: 1, samples }, 1000);
    const casts = [];
    const update = (at) => body.update(at, pointer, () => {}, (gesture) => casts.push(gesture));
    if (scenario !== 'backlog') {
      update(1000);
      update(1080);
      assert.equal(body.handCues[0]?.winding, true);
      assert.deepEqual(casts, []);
      update(1100);
      if (scenario === 'loss') assert.deepEqual(body.handCues, []);
      update(1160);
      if (scenario === 'recognition') assert.equal(body.handCues[0]?.winding, false);
    }
    update(1600);
    assert.deepEqual(body.handCues, []);
    assert.deepEqual(casts, scenario === 'recognition' ? ['push'] : []);
  });
}

test('replaying Muse packets turns the head, two raised palms recenter it, and stale input returns to neutral', () => {
  const body = new BodySensors();
  const imu = (at, kind, values) => ({ at, source: 'muse', mode: 'live', data: { kind, values } });
  body.replay = new SensorReplay({ version: 1, samples: [
    imu(0, 'accel', [[0, 1, 0]]), imu(0, 'gyro', [[0, 0, 0]]),
    imu(60, 'gyro', [[0, 180, 0], [0, 180, 0], [0, 180, 0]]),
    { source: 'hands', at: 120, mode: 'live', data: [simulatedHand({ y: 0.65 }), simulatedHand({ side: 'Left', y: 0.65 })] }
  ] }, 1000);
  const update = (at) => body.update(at, pointer, () => {}, () => assert.fail('recenter must not cast'));
  update(1000);
  assert.equal(body.head.w, 1);
  update(1060);
  assert.ok(body.head.y > 0.08);
  update(1120);
  assert.ok(Math.abs(body.head.y) < 1e-10);
  assert.equal(body.lastGesture, 'recenter');
  update(1700);
  assert.deepEqual(body.head.toArray(), [0, 0, 0, 1]);
});

test('phone changes camera hand aim; it aims alone through a camera gap and releases to pointer when stale', () => {
  const fusion = new BodyFusion();
  const data = screenPose(40, 0, 0);
  const neutral = { mode: 'live', data: screenPose(0, 0, 0) };
  const hand = { x: 0.2, y: 0.1 };
  assert.deepEqual(fusion.aim(hand, neutral, pointer), hand);
  // Upright phone with a direct local yaw quaternion, independent of screen axes.
  const yaw = { mode: 'live', data: [0, 0.1, 0, Math.sqrt(0.99)] };
  fusion.recenter({ mode: 'live', data: [0, 0, 0, 1] });
  assert.ok(fusion.aim(hand, yaw, pointer).x < hand.x);
  assert.ok(fusion.aim(null, yaw, pointer).x < 0);
  assert.deepEqual(fusion.aim(null, null, pointer), pointer);
  assert.ok(Math.abs(Math.hypot(...data) - 1) < 1e-9);
  assert.equal(screenPose(null, 0, 0), null);
});

test('record/replay keeps sample time, rejects hostile shapes, and expires each source independently', () => {
  const bus = new SensorBus();
  bus.startRecording(100);
  bus.push('heart', 73, 'live', 110);
  bus.push('phone', [0, 0, 0, 1], 'live', 120);
  bus.drain(121, () => {});
  const recording = JSON.parse(JSON.stringify(bus.stopRecording()));
  const replay = new SensorReplay(recording, 1000);
  const other = new SensorBus();
  replay.update(1019, other);
  assert.equal(other.get('heart', 1019).data, 73);
  assert.equal(other.get('phone', 1019), null);
  replay.update(1020, other);
  assert.equal(other.get('phone', 1020).mode, 'replay');
  assert.equal(other.get('phone', 1471), null);
  assert.equal(other.get('heart', 1471).data, 73);
  assert.throws(() => new SensorReplay({ version: 1, samples: [{ source: '__proto__', at: 0, mode: 'live' }] }, 0));
});

test('Muse Gen2 big-endian and Athena multiplexed little-endian motion decode in camera coordinates', () => {
  const gen2 = new DataView(new ArrayBuffer(20));
  gen2.setInt16(2, 16384);
  assert.ok(Math.abs(decodeImu(gen2, 'accel').values[0][1] - 1) < 0.00001);
  assert.equal(decodeImu(new DataView(new ArrayBuffer(19)), 'gyro'), null);
  const athena = new DataView(new ArrayBuffer(83));
  athena.setUint8(0, 83);
  athena.setUint8(9, 0x11);
  athena.setUint8(42, 0x47);
  athena.setInt16(47, 16384, true);
  athena.setInt16(55, -100, true);
  const [eeg, accel, gyro] = [...decodeAthena(athena)];
  assert.equal(eeg.kind, 'eeg');
  assert.equal(eeg.values.length, 4);
  assert.equal(accel.values[0][1], 1);
  assert.equal(gyro.values[0][0], 0.74768);
  assert.equal(museProtocol('Muse', new Set(['273e0013-4c4d-454d-96be-f03bac821358'])), 'Athena');
});

test('MJPEG parser delivers exactly a JPEG across split boundaries and stops at EOF', async () => {
  const picture = new Uint8Array([255, 216, 10, 23, 255, 217]);
  const header = new TextEncoder().encode('--frame\r\nContent-Type: image/jpeg\r\n\r\n');
  const end = new TextEncoder().encode('\r\n--frame--\r\n');
  const stream = new ReadableStream({ start(controller) {
    for (const bytes of [header.slice(0, 4), header.slice(4), picture, end.slice(0, 6), end.slice(6)]) controller.enqueue(bytes);
    controller.close();
  } });
  const response = new Response(stream, { headers: { 'content-type': 'multipart/x-mixed-replace; boundary=frame' } });
  const frames = [];
  for await (const blob of jpegFrames(response)) frames.push(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(frames, [picture]);
});
