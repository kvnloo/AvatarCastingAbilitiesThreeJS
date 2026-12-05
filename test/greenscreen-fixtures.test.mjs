// Where the green-screen fixtures live is this machine's business: the repo ships a portable default and
// .env.example, the real location goes in the gitignored .env.local (or the environment).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureDir, readEnvFile } from '../scripts/greenscreen/fixtures.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'gs-fixtures-'));

test('the environment wins', () => {
  const root = scratch();
  writeFileSync(join(root, '.env.local'), 'GREENSCREEN_DIR=/from/file\n');
  assert.equal(fixtureDir({ env: { GREENSCREEN_DIR: '/from/env' }, root }), '/from/env');
});

test('.env.local holds the machine-specific location', () => {
  const root = scratch();
  writeFileSync(join(root, '.env.local'), '# local only\nOTHER=1\nexport GREENSCREEN_DIR="/data/greenscreen"\n');
  assert.equal(fixtureDir({ env: {}, root }), '/data/greenscreen');
});

test('without config the default is portable: under the home cache, not a machine path', () => {
  const dir = fixtureDir({ env: {}, root: scratch() });
  assert.equal(dir, join(homedir(), '.cache', 'avatar-greenscreen'));
  assert.equal(fixtureDir({ env: { XDG_CACHE_HOME: '/xdg' }, root: scratch() }), join('/xdg', 'avatar-greenscreen'));
});

test('readEnvFile: comments, quotes, export, missing file', () => {
  const root = scratch();
  writeFileSync(join(root, 'f'), "# c\nA=1\nexport B='two'\nC=\"three\"\n\nbad line\n");
  assert.deepEqual(readEnvFile(join(root, 'f')), { A: '1', B: 'two', C: 'three' });
  assert.deepEqual(readEnvFile(join(root, 'missing')), {});
});

test('.env.example documents the key and the repo carries no machine path', () => {
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  assert.match(example, /^GREENSCREEN_DIR=/m);
  for (const f of ['../scripts/greenscreen/fixtures.mjs', '../scripts/greenscreen/thresholds.json', '../.env.example']) {
    const text = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /\/(Volumes|Users)\/[A-Za-z0-9]/, f);
  }
});
