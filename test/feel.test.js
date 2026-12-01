import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { Ability } from '../src/abilities/Ability.js';
import { castIntent, castPath, MOVES } from '../src/abilities/moves.js';
import { GestureClassifier } from '../src/force/BodyFusion.js';

const origin = new Vector3(0, 0.95, 0);
const direction = new Vector3(0, 0, -1);

test('each element has four paths; pulls return, lifts stay planted or rise, and jabs are quicker', () => {
  for (const element of ['fire', 'water', 'earth', 'wind']) {
    const { punch, push, lift, pull } = MOVES[element];
    const paths = [punch, push, lift, pull].map(move => castPath(move, origin, direction));
    assert.equal(new Set(paths.map(path => JSON.stringify(path.points))).size, 4);
    assert(paths[3].getPointAt(0).z < paths[3].getPointAt(1).z);
    assert(Math.abs(paths[2].getPointAt(1).z - paths[2].getPointAt(0).z) < 0.3);
    assert(punch.speed > push.speed);
  }
  assert.equal(castIntent('fire', 'not-a-gesture'), null);
});

test('classifications preserve labels and expose measured hand speed without stale metadata', () => {
  const measure = (ms) => {
    const classifier = new GestureClassifier();
    const hand = { side: 'Left', x: 0, y: 0, size: 0.1, open: true, fist: false };
    assert.equal(classifier.update([hand], 0), null);
    assert.equal(classifier.update([{ ...hand, size: 0.13 }], ms), 'push');
    assert.equal(classifier.motion.hand.side, 'Left');
    const intent = castIntent('fire', 'push', { speed: classifier.motion.speed, focus: 0.7, heartRate: 85 });
    classifier.update([], ms + 33);
    assert.equal(classifier.motion, null);
    return intent;
  };
  assert(measure(70).power > measure(220).power);
  assert.equal(measure(70).focus, 0.7);
});

test('pooled cast charges at its anchor, releases, impacts once and reaches aftermath', () => {
  const phases = [];
  const ability = new Ability('fire', { lights: { acquire: () => null, release() {} }, onPhase: (a) => phases.push(a.phase) });
  const anchor = new Vector3(1, 2, -1);
  const intent = castIntent('fire', 'pull', { anchor });
  const curve = castPath(intent.move, origin, direction);
  ability.spawn(curve, intent);
  assert(ability.position.equals(anchor));
  ability.update(0);
  assert(ability.position.equals(anchor));
  for (let i = 0; i < 500 && !ability.isFinished; i++) ability.update(1 / 60);
  assert(ability.isFinished);
  assert.deepEqual(phases, ['charge', 'release', 'impact', 'aftermath']);
  ability.destroy();
  ability.spawn(curve);
  assert.equal(ability.phase, 'release');
  assert.equal(ability.power, 1);
});
