import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { bendingDir, coverageReport, coverageTable, episodeCounts, episodeTable, load } from '../scripts/bending-coverage.mjs';

const moves = load('moves.json');
const schema = load('moves.schema.json');
const curriculum = load('curriculum.json');

// Dependency-free validator for the keywords used by this schema. Fail closed on additions.
function matches(value, schema) {
  const rules = {
    $schema: () => true, title: () => true, properties: () => true,
    enum: (choices) => choices.includes(value), anyOf: (options) => options.some((s) => matches(value, s)),
    type: (type) => ({ array: Array.isArray(value), object: value !== null && typeof value === 'object' && !Array.isArray(value),
      integer: Number.isInteger(value), number: Number.isFinite(value), string: typeof value === 'string', null: value === null }[type]),
    required: (keys) => keys.every((key) => Object.hasOwn(value, key)),
    additionalProperties: (allow) => allow || Object.keys(value).every((key) => Object.hasOwn(schema.properties, key)),
    items: (item) => value.every((entry) => matches(entry, item)),
    minItems: (length) => value.length >= length, maxItems: (length) => value.length <= length,
    minLength: (min) => value.trim().length >= min, pattern: (pattern) => new RegExp(pattern).test(value),
    format: (format) => { assert.equal(format, 'uri'); return URL.canParse(value); },
    minimum: (minimum) => value >= minimum, maximum: (maximum) => value <= maximum,
  };
  for (const key of Object.keys(schema)) assert.ok(Object.hasOwn(rules, key), `Unimplemented schema keyword: ${key}`);
  return Object.entries(schema).every(([key, constraint]) => rules[key](constraint)) &&
    (!schema.properties || Object.entries(value).every(([key, entry]) => matches(entry, schema.properties[key])));
}

test('every move and appearance matches the schema', () => {
  assert.ok(matches(moves, schema));
  const broken = structuredClone(moves);
  broken[0].appearances[0].url = '';
  assert.equal(matches(broken, schema), false);
  broken[0].appearances[0].url = 'https://';
  assert.equal(matches(broken, schema), false);
});

test('lesson order includes each move once, with its prerequisites first', () => {
  const byId = new Map(moves.map((move) => [move.id, move]));
  assert.equal(byId.size, moves.length);
  const ordered = Object.values(curriculum).flat();
  assert.equal(ordered.length, moves.length);
  assert.deepEqual(new Set(ordered), new Set(byId.keys()));
  for (const [element, ids] of Object.entries(curriculum)) {
    for (const [index, id] of ids.entries()) {
      const move = byId.get(id);
      assert.equal(move.element, element);
      assert.ok(move.prerequisites.every((prereq) => ids.slice(0, index).includes(prereq)), id);
      if (index) assert.ok(byId.get(ids[index - 1]).difficulty <= move.difficulty, id);
    }
  }
});

test('films, episodes and separate scenes serialize without invented episode numbers', () => {
  const scenes = moves.flatMap(({ id, appearances }) => appearances.map((row) => ({ id, ...row })));
  assert.equal(new Set(scenes.map(({ id, series, season, episode, scene }) => JSON.stringify([id, series, season, episode, scene]))).size, scenes.length);
  for (const row of scenes) {
    if (row.series.startsWith('film-')) {
      assert.equal(row.season, null);
      assert.equal(row.episode, null);
    } else {
      assert.ok(row.season >= 1 && row.episode >= 1 && row.episode <= episodeCounts[row.series][row.season - 1], row.title);
    }
  }
});

test('only rows with a drill can supply scoring targets, with model-specific landmark bounds', () => {
  for (const { id, poseStatus, stance, keyPoses, mechanics } of moves) {
    if (poseStatus === 'unavailable') {
      assert.equal(stance, null);
      assert.equal(mechanics.length, 0);
      assert.equal(keyPoses.length, 0);
      continue;
    }
    assert.ok(stance && mechanics.length && keyPoses.length, id);
    for (const [index, pose] of keyPoses.entries()) {
      if (index) assert.ok(pose.timeMs > keyPoses[index - 1].timeMs, id);
      for (const { model, indices } of pose.angles) {
        assert.equal(new Set(indices).size, 3, id);
        assert.ok(indices.every((point) => point < (model === 'pose' ? 33 : 21)), id);
      }
    }
  }
});

test('coverage counts distinct moves separately from scene rows and ignores leads', () => {
  const row = { series: 'atla', status: 'source-supported' };
  const fixture = [{ id: 'water-one', element: 'water', appearances: [row, row, { ...row, status: 'unverified' }] }];
  assert.match(coverageTable(fixture), /\| Avatar: The Last Airbender \(animated\) \| 1 \/ 2 \| 0 \/ 0 \| 0 \/ 0 \| 0 \/ 0 \| 0 \/ 0 \|/);
  const doc = readFileSync(new URL('RESEARCH.md', bendingDir), 'utf8');
  const table = doc.match(/<!-- coverage:start -->\n([\s\S]*?)\n<!-- coverage:end -->/)?.[1];
  assert.equal(table, coverageReport(moves));
});

test('episode index counts an episode once and ignores unverified leads', () => {
  const row = { series: 'netflix', season: 2, episode: 2, status: 'source-supported' };
  const fixture = [{ appearances: [row] }, { appearances: [row, { ...row, episode: 4, status: 'unverified' }] }];
  assert.ok(episodeTable(fixture).split('\n').includes('| Avatar: The Last Airbender (Netflix) | 2 | 1 / 7 | 1, 3, 4, 5, 6, 7 |'));
});
