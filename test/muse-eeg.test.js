import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FocusModel, FocusPhase } from '../src/force/FocusModel.js';
import { MuseEeg, decodeClassicEeg } from '../src/force/sources/MuseEeg.js';
import { decodeAthena, MuseImuSource } from '../src/force/sources/MuseImuSource.js';

const view = (hex) => {
  const bytes = Buffer.from(hex, 'hex');
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
};

function classicPacket(index, ch, hz, first = 0) {
  const bytes = new Uint8Array(20);
  const packet = new DataView(bytes.buffer);
  packet.setUint16(0, index);
  const raw = (i) => 2048 + Math.round(50 * Math.sin(2 * Math.PI * hz * (first + i) / 256 + ch / 4));
  for (let i = 0; i < 12; i += 2) {
    const pos = 2 + 3 * i / 2;
    const a = raw(i), b = raw(i + 1);
    bytes.set([a >>> 4, ((a & 15) << 4) | (b >>> 8), b & 255], pos);
  }
  return packet;
}

test('Gen2 decodes packed samples and preserves the unsigned packet index', () => {
  const bytes = view('ffff000800fff801800800800800800800800800');
  const { index, values } = decodeClassicEeg(bytes);
  assert.equal(index, 65535);
  assert.deepEqual(values.slice(0, 4), [-1000, 0, 2047 * 0.48828125, 0.48828125]);
  assert.equal(decodeClassicEeg(view('00')), null);
});

test('Gen2 Web Bluetooth pairs once for motion and EEG, and focus tracks the spectrum', async (t) => {
  const uuid = (id) => `273e${id}-4c4d-454d-96be-f03bac821358`;
  const channels = ['0003', '0004', '0005', '0006'];
  const commands = [];
  const chars = new Map(['0001', '0009', '000a', ...channels].map((id) => [id, Object.assign(new EventTarget(), {
    uuid: uuid(id),
    async startNotifications() { this.subscribed = true; },
    async writeValue(bytes) { commands.push(new TextDecoder().decode(bytes.slice(1)).trim()); }
  })]));
  let pairs = 0, disconnects = 0;
  const service = { getCharacteristics: async () => [...chars.values()] };
  const device = Object.assign(new EventTarget(), { name: 'Muse S', gatt: {
    connect: async () => ({ getPrimaryService: async () => service }),
    disconnect: () => { ++disconnects; }
  } });
  const bluetooth = { requestDevice: async () => { ++pairs; return device; } };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { bluetooth } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  const muse = new MuseImuSource();
  t.after(() => muse.stop());
  const motion = [];
  await muse.connect((data) => motion.push(data));
  await muse.connect(() => assert.fail('paired twice'));
  assert.equal(pairs, 1);
  assert.ok(commands.includes('p21'));
  const send = (id, packet) => {
    const ch = chars.get(id);
    assert.equal(ch.subscribed, true);
    ch.value = packet;
    ch.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  send('0009', new DataView(new ArrayBuffer(20)));
  assert.equal(motion[0].kind, 'gyro');
  let index = 65526;
  const feed = (hz) => {
    for (let i = 0; i < 40; i++, index++) {
      for (const ch of [2, 0, 3, 1]) send(channels[ch], classicPacket(index & 65535, ch, hz, i * 12));
    }
  };
  const model = new FocusModel({ calibrationSeconds: 0.7 });
  for (let i = 0; i < 4; i++) {
    feed(10);
    model.pushEeg(muse.eeg.data, i * 0.25);
  }
  assert.ok(muse.eeg.data.relaxation > 95);
  assert.ok(muse.eeg.data.bandPowers.alpha > 250);
  feed(20);
  assert.ok(muse.eeg.data.focus > 95);
  assert.ok(muse.eeg.data.bandPowers.beta > 250);
  model.pushEeg(muse.eeg.data, 1);
  model.pushEeg(muse.eeg.data, 1.25);
  model.update(0.25, 1.25);
  assert.ok(model.lift > 0.1);
  muse.stop();
  assert.equal(muse.eeg, null);
  assert.equal(disconnects, 1);
});

test('recorded Athena BLE notifications calibrate FocusModel with live-shaped focus', () => {
  const capture = readFileSync(new URL('./fixtures/athena-fw3.1.19-p1041.hex', import.meta.url), 'utf8');
  const eeg = new MuseEeg();
  const model = new FocusModel({ calibrationSeconds: 0.7 });
  let frames = 0, rows = 0, results = 0, gyro = 0;
  for (const hex of capture.trim().split('\n')) {
    for (const packet of decodeAthena(view(hex))) {
      if (packet.kind === 'gyro') ++gyro;
      if (packet.kind !== 'eeg') continue;
      ++frames;
      rows += packet.values.length;
      const result = eeg.push(packet.values);
      if (!result) continue;
      ++results;
      assert.ok(result.focus >= 0 && result.focus <= 100);
      assert.ok(result.relaxation >= 0 && result.relaxation <= 100);
      const t = rows / 256;
      model.pushEeg(result, t);
      model.update(0.25, t);
    }
  }
  assert.deepEqual({ frames, gyro }, { frames: 275, gyro: 38 });
  assert.ok(results >= 4, `Only ${results} valid outputs from ${rows} rows`);
  assert.equal(model.phase, FocusPhase.READY);
  assert.ok(Number.isFinite(model.focus) && Number.isFinite(model.baseline.mean));
});

test('flat electrodes never generate a focus score', () => {
  const eeg = new MuseEeg();
  for (let i = 0; i < 512; i += 4) assert.equal(eeg.push(Array.from({ length: 4 }, () => [0, 0, 0, 0])), null);
});
