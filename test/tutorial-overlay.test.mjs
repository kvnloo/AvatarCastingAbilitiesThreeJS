import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MODES, MODE_META } from '../src/config/settings.js';
import { validCommand } from '../src/control/commands.js';
import { introForms } from '../data/bending/intro-forms.js';
import { makeIntroLessons, matchScore, practiceSample } from '../src/tutorial/lesson.js';
import { bodyRatios, scaleKeyframe, formTrack, ghostPose, normalizePose, makeRep, parseRep, loadReps, keepBest, REP_KEY } from '../src/tutorial/ghost.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the tutorial is an overlay on the game, not a mode, route or screen', () => {
  assert.ok(!MODES.includes('tutorial'));
  assert.ok(!('tutorial' in MODE_META), 'no Tutorial mode card');
  assert.ok(!validCommand({ command: 'set_mode', mode: 'tutorial' }));
  assert.ok(validCommand({ command: 'tutorial', action: 'show' }));
  const html = read('index.html');
  assert.match(html, /id="tutorial-toggle"/, 'one show/hide toggle on the game screen');
  assert.doesNotMatch(html, /touch-tutorial/);
  const app = read('src/core/App.js');
  assert.doesNotMatch(app, /'tutorial'/, 'App has no tutorial mode branch');
  assert.doesNotMatch(app, /tutorial\.render|location\.hash|is-tutorial/, 'the world always renders; no route');
  assert.doesNotMatch(read('src/tutorial/tutorial.css'), /inset:0;[^}]*overflow:auto|is-tutorial/, 'no full-screen panel');
});

const lesson = makeIntroLessons(introForms).values().next().value;
const profile = { torso: 0.5, shoulderWidth: 0.42, hipWidth: 0.3, segments: { upperArm: 0.3, forearm: 0.26, thigh: 0.46, shin: 0.44 } };
const len = (p, a, b) => Math.hypot(...[0, 1, 2].map((k) => p[b][k] - p[a][k]));
const dir = (p, a, b) => { const l = len(p, a, b); return [0, 1, 2].map((k) => (p[b][k] - p[a][k]) / l); };

test('authored keyframes scale to his proportions: his bone lengths, the form\'s bone directions', () => {
  const ratios = bodyRatios(profile);
  for (const step of lesson.steps) {
    const ghost = scaleKeyframe(step.points, ratios);
    assert.ok(Math.abs(len(ghost, 11, 12) - 0.84) < 1e-9, 'shoulder width 0.42 / torso 0.5');
    assert.ok(Math.abs(len(ghost, 23, 24) - 0.6) < 1e-9);
    for (const [a, b, name] of [[11, 13, 'upperArm'], [13, 15, 'forearm'], [24, 26, 'thigh'], [26, 28, 'shin']]) {
      assert.ok(Math.abs(len(ghost, a, b) - ratios[name]) < 1e-9, name);
      dir(ghost, a, b).forEach((v, k) => assert.ok(Math.abs(v - dir(step.points, a, b)[k]) < 1e-9, `${name} direction`));
    }
    // Proportions don't change the match: the scaled ghost scores 100 against the authored step.
    assert.equal(matchScore(practiceSample(ghost, step.angles, 0), step).score, 100);
  }
  assert.equal(scaleKeyframe(lesson.steps[0].points, null), lesson.steps[0].points, 'no scan: authored proportions');
});

test('the ghost moves through the form in time, with tempo and loop', () => {
  const track = formTrack(lesson.steps, bodyRatios(profile));
  const at = (ms, opts) => ghostPose(track, ms, opts);
  const [first, second] = lesson.steps.map((s) => scaleKeyframe(s.points, bodyRatios(profile)));
  assert.deepEqual(at(0), first);
  assert.deepEqual(at(lesson.steps[1].at + 100), second, 'holds each beat');
  const mid = at((lesson.steps[0].at + 350 + lesson.steps[1].at) / 2);
  assert.notDeepEqual(mid, first); assert.notDeepEqual(mid, second);
  assert.deepEqual(at(lesson.steps[1].at / 2, { tempo: 2 }), at(lesson.steps[1].at), 'faster tempo reaches beat 2 sooner');
  assert.deepEqual(at(track.duration + 10), at(10), 'loops');
  assert.deepEqual(at(track.duration * 3, { loop: false }), first, 'no loop: holds the final (home) pose');
});

test('a recorded rep round-trips through storage, and only his best rep is kept', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const frames = lesson.steps.map((s, i) => ({ at: 1000 + i * 900, points: normalizePose(s.points.map((p) => [...p, 1])) }));
  const rep = makeRep(lesson.id, frames, 71.6);
  assert.equal(rep.score, 72);
  assert.equal(rep.keys[0].at, 0);
  const reps = loadReps(storage);
  assert.ok(keepBest(storage, reps, rep));
  const loaded = loadReps(storage).get(lesson.id);
  assert.deepEqual(loaded, rep);
  assert.deepEqual(ghostPose(loaded, 0), frames[0].points, 'the ghost replays the recording');
  assert.ok(!keepBest(storage, reps, { ...rep, score: 50 }), 'a worse rep does not replace the best');
  assert.equal(loadReps(storage).get(lesson.id).score, 72);
  assert.ok(keepBest(storage, reps, { ...rep, score: 90 }));
  assert.equal(parseRep({ ...rep, keys: [{ at: 0, points: [[0, 0]] }] }), null, 'malformed reps are ignored');
  store.set(REP_KEY, 'not json');
  assert.equal(loadReps(storage).size, 0);
});
