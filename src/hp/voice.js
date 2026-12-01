const RATE = 16000, WINDOW = 512, HOP = 320, BANDS = 24, CEPSTRA = 14;
const hzToMel = (hz) => 2595 * Math.log10(1 + hz / 700);
const bins = Array.from({ length: BANDS + 2 }, (_, i) =>
  Math.round(700 * (10 ** ((hzToMel(130) + i * (hzToMel(7400) - hzToMel(130)) / (BANDS + 1)) / 2595) - 1) * WINDOW / RATE));
const taper = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WINDOW - 1)));
const dct = Array.from({ length: CEPSTRA }, (_, i) => Array.from({ length: BANDS }, (_, j) => Math.cos(Math.PI * (i + 1) * (j + 0.5) / BANDS) / BANDS));

function spectrum(pcm, start) {
  const real = new Float32Array(WINDOW), imag = new Float32Array(WINDOW);
  for (let i = 0, j = 0; i < WINDOW; i++) {
    real[j] = (pcm[start + i] - 0.93 * (pcm[start + i - 1] || 0)) * taper[i];
    let bit = WINDOW >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
  }
  for (let size = 2; size <= WINDOW; size *= 2) {
    for (let j = 0; j < size / 2; j++) {
      const angle = -2 * Math.PI * j / size, cos = Math.cos(angle), sin = Math.sin(angle);
      for (let a = j; a < WINDOW; a += size) {
        const b = a + size / 2, r = real[b] * cos - imag[b] * sin, i = real[b] * sin + imag[b] * cos;
        real[b] = real[a] - r; imag[b] = imag[a] - i;
        real[a] += r; imag[a] += i;
      }
    }
  }
  return real.subarray(0, WINDOW / 2).map((r, i) => r * r + imag[i] * imag[i]);
}

function speechFrames(pcm) {
  const frames = [];
  for (let start = 0; start + WINDOW <= pcm.length; start += HOP) {
    let energy = 0;
    for (let i = 0; i < WINDOW; i++) energy += pcm[start + i] ** 2;
    frames.push({ start, energy: Math.sqrt(energy / WINDOW) });
  }
  const peak = Math.max(0, ...frames.map((f) => f.energy));
  const threshold = Math.max(0.003, peak * 0.075);
  const first = frames.findIndex((f) => f.energy > threshold);
  const last = frames.findLastIndex((f) => f.energy > threshold);
  return { frames, peak, first, last };
}

export const ENDPOINT_TAIL_MS = 180;

export function replayPcm(pcm) {
  const { frames, last } = speechFrames(pcm);
  if (last < 0) return pcm;
  return pcm.subarray(0, frames[last].start + WINDOW + ENDPOINT_TAIL_MS * (RATE / 1000));
}

export function features(pcm) {
  const { frames, peak, first, last } = speechFrames(pcm);
  if (last - first < 7) return { status: 'no-speech' };
  let clipped = 0;
  for (const value of pcm) clipped += Math.abs(value) >= 0.995;
  if (clipped > pcm.length * 0.018) return { status: 'uncertain' };
  const utterance = frames.slice(Math.max(0, first - 2), last + 3);
  const vectors = utterance.map(({ start, energy }) => {
    const power = spectrum(pcm, start);
    const bands = Array.from({ length: BANDS }, (_, i) => {
      const [lo, mid, hi] = bins.slice(i, i + 3);
      let sum = 0;
      for (let j = lo; j < hi; j++) sum += power[j] * (j < mid ? (j - lo) / (mid - lo) : (hi - j) / (hi - mid));
      return Math.log1p(sum * 300);
    });
    return [...dct.map((row) => row.reduce((s, k, i) => s + k * bands[i], 0)), energy / peak];
  });
  return { status: 'scored', vectors, startMs: utterance[0].start / 16, voicedEndMs: (frames[last].start + WINDOW) / 16 };
}

function align(observed, reference) {
  const n = observed.length, m = reference.length, width = m + 1;
  const costs = new Float32Array((n + 1) * width).fill(Infinity);
  const links = new Uint8Array(costs.length);
  const error = (a, b) => Math.sqrt(a.slice(0, CEPSTRA).reduce((s, x, k) => s + ((x - b[k]) * (k === 0 ? 0.6 : 1)) ** 2, 0));
  costs[0] = 0;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    if (Math.abs(i / n - j / m) > 0.30) continue;
    const k = i * width + j;
    const diagonal = costs[k - width - 1], vertical = costs[k - width] + 0.17, horizontal = costs[k - 1] + 0.17;
    links[k] = diagonal <= vertical && diagonal <= horizontal ? 0 : vertical <= horizontal ? 1 : 2;
    costs[k] = Math.min(diagonal, vertical, horizontal) + error(observed[i - 1], reference[j - 1]);
  }
  const path = [];
  for (let i = n, j = m; i > 0 && j > 0;) {
    const step = links[i * width + j];
    path.push([i - 1, j - 1, error(observed[i - 1], reference[j - 1])]);
    if (step !== 2) i--;
    if (step !== 1) j--;
  }
  return { path, distance: costs[n * width + m] / path.length + 0.2 * Math.abs(Math.log(n / m)) };
}

const average = (values) => values.reduce((sum, x) => sum + x, 0) / Math.max(1, values.length);
const score = (d) => Math.max(0, Math.round(100 - 68 * d));

export function recognize(pcm, bank) {
  if (pcm.length > RATE * 4.5 || pcm.some((n) => !Number.isFinite(n))) return { status: 'uncertain' };
  const input = features(pcm);
  if (input.status !== 'scored') return input;
  const { vectors } = input;
  const bestBySpell = bank.map(({ id, cue, variants }) => {
    const fits = variants.map((ref) => ({ ref, ...align(vectors, ref) })).sort((a, b) => a.distance - b.distance);
    return { id, cue, ...fits[0] };
  }).sort((a, b) => a.distance - b.distance);
  const [best, runner] = bestBySpell;
  const margin = (runner?.distance ?? 5) - best.distance;
  const confidence = Math.min(100, Math.max(0, Math.round(200 * margin)));
  if (margin < 0.065 || best.distance > 0.92) return { status: 'uncertain', confidence, voicedEndMs: input.voicedEndMs };
  const labels = best.cue.split(/[ -]+/);
  const syllables = labels.map((label, k) => {
    const pairs = best.path.filter(([, j]) => Math.floor(labels.length * j / best.ref.length) === k);
    const indices = [...new Set(pairs.map(([i]) => i))];
    const refs = [...new Set(pairs.map(([, j]) => j))];
    const energy = average(indices.map((i) => vectors[i].at(-1)));
    const expectedEnergy = average(refs.map((j) => best.ref[j].at(-1)));
    const stressed = label === label.toUpperCase();
    const stressPenalty = stressed ? Math.max(0, expectedEnergy - energy) * 0.38 : 0;
    return { label, score: score(average(pairs.map(([, , d]) => d)) + stressPenalty), stressed,
      startMs: input.startMs + Math.min(...indices) * 20, endMs: input.startMs + (Math.max(...indices) + 1) * 20 };
  });
  return { status: 'scored', spellId: best.id, confidence, syllables, voicedEndMs: input.voicedEndMs,
    pronunciation: Math.round(score(best.distance) * 0.75 + average(syllables.map((s) => s.score)) * 0.25) };
}

export function pcmWav(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 44 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) throw new Error('Expected a PCM WAV');
  let format;
  for (let p = 12; p + 8 <= view.byteLength;) {
    const id = view.getUint32(p), n = view.getUint32(p + 4, true);
    p += 8;
    if (p + n > view.byteLength) break;
    if (id === 0x666d7420 && n >= 16) format = [view.getUint16(p, true), view.getUint16(p + 2, true), view.getUint32(p + 4, true), view.getUint16(p + 14, true)];
    if (id === 0x64617461 && format?.join() === '1,1,16000,16' && n % 2 === 0 && n <= 144000) {
      return Float32Array.from({ length: n / 2 }, (_, i) => view.getInt16(p + i * 2, true) / 32768);
    }
    p += n + n % 2;
  }
  throw new Error('Use a mono 16 kHz 16-bit PCM WAV under 4.5 seconds.');
}
