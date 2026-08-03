import test from 'node:test';
import assert from 'node:assert/strict';
import moves from '../data/bending/moves.json' with { type:'json' };
import curriculum from '../data/bending/curriculum.json' with { type:'json' };
import forms from '../data/bending/tutorial-forms.js';
import { makeLessons, lessonRules, scorePose, practiceSample, freshRep, advanceRep } from '../src/tutorial/lesson.js';

const lessons = makeLessons(moves, forms);
const steps = lessons.get('water-push-pull').steps;
const at = (step, time) => practiceSample(step.points, step.angles, time);

test('every catalog lesson has distinct editorial beats and keeps sourced evidence separate', () => {
  assert.deepEqual(Object.keys(forms).sort(), Object.values(curriculum).flat().sort());
  const sequences = new Set();
  for (const lesson of lessons.values()) {
    assert.equal(lesson.choreography, 'editorial');
    assert.ok(lesson.appearances.length);
    assert.equal(lesson.steps.length, 3);
    const sequence = JSON.stringify(lesson.steps.map(step => [step.points, step.angles]));
    assert.ok(!sequences.has(sequence), lesson.id);
    sequences.add(sequence);
    for (const [i, step] of lesson.steps.entries()) {
      assert.ok(step.cue && step.stance && step.breath);
      assert.ok(i === 0 || step.at > lesson.steps[i - 1].at);
      assert.ok(step.angles.every(a => Number.isFinite(a.degrees)));
      assert.equal(scorePose(at(step, 0), step, lessonRules(100, false)).pass, true, lesson.id);
      for (const original of lesson.keyPoses?.[i]?.angles ?? []) {
        const angle = step.angles.find(a => original.model === a.model && a.indices.join() === original.indices.join());
        assert.ok(Math.abs(angle.degrees - original.degrees) < 1e-6, lesson.id);
      }
    }
  }
});

test('same landmark replay passes clean, rejects the wrong movement and tightens continuously', () => {
  const target = steps[1];
  const perfect = at(target, 0);
  const sloppy = structuredClone(perfect);
  sloppy.world[15][1] += .30;
  const wrong = at(lessons.get('air-gliding').steps[1], 0);
  for (const d of [0, 25, 50, 75, 100]) {
    assert.equal(scorePose(perfect, target, lessonRules(d, false)).pass, true);
    assert.equal(scorePose(wrong, target, lessonRules(d, false)).pass, false);
  }
  assert.equal(scorePose(sloppy, target, lessonRules(0, false)).pass, true);
  assert.equal(scorePose(sloppy, target, lessonRules(100, false)).pass, false);
  const outcomes = [false, true].map(assist => [0, 25, 50, 75, 100].filter(p => scorePose(sloppy, target, lessonRules(p, assist)).pass).length);
  assert.ok(outcomes[1] > outcomes[0], outcomes.join(' vs '));
  assert.equal(scorePose(wrong, target, lessonRules(0, true)).pass, false);
});

test('visibility and missing hands cannot earn a clean rep', () => {
  const sample = at(steps[0], 0);
  delete sample.leftHand;
  assert.equal(scorePose(sample, steps[0], lessonRules(0, true)).pass, false);
  sample.world[28][3] = .2;
  assert.equal(scorePose(sample, steps[0], lessonRules(0, true)).tracked, false);
});

function replay({ assist = false, precision = 100, gap = 2000, threshold = null, focus = null } = {}) {
  const rules = lessonRules(precision, assist);
  let rep = freshRep();
  for (let i = 0; i < steps.length; i++) {
    for (let delta = 0; delta <= 300; delta += 50) {
      const sample = at(steps[i], i * gap + delta);
      rep = advanceRep(rep, { at: sample.at, score: scorePose(sample, steps[rep.step], rules),
        focus: i === 0 ? focus : null, focusRequired: threshold, steps, rules });
    }
  }
  return rep;
}

test('precision tightens the timing window; assisted reps ignore timing but still require all three beats', () => {
  assert.equal(replay().phase, 'complete');
  assert.notEqual(replay({ gap: 2500 }).phase, 'complete');
  assert.equal(replay({ gap: 2500, precision: 0 }).phase, 'complete');
  assert.equal(replay({ gap: 3000, assist: true }).phase, 'complete');
  assert.notEqual(replay({ gap: 150 }).phase, 'complete');
});

test('focus is required only when enabled and banks at setup for the rest of the rep', () => {
  assert.equal(replay().power, 1);
  assert.notEqual(replay({ threshold: 70, focus: 69 }).phase, 'complete');
  assert.notEqual(replay({ threshold: 0 }).phase, 'complete');
  assert.equal(replay({ threshold: 70, focus: 73 }).power, .73);
});

test('repeated or stale frames cannot satisfy a hold', () => {
  const rules = lessonRules(100, false);
  const score = scorePose(at(steps[0], 0), steps[0], rules);
  const update = (state, at) => advanceRep(state, { at, score, focusRequired: null, steps, rules });
  const r = update(freshRep(), 100);
  assert.equal(update(r, 100), r);
  assert.equal(update(r, 600).step, 0);
  assert.equal(update(update(r, 250), 400).step, 1);
});
