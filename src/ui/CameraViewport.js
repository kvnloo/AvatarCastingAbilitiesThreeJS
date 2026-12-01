import { s22Feed } from '../force/sources/CameraFeed.js';
import { bodySkeleton } from '../pose/bodySkeleton.js';
import { presenceCue } from '../pose/presence.js';
import './camera-viewport.css';

const paths = [
  [0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12],
  [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [17, 0]
];

// A phone streaming but showing nothing (lens down, camera blocked) sends pure black frames under
// DroidCam's caption strip. Below this peak brightness (0..255) the card says so instead of "live".
const DARK_PEAK = 12;

/**
 * One phone's corner preview. `hand` (S22 only) draws hand tracking, `pose` the body skeleton;
 * `feed` and `name` pick the phone (the S25 card stacks above the S22's).
 */
export function mountCameraViewport(hand, pose, { dashboard = false, feed = s22Feed, name = 'S22' } = {}) {
  const view = document.createElement('aside');
  view.id = `${name.toLowerCase()}-preview`;
  view.className = dashboard ? 'camera-preview dashboard-camera' : 'camera-preview';
  view.dataset.state = 'reconnecting';
  view.setAttribute('aria-label', dashboard ? `${name} camera preview` : `${name} camera preview, V to toggle`);
  view.innerHTML = `<canvas width="320" height="180" aria-hidden="true"></canvas>
    <span class="camera-preview__tag">${name}${dashboard ? '' : ' <kbd>V</kbd>'}</span>
    <span class="camera-preview__status" role="status">${name} reconnecting</span>
    <span class="camera-preview__cue" role="status" hidden></span>`;
  document.body.append(view);
  const cue = view.querySelector('.camera-preview__cue');
  const status = view.querySelector('.camera-preview__status');
  const canvas = view.querySelector('canvas');
  const probe = new OffscreenCanvas(16, 16).getContext('2d', { willReadFrequently: true });
  let dark = false;
  let probedAt = -Infinity;
  /** About once a second: is the picture all black below the caption strip? */
  const probeDark = (image, at) => {
    if (at - probedAt < 1000) return;
    probedAt = at;
    probe.drawImage(image, 0, image.height * 0.1, image.width, image.height * 0.9, 0, 0, 16, 16);
    const { data } = probe.getImageData(0, 0, 16, 16);
    let peak = 0;
    for (let i = 0; i < data.length; i += 4) peak = Math.max(peak, data[i], data[i + 1], data[i + 2]);
    dark = peak < DARK_PEAK;
    status.textContent = dark ? `${name} connected · no picture (lens covered or phone lying flat?)` : `${name} reconnecting`;
  };
  const ctx = canvas.getContext('2d');
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let sample = null;
  let body = null;
  let frame = null;
  let frameAt = 0;

  const stroke = (color, width) => {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = width + 2;
    ctx.strokeStyle = '#10151e';
    ctx.stroke();
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  const dots = (points, radius, color) => {
    ctx.beginPath();
    for (const [px, py] of points) {
      ctx.moveTo(px + radius, py);
      ctx.arc(px, py, radius, 0, 2 * Math.PI);
    }
    ctx.fillStyle = color;
    ctx.fill();
  };

  const paint = () => {
    if (view.hidden || !frame) return;
    const scale = Math.min(canvas.width / frame.width, canvas.height / frame.height);
    const w = frame.width * scale, h = frame.height * scale;
    const x = (canvas.width - w) / 2, y = (canvas.height - h) / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame, x, y, w, h);
    if (body && frameAt - body.at < 350) {
      const { joints, links } = bodySkeleton(body.image);
      const at = (i) => [x + body.image[i].x * w, y + body.image[i].y * h];
      ctx.beginPath();
      for (const [a, b] of links) {
        ctx.moveTo(...at(a));
        ctx.lineTo(...at(b));
      }
      stroke('#ffb347', 3);
      dots(joints.map(({ index }) => at(index)), 3.5, '#ffe2b0');
    }
    if (sample && frameAt - sample.at < 350) {
      for (const { points } of sample.hands) {
        ctx.beginPath();
        for (const path of paths) {
          path.forEach((index, i) => {
            const [px, py] = points[index];
            if (i === 0) ctx.moveTo(x + px * w, y + py * h);
            else ctx.lineTo(x + px * w, y + py * h);
          });
        }
        stroke('#75f8e0', 2);
        dots(points.map(([px, py]) => [x + px * w, y + py * h]), 2, '#fff');
      }
    }
    const state = dark ? 'dark' : 'live';
    if (view.dataset.state !== state) view.dataset.state = state;
  };
  const unsubscribe = hand?.preview((hands, at) => {
    sample = { hands, at };
    paint();
  });
  pose?.preview((next) => {
    body = next;
    const text = pose.session ? presenceCue(pose.presence.state()) : '';
    if (cue.textContent !== text) cue.textContent = text;
    cue.hidden = !text;
    paint();
  });
  feed.subscribe((next, at) => {
    frame = next;
    frameAt = at;
    if (!frame) {
      sample = null;
      body = null;
      dark = false;
      status.textContent = `${name} reconnecting`;
      view.dataset.state = 'reconnecting';
    } else {
      probeDark(frame, at);
      paint();
    }
  }, signal);

  if (!dashboard) addEventListener('keydown', (event) => {
    if (event.code !== 'KeyV' || event.repeat || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
      event.target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    view.hidden = !view.hidden;
    if (!view.hidden) paint();
  }, { signal });
  return { view, destroy() { unsubscribe?.(); lifetime.abort(); view.remove(); } };
}
