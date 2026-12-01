import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { BUTTON } from '../src/force/sources/WiimoteReports.js';
import { Dojo } from '../src/starwars/Dojo.js';
import { firstLesson } from '../src/starwars/Lessons.js';
import { form, ForceCast } from '../src/starwars/Rules.js';

const rules = form(25, true);
function dojo() {
  const game = Object.assign(Object.create(Dojo.prototype), {
    time:0, cast:new ForceCast(), cameraAim:() => null, focus:{}, guardEnergy:1,
    crate:{ mesh:{ position:new Vector3(0,.39,-2.2) }, velocity:new Vector3() },
    grip:new Vector3(0,1.46,.18), pick:() => game.aim ? game.crate : null,
    progress:{}, success:new Set(), source:{}
  });
  const input = (at, nunchuk, { buttons=0, ir=[[.5,.71]] }={}) => {
    game.time = at/1000;
    game.consumeRemote({ at, mode:'sim', origin:'replay', data:{ buttons, nunchuk, ir } },rules);
  };
  return { game,input };
}
const n = (button, direction=0) => ({ c:button==='c', z:button==='z', accel:[0,0,direction] });

for (const [button, verb] of [['z','push'],['c','throw']]) {
  test(`Nunchuk ${button}: extension expiry never commits ${verb}`, () => {
    const {game,input} = dojo();
    input(0,n(button,.8));
    input(40,null);
    assert.equal(game.cast.state.source,'nunchuk');
    input(100,null);
    assert.equal(game.cast.state,null);
    assert.equal(game.crate.velocity.lengthSq(),0);
    input(120,n(null));
    assert.ok(!game.success.has(verb));
  });

  test(`Nunchuk ${button}: explicit fresh button-up commits ${verb}`, () => {
    const {game,input} = dojo();
    input(0,n(button,.8));
    input(30,null);
    input(50,n(null),{ buttons:BUTTON.A|BUTTON.DOWN });
    assert.equal(game.cast.state,null);
    assert.ok(game.success.has(verb));
    assert.ok(game.crate.velocity.z < 0);
  });
}

test('Nunchuk grab drops on loss of IR instead of throwing on the next packet', () => {
  const {game,input} = dojo();
  input(0,n('c',.8));
  input(30,n('c',.8),{ir:[]});
  assert.equal(game.cast.state,null);
  input(45,n('c',.8));
  input(60,n(null));
  assert.equal(game.crate.velocity.lengthSq(),0);
  assert.ok(!game.success.has('throw'));
});

test('the three solo lessons gate mixed practice and replay cannot bypass them', () => {
  const {game} = dojo();
  game.lesson = firstLesson(game.progress);
  game.drills = [];
  for (const move of ['right','left','overhead']) game.credit(move);
  assert.equal(firstLesson(game.progress),'cuts');
  game.source = null;
  game.wheels = true;
  game.credit('right'); game.credit('right'); game.credit('left');
  assert.equal(firstLesson(game.progress),'cuts');
  game.wheels = false;
  game.credit('overhead');
  assert.equal(game.progress['lesson:cuts:assisted'],1);
  for (const [id,moves,next] of [['defense',['guard','parry','deflect'],'cargo'],['cargo',['push','pull','throw'],'mixed']]) {
    assert.equal(firstLesson(game.progress),id);
    Object.assign(game,{lesson:id,drills:[],lessonComplete:false,assistedRun:false});
    for (const move of moves) game.credit(move);
    assert.equal(game.progress[`lesson:${id}:unassisted`],1);
    assert.equal(firstLesson(JSON.parse(JSON.stringify(game.progress))),next);
  }
});