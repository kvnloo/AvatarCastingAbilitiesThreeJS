export const BUTTON = { LEFT: 1, RIGHT: 2, DOWN: 4, UP: 8, PLUS: 16, TWO: 256, ONE: 512, B: 1024, A: 2048, MINUS: 4096, HOME: 32768 };
export const BUTTON_MASK = 0x9f1f;
export const WII_TTL = 180;
const ACCEL = { zero: [512, 512, 512], one: [716, 716, 716] };
const inRange = (v, bound) => Number.isFinite(v) && Math.abs(v) <= bound;
const vec = (v, count, bound) => Array.isArray(v) && v.length === count && v.every((x) => inRange(x, bound));
const points = (v) => Array.isArray(v) && v.length <= 4 && v.every((p) => vec(p, 2, 1) && p.every((x) => x >= 0));
export function validWiimote(v) {
  return v != null && Number.isInteger(v.buttons) && v.buttons >= 0 && v.buttons <= BUTTON_MASK && !(v.buttons & ~BUTTON_MASK) &&
    (v.accel === null || vec(v.accel, 3, 16)) && (v.gyro === null || vec(v.gyro, 3, 40)) &&
    (v.ir === null || points(v.ir)) && (v.nunchuk === null || (vec(v.nunchuk.stick, 2, 1) &&
      vec(v.nunchuk.accel, 3, 16) && typeof v.nunchuk.c === 'boolean' && typeof v.nunchuk.z === 'boolean'));
}

export function accelCalibration(bytes) {
  if (bytes?.length < 8 || !bytes) return ACCEL;
  const unpack = (i) => [0, 1, 2].map((j) => bytes[i+j]*4 + ((bytes[i+3] >> (4-2*j)) & 3));
  const zero = unpack(0), one = unpack(4);
  return one.every((v, i) => v-zero[i] > 30) ? { zero, one } : ACCEL;
}

export function parseWiimote(id, view, extension = 'none', calibration = ACCEL) {
  const size = { 48: 2, 49: 5, 51: 17, 53: 21, 55: 21 }[id];
  if (!size || view.byteLength < size) return null;
  const b = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const sample = { buttons: (b[0] | b[1] << 8) & BUTTON_MASK, accel: null, gyro: null, ir: null, nunchuk: null };
  if (size >= 5) {
    const raw = [b[2]*4 + ((b[0] >> 5)&3), b[3]*4 + ((b[1] >> 4)&2), b[4]*4 + ((b[1] >> 5)&2)];
    sample.accel = raw.map((v, i) => (v-calibration.zero[i])/(calibration.one[i]-calibration.zero[i]));
  }
  if (id === 0x33 || id === 0x37) {
    const ir = [];
    const add = (x, y) => { if (x < 1023 && y < 768) ir.push([x/1023, y/767]); };
    if (id === 0x33) {
      for (let i=5; i<17; i+=3) add(b[i] | ((b[i+2]&0x30)<<4), b[i+1] | ((b[i+2]&0xc0)<<2));
    } else {
      for (let i=5; i<15; i+=5) {
        const high = b[i+2];
        add(b[i] | ((high&0x30)<<4), b[i+1] | ((high&0xc0)<<2));
        add(b[i+3] | ((high&3)<<8), b[i+4] | ((high&12)<<6));
      }
    }
    sample.ir = ir;
  }
  if (id === 0x35 || id === 0x37) {
    const e = b.subarray(id === 0x35 ? 5 : 15, id === 0x35 ? 11 : 21);
    const gyro = extension.startsWith('gyro');
    if (!e.every((x) => x === 255) && gyro && (extension === 'gyro' || (e[5]&2))) {
      const rate = (low, high, slow) => ((low + ((high&0xfc)<<6) - 8192) / (slow ? 20 : 4)) * Math.PI/180;
      sample.gyro = [rate(e[2], e[5], e[4]&2), rate(e[1], e[4], e[3]&2), rate(e[0], e[3], e[3]&1)];
    } else if (!e.every((x) => x === 255) && (extension === 'nunchuk' || extension === 'gyro+nunchuk')) {
      const pass = extension === 'gyro+nunchuk';
      const stick = (v) => Math.max(-1, Math.min(1, (v-128)/95));
      sample.nunchuk = {
        stick: [stick(e[0]), stick(e[1])],
        accel: [e[2], e[3], pass ? e[4]&254 : e[4]].map((v, i) => {
          const bits = pass ? [((e[5]>>3)&2), ((e[5]>>4)&2), ((e[5]>>5)&6)] : [2,4,6].map((s) => (e[5]>>s)&3);
          return (v*4+bits[i]-512)/204;
        }),
        c: !(e[5] & (pass ? 8 : 2)), z: !(e[5] & (pass ? 4 : 1))
      };
    }
  }
  return validWiimote(sample) ? sample : null;
}
