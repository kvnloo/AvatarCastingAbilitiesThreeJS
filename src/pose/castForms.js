import catalog from '../../data/bending/moves.json' with { type: 'json' };
import curriculum from '../../data/bending/curriculum.json' with { type: 'json' };

const byId = new Map(catalog.map((move) => [move.id, move]));
const registry = Object.fromEntries(Object.values(curriculum).flat().map((id) => [id, byId.get(id)]));

const ring = (radius, y) => Array.from({ length: 9 }, (_, i) => {
  const angle = i * Math.PI / 4;
  return [radius * Math.cos(angle), y, radius * Math.sin(angle)];
});

// Cue recognition is editorial. The names and appearances come from the show catalog.
const cues = {
  punch: ['fire-blast', 'punch'],
  push: ['water-push-pull', 'push'],
  pull: ['water-push-pull', 'pull'],
  lift: ['earth-pillar', 'lift'],
  sweep: ['air-blast', 'push'],
  octopus: ['water-octopus', 'pull', [[0, 0.4, 0], [0.8, 1.15, -1.4], [1.5, 0.25, -2.2], [2.25, 0.6, 0], [1.5, 0.25, 2.2], [0.8, 1.15, 1.4], [0, 0.4, 0]]],
  shield: ['air-shield', 'push', ring(1.35, 0.38)],
  flameRing: ['fire-flame-ring', 'push', ring(1.6, -0.35)]
};

export function castForm(cue) {
  const [id, gesture, path] = cues[cue];
  const { name, element, difficulty } = registry[id];
  return { id, name: name.label, element: element === 'air' ? 'wind' : element, gesture, path, difficulty };
}
