import { TipTracker, wandCandidates } from './tracking.js';

export class WandSource {
  constructor(bus, camera) {
    this.bus = bus;
    this.camera = camera;
  }
  tracker = new TipTracker();
  frameId = 0;
  lastAt = -Infinity;
  locked = false;
  override = 'auto';

  push(sample, at, mode) {
    this.bus.push('wand', { ...sample, frameId: ++this.frameId }, mode, at);
  }

  async start(preview, status) {
    this.stop();
    const session = this.session = new AbortController();
    this.tracker = new TipTracker();
    const canvas = new OffscreenCanvas(192, 144);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const view = preview.getContext('2d');
    try {
      await this.camera.run((image, at) => {
        if (at - this.lastAt < 28) return;
        this.lastAt = at;
        context.drawImage(image, 0, 0, 192, 144);
        view.drawImage(canvas, 0, 0, preview.width, preview.height);
        const frame = context.getImageData(0, 0, 192, 144);
        const sample = this.tracker.update(wandCandidates(frame), this.locked, this.override);
        if (sample) {
          this.push(sample, at, 'live');
          view.fillStyle = '#ffe190';
          view.beginPath(); view.arc(sample.tip[0] * preview.width, sample.tip[1] * preview.height, 4, 0, 7); view.fill();
        } else if (this.bus.latest.has('wand')) {
          this.push({ tip: null, quality: 0, tracker: this.tracker.tracker ?? 'shaft' }, at, 'live');
        }
      }, session.signal, status);
    } catch (error) {
      if (!session.signal.aborted) {
        this.stop();
        status(error.name === 'NotAllowedError' ? 'Camera permission denied. Try pointer.' : 'Camera unavailable. Try pointer.');
      }
    }
  }

  pointer(tip, at) { this.push({ tip, quality: 1, tracker: 'pointer' }, at, 'sim'); }

  stop() {
    this.session?.abort();
    this.session = null;
    this.locked = false;
    this.bus.clear('wand');
  }
}
