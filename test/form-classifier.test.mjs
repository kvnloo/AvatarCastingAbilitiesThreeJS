import assert from 'node:assert/strict';
import test from 'node:test';
import { createFormClassifier, formFeatures, formFrame, ruleModel, FORM_ELEMENTS } from '../src/forms/classifier.js';
import { formClip } from '../src/forms/clips.js';

/** Run a clip; return the final result and every element change. */
function run(classifier, clip) {
  const changes = [];
  let last = classifier.element, result;
  for (const sample of clip) {
    result = classifier.update(sample);
    if (result.element !== last) changes.push({ at: sample.at, from: last, to: result.element });
    last = result.element;
  }
  return { result, changes };
}

for (const element of FORM_ELEMENTS) {
  test(`${element} form classifies as ${element} from a different starting element`, () => {
    const initial = element === 'water' ? 'fire' : 'water';
    const forms = createFormClassifier({ initial });
    const { result, changes } = run(forms, formClip(element, { seconds: 3 }));
    assert.equal(result.element, element, JSON.stringify(result.scores));
    assert.equal(changes.length, 1, 'one clean switch, no flicker');
    assert.ok(result.confidence > 0.5, `confidence ${result.confidence}`);
    assert.ok(changes[0].at < 2000, `switched by 2 s (at ${changes[0].at})`);
  });
}

test('each form scores highest for its own element in the rule model', () => {
  for (const element of FORM_ELEMENTS) {
    for (const start of [0, 400, 1100]) {
      const window = formClip(element, { seconds: 1, start, seed: start + 1 }).map(formFrame);
      const scores = ruleModel.score(formFeatures(window));
      const top = FORM_ELEMENTS.reduce((a, b) => scores[b] > scores[a] ? b : a);
      assert.equal(top, element, `${start}: ${JSON.stringify(scores)}`);
    }
  }
});

for (const form of ['still', 'heldHalf', 'between']) {
  test(`ambiguous pose "${form}" held for 6 s never flickers`, () => {
    for (const initial of FORM_ELEMENTS) {
      const forms = createFormClassifier({ initial });
      const { changes } = run(forms, formClip(form, { seconds: 6, seed: 3 }));
      assert.ok(changes.length <= 1, `${initial}: ${JSON.stringify(changes)}`);
      // No A -> B -> A bounce.
      assert.ok(!changes.some((c, i) => changes[i + 1]?.to === c.from), JSON.stringify(changes));
    }
  });
}

test('two elements trading the lead frame to frame (a true toss-up) never flicker', () => {
  // Raw scores swap leader every ~150 ms with a real gap: exactly what hysteresis exists for.
  const tossUp = { name: 'toss-up', score: (f, frames) => {
    const flip = Math.floor(frames.at(-1).at / 150) % 2;
    return { fire: flip ? 0.75 : 0.45, water: flip ? 0.45 : 0.75, earth: 0.1, wind: 0.1 };
  } };
  for (const initial of ['fire', 'water', 'earth']) {
    const forms = createFormClassifier({ model: tossUp, initial });
    const { changes } = run(forms, formClip('still', { seconds: 8 }));
    assert.ok(changes.length <= 1, `${initial}: ${JSON.stringify(changes)}`);
  }
});

test('a still neutral stance keeps the current element (no motion, no evidence)', () => {
  for (const initial of FORM_ELEMENTS) {
    const forms = createFormClassifier({ initial });
    assert.equal(run(forms, formClip('still', { seconds: 4 })).result.element, initial);
  }
});

test('changing form mid-session switches once, then blends in', () => {
  const forms = createFormClassifier({ initial: 'water' });
  run(forms, formClip('water', { seconds: 3 }));
  const { result, changes } = run(forms, formClip('fire', { seconds: 3, start: 3000 }));
  assert.deepEqual(changes.map((c) => c.to), ['fire']);
  assert.equal(result.previous, 'water');
  assert.equal(result.mix, 1);
  // Right after the switch the blend is still under way.
  const again = createFormClassifier({ initial: 'water' });
  run(again, formClip('water', { seconds: 3 }));
  let mid;
  for (const sample of formClip('fire', { seconds: 3, start: 3000 })) {
    const r = again.update(sample);
    if (r.element === 'fire') { mid = r; break; }
  }
  assert.ok(mid.mix < 0.2, `mix right after switch ${mid.mix}`);
});

test('tracking loss neither changes the element nor keeps stale motion', () => {
  const forms = createFormClassifier({ initial: 'earth' });
  run(forms, formClip('earth', { seconds: 2 }));
  assert.equal(forms.update(null).element, 'earth');
  // A fresh 200 ms of fire after the gap is not enough evidence on its own.
  const { result } = run(forms, formClip('fire', { seconds: 0.2, start: 5000 }));
  assert.equal(result.element, 'earth');
});

test('the model is swappable: a learned model drops in through the same interface', () => {
  const learned = { name: 'learned-stub', score: (features) => ({ fire: 0, water: 0, earth: features ? 0.9 : 0, wind: 0 }) };
  const forms = createFormClassifier({ model: learned, initial: 'fire' });
  const { result } = run(forms, formClip('water', { seconds: 2 }));
  assert.equal(result.element, 'earth');
  assert.equal(result.model, 'learned-stub');
  assert.equal(ruleModel.name, 'rules-v1');
  assert.equal(formFeatures([]), null);
});
