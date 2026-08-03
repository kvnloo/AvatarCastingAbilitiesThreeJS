// Where the green-screen fixtures live: outside the repo, never committed. The location is this machine's
// business: set GREENSCREEN_DIR in the environment or in the gitignored .env.local (see .env.example);
// otherwise a portable default under the user's cache dir is used.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** KEY=value pairs of a dotenv file (comments, `export`, quotes); {} when it is missing. */
export function readEnvFile(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const out = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

export function fixtureDir({ env = process.env, root = REPO } = {}) {
  if (env.GREENSCREEN_DIR) return env.GREENSCREEN_DIR;
  const local = readEnvFile(join(root, '.env.local')).GREENSCREEN_DIR;
  if (local) return local;
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'avatar-greenscreen');
}

/** True when the manifest and at least one prepared clip exist. */
export function fixturesPresent(dir = fixtureDir()) {
  return existsSync(join(dir, 'manifest.json')) && existsSync(join(dir, 'frames'));
}
