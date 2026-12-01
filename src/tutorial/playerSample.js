import { toAvatarSpace } from '../pose/PoseSource.js';

/**
 * Player-space sample for scoring: the rig's one-euro-smoothed landmarks (or the raw frame
 * before the rig has filtered it), with legs hidden whenever the rig's leg confidence gate
 * drops them, reflected back from avatar space so L/R are the player's own sides.
 */
export function playerSample(sample, rig, hands) {
  if (!sample) return null;
  const smoothed = rig?.at === sample.at && rig.points;
  const gated = new Map((rig?.entries ?? []).filter(e => e.kind === 'leg').map(e => [e.b, e.seen]));
  const vis = i => gated.get(i) === false ? 0 : sample.image[i].visibility;
  const avatar = { world: sample.world.map((p, i) => ({ ...(smoothed ? smoothed[i] : p), visibility: vis(i) })),
    image: sample.image.map((p, i) => ({ ...p, visibility: vis(i) })) };
  const { world, image } = toAvatarSpace(avatar);
  const arrays = points => points.map(({ x, y, z, visibility }) => [x, y, z, visibility]);
  const body = { at: sample.at, world: arrays(world), image: arrays(image) };
  // Pair each tracked hand with the nearest wrist (MediaPipe 15 = left, 16 = right).
  const pool = [...(hands?.at > sample.at - 250 ? hands.hands : [])];
  for (const [key, index] of [['leftHand', 15], ['rightHand', 16]]) {
    const wrist = body.image[index];
    if (!(wrist?.[3] >= .55)) continue;
    let best = -1, distance = .14;
    pool.forEach(({ points: [point] }, i) => {
      const d = Math.hypot(wrist[0] - point[0], wrist[1] - point[1]);
      if (d < distance) { best = i; distance = d; }
    });
    if (best >= 0) body[key] = pool.splice(best, 1)[0].points;
  }
  return body;
}
