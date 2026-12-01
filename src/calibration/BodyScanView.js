import { freshScan, advanceScan, SCAN_STEPS } from './bodyScan.js';
import './scan.css';

const LABELS = { frame: 'Stand in frame', left: 'Which side is your left', hold: 'T-pose hold' };

/**
 * The scan on the main game screen: a compact card (steps, the one cue that matters now, a hold
 * bar) over the live view. App feeds it the newest pose sample each frame; `onSave` gets the profile.
 */
export class BodyScanView {
  constructor(root, { onStart, onStop, onSave }) {
    this.onStart = onStart;
    this.onStop = onStop;
    this.onSave = onSave;
    this.el = document.createElement('section');
    this.el.id = 'body-scan';
    this.el.className = 'body-scan';
    this.el.hidden = true;
    this.el.setAttribute('aria-label', 'Body scan');
    this.el.innerHTML = `
      <div class="scan-card"><header><b>Body scan</b><button data-s="cancel">Skip</button></header>
        <ol data-s="steps">${SCAN_STEPS.slice(0, 3).map((s) => `<li data-step="${s}">${LABELS[s]}</li>`).join('')}</ol>
        <p class="scan-cue" data-s="cue" role="status"></p><div class="scan-bar"><i data-s="bar"></i></div>
        <p class="scan-result" data-s="result"></p></div>
      <div class="scan-frame" aria-hidden="true"></div>`;
    root.append(this.el);
    this.n = Object.fromEntries([...this.el.querySelectorAll('[data-s]')].map((el) => [el.dataset.s, el]));
    this.n.cancel.addEventListener('click', () => this.stop());
  }

  get active() { return !this.el.hidden && this.state?.step !== 'done'; }

  start() {
    this.state = freshScan();
    this.el.hidden = false;
    this.el.dataset.step = 'frame';
    this.n.result.textContent = '';
    this.n.cancel.textContent = 'Skip';
    this.onStart();
  }

  stop() { this.el.hidden = true; this.state = null; clearTimeout(this.timer); this.onStop(); }

  update(sample, now) {
    if (!this.active) return;
    const was = this.state.step;
    this.state = advanceScan(this.state, sample, now);
    const { step, cue, progress, profile } = this.state;
    this.el.dataset.step = step;
    for (const li of this.n.steps.children) {
      const i = SCAN_STEPS.indexOf(li.dataset.step), at = SCAN_STEPS.indexOf(step);
      li.dataset.state = i < at ? 'done' : i === at ? 'now' : '';
    }
    if (this.n.cue.textContent !== cue) this.n.cue.textContent = cue;
    this.n.bar.style.width = `${Math.round(progress * 100)}%`;
    if (step === 'done' && was !== 'done') {
      this.onSave(profile);
      const cm = (m) => `${Math.round(m * 100)} cm`;
      const s25 = profile.s25 ? ` · S25 calibrated (±${cm(profile.s25.rms)})` : this.state.s25Missed ? ' · S25 views did not match, playing on the S22' : '';
      this.n.result.textContent = `Facing ${profile.facing === 'camera' ? 'the camera' : 'away'} · left/right ${profile.swap ? 'swapped to match you' : 'as labelled'} · ` +
        `shoulders ${cm(profile.shoulderWidth)} · arm ${cm(profile.segments.upperArm + profile.segments.forearm)} · leg ${cm(profile.segments.thigh + profile.segments.shin)}${s25}`;
      this.n.cancel.textContent = 'Close';
      this.timer = setTimeout(() => this.stop(), 6000);
    }
  }
}
