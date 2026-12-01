import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const catalog = JSON.parse(readFileSync(new URL('../data/hp/spells.json', import.meta.url), 'utf8'));
const starters = ['lumos', 'nox', 'wingardium-leviosa', 'accio', 'expelliarmus', 'stupefy', 'protego', 'incendio', 'aguamenti', 'expecto-patronum'];
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validate(data) {
  const { version, coverage, motionSpace, sources, spells, gameAppendix } = data;
  assert.equal(version, 1);
  assert.equal(coverage, 'partial');
  assert.equal(motionSpace, 'normalized-xy-y-down');
  for (const [id, source] of Object.entries(sources)) {
    assert.match(id, slug);
    assert.ok(text(source.title));
    assert.ok(['book', 'film', 'game', 'park', 'reference'].includes(source.medium));
    if (source.url !== null) assert.equal(new URL(source.url).protocol, 'https:');
  }
  const citations = (refs, required = true) => {
    assert.ok(Array.isArray(refs));
    if (required) assert.ok(refs.length);
    for (const ref of refs) {
      assert.ok(Object.hasOwn(sources, ref.source), `Unknown source: ${ref.source}`);
      if (ref.locator !== undefined) assert.ok(text(ref.locator));
    }
  };
  const ids = new Set();
  for (const spell of spells) {
    assert.match(spell.id, slug);
    assert.ok(!ids.has(spell.id), `Duplicate spell ID: ${spell.id}`);
    ids.add(spell.id);
    assert.ok(text(spell.name) && text(spell.effect), spell.id);
    assert.ok(spell.incantation === null || text(spell.incantation));
    citations(spell.citations);
    assert.ok(Array.isArray(spell.motions) && Array.isArray(spell.pronunciations));
    if (spell.incantation === null) assert.equal(spell.pronunciations.length, 0);
    for (const p of spell.pronunciations) {
      assert.ok(text(p.ipa) && text(p.cue));
      assert.ok(['editorial-coaching-target', 'editorial-transcription'].includes(p.evidence));
      citations(p.citations, p.evidence === 'editorial-transcription');
    }
    for (const m of spell.motions) {
      assert.ok(['practice', 'rendering', 'adaptation-rendering'].includes(m.status));
      assert.ok(text(m.description));
      citations(m.citations, m.status !== 'practice');
      if (m.status === 'adaptation-rendering') assert.ok(m.citations.some(({source}) => ['game', 'park'].includes(sources[source].medium)));
      assert.ok(Array.isArray(m.points) && m.points.length >= 2 && m.points.length <= 256);
      let moved = false;
      for (const [i, point] of m.points.entries()) {
        assert.ok(Array.isArray(point) && point.length === 2);
        assert.ok(point.every(n => Number.isFinite(n) && n >= 0 && n <= 1));
        if (i && point.some((n, axis) => n !== m.points[i - 1][axis])) moved = true;
      }
      assert.ok(moved, 'Stationary motion template');
    }
    if (spell.yearTaught !== null) {
      assert.ok(Number.isInteger(spell.yearTaught.value) && spell.yearTaught.value >= 1 && spell.yearTaught.value <= 7);
      citations(spell.yearTaught.citations);
    }
    if (spell.difficulty !== null) assert.ok(Number.isInteger(spell.difficulty) && spell.difficulty >= 1 && spell.difficulty <= 5);
  }
  for (const [id, game] of Object.entries(gameAppendix)) {
    assert.match(id, slug);
    assert.ok(['reference-roster', 'partial', 'launch-sample'].includes(game.status));
    assert.equal(sources[game.source]?.medium, 'game');
    assert.ok(game.entries.length);
    const seen = new Set();
    for (const entry of game.entries) {
      assert.ok(ids.has(entry.spellId), `Unknown spell: ${entry.spellId}`);
      assert.ok(!seen.has(entry.spellId), `Duplicate in ${id}: ${entry.spellId}`);
      seen.add(entry.spellId);
      assert.ok(['player', 'appearance', 'ui-action'].includes(entry.role));
      if (entry.role === 'ui-action') assert.equal(spells.find(s => s.id === entry.spellId).incantation, null);
      citations(entry.citations);
    }
  }
  const { adaptationIndex, entries } = data.reconciliation;
  assert.equal(new URL(adaptationIndex).protocol, 'https:');
  assert.equal(new Set(entries.map(entry => entry.anchor)).size, entries.length);
  for (const { anchor, medium, spellId, citation, reason } of entries) {
    assert.match(anchor, /^[a-z]+(?:_[a-z]+)*$/);
    assert.ok(['film', 'game', 'alias', 'out-of-scope'].includes(medium));
    if (medium === 'out-of-scope') {
      assert.ok(text(reason));
      assert.equal(spellId, undefined);
    } else {
      const spell = spells.find(s => s.id === spellId);
      assert.ok(spell, `Unresolved adaptation entry: ${anchor}`);
      if (medium === 'alias') continue;
      citations([citation]);
      assert.equal(sources[citation.source].url, `${adaptationIndex}#${anchor}`);
      assert.ok(spell.citations.some(ref => ref.source === citation.source && ref.locator === citation.locator));
    }
  }
}

test('catalog has source-linked starter spells and separate game rosters', () => {
  validate(catalog);
  for (const id of starters) {
    const spell = catalog.spells.find(s => s.id === id);
    assert.ok(spell?.incantation && spell.pronunciations.length && spell.motions.length && spell.difficulty, id);
  }
  assert.equal(catalog.spells.find(s => s.id === 'wingardium-leviosa').yearTaught.value, 1);
  assert.ok(catalog.spells.find(s => s.id === 'accio').pronunciations.length > 1);
  assert.equal(catalog.gameAppendix['hogwarts-legacy'].entries.length, 34);
  for (const game of ['wonderbook', 'kinect', 'wizards-unite', 'hogwarts-mystery']) assert.ok(catalog.gameAppendix[game]);
  const adaptation = catalog.reconciliation.entries;
  assert.equal(adaptation.length, 38);
  assert.equal(adaptation.find(e => e.anchor === 'vera_verto').spellId, 'fera-verto');
  console.log(JSON.stringify({
    coverage: catalog.coverage,
    records: catalog.spells.length,
    starters: starters.length,
    withIPA: catalog.spells.filter(spell => spell.pronunciations.length).length,
    withMotion: catalog.spells.filter(spell => spell.motions.length).length,
    withSourcedMotion: catalog.spells.filter(spell => spell.motions.some(m => m.status !== 'practice')).length,
    gameRows: Object.fromEntries(Object.entries(catalog.gameAppendix).map(([id, game]) => [id, game.entries.length])),
    adaptationHeadings: adaptation.length,
    adaptationDispositions: Object.fromEntries(['film', 'game', 'alias', 'out-of-scope'].map(medium => [medium, adaptation.filter(e => e.medium === medium).length])),
  }));
});

test('rejects broken motion evidence, coordinates, and game references', () => {
  const bad = () => structuredClone(catalog);
  const motion = data => data.spells.find(s => s.id === 'wingardium-leviosa').motions[0];
  const noSource = bad();
  motion(noSource).citations = [];
  assert.throws(() => validate(noSource), assert.AssertionError);
  const offscreen = bad();
  motion(offscreen).points[0] = [1.1, 0.5];
  assert.throws(() => validate(offscreen), assert.AssertionError);
  const wrongGameEntry = bad();
  wrongGameEntry.gameAppendix.kinect.entries[0].spellId = 'unknown';
  assert.throws(() => validate(wrongGameEntry), assert.AssertionError);
  const wrongAdaptationEntry = bad();
  wrongAdaptationEntry.reconciliation.entries.find(entry => entry.medium === 'film').spellId = 'lumos';
  assert.throws(() => validate(wrongAdaptationEntry), assert.AssertionError);
});
