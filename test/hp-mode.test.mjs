import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SensorBus, SensorReplay } from '../src/force/SensorBus.js';
import { castVerdict, motionVerdict, resample } from '../src/hp/gesture.js';
import { spells } from '../src/hp/spells.js';
import { wandCandidates, TipTracker } from '../src/hp/tracking.js';
import { pcmWav, recognize, replayPcm } from '../src/hp/voice.js';
import bank from '../src/hp/voice-bank.json' with { type: 'json' };

const spell = spells[2];
const samples = (points) => resample(points, 24).map((tip, frameId) => ({ at: 32 * frameId, mode: 'sim', data: { tip, frameId, tracker: 'pointer', quality: 1 } }));
const make = (motion, pronunciation = 96, precision = 100, overrides = {}) => ({ id: 1, stage: 'both', spellId: spell.id,
  start: 0, motionEnd: 800, motion, voice: { attemptId: 1, status: 'scored', endAt: 1000, spellId: spell.id, pronunciation },
  settings: { precision, training: false }, ...overrides });

test('all ten traces identify themselves independent of size and translation', () => {
  for (const s of spells) {
    const trace = samples(s.points.map(([x, y]) => [x / 2 + 0.2, y / 2 + 0.15]));
    const result = motionVerdict(trace, spells);
    assert.equal(result.spellId, s.id, JSON.stringify(result));
    assert.ok(result.score >= 95);
  }
});

test('reversed, wrong, mirrored, and missing traces cannot become the intended cast', () => {
  const reverse = motionVerdict(samples(spell.points.toReversed()), spells);
  const wrong = motionVerdict(samples(spells[0].points), spells);
  const left = samples(spell.points.map(([x, y]) => [1 - x, y]));
  assert.ok(!castVerdict(make(reverse)).cast);
  assert.ok(!castVerdict(make(wrong)).cast);
  assert.equal(motionVerdict(left, spells, true).spellId, spell.id);
  assert.ok(!castVerdict(make(motionVerdict(left, spells))).cast);
  const trace = samples(spell.points);
  trace[10].at += 400;
  assert.equal(motionVerdict(trace, spells).spellId, null);
});

test('sloppy motion and speech pass easy precision, fail high precision, and can get training help', () => {
  const motion = motionVerdict(samples(spell.points.map(([x, y], i) => [x, y + [0, 0.075, -0.055, 0.06, 0][i]])), spells);
  assert.equal(motion.spellId, spell.id);
  assert.ok(castVerdict(make(motion, 68, 0)).cast);
  assert.ok(!castVerdict(make(motion, 68, 50)).cast);
  assert.ok(!castVerdict(make(motion, 68, 100)).cast);
  assert.ok(castVerdict(make(motion, 68, 50, { settings: { precision: 50, training: true } })).cast);
});

test('the two channels must agree, be timely and belong to the attempt; Muse must be valid if enabled', () => {
  const a = make(motionVerdict(samples(spell.points), spells));
  assert.ok(castVerdict(a).cast);
  for (const voice of [null, { ...a.voice, attemptId: 2 }, { ...a.voice, status: 'identity-only' }, { ...a.voice, spellId: 'nox' }, { ...a.voice, endAt: 2500 }]) {
    assert.ok(!castVerdict({ ...a, voice }).cast);
  }
  const settings = { ...a.settings, focusGate: true, focusDifficulty: 35 };
  assert.ok(!castVerdict({ ...a, settings }).cast);
  assert.ok(!castVerdict({ ...a, settings, focus: 0.2 }).cast);
  assert.ok(castVerdict({ ...a, settings, focus: 0.45 }).cast);
});

test('wand pixels distinguish moving bright tip, cyan marker and slender shaft; tracking loss clears latest', () => {
  const w = 110, h = 80, data = new Uint8ClampedArray(w * h * 4).fill(156);
  const paint = (x, y, rgb) => data.set(rgb, (y * w + x) * 4);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    paint(47 + i, 32 + j, [251, 250, 255]); paint(55 + i, 44 + j, [5, 240, 255]);
  }
  for (let x = 8; x < 45; x++) for (let y = 38; y < 41; y++) paint(x, y, [30, 35, 29]);
  const frame = wandCandidates({ data, width: w, height: h });
  assert.deepEqual(frame.map((v) => v.tracker).sort(), ['marker', 'reflection', 'shaft']);
  const tracker = new TipTracker();
  for (let i = 0; i < 4; i++) tracker.update(frame);
  assert.equal(tracker.tracker, 'marker');
  for (let i = 0; i < 4; i++) tracker.update(frame.map((v) => v.tracker === 'reflection' ? { ...v, tip: [v.tip[0] + i * 0.018, v.tip[1]] } : v));
  assert.equal(tracker.tracker, 'reflection');
  assert.equal(tracker.update(frame.filter((v) => v.tracker !== 'reflection'), true), null);
  const bus = new SensorBus();
  const wand = { frameId: 1, ...frame[0] };
  const replay = new SensorReplay({ version: 1, samples: [
    { source: 'wand', mode: 'live', at: 0, data: wand },
    { source: 'wand', mode: 'live', at: 20, data: { ...wand, frameId: 2, tip: null, quality: 0 } }
  ] }, 100);
  replay.update(100, bus);
  assert.equal(bus.get('wand', 100).mode, 'replay');
  assert.equal(bus.get('wand', 341), null);
  replay.update(120, bus);
  assert.equal(bus.get('wand', 120), null);
});

const audio = (id) => pcmWav(Uint8Array.from(readFileSync(new URL(`./fixtures/hp/${id}.wav`, import.meta.url))).buffer);

test('local acoustic scoring distinguishes replayed spell words and gives bounded syllable feedback', () => {
  for (const [fixture, id] of [['lumos', 'lumos'], ['nox', 'nox'], ['wingardium', 'wingardium-leviosa']]) {
    const verdict = recognize(audio(fixture), bank);
    assert.equal(verdict.spellId, id, JSON.stringify(verdict));
    assert.ok(verdict.pronunciation >= 58, JSON.stringify(verdict));
    assert.ok(verdict.syllables.every((s) => Number.isFinite(s.score) && s.endMs > s.startMs));
    if (fixture === 'wingardium') assert.ok(verdict.syllables.some((s) => s.label === 'GAR' && s.stressed));
  }
});

test('missing syllables, unrelated speech, silence and hard clipping do not pass as a clean incantation', () => {
  for (const fixture of ['missing-syllables', 'background-speech']) {
    const result = recognize(audio(fixture), bank);
    assert.ok(result.spellId !== 'wingardium-leviosa' || result.pronunciation < 50, JSON.stringify(result));
  }
  assert.equal(recognize(new Float32Array(16000), bank).status, 'no-speech');
  assert.equal(recognize(audio('wingardium').map((v) => Math.max(-1, Math.min(1, v * 60))), bank).status, 'uncertain');
});

test('synthetic replay keeps the same syllables and score without waiting for arbitrary WAV padding', () => {
  for (const fixture of ['lumos', 'nox', 'wingardium', 'missing-syllables', 'background-speech']) {
    const original = audio(fixture);
    const padded = new Float32Array(original.length + 16000);
    padded.set(original);
    const trimmed = replayPcm(padded);
    const verdict = recognize(original, bank);
    assert.deepEqual(recognize(trimmed, bank), verdict);
    assert.ok(trimmed.length < padded.length);
    if (verdict.voicedEndMs !== undefined) assert.ok(trimmed.length / 16 <= verdict.voicedEndMs + 180);
  }
  const silent = new Float32Array(16000);
  assert.equal(recognize(replayPcm(silent), bank).status, 'no-speech');
});
