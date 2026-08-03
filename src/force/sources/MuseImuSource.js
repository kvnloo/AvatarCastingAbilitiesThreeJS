const SERVICE = 0xfe8d;
const characteristic = (id) => `273e${id}-4c4d-454d-96be-f03bac821358`;
const CONTROL = characteristic('0001');
const GYRO = characteristic('0009');
const ACCEL = characteristic('000a');
const ATHENA = characteristic('0013');
const ATHENA_FIELDS = { 0x11: 28, 0x12: 28, 0x34: 30, 0x35: 40, 0x36: 40, 0x47: 36, 0x53: 24, 0x88: 20, 0x98: 20 };

export function museProtocol(name, ids) {
  if (/athena|ms[- ]?03/i.test(name ?? '') || ids.has(ATHENA)) return 'Athena';
  return ids.has(GYRO) && ids.has(ACCEL) ? 'Gen2-compatible' : 'unknown';
}

// muse-js wire format: sequence number, then three big-endian XYZ readings.
export function decodeImu(view, kind) {
  if (view.byteLength !== 20) return null;
  const scale = kind === 'gyro' ? 0.0074768 : 0.0000610352;
  // Headset axes to the camera's right/up/back frame. Verify fit when pairing.
  return { kind, values: [2, 8, 14].map((i) => [
    view.getInt16(i + 2) * scale, view.getInt16(i) * scale, -view.getInt16(i + 4) * scale
  ]) };
}

// Athena multiplexes motion with other sensors. See web-muse src/lib/athena.js.
export function* decodeAthena(view) {
  for (let offset = 0; offset < view.byteLength;) {
    const length = view.getUint8(offset);
    const end = offset + length;
    if (length < 14 || end > view.byteLength) return;
    for (let field = offset + 9; field + 5 <= end;) {
      const tag = view.getUint8(field);
      const bytes = ATHENA_FIELDS[tag];
      const start = field + 5;
      if (!bytes || start + bytes > end) break;
      if (tag === 0x47) {
        for (const [kind, base, scale] of [['accel', 0, 1 / 16384], ['gyro', 6, -0.0074768]]) {
          yield { kind, values: [0, 12, 24].map((row) => {
            const i = start + base + row;
            return [view.getInt16(i + 2, true) * scale, view.getInt16(i, true) * scale, -view.getInt16(i + 4, true) * scale];
          }) };
        }
      }
      field = start + bytes;
    }
    offset = end;
  }
}

export class MuseImuSource {
  status = 'off';
  session = null;

  async connect(emit) {
    if (this.session) return;
    if (!navigator.bluetooth) {
      this.status = 'Web Bluetooth unavailable';
      return;
    }
    const session = new AbortController();
    this.session = session;
    this.status = 'pairing';
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE] }, { namePrefix: 'Muse' }], optionalServices: [SERVICE]
      });
      session.signal.throwIfAborted();
      session.signal.addEventListener('abort', () => device.gatt.disconnect(), { once: true });
      device.addEventListener('gattserverdisconnected', () => {
        if (this.session === session) this.stop('disconnected');
      }, { signal: session.signal });
      const server = await device.gatt.connect();
      if (session.signal.aborted) {
        server.disconnect();
        return;
      }
      const service = await server.getPrimaryService(SERVICE);
      const chars = new Map((await service.getCharacteristics()).map((ch) => [ch.uuid, ch]));
      const protocol = museProtocol(device.name, new Set(chars.keys()));
      console.info('[Muse IMU]', protocol, device.name, service.uuid, [...chars.keys()]);
      if (protocol === 'unknown' || (protocol === 'Athena' && !chars.has(ATHENA))) {
        if (this.session === session) this.stop(`${protocol}: no IMU characteristic`);
        return;
      }
      let packets = 0;
      const subscriptions = protocol === 'Athena' ? [[ATHENA, null]] : [[ACCEL, 'accel'], [GYRO, 'gyro']];
      for (const [id, kind] of subscriptions) {
        const ch = chars.get(id);
        ch.addEventListener('characteristicvaluechanged', () => {
          const at = performance.now();
          for (const data of kind ? [decodeImu(ch.value, kind)] : decodeAthena(ch.value)) {
            if (!data) continue;
            packets += 1;
            this.status = `${protocol} · streaming`;
            emit(data, at);
          }
        }, { signal: session.signal });
        await ch.startNotifications();
      }
      const control = chars.get(CONTROL);
      const commands = protocol === 'Athena'
        ? [['v6', 200], ['s', 200], ['h', 200], ['p21', 200], ['s', 200], ['dc001', 50],
          ['dc001', 100], ['L1', 300], ['s', 200]]
        : [['h', 0], ['p21', 0], ['s', 0], ['d', 0]];
      const send = async (cmd) => {
        session.signal.throwIfAborted();
        const bytes = new TextEncoder().encode(`${cmd}\n`);
        await control.writeValue(Uint8Array.of(bytes.length, ...bytes));
      };
      for (const [cmd, delay] of commands) {
        await send(cmd);
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      }
      if (this.session === session && !packets) this.status = `${protocol} · waiting for IMU`;
      if (protocol === 'Athena' && !packets) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        if (!packets) await send('d');
      }
    } catch (err) {
      if (this.session !== session) return;
      console.warn('[Muse IMU]', err);
      this.stop(err.name === 'NotFoundError' ? 'not paired' : 'connection failed');
    }
  }

  stop(status = 'off') {
    const session = this.session;
    this.session = null;
    session?.abort();
    this.status = status;
  }
}
