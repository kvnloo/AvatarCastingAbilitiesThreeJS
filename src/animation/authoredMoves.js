import moves from '../../data/bending/moves.json' with { type: 'json' };
import forms from '../../data/bending/tutorial-forms.js';
import { makeLessons } from '../tutorial/lesson.js';
import { toAvatarSpace } from '../pose/PoseSource.js';

/** How long a recognized form's authored strike holds before his tracking takes the bones back, ms. */
export const MOVE_HOLD = 650;
const lessons = makeLessons(moves, forms);

/**
 * A recognized form plays the character's own authored move: the form's last key pose (the
 * strike or follow-through), struck with the hand that cast. `side` is the cast side (0 = the
 * avatar's right hand). Null when the move has no authored form.
 */
export function authoredMove(id, side, at) {
  const points = lessons.get(id)?.steps.at(-1)?.points;
  if (!points) return null;
  // Tutorial space is the player's: wrist 16 is his right hand, which drives the avatar's right (side 0).
  const lead = points[16][2] < points[15][2] ? 0 : 1;
  return { id, points, mirror: side !== undefined && side !== lead, until: at + MOVE_HOLD };
}

/**
 * The move as a pose sample for TrackedPose: clean (it skips his filters) and fully followed.
 * Landmarks the form doesn't author (all zero, e.g. heels and toes) read as unseen, so those
 * bones keep the character's animation.
 */
export function moveSample(move, at) {
  const unauthored = (p) => p.every((v) => v === 0);
  const player = {
    world: move.points.map(([x, y, z]) => ({ x, y, z, visibility: 1 })),
    image: move.points.map((p) => ({ x: 0.5, y: 0.5, z: 0, visibility: unauthored(p) ? 0 : 1 }))
  };
  // toAvatarSpace reflects him into the avatar; reflecting a mirrored move again leaves its points as authored.
  return { at, authored: true, follow: 1, ...(move.mirror ? player : toAvatarSpace(player)) };
}
