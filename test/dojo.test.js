import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { SwingClassifier, sweptHit, form, MOVE, ForceCast, impulse } from '../src/starwars/Rules.js';

const v = (x,y,z) => new Vector3(x,y,z);
test('three neutral-to-cut directions, no held retrigger or pure z cut', () => {
  const swing = new SwingClassifier();
  const update = (x,y,z,t) => swing.update([x,y,z],t,form(100,false).direction);
  assert.equal(update(0,1,0,0), null);
  assert.equal(update(1,1,0,100), 'right');
  assert.equal(update(1,1,0,800), null);
  assert.equal(update(0,1,0,900), null);
  assert.equal(update(-1,1,0,1000), 'left');
  assert.equal(update(0,1,0,1500), null);
  assert.equal(update(0,0,0,1600), 'overhead');
  assert.equal(update(0,1,0,2100), null);
  assert.equal(update(0,1,1,2200), null);
});

test('filled sweep hits interior, accounts for moving target, and skips disconnected history', () => {
  const prev = { base:v(0,0,0), tip:v(2,0,0) }, next = { base:v(0,2,0),tip:v(2,2,0) };
  assert.equal(sweptHit(prev,next,v(.65,.8,0),v(.65,.8,0),.08), true);
  assert.equal(sweptHit(prev,next,v(.65,.8,.11),v(.65,.8,.11),.08), false);
  assert.equal(sweptHit(prev,next,v(.65,.8,-.3),v(.65,.8,.3),.08), true);
  assert.equal(sweptHit(null,next,v(.65,.8,0),v(.65,.8,0),.08), false);
});

test('loss of aim cancels charge; valid pulls go toward the grip; focus adds bounded power', () => {
  const cast = new ForceCast();
  const target = { mesh:{ position:v(0,.4,-2) },velocity:v(0,0,0) };
  cast.begin('charge','remote',target,10); cast.state.direction = 'pull';
  assert.equal(cast.release('remote',700,false),null);
  cast.begin('charge','remote',target,10); cast.state.direction = 'pull';
  const good = cast.release('remote',700,true,1);
  assert.equal(good.power,1.3);
  impulse(good.target,good.verb,v(0,1,0),good.power);
  assert.ok(target.velocity.z > 0);
  impulse(target,'push',v(0,1,0),1);
  assert.ok(target.velocity.z < 0);
});

test('harder form narrows parry and increases direction threshold; all saber clips have unique paths', () => {
  for (const assists of [false,true]) {
    assert.ok(form(100,assists).parry < form(0,assists).parry);
    assert.ok(form(100,assists).direction > form(0,assists).direction);
  }
  assert.ok(form(50,true).aim > form(50,false).aim);
  assert.equal(new Set(Object.values(MOVE).map((m) => JSON.stringify(m.poses))).size, Object.keys(MOVE).length);
});
