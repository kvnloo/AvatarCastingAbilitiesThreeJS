export const EEG_HZ = 256;
const HOP = EEG_HZ / 4;
const window = Float64Array.from({ length: EEG_HZ }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / EEG_HZ));
const bands = { delta: [1, 4], theta: [4, 8], alpha: [8, 13], beta: [13, 30], gamma: [30, 46] };
const bins = Float64Array.from({ length: 46 }, (_, hz) => 2 * Math.cos(2 * Math.PI * hz / EEG_HZ));
const scale = 2 / (EEG_HZ * window.reduce((sum, w) => sum + w * w, 0));

// One 12-bit, big-endian packet per Gen2 electrode (Muse-js / Muse-LSL format).
export function decodeClassicEeg(view) {
  if (view.byteLength !== 20) return null;
  const values = [];
  for (let i = 2; i < 20; i += 3) {
    values.push((view.getUint16(i) >>> 4) - 2048, (view.getUint16(i + 1) & 4095) - 2048);
  }
  return { index: view.getUint16(0), values: values.map((v) => v * 0.48828125) };
}

// Athena EEG is sample-major, packed 14-bit little-endian. In EEG8 only use
// the four EEG electrodes shared with Gen2. See OpenMuse's EEG4/EEG8 formats.
export function decodeAthenaEeg(view, start, channels) {
  let bits = 0, count = 0, cursor = start;
  const rows = [];
  for (let sample = 0; sample < 16 / channels; sample++) {
    const row = [];
    for (let ch = 0; ch < channels; ch++) {
      while (count < 14) {
        bits |= view.getUint8(cursor++) << count;
        count += 8;
      }
      if (ch < 4) row.push(((bits & 16383) - 8192) * (1450 / 16383));
      bits >>>= 14;
      count -= 14;
    }
    rows.push(row);
  }
  return rows;
}

function bandPower(samples) {
  const mean = samples.reduce((sum, v) => sum + v, 0) / EEG_HZ;
  let variance = 0;
  const tapered = samples.map((v, i) => {
    const d = v - mean;
    variance += d * d;
    return d * window[i];
  });
  const rms = Math.sqrt(variance / EEG_HZ);
  if (rms < 0.5 || rms > 150 || samples.some((v) => Math.abs(v) >= 720)) return null;
  return Object.fromEntries(Object.entries(bands).map(([name, [low, high]]) => {
    let power = 0;
    for (let hz = low; hz < high; hz++) {
      let a = 0, b = 0;
      for (const x of tapered) {
        const next = x + bins[hz] * a - b;
        b = a;
        a = next;
      }
      power += a * a + b * b - bins[hz] * a * b;
    }
    return [name, Math.max(0, power * scale)];
  }));
}

export class MuseEeg {
  rows = [];

  reset() { this.rows.length = 0; }

  push(rows) {
    this.rows.push(...rows);
    if (this.rows.length < EEG_HZ) return null;
    const frame = this.rows.slice(0, EEG_HZ);
    this.rows.splice(0, HOP);
    const powers = frame[0].map((_, ch) => bandPower(frame.map((row) => row[ch]))).filter(Boolean);
    if (powers.length < 2) return null;
    const bandPowers = Object.fromEntries(Object.keys(bands).map((name) => {
      const sorted = powers.map((p) => p[name]).sort((a, b) => a - b);
      return [name, (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2];
    }));
    const { theta, alpha, beta } = bandPowers;
    const total = theta + alpha + beta;
    if (total < 0.25) return null;
    return { focus: 100 * beta / total, relaxation: 100 * alpha / total, bandPowers };
  }
}