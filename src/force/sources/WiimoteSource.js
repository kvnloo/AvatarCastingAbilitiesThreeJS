import { accelCalibration, parseWiimote } from './WiimoteReports.js';

const devices = [0x0306, 0x0330].map((productId) => ({ vendorId: 0x057e, productId }));
const matches = (id, bytes) => id?.length === 6 && bytes.every((byte, i) => id[i] === byte);
const motionPlusId = (id, bank, mode) =>
  (id?.[0] === 0 || id?.[0] === 1) && matches(id, [id[0],0,bank,0x20,mode,5]);

export class WiimoteSource {
  status = 'Disconnected';
  session = null;
  generation = 0;

  async connect(bus, hid = globalThis.navigator?.hid) {
    if (this.session) return;
    if (!hid) { this.status = 'WebHID unavailable · use mouse or replay'; return; }
    const s = this.session = { hid, bus, extension: 'none', flags: null, waiting: null, output: Promise.resolve() };
    this.status = 'Choose a paired Wii Remote';
    try {
      const [device] = await hid.requestDevice({ filters: devices });
      if (this.session !== s) return;
      if (!device || !devices.some((d) => d.vendorId === device.vendorId && d.productId === device.productId)) {
        this.stop('No Wii Remote selected'); return;
      }
      s.device = device;
      await device.open();
      if (this.session !== s) { await device.close(); return; }
      s.input = (event) => this.input(s, event);
      s.disconnect = (event) => { if (event.device === device) this.stop('Remote disconnected'); };
      device.addEventListener('inputreport', s.input);
      hid.addEventListener('disconnect', s.disconnect);
      this.status = 'Probing Wii Remote';
      await this.exchange(s, 0x15, [0], (id, b) => id === 0x20 && b.length >= 6 ? b[2] : undefined);
      s.calibration = accelCalibration(await this.read(s, 0x16, 8));
      if (this.session !== s) return;
      await this.configure(s);
    } catch {
      if (this.session === s) this.stop('Remote could not open or stream · use mouse or replay');
    }
  }

  input(s, { reportId, data }) {
    if (this.session !== s) return;
    const b = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const result = s.waiting?.accept(reportId, b);
    if (result !== undefined) s.waiting.finish(result);
    if (reportId === 0x20 && b.length >= 6) {
      const flag = b[2] & 2;
      if (s.flags !== null && s.flags !== flag && !s.configuring) {
        this.generation++;
        s.bus.clear('wiimote');
        this.configure(s).catch(() => { if (this.session === s) this.stop('Extension changed · reconnect'); });
      }
      s.flags = flag;
    }
    if (!s.configuring && s.ready) {
      const sample = parseWiimote(reportId, data, s.extension, s.calibration);
      if (sample) {
        this.status = `${s.device.productName || 'Wii Remote'} · ${s.extension}`;
        s.bus.push('wiimote', sample);
      }
    }
  }

  send(s, id, payload) {
    const job = s.output.then(() => {
      if (this.session !== s) return;
      const bytes = Uint8Array.from(payload);
      bytes[0] |= Number(s.rumble === true);
      return s.device.sendReport(id, bytes);
    });
    s.output = job.catch(() => {});
    return job;
  }

  exchange(s, id, payload, accept) {
    if (this.session !== s) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const end = (fn, value) => { clearTimeout(timer); if (s.waiting?.finish === finish) s.waiting = null; fn(value); };
      const finish = (value) => end(resolve, value);
      const timer = setTimeout(() => finish(null), 350);
      s.waiting = { accept, finish };
      this.send(s, id, payload).catch((error) => end(reject, error));
    });
  }

  async write(s, address, values) {
    const setup = address > 0xffff ? 4 : 0;
    return this.exchange(s, 0x16, [setup, address>>16, address>>8, address, values.length, ...values, ...Array(16-values.length).fill(0)],
      (id, b) => id === 0x22 && b[2] === 0x16 ? b[3] === 0 : undefined);
  }

  read(s, address, length) {
    return this.exchange(s, 0x17, [address > 0xffff ? 4 : 0, address>>16, address>>8, address, 0, length], (id, b) => {
      if (id !== 0x21 || b.length < 5 || b[3] !== ((address>>8)&255) || b[4] !== (address&255)) return;
      return (b[2]&15) || (b[2]>>4)+1 < length || b.length < length+5 ? null : b.slice(5, 5+length);
    });
  }

  async configure(s) {
    s.configuring = true;
    s.ready = false;
    s.extension = 'none';
    const motion = await this.read(s, 0xa600fa, 6);
    if (s.flags) {
      await this.write(s, 0xa400f0, [0x55]);
      await this.write(s, 0xa400fb, [0]);
    }
    const hasMotionPlus = motionPlusId(motion, 0xa6, 0);
    const ext = s.flags || hasMotionPlus ? await this.read(s, 0xa400fa, 6) : null;
    if (matches(ext, [0,0,0xa4,0x20,0,0])) s.extension = 'nunchuk';
    if (motionPlusId(ext, 0xa4, 4)) s.extension = 'gyro';
    if (motionPlusId(ext, 0xa4, 5)) s.extension = 'gyro+nunchuk';
    if (hasMotionPlus) {
      const mode = s.extension === 'nunchuk' ? 5 : 4;
      if (await this.write(s, 0xa600fe, [mode])) {
        s.extension = 'none';
        // MotionPlus can stop responding briefly while it maps to A4.
        for (let attempt = 0; attempt < 3 && this.session === s; attempt++) {
          const active = await this.read(s, 0xa400fa, 6);
          if (motionPlusId(active, 0xa4, mode)) {
            s.extension = mode === 5 ? 'gyro+nunchuk' : 'gyro';
            break;
          }
          if (attempt < 2 && this.session === s) await new Promise((resolve) => setTimeout(resolve, 25));
        }
      }
    }
    if (this.session !== s) return;
    const withExtension = s.extension !== 'none';
    let ir = false;
    try {
      await this.send(s, 0x13, [4]); await this.send(s, 0x1a, [4]);
      ir = await this.write(s, 0xb00030, [8]) &&
        await this.write(s, 0xb00000, [0,0,0,0,0,0,0x90,0,0x41]) &&
        await this.write(s, 0xb0001a, [0x40,0]) &&
        await this.write(s, 0xb00033, [withExtension ? 1 : 3]) &&
        await this.write(s, 0xb00030, [8]);
    } catch { /* Button and motion streaming do not require IR. */ }
    await this.send(s, 0x12, [4, withExtension ? (ir ? 0x37 : 0x35) : (ir ? 0x33 : 0x31)]);
    s.configuring = false;
    s.ready = true;
    if (this.session === s) this.status = 'Paired · waiting for Wii input';
  }

  rumble() {
    const s = this.session;
    if (!s?.ready || s.rumble) return;
    s.rumble = true;
    this.send(s, 0x10, [0]).catch(() => {});
    s.rumbleTimer = setTimeout(() => {
      s.rumble = false;
      this.send(s, 0x10, [0]).catch(() => {});
    }, 65);
  }

  stop(status = 'Disconnected') {
    const s = this.session;
    this.session = null;
    this.status = status;
    if (!s) return;
    this.generation++;
    clearTimeout(s.rumbleTimer);
    s.waiting?.finish(null);
    s.bus.clear('wiimote');
    if (!s.device) return;
    if (s.input) s.device.removeEventListener('inputreport', s.input);
    if (s.disconnect) s.hid.removeEventListener('disconnect', s.disconnect);
    s.output.then(async () => {
      if (!s.device.opened) return;
      try { await s.device.sendReport(0x10, Uint8Array.of(0)); } finally { await s.device.close(); }
    }).catch(() => {});
  }
}
