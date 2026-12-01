import { handPose } from '../force/BodyFusion.js';

/**
 * Rock orbit tutorial step: teaches the Force-mode stone lift.
 *
 * The in-game trigger (BodyFusion.handPose + ForceTrainer, Hands-only input) is untouched:
 * a hand counts as an open palm when at least 3 of the 4 fingertips (landmarks 8, 12, 16, 20)
 * sit more than 1.55x the wrist→middle-knuckle distance (landmarks 0→9) from the wrist.
 * While any palm is open, the stone you point at rises to `liftHeight` and tumbles.
 *
 * The tutorial reads the same landmarks with a looser finger ratio and a progress meter that
 * decays slowly instead of resetting, so a learner sees partial credit while the shape forms.
 */
export const ORBIT = {
  looseRatio: 1.35, // tutorial-only finger extension ratio (game: 1.55)
  minFingers: 3, // fingers that must read extended (same count as the game)
  raisedY: -0.2, // palm above ~60% of the frame height counts as "hands up" (y: +1 top, -1 bottom)
  successSeconds: 3, // stones must orbit this long
  decay: 0.5, // meter drains at half speed when the palm drops
  grace: 300 // ms of tracking dropout forgiven before the meter starts draining
};

export const ORBIT_STAGES = ['raise', 'shape', 'orbit', 'success'];

const fingerTips = [8, 12, 16, 20];

/** One hand's tutorial reading. `points` are MediaPipe image landmarks [x, y, z] in 0..1. */
export function readHand({ side, points }) {
  const wrist = points[0];
  const palm = points[9];
  const reach = (p) => Math.hypot(p[0] - wrist[0], p[1] - wrist[1]);
  const size = Math.max(0.001, reach(palm));
  const fingers = fingerTips.filter((i) => reach(points[i]) / size > ORBIT.looseRatio).length;
  const game = handPose({ side, points });
  return { side, x: game.x, y: game.y, fingers, open: fingers >= ORBIT.minFingers, gameOpen: game.open, raised: game.y > ORBIT.raisedY };
}

export const freshOrbit = () => ({ stage: 'raise', seconds: 0, progress: 0, lastAt: null, seenAt: -Infinity, hand: null, gameDetected: false });

/**
 * Advance the step by one hand-tracking frame. `hands` is [{ side, points }] (HandSource.latest.hands).
 * Stages: raise (no hand up yet) → shape (hand up, palm not open enough) → orbit (stones circling,
 * meter filling) → success (orbited for ORBIT.successSeconds in total).
 */
export function advanceOrbit(state, hands, at) {
  if (state.stage === 'success') return state;
  const dt = state.lastAt === null ? 0 : Math.max(0, Math.min(0.25, (at - state.lastAt) / 1000));
  const read = (hands ?? []).map(readHand);
  const best = read.find((h) => h.raised && h.open) ?? read.find((h) => h.raised) ?? read[0] ?? null;
  const orbiting = Boolean(best?.raised && best.open);
  const seenAt = orbiting ? at : state.seenAt;
  let seconds = state.seconds;
  if (orbiting) seconds += dt;
  else if (at - seenAt > ORBIT.grace) seconds = Math.max(0, seconds - dt * ORBIT.decay);
  const stage = seconds >= ORBIT.successSeconds ? 'success'
    : orbiting || at - seenAt <= ORBIT.grace ? 'orbit'
    : best?.raised ? 'shape' : 'raise';
  return {
    stage, seconds, seenAt, lastAt: at, hand: best,
    progress: Math.min(1, seconds / ORBIT.successSeconds),
    gameDetected: read.some((h) => h.gameOpen)
  };
}

export const orbitCues = {
  raise: 'Raise your hand in front of you, palm toward the camera.',
  shape: 'Open the palm wide: spread all four fingers away from the wrist.',
  orbit: 'Lift the open palm slowly and hold it: the stones rise and circle above your hand.',
  success: 'The stones are orbiting. In Force mode (Hands-only) an open palm lifts the stone you point at.'
};

/** Feedback line for the coach panel. */
export function orbitFeedback(state) {
  if (state.stage === 'success') return 'Rock orbit mastered! Restart to practice again, or go to the next lesson.';
  const h = state.hand;
  if (!h) return 'No hand in view. Raise one hand toward the camera.';
  const game = state.gameDetected ? 'In-game trigger: detected' : 'In-game trigger: not yet (spread fingers wider)';
  if (!h.raised) return `Hand seen, raise it higher. ${h.fingers}/4 fingers open · ${game}`;
  if (!h.open) return `${h.fingers}/4 fingers open, need ${ORBIT.minFingers}. ${game}`;
  return `Orbiting ${state.seconds.toFixed(1)} / ${ORBIT.successSeconds} s · ${game}`;
}
