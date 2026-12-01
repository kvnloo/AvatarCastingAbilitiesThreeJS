import test from 'node:test';
import assert from 'node:assert/strict';
import { WiimoteSource } from '../src/force/sources/WiimoteSource.js';

const ID_REGISTER = 0xa400fa;
const ACTIVATE_REGISTER = 0xa600fe;
const NO_EXTENSION = Array(6).fill(0xff);

function fakeHid({ integration, nunchuk = false, mappedMisses = 0, ack = true, modeOverride }) {
  const device = new EventTarget();
  const hid = new EventTarget();
  Object.assign(device, {
    vendorId: 0x057e,
    productId: integration === 1 ? 0x0330 : 0x0306,
    open: async () => { device.opened = true; },
    close: async () => { device.opened = false; },
  });
  hid.requestDevice = async () => [device];
  const output = { activation: [], reportMode: null };
  let mappedMode = null;
  const reply = (reportId, bytes) => device.dispatchEvent(Object.assign(new Event('inputreport'), {
    reportId, data: new DataView(Uint8Array.from(bytes).buffer),
  }));
  device.sendReport = async (id, bytes) => {
    const address = (bytes[1]<<16) | (bytes[2]<<8) | bytes[3];
    if (id === 0x15) reply(0x20, [0,0,nunchuk ? 2 : 0,0,0,0]);
    if (id === 0x12) output.reportMode = bytes[1];
    if (id === 0x16) {
      if (address === ACTIVATE_REGISTER) {
        output.activation.push(bytes[5]);
        if (ack) mappedMode = modeOverride ?? bytes[5];
      }
      reply(0x22, [0,0,id,address === ACTIVATE_REGISTER && !ack ? 7 : 0]);
    }
    if (id === 0x17) {
      let value;
      if (address === 0x16) value = Array(8).fill(0);
      if (address === 0xa600fa) value = integration == null ? NO_EXTENSION : [integration,0,0xa6,0x20,0,5];
      if (address === ID_REGISTER) {
        if (mappedMode != null) {
          if (mappedMisses-- <= 0) value = [integration,0,0xa4,0x20,mappedMode,5];
        } else if (nunchuk) value = [0,0,0xa4,0x20,0,0];
      }
      const offset = [(address>>8)&0xff,address&0xff];
      reply(0x21, value ? [0,0,(value.length-1)<<4,...offset,...value] : [0,0,7,...offset]);
    }
  };
  return { hid, output, reply };
}

for (const [label, fixture, extension, activation, reportMode] of [
  ['external module', { integration: 0 }, 'gyro', [4], 0x37],
  ['integrated module', { integration: 1 }, 'gyro', [4], 0x37],
  ['no MotionPlus', {}, 'none', [], 0x33],
  ['direct Nunchuk', { nunchuk: true }, 'nunchuk', [], 0x37],
  ['integrated Nunchuk passthrough', { integration: 1, nunchuk: true }, 'gyro+nunchuk', [5], 0x37],
  ['mapped ID temporarily unavailable after ACK', { integration: 0, mappedMisses: 1 }, 'gyro', [4], 0x37],
  ['mapped ID never confirms requested mode', { integration: 0, modeOverride: 7 }, 'none', [4], 0x33],
  ['activation rejected with direct Nunchuk', { integration: 1, nunchuk: true, ack: false }, 'nunchuk', [5], 0x37],
]) {
  test(`WebHID negotiates ${label}`, async (t) => {
    const { hid, output, reply } = fakeHid(fixture);
    const source = new WiimoteSource();
    const sample = [];
    t.after(() => source.stop());
    await source.connect({ push: (_source, data) => sample.push(data), clear() {} }, hid);
    assert.deepEqual(output, { activation, reportMode });
    const coreAndIR = [0,0,128,179,128,...Array(10).fill(255)];
    reply(reportMode, [...coreAndIR,0,0,0,0x83,0x82,0x82]);
    assert.equal(source.status, `Wii Remote · ${extension}`);
    assert.equal(sample.length, 1);
    assert.equal(Array.isArray(sample[0].gyro), extension.startsWith('gyro'));
    if (extension.includes('nunchuk')) {
      reply(reportMode, [...coreAndIR,128,128,128,128,128,0]);
      assert.equal(sample[1].gyro, null);
      assert.equal(sample[1].nunchuk.z, true);
    }
  });
}
