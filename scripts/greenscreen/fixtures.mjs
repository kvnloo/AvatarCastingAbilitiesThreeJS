// Where the green-screen fixtures live: on scratch, never in the repo.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const CANDIDATES = ['/Volumes/sandbox/avatar-greenscreen', '/Volumes/Ephemeral/scratch/avatar-greenscreen'];

export function fixtureDir() {
  if (process.env.GREENSCREEN_DIR) return process.env.GREENSCREEN_DIR;
  return CANDIDATES.find((d) => existsSync(join(d, 'manifest.json'))) ?? CANDIDATES[0];
}

/** True when the manifest and at least one prepared clip exist. */
export function fixturesPresent(dir = fixtureDir()) {
  return existsSync(join(dir, 'manifest.json')) && existsSync(join(dir, 'frames'));
}
