const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const clamp = (x, min = 0, max = 100) => Math.max(min, Math.min(max, x));

export function resample(points, count = 32) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths.at(-1) + distance(points[i], points[i - 1]));
  const length = lengths.at(-1);
  if (!length) return [];
  let j = 1;
  return Array.from({ length: count }, (_, i) => {
    const step = i * length / (count - 1);
    while (j < lengths.length - 1 && (lengths[j] < step || lengths[j] === lengths[j - 1])) j++;
    const a = points[j - 1], b = points[j];
    const t = (step - lengths[j - 1]) / (lengths[j] - lengths[j - 1]);
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  });
}

function normalize(points) {
  const [x, y] = points[0];
  const scale = Math.max(...points.map((p) => distance(p, points[0])));
  return points.map(([a, b]) => [(a - x) / scale, (b - y) / scale]);
}

export function motionVerdict(samples, spells, mirror = false) {
  const shape = resample(samples.map(({ data }) => data.tip));
  if (shape.length < 2 || samples.length < 5 || Math.max(...shape.map((p) => distance(p, shape[0]))) < 0.09) {
    return { spellId: null, score: 0, hint: 'Draw a larger, continuous stroke.' };
  }
  if (samples.some((s, i) => s.data.quality < 0.35 || (i && (s.mode !== samples[0].mode || s.data.tracker !== samples[0].data.tracker || s.at - samples[i - 1].at > 240)))) {
    return { spellId: null, score: 0, hint: 'Wand lost. Keep the tip in sight and try again.' };
  }
  const observed = normalize(shape);
  const ranked = spells.map(({ id, points }) => {
    const target = normalize(resample(mirror ? points.map(([x, y]) => [1 - x, y]) : points));
    const error = observed.reduce((sum, p, i) => sum + distance(p, target[i]) * (i === 0 || i === 31 ? 2 : 1), 0) / 34;
    return { spellId: id, score: Math.round(clamp(100 - 190 * error)) };
  }).sort((a, b) => b.score - a.score);
  return ranked.length > 1 && ranked[0].score - ranked[1].score < 7
    ? { ...ranked[0], spellId: null, hint: 'Make the shape and direction clearer.' } : ranked[0];
}

export function castVerdict(attempt) {
  const { spellId, stage, motion, voice, settings, focus, motionEnd, lost } = attempt;
  const precision = clamp(settings.precision);
  const help = settings.training ? 10 : 0;
  const motionOk = !lost && motion?.spellId === spellId && motion.score >= 45 + 0.45 * precision - help;
  const voiceOk = voice?.attemptId === attempt.id && voice.status === 'scored' && voice.spellId === spellId &&
    voice.pronunciation >= 50 + 0.40 * precision - help;
  const together = voice?.endAt >= (attempt.motionStart ?? attempt.start) && voice.endAt <= motionEnd + (settings.training ? 850 : 600);
  if (stage === 'motion') return { motionOk, advance: motionOk };
  if (stage === 'voice') return { voiceOk, advance: voiceOk };
  const failure = !motionOk ? motion?.hint ?? 'Trace the selected spell’s shape.' :
    !voiceOk ? 'Try the incantation again.' : !together ? 'Finish the words while drawing the stroke.' :
    settings.focusGate && focus == null ? 'Muse unavailable or still calibrating.' :
    settings.focusGate && focus < settings.focusDifficulty / 100 ? 'Settle and focus before arming.' : null;
  return { motionOk, voiceOk, failure, cast: !failure };
}
