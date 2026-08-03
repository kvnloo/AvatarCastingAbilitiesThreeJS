// Form classifier: which element is he bending right now?
//
// He is the Avatar, so there is no element picker. The form he performs decides the element:
//   water = flowing, circular arms        (tai chi)
//   earth = low, wide, rooted stance      (hung gar), heavy strikes that stop dead
//   fire  = fast, straight strikes        (northern Shaolin)
//   wind  = circles while stepping, open palms (baguazhang)
//
// Stable interface (everything else in the game only sees this):
//   const forms = createFormClassifier({ model? })
//   forms.update(sample) -> { element, confidence, scores, previous, mix, at }
//   forms.reset(element?)
// `sample` is a PoseSource sample ({ at, world[33], image[33] }) or null when tracking is lost.
// `model` turns window features into per-element scores (0..1). The default is the rule model
// below; a learned model drops in as { name, score(features, window) } with no other change.

export const FORM_ELEMENTS = ['fire', 'water', 'earth', 'wind'];

const WINDOW_MS = 1000;
const SUBSAMPLE_MS = 80;
const WRISTS = [15, 16];
const ANKLES = [27, 28];

const clamp01 = (v) => Math.min(1, Math.max(0, v));
/** 0 at `from`, 1 at `to` (either direction). */
const ramp = (v, from, to) => clamp01((v - from) / (to - from));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const mean = (xs) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;

/** One frame's body measurements, in torso units so they don't depend on his size or distance. */
export function formFrame(sample) {
  const w = sample.world;
  const torso = Math.abs((w[23].y + w[24].y - w[11].y - w[12].y) / 2);
  if (!(torso > 0.12)) return null;
  const shoulders = Math.max(0.05, Math.abs(w[11].x - w[12].x));
  const leg = (h, k, a) => dist(w[h], w[k]) + dist(w[k], w[a]);
  const legs = (leg(23, 25, 27) + leg(24, 26, 28)) / 2;
  const hipY = (w[23].y + w[24].y) / 2;
  const ankleY = (w[27].y + w[28].y) / 2;
  // Palm openness: index and pinky knuckles spread apart relative to the hand's length.
  const palm = (wr, pinky, index) => dist(w[pinky], w[index]) / Math.max(0.01, (dist(w[wr], w[pinky]) + dist(w[wr], w[index])) / 2);
  const point = (p) => ({ x: p.x / torso, y: p.y / torso, z: p.z / torso });
  return {
    at: sample.at,
    wrists: WRISTS.map((i) => point(w[i])),
    ankles: ANKLES.map((i) => point(w[i])),
    // 1 = standing tall, ~0.75 = deep horse stance.
    height: legs > 0 ? (ankleY - hipY) / legs : 1,
    // Feet apart in shoulder widths: ~0.8 natural, 1.6+ horse stance.
    width: Math.abs(w[27].x - w[28].x) / shoulders,
    open: mean([palm(15, 17, 19), palm(16, 18, 20)])
  };
}

/** How a wrist (or ankle) travelled across the window: speed, curvature and straightness. */
function pathOf(points, times) {
  let length = 0, turning = 0, peak = 0, prev = null;
  const speeds = [];
  for (let i = 1; i < points.length; i++) {
    const d = { x: points[i].x - points[i - 1].x, y: points[i].y - points[i - 1].y, z: points[i].z - points[i - 1].z };
    const step = Math.hypot(d.x, d.y, d.z);
    const dt = Math.max(1, times[i] - times[i - 1]) / 1000;
    const speed = step / dt;
    speeds.push(speed);
    peak = Math.max(peak, speed);
    length += step;
    // Steps under ~2.5 cm are tracking wobble, not a direction: they add no turning.
    if (step > 0.05) {
      if (prev) {
        const cos = (prev.x * d.x + prev.y * d.y + prev.z * d.z) / (prev.step * step);
        // Reversals (a punch going out and back) are straight lines, not circles: fold them.
        const angle = Math.acos(Math.min(1, Math.max(-1, Math.abs(cos))));
        turning += angle;
      }
      prev = { ...d, step };
    }
  }
  const span = Math.max(1, times.at(-1) - times[0]) / 1000;
  return { length, turning, speed: length / span, peak, burst: peak / Math.max(0.05, length / span) };
}

/** Window features (the input both the rule model and a future learned model see). */
export function formFeatures(all) {
  // Pose jitter at 30 fps reads as motion and as random turning; ~12 Hz keeps strikes and circles, drops jitter.
  const frames = [];
  for (const f of all) if (!frames.length || f.at - frames.at(-1).at >= SUBSAMPLE_MS) frames.push(f);
  if (frames.length < 4) return null;
  const times = frames.map((f) => f.at);
  const wrist = [0, 1].map((i) => pathOf(frames.map((f) => f.wrists[i]), times));
  const ankle = [0, 1].map((i) => pathOf(frames.map((f) => f.ankles[i]), times));
  const fast = wrist[0].speed >= wrist[1].speed ? wrist[0] : wrist[1];
  const armLength = wrist[0].length + wrist[1].length;
  return {
    span: (times.at(-1) - times[0]) / 1000,
    height: mean(frames.map((f) => f.height)),
    width: mean(frames.map((f) => f.width)),
    open: mean(frames.map((f) => f.open)),
    speed: (wrist[0].speed + wrist[1].speed) / 2,
    peak: Math.max(wrist[0].peak, wrist[1].peak),
    burst: fast.burst,
    // Radians turned per torso length travelled: circles are high, straight strikes low.
    curvature: armLength > 0.2 ? (wrist[0].turning + wrist[1].turning) / armLength : 0,
    stepping: (ankle[0].speed + ankle[1].speed) / 2
  };
}

/** Rule model: per-element scores 0..1 from window features. Swap for a learned model later. */
export const ruleModel = {
  name: 'rules-v1',
  score(f) {
    const moving = ramp(f.speed, 0.25, 0.9);
    const rooted = ramp(f.height, 0.97, 0.84) * 0.6 + ramp(f.width, 1.1, 1.7) * 0.4;
    const circular = ramp(f.curvature, 0.8, 2.2);
    const linear = 1 - ramp(f.curvature, 0.5, 1.4);
    const stepping = ramp(f.stepping, 0.3, 0.9);
    const upright = 1 - rooted;
    return {
      // A deep horse stance is earth even when still; strikes that stop dead add to it.
      earth: clamp01(rooted * (0.75 + 0.25 * ramp(f.burst, 2, 3.5))),
      // Fast, straight, snapping strikes from a taller stance.
      fire: clamp01(ramp(f.peak, 2.5, 5) * linear * ramp(f.burst, 1.6, 2.8) * (1 - 0.85 * rooted)),
      // Continuous circles without stepping, unhurried.
      water: clamp01(moving * circular * (1 - stepping) * (1 - 0.6 * ramp(f.peak, 4, 7)) * (1 - 0.8 * rooted)),
      // Circles while walking, palms open.
      wind: clamp01(moving * circular * stepping * (0.75 + 0.25 * ramp(f.open, 0.35, 0.7)) * (0.5 + 0.5 * upright))
    };
  }
};

/**
 * Per-frame classifier with hysteresis. Scores are smoothed, a challenger must beat the current
 * element by `margin` for `dwell` ms before it takes over, and the result carries a `mix` (0..1)
 * that ramps over `blend` ms after a change so the HUD and effects can crossfade.
 */
export function createFormClassifier({
  model = ruleModel, initial = 'water', smoothing = 220, margin = 0.15, threshold = 0.35, dwell = 320, blend = 400
} = {}) {
  let frames = [];
  let smoothed = Object.fromEntries(FORM_ELEMENTS.map((e) => [e, 0]));
  let element = initial, previous = initial, changedAt = -Infinity, challenger = null, since = 0, lastAt = -Infinity;

  const result = (at) => {
    const total = FORM_ELEMENTS.reduce((s, e) => s + smoothed[e], 0);
    return {
      element, previous, model: model.name,
      confidence: total > 0 ? smoothed[element] / total : 0,
      scores: { ...smoothed },
      mix: Number.isFinite(changedAt) ? clamp01((at - changedAt) / blend) : 1,
      at
    };
  };

  return {
    get element() { return element; },
    get model() { return model; },
    set model(next) { model = next; },

    update(sample) {
      if (!sample) { frames = []; return result(lastAt); }
      const at = sample.at;
      if (at <= lastAt) return result(lastAt);
      const dt = Number.isFinite(lastAt) ? at - lastAt : 0;
      lastAt = at;
      const frame = formFrame(sample);
      if (!frame) return result(at);
      frames.push(frame);
      while (frames.length && at - frames[0].at > WINDOW_MS) frames.shift();

      const features = formFeatures(frames);
      if (!features || features.span < 0.3) return result(at);
      const raw = model.score(features, frames);
      const k = dt > 0 ? 1 - Math.exp(-dt / smoothing) : 1;
      for (const e of FORM_ELEMENTS) smoothed[e] += ((raw[e] ?? 0) - smoothed[e]) * k;

      // Best challenger; nothing changes unless it is clearly ahead and stays ahead.
      const best = FORM_ELEMENTS.reduce((a, b) => smoothed[b] > smoothed[a] ? b : a);
      const leads = best !== element && smoothed[best] >= threshold && smoothed[best] - smoothed[element] >= margin;
      if (!leads) challenger = null;
      else if (challenger !== best) { challenger = best; since = at; }
      else if (at - since >= dwell) {
        previous = element;
        element = best;
        changedAt = at;
        challenger = null;
      }
      return result(at);
    },

    reset(next = initial) {
      frames = [];
      smoothed = Object.fromEntries(FORM_ELEMENTS.map((e) => [e, 0]));
      element = previous = next;
      changedAt = -Infinity;
      challenger = null;
      lastAt = -Infinity;
    }
  };
}
