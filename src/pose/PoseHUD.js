import { visible } from './PoseSource.js';
import { presenceCue } from './presence.js';

const links = [[0,11],[0,12],[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],
  [23,25],[25,27],[27,31],[24,26],[26,28],[28,32]];

export class PoseHUD {
  constructor(root) {
    this.el = document.createElement('section');
    this.el.className = 'hud__panel pose-panel';
    this.el.hidden = true;
    this.el.innerHTML = '<div class="pose-controls"><span role="status"></span><button type="button">Skeleton</button></div><canvas width="240" height="135" hidden aria-label="Mirrored body skeleton"></canvas>';
    this.label = this.el.querySelector('[role=status]');
    this.canvas = this.el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.button = this.el.querySelector('button');
    this.button.setAttribute('aria-pressed', 'false');
    this.button.onclick = () => {
      this.canvas.hidden = !this.canvas.hidden;
      this.button.setAttribute('aria-pressed', String(!this.canvas.hidden));
    };
    root.append(this.el);
  }

  update(enabled, sample, status) {
    this.el.hidden = !enabled;
    if (!enabled) return;
    const text = sample ? presenceCue(sample.presence) || 'Tracking you' : status;
    if (this.label.textContent !== text) this.label.textContent = text;
    this.el.dataset.tracking = String(!!sample);
    if (this.canvas.hidden || this.drawn === sample) return;
    this.drawn = sample;
    const { ctx, canvas } = this;
    const w = canvas.width;
    if (sample) canvas.height = Math.round(w / sample.aspect);
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!sample) return;
    ctx.strokeStyle = '#9cf1cf';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (const [a, b] of links) {
      const p = sample.image[a], q = sample.image[b];
      if (!visible(p) || !visible(q)) continue;
      // Samples are already in avatar (mirrored) space, so this draws a selfie view.
      ctx.moveTo(p.x * w, p.y * h);
      ctx.lineTo(q.x * w, q.y * h);
    }
    ctx.stroke();
  }
}
