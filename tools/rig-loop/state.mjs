// Where the rig loop keeps its state, and how that location may appear in public text.
// STATE = $DREAM_STATE, else ${XDG_STATE_HOME:-~/.local/state}/dream-loop. Commit messages name it as
// `$DREAM_STATE/...` and never expand it: this repo is public and every machine has a different home.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { realpathSync } from 'node:fs';

export const HOME = process.env.HOME || homedir();
export const STATE = (process.env.DREAM_STATE || `${process.env.XDG_STATE_HOME || `${HOME}/.local/state`}/dream-loop`).replace(/\/$/, '');
export const RIG = `${STATE}/rig`;

const real = (p) => { try { return realpathSync(p); } catch { return p; } };

/** A path under STATE as `$DREAM_STATE/<rel>`. Throws for a path outside it. */
export function stateRef(p) {
  for (const root of [STATE, real(STATE)]) if (p === root || p.startsWith(`${root}/`)) return `$DREAM_STATE${p.slice(root.length)}`;
  const rp = real(p);
  for (const root of [STATE, real(STATE)]) if (rp.startsWith(`${root}/`)) return `$DREAM_STATE${rp.slice(root.length)}`;
  throw new Error(`stateRef: ${p} is not under the dream state dir`);
}

/** Scrub text bound for the public repo: state root -> $DREAM_STATE, home -> ~, other user/volume paths -> <local path>. */
export function publicSafe(text) {
  for (const root of [...new Set([real(STATE), STATE])].sort((a, b) => b.length - a.length)) text = text.split(root).join('$DREAM_STATE');
  text = text.split(HOME).join('~');
  text = text.replace(/(?:[A-Za-z]:)?\/(?:Users|Volumes|home|private)\/[^\s'"`,;)]*/g, '<local path>');
  if (/\/Users\/|\/Volumes\//.test(text)) throw new Error('publicSafe: absolute path still in public text');
  return text;
}

/** The full dream commit message (subject, body, co-author trailer), scrubbed for the public repo. */
export function commitMessage(subject, body) {
  return publicSafe(`${subject}\n\n${body}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`);
}

/** Refuse to commit as a machine identity (*.local hostname email); the repo must carry its noreply one. */
export function checkIdentity(repo) {
  let email = '';
  try { email = execFileSync('git', ['-C', repo, 'config', 'user.email'], { encoding: 'utf8' }).trim(); } catch {}
  if (!email || /\.local$/.test(email) || email.includes('(none)')) throw new Error(`refusing to commit in ${repo}: user.email ${JSON.stringify(email)} is not a configured noreply identity`);
  return email;
}
