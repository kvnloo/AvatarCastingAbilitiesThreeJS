// The rig loop's commit messages go to a public repo: they name the state dir as $DREAM_STATE/..., never an absolute path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

let n = 0;
async function load(env) {
  const saved = {};
  for (const k of ['DREAM_STATE', 'XDG_STATE_HOME', 'HOME']) { saved[k] = process.env[k]; if (k in env) { if (env[k] == null) delete process.env[k]; else process.env[k] = env[k]; } }
  try { return await import(`../tools/rig-loop/state.mjs?case=${n++}`); } finally {
    for (const [k, v] of Object.entries(saved)) { if (v == null) delete process.env[k]; else process.env[k] = v; }
  }
}
const LEAK = /\/Users\/|\/Volumes\//;

test('state root: DREAM_STATE, then XDG_STATE_HOME, then ~/.local/state', async () => {
  assert.equal((await load({ DREAM_STATE: '<private:volume-path>/dl/', HOME: '/Users/someone' })).STATE, '<private:volume-path>/dl');
  assert.equal((await load({ DREAM_STATE: null, XDG_STATE_HOME: '/Users/someone/st', HOME: '/Users/someone' })).STATE, '/Users/someone/st/dream-loop');
  const s = await load({ DREAM_STATE: null, XDG_STATE_HOME: null, HOME: '/Users/someone' });
  assert.equal(s.STATE, '/Users/someone/.local/state/dream-loop');
  assert.equal(s.RIG, '/Users/someone/.local/state/dream-loop/rig');
});

test('rig commit message names frames as $DREAM_STATE/rig/wins/<id>, with no absolute path', async () => {
  const s = await load({ DREAM_STATE: null, XDG_STATE_HOME: null, HOME: '/Users/someone' });
  const dir = `${s.RIG}/wins/202612042100-rig`;
  assert.equal(s.stateRef(dir), '$DREAM_STATE/rig/wins/202612042100-rig');
  // Same shape loop.mjs builds, including an error note that leaks a path from a failed vision check.
  const msg = s.commitMessage('dream(rig): filters.body.beta 5 -> 3.19 (spec #5)',
    `Spec items: #5 legs shake.\nVision check: ${JSON.stringify(`Command failed: ls ${dir}/torso-turn/f*_74.jpg; also <private:volume-path>/x and <private:local-path>/y`)}.\nFrames: ${s.stateRef(dir)}`);
  assert.match(msg, /^Frames: \$DREAM_STATE\/rig\/wins\/202612042100-rig$/m);
  assert.doesNotMatch(msg, LEAK);
  assert.match(msg, /Co-Authored-By: Claude Opus 5\.5 <noreply@anthropic\.com>$/);
  assert.throws(() => s.stateRef('/tmp/elsewhere'), /not under the dream state dir/);
});

test('publicSafe scrubs the state root, home and other user/volume paths', async () => {
  const s = await load({ DREAM_STATE: '<private:volume-path>/dream', HOME: '/Users/someone' });
  assert.equal(s.publicSafe('a <private:volume-path>/dream/wins/1 b'), 'a $DREAM_STATE/wins/1 b');
  assert.equal(s.publicSafe('see /Users/someone/x'), 'see ~/x');
  assert.equal(s.publicSafe('see <private:local-path>/x, ok'), 'see <local path>, ok');
});

test('checkIdentity refuses a *.local hostname email and accepts a noreply one', async () => {
  const s = await load({});
  const repo = mkdtempSync(join(tmpdir(), 'rig-id-'));
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', '<private:email>']);
  assert.throws(() => s.checkIdentity(repo), /not a configured noreply identity/);
  execFileSync('git', ['-C', repo, 'config', 'user.email', '7121943+kvnloo@users.noreply.github.com']);
  assert.equal(s.checkIdentity(repo), '7121943+kvnloo@users.noreply.github.com');
});

test('loop.mjs builds its win message through commitMessage + stateRef (no raw dir)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../tools/rig-loop/loop.mjs', import.meta.url), 'utf8');
  assert.match(src, /Frames: \$\{stateRef\(dir\)\}/);
  assert.doesNotMatch(src, /Frames: \$\{dir\}/);
  assert.match(src, /const msg = commitMessage\(/);
  assert.doesNotMatch(src, /\.local\/state/);
});
