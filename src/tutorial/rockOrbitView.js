import { makeIntroLessons } from './lesson.js';
import { simulatedHand } from '../force/BodySim.js';
import { ORBIT, orbitCues } from './rockOrbit.js';

const ready = { thigh: [12, 60], shin: [10, -110] };
const low = { arm: [8, 20], fore: [10, 40], ...ready };

/** The lesson card: three authored mentor beats; detection comes from rockOrbit.js, not body scoring. */
export const ROCK_ORBIT_ID = 'earth-rock-orbit';
export const rockOrbitLesson = {
  ...makeIntroLessons([{
    id: ROCK_ORBIT_ID, element: 'earth', name: 'Rock orbit · Force lift', basis: 'Force mode stone lift (game mechanic)',
    poses: [
      { label: 'Raise your hand', cue: orbitCues.raise, stance: 'Stand tall · Knees soft', hand: 'soft',
        L: low, R: { arm: [70, 85], fore: [95, 85], ...ready } },
      { label: 'Form the shape', cue: orbitCues.shape, stance: 'Weight centered', hand: 'open',
        L: low, R: { arm: [95, 80], fore: [140, 80], ...ready } },
      { label: 'Make the motion', cue: orbitCues.orbit, stance: 'Rise slightly', hand: 'open',
        L: low, R: { arm: [140, 75], fore: [170, 75], ...ready } }
    ]
  }]).get(ROCK_ORBIT_ID),
  orbit: true
};

export const stageStep = { raise: 0, shape: 1, orbit: 2, success: 2 };

/**
 * A 21-landmark hand in MediaPipe order and image space (0..1): wrist, then thumb, index,
 * middle, ring, pinky (4 joints each). Open = fingers straight up; closed = curled into a fist.
 */
export function handShape(cx, cy, s, open = true) {
  const pts = [[cx, cy + s]];
  const fingers = [[-.62, .45, -.75, .26], [-.34, -.05, -.12, .3], [-.04, -.1, 0, .32], [.26, -.05, .1, .29], [.52, .06, .22, .26]];
  for (const [fx, fy, lean, seg] of fingers) {
    let x = cx + fx * s, y = cy + fy * s;
    pts.push([x, y]);
    for (let k = 1; k < 4; k++) {
      const curl = open ? 0 : k * 1.15; // radians folded back toward the palm
      const dx = Math.sin(lean * .6 + curl * Math.sign(fx || 1) * .15), dy = -Math.cos(curl);
      x += dx * seg * s; y += dy * seg * s * (open ? 1 : .8);
      pts.push([x, y]);
    }
  }
  return pts.map(([x, y]) => [x, y, 0]);
}

/** Simulated practice: hand low, then raised with a fist, then opened and lifted slowly. */
export function simulatedOrbitHands(ms) {
  const t = ms % 7000;
  const side = 'Right';
  if (t < 900) return [{ side, points: handShape(.55, .86, .09, false) }];
  if (t < 1900) return [{ side, points: handShape(.55, .5, .1, false) }];
  return [{ side, points: handShape(.55, .5 - Math.min(.06, (t - 1900) / 50000), .1, true) }];
}

const handEdges = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

/**
 * Paint the step on the mirror canvas: camera frame (selfie-mirrored) when live, the blue ghost
 * open palm, the tracked hand, three stones circling above the palm and the progress ring.
 */
export function drawOrbit(canvas, state, hands, now, frame) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (frame?.width) {
    const fw = frame.width * h / frame.height;
    ctx.save(); ctx.translate((w + fw) / 2, 0); ctx.scale(-1, 1); ctx.drawImage(frame, 0, 0, fw, h); ctx.restore();
    ctx.fillStyle = '#07101c66'; ctx.fillRect(0, 0, w, h);
  }
  const px = ([x, y]) => [(1 - x) * w, y * h];
  const line = (pts, color, width, dash) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
    for (const [a, b] of handEdges) { ctx.beginPath(); ctx.moveTo(...px(pts[a])); ctx.lineTo(...px(pts[b])); ctx.stroke(); }
    ctx.setLineDash([]);
  };
  const ghost = handShape(.5, .52, .11, true);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.fillStyle = '#84d8ff2e';
  ctx.beginPath(); for (const i of [0, 1, 5, 9, 13, 17]) ctx.lineTo(...px(ghost[i])); ctx.closePath(); ctx.fill();
  line(ghost, '#84d8ff40', 16, []);
  line(ghost, '#93d9fdc0', 3, [7, 5]);
  const live = hands?.find((x) => x.side === state.hand?.side) ?? hands?.[0];
  const orbiting = state.stage === 'orbit' || state.stage === 'success';
  if (live) {
    line(live.points, orbiting ? '#87efaf' : state.hand?.raised ? '#f9cb7a' : '#ff8b88', 4, []);
    ctx.fillStyle = '#e3eef7';
    for (const p of live.points) { ctx.beginPath(); ctx.arc(...px(p), 3, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.lineCap = 'butt';

  // Stones orbit above the fingertips (live hand when tracked, else the ghost's), rising with the meter.
  const pts = (live ?? { points: ghost }).points;
  const cx = px(pts[9])[0];
  const top = Math.min(...pts.map((p) => p[1])) * h;
  const cy = Math.max(34, top - 26 - state.progress * 34), spin = now / 1000 * (orbiting ? 2.2 : .5);
  for (let i = 0; i < 3; i++) {
    const a = spin + i * Math.PI * 2 / 3;
    const x = cx + Math.cos(a) * 50, y = cy + Math.sin(a) * 13;
    ctx.fillStyle = orbiting ? '#dfbd84' : '#dfbd8455';
    ctx.strokeStyle = orbiting ? '#7a5a34' : '#dfbd8488'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 7; k++) {
      const r = (Math.sin(a) > 0 ? 11 : 9) * (1 + .18 * Math.sin(k * 2.3 + i));
      const q = k / 7 * Math.PI * 2 + a * .7;
      ctx.lineTo(x + Math.cos(q) * r, y + Math.sin(q) * r);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }

  // Progress ring + label.
  const rx = w - 38, ry = 38;
  ctx.lineWidth = 6; ctx.strokeStyle = '#ffffff22';
  ctx.beginPath(); ctx.arc(rx, ry, 24, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = state.stage === 'success' ? '#87efaf' : '#dfbd84';
  ctx.beginPath(); ctx.arc(rx, ry, 24, -Math.PI / 2, -Math.PI / 2 + state.progress * Math.PI * 2); ctx.stroke();
  ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#e3eef7';
  ctx.fillText(state.stage === 'success' ? '✓' : `${state.seconds.toFixed(1)}s`, rx, ry + 4);
  ctx.textAlign = 'left'; ctx.fillStyle = '#07101cd0'; ctx.fillRect(8, h - 40, 190, 32);
  ctx.fillStyle = state.gameDetected ? '#87efaf' : '#f9cb7a'; ctx.font = '800 13px system-ui, sans-serif';
  ctx.fillText(state.gameDetected ? 'GAME TRIGGER · DETECTED' : `GAME TRIGGER · ${state.hand?.fingers ?? 0}/4 OPEN`, 16, h - 19);
  ctx.textAlign = 'start';
}

export { ORBIT };
