// All timestamps are milliseconds on the receiving browser's monotonic clock.
// `at` is the earliest local observation, not the device's capture time.
export const MAX_SAMPLES = 30000;
const TTL = { eeg: 3000, heart: 5000, hands: 350, muse: 350, phone: 450, wand: 240, readiness: Infinity };
const modes = ['live', 'sim'];
const isFresh = (sample, now) => now - sample.at <= TTL[sample.source];

export class SensorBus {
  latest = new Map();
  pending = [];
  recording = null;

  push(source, data, mode = 'live', at = performance.now(), origin = mode) {
    const sample = { source, data, mode, at, origin };
    if (source === 'wand' && data.tip === null) this.latest.delete(source);
    else this.latest.set(source, sample);
    this.pending.push(sample);
    if (mode !== 'replay' && this.pending.length > 512) this.pending.shift();
  }

  drain(now, consume) {
    for (const sample of this.pending.splice(0)) {
      if (this.recording && this.recording.samples.length < MAX_SAMPLES) {
        this.recording.samples.push({ ...sample, at: Math.max(0, sample.at - this.recording.start) });
      }
      if ((sample.mode === 'replay' && sample.source !== 'hands') || isFresh(sample, now)) consume(sample);
    }
  }

  clear(source) {
    if (source) {
      this.latest.delete(source);
      this.pending = this.pending.filter((sample) => sample.source !== source);
    } else {
      this.latest.clear();
      this.pending.length = 0;
    }
  }

  get(source, now) {
    const sample = this.latest.get(source);
    return sample && isFresh(sample, now) ? sample : null;
  }

  describe(source, status, now) {
    const sample = this.get(source, now);
    if (!sample) return status;
    const label = sample.mode === 'live' ? status : `${status} · ${sample.mode}`;
    return source === 'readiness' ? label : `${label} · ${Math.max(0, now - sample.at).toFixed(0)} ms age`;
  }

  startRecording(start) {
    this.recording = { start, samples: [] };
    const readiness = this.latest.get('readiness');
    if (readiness) this.recording.samples.push({ ...readiness, at: 0 });
  }

  stopRecording() {
    const samples = this.recording?.samples ?? [];
    this.recording = null;
    return { version: 1, samples: samples.sort((a, b) => a.at - b.at) };
  }
}

const finite = Number.isFinite;
const vector = (value, size) => Array.isArray(value) && value.length === size && value.every(finite);
export const orientation = (value) => vector(value, 4) && Math.abs(Math.hypot(...value) - 1) < 0.02;
const validators = {
  wand: (v) => Number.isSafeInteger(v?.frameId) && v.frameId >= 0 && ['reflection', 'marker', 'shaft', 'pointer'].includes(v.tracker) &&
    finite(v.quality) && v.quality >= 0 && v.quality <= 1 &&
    (v.tip === null || (vector(v.tip, 2) && v.tip.every((n) => n >= 0 && n <= 1))),
  eeg: (v) => v && finite(v.focus) && ['stillness', 'hr', 'relaxation'].every((key) => v[key] == null || finite(v[key])),
  heart: (v) => finite(v) && v > 0 && v <= 300,
  readiness: (v) => v === null || (finite(v) && v >= 0 && v <= 100),
  phone: orientation,
  hands: (v) => Array.isArray(v) && v.length <= 2 && v.every((h) =>
    ['Left', 'Right'].includes(h?.side) && Array.isArray(h.points) && h.points.length === 21 &&
    h.points.every((p) => vector(p, 3))),
  muse: (v) => ['gyro', 'accel'].includes(v?.kind) && Array.isArray(v.values) &&
    v.values.length > 0 && v.values.length <= 3 && v.values.every((p) => vector(p, 3))
};

export function parseRecording(value) {
  if (value?.version !== 1 || !Array.isArray(value.samples) || !value.samples.length || value.samples.length > MAX_SAMPLES) {
    throw new Error('Invalid body-sync recording');
  }
  let previous = 0;
  for (const sample of value.samples) {
    const { source, mode, at, data } = sample ?? {};
    if (!finite(at) || at < previous || at > 3_600_000 || !modes.includes(mode) ||
        !Object.hasOwn(validators, source) || !validators[source](data)) throw new Error('Invalid sensor sample');
    previous = at;
  }
  return value.samples;
}

export class SensorReplay {
  index = 0;

  constructor(recording, start) {
    this.samples = parseRecording(recording);
    this.start = start;
  }

  update(now, bus) {
    while (this.index < this.samples.length && this.samples[this.index].at <= now - this.start) {
      const { source, data, at, mode } = this.samples[this.index++];
      bus.push(source, data, 'replay', this.start + at, mode);
    }
  }

  get ended() { return this.index === this.samples.length; }
}
