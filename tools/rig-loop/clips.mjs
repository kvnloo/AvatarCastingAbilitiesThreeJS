// Synthetic landmark clips for moves the camera recordings don't cover. All labelled synthetic.
import { subject } from './subject.mjs';

const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));
function mulberry(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Each move: seconds, and pose(t in [0, 1]).
export const MOVES = {
  'torso-turn': [5, (t) => ({ pelvis: 90 * Math.sin(Math.PI * t) })],
  'waist-twist': [4, (t) => ({ twist: 40 * Math.sin(2 * Math.PI * t) })],
  'step-lunge': [4, (t) => { const k = Math.sin(Math.PI * t); return { crouch: 0, legs: { left: { flex: 60 * k, knee: 85 * k }, right: { flex: -12 * k, knee: 15 * k } } }; }],
  squat: [4, (t) => { const k = Math.sin(Math.PI * t); return { legs: { left: { flex: 70 * k, knee: 110 * k }, right: { flex: 70 * k, knee: 110 * k } } }; }],
  'wide-stance': [3, (t) => { const k = ease(t * 2); return { legs: { left: { abduct: 15 * k, toe: 20 * k }, right: { abduct: 15 * k, toe: -20 * k } } }; }],
  'toes-left-right': [5, (t) => { const y = 40 * Math.sin(2 * Math.PI * t); return { legs: { left: { toe: y }, right: { toe: y } } }; }],
  'walk-in-place': [4, (t) => { const s = Math.sin(4 * Math.PI * t); return { legs: { left: { flex: 35 * Math.max(0, s), knee: 60 * Math.max(0, s) }, right: { flex: 35 * Math.max(0, -s), knee: 60 * Math.max(0, -s) } }, arms: { left: { raise: 10 * -s }, right: { raise: 10 * s } } }; }],
  'arm-forms': [4, (t) => ({ arms: { left: { raise: 100 * ease(t * 2) }, right: { raise: 100 * ease(t * 2 - 1) } } })],
  'turn-and-step': [5, (t) => { const k = Math.sin(Math.PI * t); return { pelvis: 60 * k, twist: 15 * k, legs: { left: { flex: 30 * k, knee: 45 * k, toe: 30 * k } } }; }]
};

export function syntheticClip(name, { seed = 1, fps = 30, noise = 0.012, footDropout = 0.08 } = {}) {
  const [seconds, at] = MOVES[name];
  const rand = mulberry(seed * 7919 + name.length);
  const n = Math.round(seconds * fps);
  const frames = [];
  let drop = 0;
  for (let i = 0; i < n; i++) {
    // Brief foot-visibility dropouts, as the real S22 has at the bottom edge.
    if (drop <= 0 && rand() < footDropout / 10) drop = Math.round(3 + rand() * 8);
    const blind = drop-- > 0;
    const visibility = (j) => (blind && j >= 27 ? 0.3 : 0.92);
    const f = subject(at(i / (n - 1)), { visibility, noise, rand });
    frames.push({ world: f.world, image: f.image, aspect: f.aspect });
  }
  return { name, synthetic: true, fps, seed, frames };
}
