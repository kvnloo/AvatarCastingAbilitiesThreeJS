import { settings } from '../config/settings.js';
import { visible } from './PoseSource.js';
import { castForm } from './castForms.js';
import { LIMB_OF, limbPresent } from './presence.js';

const sides = [[11,13,15,23,27,28], [12,14,16,24,28,27]];

function features(sample) {
  const { world, image, at } = sample;
  const scale = Math.abs((world[23].y + world[24].y - world[11].y - world[12].y) / 2);
  if (scale < 0.12) return null;
  // A limb that has left the frame drives no moves, whatever the model guesses for it.
  const seen = (...ids) => ids.every((i) => visible(image[i]) && limbPresent(sample, LIMB_OF[i]));
  return { at, sides: sides.map(([s, e, w, h, a, other]) => {
    const shoulder = world[s], elbow = world[e], wrist = world[w];
    const arm = seen(s,e,w) ? {
      depth: (shoulder.z - wrist.z) / scale,
      across: (wrist.x - shoulder.x) / scale,
      height: (world[h].y - wrist.y) / scale,
      reach: distance(shoulder, wrist) / Math.max(0.01, distance(shoulder, elbow) + distance(elbow, wrist)),
      aim: { x: 1 - 2 * image[w].x, y: 1 - 2 * image[w].y }
    } : null;
    return { arm, foot: seen(a,other) ? (world[other].y - world[a].y) / scale : null };
  }) };
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export class PoseGestures {
  history = [];
  lastAt = -Infinity;
  nextAt = -Infinity;

  update(sample) {
    if (!sample) { this.history.length = 0; return null; }
    if (sample.at <= this.lastAt) return null;
    this.lastAt = sample.at;
    const current = features(sample);
    if (!current) { this.history.length = 0; return null; }
    this.history = this.history.filter((frame) => current.at - frame.at <= 310);
    const previous = this.history.find((frame) => current.at - frame.at >= 85);
    this.history.push(current);
    if (!previous || current.at < this.nextAt) return null;

    // A higher gesture threshold shrinks the measured motion, so every motion gate needs more of it.
    const k = 1 / settings.tracking.gestureThreshold;
    const changes = current.sides.map(({ arm, foot }, i) => {
      const before = previous.sides[i];
      return {
        arm, before: before.arm,
        depth: arm && before.arm ? (arm.depth - before.arm.depth) * k : 0,
        sweep: arm && before.arm ? (arm.across - before.arm.across) * k : 0,
        foot, footDelta: foot !== null && before.foot !== null ? (foot - before.foot) * k : 0
      };
    });
    let cast;
    const emit = (element, gesture, i, delta, aim = changes[i].arm?.aim) => ({
      element, gesture, side: i, aim: aim ?? { x: 0, y: 0 }, speed: Math.abs(delta) * 1000 / (current.at - previous.at)
    });
    const both = changes.every(({ arm, before }) => arm && before);
    const outward = both && changes[0].sweep > 0.46 && changes[1].sweep < -0.46;
    const inward = both && changes[0].sweep < -0.46 && changes[1].sweep > 0.46;
    const centered = { x: 0, y: 0 };
    let cue;
    if (outward && changes.every(({ arm, before, depth }) => arm.height > 1.05 && arm.height - before.height > 0.4 && Math.abs(depth) < 0.34)) {
      cue = 'octopus';
      cast = emit('water', 'pull', 0, changes[0].sweep, centered);
    } else if (inward && changes.every(({ arm, depth }) => arm.height > 0.85 && arm.depth > 0.3 && Math.abs(depth) < 0.34) &&
               changes[0].arm.across < -0.35 && changes[1].arm.across > 0.35) {
      cue = 'shield';
      cast = emit('wind', 'push', 0, changes[0].sweep, centered);
    } else if (outward && changes.every(({ arm, before, depth }) => arm.height < 0.6 && before.height - arm.height > 0.36 && Math.abs(depth) < 0.36)) {
      cue = 'flameRing';
      cast = emit('fire', 'push', 0, changes[0].sweep, centered);
    } else if (changes.every(({ arm, depth }) => arm?.height > 0.25 && depth > 0.28 && arm.depth > 0.4)) {
      cast = emit('water', 'push', 0, changes[0].depth, { x: 0, y: 0 });
    } else if (changes.every(({ arm, before, depth }) => arm?.height > 0.25 && before?.depth > 0.55 && depth < -0.3)) {
      cast = emit('water', 'pull', 0, changes[0].depth, { x: 0, y: 0 });
    } else {
      for (const [i, { arm, before, depth, sweep, foot, footDelta }] of changes.entries()) {
        if (arm?.height > 0.28 && arm.reach > 0.88 && arm.reach - before?.reach > 0.1 &&
            arm.depth > 0.64 && depth > 0.37 && changes[1 - i].depth < 0.18) {
          cast = emit('fire', 'punch', i, depth);
          break;
        }
        if (foot > 0.30 && footDelta > 0.28 || Math.abs(foot ?? 1) < 0.17 && footDelta < -0.30) {
          cast = emit('earth', 'lift', i, footDelta, { x: 0, y: -0.3 });
          break;
        }
        if (arm?.height > 0.32 && before?.height > 0.32 && arm.reach > 0.8 && Math.abs(sweep) > 0.67 && Math.abs(depth) < 0.22) {
          cast = emit('wind', 'push', i, sweep);
          break;
        }
      }
    }
    if (cast) {
      this.nextAt = current.at + (cast.element === 'earth' ? 850 : 575) * settings.tracking.gestureCooldown;
      this.history.length = 0;
      return { ...cast, ...castForm(cue ?? (cast.element === 'wind' ? 'sweep' : cast.gesture)) };
    }
    return null;
  }
}
