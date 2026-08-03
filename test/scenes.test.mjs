import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fights } from '../src/scenes/fights.js';
import { Duel } from '../src/scenes/Duel.js';
import { Arena, arenas } from '../src/scenes/Arena.js';
import { MOVES } from '../src/abilities/moves.js';

const catalog = new Set(JSON.parse(readFileSync(new URL('../data/bending/moves.json', import.meta.url))).map(m => m.id));

test('six unique scripts reference five buildable arenas and playable catalog moves', () => {
  assert.equal(new Set(fights.map(f => f.id)).size, 6);
  assert.equal(new Set(fights.map(f => f.arena)).size, 5);
  for (const fight of fights) {
    assert.ok(Object.hasOwn(arenas, fight.arena));
    assert.ok(new URL(fight.source).pathname.startsWith('/wiki/'));
    for (const { attack, response, seconds } of fight.beats) {
      assert.ok(seconds > 3.1);
      for (const move of [attack, response]) {
        assert.ok(catalog.has(move.id), move.id);
        assert.ok(MOVES[move.element][move.gesture], move.id);
      }
    }
  }
});

test('watch plays each exchange once in order and stops at the end', () => {
  for (const fight of fights) {
    const events = [];
    const duel = new Duel(fight, 'watch', (role, move) => events.push([role, move.id]));
    for (let i = 0; i < 240; i++) duel.tick(.08);
    assert.ok(duel.done);
    assert.deepEqual(events, fight.beats.flatMap(({ attack, response }) => [['rival', attack.id], ['hero', response.id]]));
  }
});

test('duel rewards only one appropriate counter and precision narrows the window', () => {
  const duel = new Duel(fights[0], 'duel', () => {});
  assert.equal(duel.tryCast('fire', 'lift', 100, false), false);
  duel.tick(.65);
  assert.equal(duel.tryCast('fire', 'lift', 100, false), false);
  assert.equal(duel.tryCast('water', 'lift', 0, false), false);
  assert.equal(duel.tryCast('fire', 'push', 0, true), false);
  assert.equal(duel.tryCast('water', 'lift', 0, true), true);
  const score = duel.score;
  assert.ok(score > 60);
  assert.equal(duel.tryCast('fire', 'lift', 0, false), false);
  assert.equal(duel.score, score);
  duel.tick(3.1);
  duel.tick(2.7);
  assert.equal(duel.tryCast('fire', 'push', 100, false), false);
  assert.equal(duel.tryCast('fire', 'push', 0, false), true);
});

test('shoreline water, courtyard braziers and rumble rocks react to their elements', () => {
  for (const [id, element] of [['north', 'water'], ['palace', 'fire'], ['rumble', 'earth']]) {
    const arena = new Arena(id);
    const mesh = arena.reactive.find(p => p.element === element).mesh;
    const read = () => [...mesh.position, ...mesh.scale];
    arena.update(0);
    const prior = read();
    arena.cast(element, mesh.position);
    arena.update(0);
    assert.notDeepEqual(read(), prior);
    arena.dispose();
  }
});
