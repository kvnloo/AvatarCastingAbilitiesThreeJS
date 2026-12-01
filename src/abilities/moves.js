import { CatmullRomCurve3, Vector3, MathUtils } from 'three';

// Each form owns its trajectory, silhouette width, tail, and release speed.
const form = (name, path, width, tail, speed, extra = {}) => ({ name, path, width, tail, speed, ...extra });
export const MOVES = {
  fire: {
    punch: form('Ember jab', [[0, 0, 0], [3.6, 0.2, 0]], 0.65, 0.65, 1.75),
    push: form('Flame fan', [[0, 0, 0], [2.3, 0.3, -0.8], [4.8, 0.45, 1.2]], 1.5, 8, 0.75),
    lift: form('Fire pillar', [[1, -0.8, 0], [1.15, 1, 0], [1.25, 4, 0]], 0.8, 7, 0.72),
    pull: form('Ember recall', [[5, 1.5, -1.2], [3.3, 0.9, 1.3], [1.2, 0.05, 1.25], [0.2, -0.45, 1.45]], 0.5, 3.6, 0.95)
  },
  water: {
    punch: form('Water dart', [[0, 0, 0], [4.8, 0.25, 0]], 0.55, 0.75, 1.85),
    push: form('Tidal shove', [[0.5, -0.85, -0.9], [2.5, -0.65, 0.5], [5, -0.9, 0]], 1.65, 2.6, 0.85, { crest: 0.55 }),
    lift: form('Geyser', [[2, -0.84, 0], [2.1, 0.7, 0], [2.15, 3.9, 0]], 0.9, 4.3, 0.7),
    pull: form('Water whip', [[5, 0, -1.3], [3, 1.1, 1.7], [0.9, 0.5, 1.45], [0.2, -0.45, 1.6]], 0.55, 5.2, 0.95)
  },
  earth: {
    punch: form('Boulder shot', [[0.5, -0.86, 0], [2.25, 0.85, 0], [4.4, -0.88, 0]], 0.9, 0, 1.6),
    push: form('Slab shove', [[0.6, -0.9, 0], [5, -0.9, 0]], 1, 0, 0.82),
    lift: form('Stone pillar', [[1.6, -0.9, 0], [1.61, -0.9, 0]], 1, 0, 0.8),
    pull: form('Fault line', [[5, -0.89, 0.8], [3, -0.89, -0.55], [0.8, -0.89, 0]], 1, 0, 0.9)
  },
  wind: {
    punch: form('Vortex ring', [[0.3, 0, 0], [4.5, 0.5, 0]], 1, 0.5, 1.55),
    push: form('Gust fan', [[0.3, -0.45, 0], [2.5, -0.45, 0], [6, -0.55, 0]], 1.9, 4.8, 1.15, { ribbons: 2 }),
    lift: form('Dust funnel', [[2.3, -0.85, 0], [2.31, -0.85, 0]], 1, 0, 0.8),
    pull: form('Inrush', [[5, -0.3, 1.8], [3.2, 0.1, -1.75], [1.3, 0.8, -0.9], [0, 0, 0]], 0.75, 5.4, 0.9)
  }
};

export function castIntent(element, gesture, sample = {}) {
  const move = Object.hasOwn(MOVES[element] ?? {}, gesture) ? MOVES[element][gesture] : null;
  if (!move && gesture !== 'stroke') return null;
  const unit = (v, fallback) => Number.isFinite(v) ? MathUtils.clamp(v, 0, 1) : fallback;
  return {
    gesture, move, name: move?.name ?? 'Drawn cast',
    power: Number.isFinite(sample.speed) ? 0.45 + 1.15 * unit(sample.speed / 4, 0.5) : 1,
    focus: unit(sample.focus, 0.5),
    warmth: Number.isFinite(sample.heartRate) ? unit((sample.heartRate - 55) / 85, 0.5) : 0.5,
    anchor: sample.anchor,
    pan: Number.isFinite(sample.pan) ? MathUtils.clamp(sample.pan, -1, 1) : 0
  };
}

export function castPath(move, origin, direction) {
  const forward = new Vector3(direction.x, 0, direction.z).normalize();
  if (!forward.lengthSq()) forward.z = -1;
  const side = new Vector3(-forward.z, 0, forward.x);
  return new CatmullRomCurve3(move.path.map(([depth, rise, width]) => {
    const point = origin.clone().addScaledVector(forward, depth).addScaledVector(side, width);
    point.y = Math.max(0.05, origin.y + rise + MathUtils.clamp(direction.y, -0.25, 0.25) * depth * 0.2);
    return point;
  }));
}
