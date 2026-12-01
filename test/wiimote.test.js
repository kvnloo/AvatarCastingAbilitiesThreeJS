import test from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON, parseWiimote } from '../src/force/sources/WiimoteReports.js';
import { SensorBus, SensorReplay } from '../src/force/SensorBus.js';

const report = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);

test('rejects short packets and masks accelerometer bits out of buttons', () => {
  assert.equal(parseWiimote(0x31, report(0, 8, 128)), null);
  assert.deepEqual(parseWiimote(0x31, report(0, 8, 128, 179, 128)),
    { buttons: BUTTON.A, accel: [0, 1, 0], gyro: null, ir: null, nunchuk: null });
  assert.equal(parseWiimote(0x31, report(0x60, 0x68, 128, 179, 128)).buttons, BUTTON.A);
});

test('decodes extended IR coordinates and skips absent dots', () => {
  const s = parseWiimote(0x33, report(0, 0, 128, 179, 128, 0, 128, 0x60, ...Array(9).fill(255)));
  assert.deepEqual(s.ir, [[512/1023, 384/767]]);
});

test('negotiated extension determines whether bytes are gyro or C/Z', () => {
  const r = report(0, 0, 128, 179, 128, 0, 0, 0, 129|2, 128|2, 128, ...Array(10).fill(0));
  assert.deepEqual(parseWiimote(0x35, r, 'gyro').gyro, [0, 0, 0]);
  assert.equal(parseWiimote(0x35, r, 'gyro').nunchuk, null);
  assert.equal(parseWiimote(0x35, r, 'nunchuk').nunchuk.z, true);
  assert.equal(parseWiimote(0x35, r, 'none').gyro, null);
});

test('Wii fixtures survive SensorBus record/replay without reviving stale input', () => {
  const bus = new SensorBus();
  bus.startRecording(1000);
  const data = parseWiimote(0x31, report(0, 8, 128, 179, 128));
  bus.push('wiimote', data, 'sim', 1010);
  bus.drain(1010, () => {});
  const recording = bus.stopRecording();
  const replay = new SensorReplay(recording, 2000);
  bus.clear();
  replay.update(2010, bus);
  assert.equal(bus.get('wiimote', 2010).mode, 'replay');
  assert.equal(bus.get('wiimote', 2500), null);
  recording.samples[0].data.gyro = [0, 0, 999];
  assert.throws(() => new SensorReplay(recording, 0));
});
