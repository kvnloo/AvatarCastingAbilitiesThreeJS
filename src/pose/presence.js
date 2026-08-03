/**
 * Is the player (or one limb / one hand) actually in the camera frame?
 *
 * A key landmark counts only when it sits inside the image and the model is
 * confident in it. Presence then flips only after the raw answer has held for
 * PRESENCE_MS (hysteresis), so a one-frame dropout neither stops tracking nor
 * restarts it. Every return bumps `epoch`, which tells the smoothing filters to
 * start over instead of easing in from where the player left.
 */
export const PRESENCE_MS = 300;
const MIN_VISIBILITY = 0.5;

export const inside = (x, y) => x >= 0 && x <= 1 && y >= 0 && y <= 1;
const seen = (p) => !!p && (p.visibility ?? 1) >= MIN_VISIBILITY && inside(p.x, p.y);

export class Hysteresis {
  present = false;
  epoch = 0;
  since = null;

  constructor(ms = PRESENCE_MS) {
    this.ms = ms;
  }

  update(ok, at) {
    if (ok === this.present) this.since = null;
    else if ((this.since ??= at) <= at - this.ms) {
      this.present = ok;
      this.since = null;
      if (ok) this.epoch++;
    }
    return this.present;
  }
}

// Avatar-space landmark indices (PoseSource.toAvatarSpace). Shoulders and hips
// belong to the body; each limb also owns the points below its root joint.
export const LIMBS = {
  rightArm: { key: [11, 13, 15], points: [13, 15, 17, 19, 21] },
  leftArm: { key: [12, 14, 16], points: [14, 16, 18, 20, 22] },
  rightLeg: { key: [23, 25, 27], points: [25, 27, 29, 31] },
  leftLeg: { key: [24, 26, 28], points: [26, 28, 30, 32] }
};
export const LIMB_OF = Array.from({ length: 33 }, (_, i) =>
  Object.keys(LIMBS).find((name) => LIMBS[name].points.includes(i)) ?? null);
const TORSO = [11, 12, 23, 24];
const WRISTS = [15, 16];

// Hips clearly below shoulders. The empty-room S22 feed made the model "see" a
// confident torso on a lying dog with hips above shoulders; a standing player
// never looks like that.
const upright = (image) => {
  const drop = (image[23].y + image[24].y - image[11].y - image[12].y) / 2;
  return drop > 0.03 && drop > 0.5 * Math.abs(image[11].x - image[12].x);
};

/** Body present = upright shoulders and hips in frame plus at least one wrist; limbs gate on their own. */
export class BodyPresence {
  body = new Hysteresis();
  limbs = Object.fromEntries(Object.keys(LIMBS).map((name) => [name, new Hysteresis()]));

  update(image, at) {
    const ok = image?.length === 33 && TORSO.every((i) => seen(image[i])) && upright(image) &&
      WRISTS.some((i) => seen(image[i]));
    this.body.update(ok, at);
    for (const [name, limb] of Object.entries(this.limbs)) {
      limb.update(image?.length === 33 && LIMBS[name].key.every((i) => seen(image[i])), at);
    }
    return this.state();
  }

  /** Camera lost or tracking stopped: everything is absent now (epochs kept, so the return still resets). */
  drop() {
    for (const gate of [this.body, ...Object.values(this.limbs)]) Object.assign(gate, { present: false, since: null });
  }

  state() {
    const snap = ({ present, epoch }) => ({ present, epoch });
    return { ...snap(this.body), limbs: Object.fromEntries(Object.entries(this.limbs).map(([k, v]) => [k, snap(v)])) };
  }
}

/** The small on-screen cue: whole body out, one arm out (player's own side), or nothing. */
export function presenceCue(presence) {
  if (!presence?.present) return presence?.epoch ? 'Out of frame' : '';
  const out = ['rightArm', 'leftArm'].filter((name) => !presence.limbs[name].present);
  return out.length === 2 ? 'Arms out of frame' : out.length ? `${out[0] === 'rightArm' ? 'Right' : 'Left'} arm out of frame` : '';
}

/** False only when the sample says this limb is out of frame (old samples carry no presence). */
export const limbPresent = (sample, name) => sample?.presence?.limbs?.[name]?.present !== false;

/** A hand counts when its wrist and nearly all of its 21 points are inside the image. */
const handInFrame = ({ points }) =>
  inside(points[0][0], points[0][1]) && points.filter(([x, y]) => inside(x, y)).length >= 17;

/**
 * Per-hand (by MediaPipe side) presence. While a hand is in its exit grace the
 * last in-frame reading is held rather than a half-visible guess; once out it
 * is dropped so nothing downstream keeps acting on it.
 */
export class HandPresence {
  sides = new Map();

  filter(hands, at) {
    const out = [];
    for (const side of new Set([...this.sides.keys(), ...hands.map((h) => h.side)])) {
      const state = this.sides.get(side) ?? { gate: new Hysteresis(), last: null };
      this.sides.set(side, state);
      const hand = hands.find((h) => h.side === side && handInFrame(h));
      if (state.gate.update(!!hand, at)) {
        if (hand) state.last = hand;
        if (state.last) out.push(state.last);
      } else state.last = hand ?? null;
    }
    return out;
  }
}
