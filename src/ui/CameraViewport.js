import { s22Feed } from '../force/sources/CameraFeed.js';
import { bodySkeleton } from '../pose/bodySkeleton.js';
import { presenceCue } from '../pose/presence.js';
import './camera-viewport.css';

const paths = [
  [0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12],
  [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [17, 0]
];

export function mountCameraViewport(hand, pose, { dashboard = false } = {}) {
  const view = document.createElement('aside');
  view.id = 's22-preview';
  view.dataset.state = 'reconnecting';
  view.setAttribute('aria-label', dashboard ? 'S22 camera preview' : 'S22 camera preview, V to toggle');
  if (dashboard) view.className = 'dashboard-camera';
  view.innerHTML = `<canvas width="320" height="180" aria-hidden="true"></canvas>
    <span class="s22-preview__tag">S22${dashboard ? '' : ' <kbd>V</kbd>'}</span>
    <span class="s22-preview__status" role="status">Camera reconnecting</span>
    <span class="s22-preview__cue" role="status" hidden></span>`;
  document.body.append(view);
  const cue = view.querySelector('.s22-preview__cue');
  const canvas = view.querySelector('canvas');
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
    if (view.dataset.state !== 'live') view.dataset.state = 'live';
  };
  const unsubscribe = hand.preview((hands, at) => {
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
  s22Feed.subscribe((next, at) => {
    frame = next;
    frameAt = at;
    if (!frame) {
      sample = null;
      body = null;
      view.dataset.state = 'reconnecting';
    } else paint();
  }, signal);

  if (!dashboard) addEventListener('keydown', (event) => {
    if (event.code !== 'KeyV' || event.repeat || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
      event.target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    view.hidden = !view.hidden;
    if (!view.hidden) paint();
  }, { signal });
  return { view, destroy() { unsubscribe(); lifetime.abort(); view.remove(); } };
}
