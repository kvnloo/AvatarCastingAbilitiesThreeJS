import { Triangle, Vector3 } from 'three';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
export const form = (difficulty, wheels) => {
  const t = clamp(difficulty, 0, 100)/100;
  return { direction: 0.58 + t*0.27 - (wheels ? 0.1 : 0), parry: 140-85*t+(wheels ? 65 : 0), guard: wheels ? 0.56 : 0.24, aim: wheels ? 0.5 : 0.24, telegraph: wheels ? 0.95 : 0.52 };
};
export const MOVE = {
  right: { label: 'Cross cut →', duration: 0.42, poses: [[-1.26,0.28], [-1.52,0.32], [1.14,0.05], [0.85,0.34]] },
  left: { label: 'Cross cut ←', duration: 0.44, poses: [[1.35,0.41], [1.62,0.55], [-1.18,-0.12], [-0.78,0.28]] },
  overhead: { label: 'Overhead', duration: 0.5, poses: [[0.26,1.03], [0.12,1.96], [0.06,-0.64], [0.26,0.6]] },
  guard: { label: 'Guard', duration: 0.16, poses: [[0.65,0.7],[1.26,0.1],[1.5,0],[1.57,0]] },
  parry: { label: 'Parry', duration: 0.35, poses: [[1.5,0],[1.32,0.14],[-0.95,1.02],[0.66,0.69]] },
  deflect: { label: 'Bolt returned', duration: 0.32, poses: [[1.5,0],[1.52,-0.15],[0.82,0.9],[0.58,0.64]] }
};

export class SwingClassifier {
  neutral = null;
  ready = false;
  last = -Infinity;
  update(accel, at, direction) {
    if (!accel) return null;
    this.neutral ??= accel;
    const delta = accel.map((v,i) => v-this.neutral[i]);
    const effort = Math.hypot(...delta);
    if (effort < 0.26) {
      this.ready = true;
      this.neutral = accel.map((v,i) => 0.94*this.neutral[i]+0.06*v);
    }
    if (!this.ready || effort < 0.62 || at-this.last < 470) return null;
    this.ready = false;
    this.last = at;
    const [x,y] = delta;
    if (effort > 4 || Math.max(Math.abs(x),Math.abs(y))/effort < direction) return null;
    return Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y < 0 ? 'overhead' : null;
  }
}

const origin = new Vector3();
const p = new Vector3();
const q = new Vector3();
const r = new Vector3();
const s = new Vector3();
const tri = new Triangle();
const nearest = new Vector3();
function nearTriangle(a,b,c, radius) {
  tri.set(a,b,c);
  return tri.closestPointToPoint(origin, nearest).lengthSq() <= radius*radius;
}
export function sweptHit(previous, next, from, to, radius) {
  if (!previous) return false;
  p.subVectors(previous.base, from); q.subVectors(previous.tip, from);
  r.subVectors(next.base, to); s.subVectors(next.tip, to);
  return nearTriangle(p,q,r,radius) || nearTriangle(q,r,s,radius);
}

export class ForceCast {
  state = null;
  reset() { this.state = null; }
  begin(type, source, target, at) { if (target) this.state = { type, source, target, at, direction: null }; }
  release(source, at, live, focus = 0) {
    const state = this.state;
    this.reset();
    if (!state || state.source !== source || !live) return null;
    const charge = clamp((at-state.at)/580, 0, 1);
    const verb = state.type === 'grab' ? (state.direction === 'push' ? 'throw' : 'drop') : state.direction;
    return verb ? { target: state.target, verb, power: (0.36+0.64*charge)*(1+0.3*clamp(focus,0,1)) } : null;
  }
}

export function impulse(target, verb, grip, power) {
  if (verb === 'drop') return;
  const dir = target.mesh.position.clone().sub(grip);
  dir.y = 0;
  if (verb === 'pull') dir.negate();
  dir.normalize();
  dir.y = verb === 'throw' ? 0.48 : 0.15;
  target.velocity.copy(dir.multiplyScalar((verb === 'throw' ? 9 : 6)*power));
}

export class DroidBeats {
  constructor(seed = 173) { this.seed = seed; }
  phase = 'recover';
  time = 0;
  attack = 'bolt';
  step(dt, rules) {
    this.time += dt;
    const duration = { recover: 0.9, circle: 0.75, telegraph: rules.telegraph, attack: 0.2 }[this.phase];
    if (this.time < duration) return null;
    this.time -= duration;
    this.phase = { recover: 'circle', circle: 'telegraph', telegraph: 'attack', attack: 'recover' }[this.phase];
    if (this.phase === 'telegraph') {
      this.seed = (Math.imul(this.seed,1664525)+1013904223)>>>0;
      this.attack = this.attack === 'bolt' ? 'strike' : 'bolt';
      this.side = this.seed & 4 ? 1 : -1;
    }
    return this.phase;
  }
}
