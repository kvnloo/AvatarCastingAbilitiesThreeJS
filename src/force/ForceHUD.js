import { settings } from '../config/settings.js';
import { FocusPhase } from './FocusModel.js';
import { mountCameraViewport } from '../ui/CameraViewport.js';

/**
 * Force-mode panel: meters for power / calm, the trial, and one row per
 * signal source with its connect control. Plain DOM, like the rest of the HUD.
 */
export class ForceHUD {
  constructor(root, trainer) {
    this.trainer = trainer;
    if (__S22_CONFIGURED__) mountCameraViewport(trainer.body.hand);
    this.el = document.createElement('div');
    this.el.className = 'hud__panel force-panel is-hidden';
    this.el.innerHTML = `
      <div class="force-panel__title"><span data-f="heading">The Force</span> <span data-f="level"></span></div>
      <details class="force-panel__setup"><summary>Sensor setup</summary>
      <div class="force-panel__status" data-f="status"></div>
      ${meter('Power', 'power')}
      ${meter('Calm', 'calm')}
      ${meter('Trial', 'hold')}
      <div class="force-panel__rows">
        <div>EEG <b data-f="eeg"></b>
          <button data-a="eeg"></button></div>
        <div>Heart <b data-f="heart"></b>
          <button data-a="heart">Connect strap</button></div>
        <div>Camera <b data-f="camera"></b>
          <button data-a="camera">Toggle</button></div>
        <div>Muse IMU <b data-f="imu"></b>
          <button data-a="imu">Toggle</button></div>
        <div>Phone <b data-f="phone"></b>
          <button data-a="phone">Connect</button>
          <form data-a="phone-form" hidden><label>Phone session code <input type="password" required autocomplete="off" minlength="16" /></label>
          <button type="submit">Pair phone</button></form></div>
        <div>Readiness <b data-f="readiness">—</b>
          <input data-a="readiness" type="number" min="0" max="100" placeholder="Oura" /></div>
      </div>
      <div class="force-panel__rows">
        <div>Body sync <b data-f="body"></b><button data-a="demo">Demo</button></div>
        <div><button data-a="center">Recenter</button> <button data-a="record">Record</button>
          <button data-a="replay">Replay</button><input type="file" data-a="file" accept=".json,application/json" hidden /></div>
      </div>
      <div class="force-panel__hint"><kbd>Space</kbd> focus (sim) · <kbd>R</kbd> recalibrate · raise both palms to recenter</div>
      </details>
    `;
    root.appendChild(this.el);
    this.f = Object.fromEntries([...this.el.querySelectorAll('[data-f]')].map((n) => [n.dataset.f, n]));
    this.bars = Object.fromEntries([...this.el.querySelectorAll('[data-bar]')].map((n) => [n.dataset.bar, n]));

    const on = (a, type, fn) => this.el.querySelector(`[data-a="${a}"]`).addEventListener(type, fn);

    on('heart', 'click', () => trainer.connectHeart());
    const { body } = trainer;
    on('eeg', 'click', () => {
      if (body.replay) return;
      const source = settings.force.eegSource;
      if (source === 'neuroskill' || (source === 'muse' && body.muse.session)) {
        settings.force.eegSource = 'sim';
      } else {
        settings.force.eegSource = 'muse';
        if (!body.muse.session) body.toggleMuse();
      }
    });
    on('camera', 'click', () => body.toggleCamera());
    on('imu', 'click', () => body.toggleMuse());
    const form = this.el.querySelector('[data-a="phone-form"]');
    const code = form.querySelector('input');
    form.addEventListener('keydown', (e) => e.stopPropagation());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!body.replay && code.value.trim().length >= 16) body.connectPhone(code.value.trim());
      code.value = '';
      form.hidden = true;
    });
    on('phone', 'click', () => {
      if (body.replay) return;
      if (body.phone.ws) body.connectPhone('');
      else { form.hidden = !form.hidden; if (!form.hidden) code.focus(); }
    });
    on('demo', 'click', () => body.toggleDemo());
    on('center', 'click', () => body.recenter());
    on('record', 'click', () => {
      if (body.replay) return;
      if (!body.bus.recording) return body.bus.startRecording(performance.now());
      const url = URL.createObjectURL(new Blob([JSON.stringify(body.bus.stopRecording())], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: 'body-sync.json' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    const file = this.el.querySelector('[data-a="file"]');
    on('replay', 'click', () => {
      if (body.replay) body.stop();
      else if (!body.bus.recording) file.click();
    });
    on('file', 'change', async () => {
      const picked = file.files[0];
      file.value = '';
      if (!picked) return;
      try {
        if (picked.size > 32 * 1024 * 1024) throw new Error('Recording too large');
        const recording = JSON.parse(await picked.text());
        if (!body.bus.recording) trainer.play(recording);
      } catch {
        trainer.ctx.toast('Could not read body-sync recording');
      }
    });
    on('readiness', 'change', (e) => {
      const v = e.target.value === '' ? null : Number(e.target.value);
      trainer.setReadiness(v);
    });
    this.el.querySelector('[data-a="readiness"]').addEventListener('keydown', (e) => e.stopPropagation());

    // Today's Oura readiness, if the dev server has a token for it.
    fetch('./oura/readiness')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Number.isFinite(j?.score)) {
          trainer.setReadiness(j.score);
          this.el.querySelector('[data-a="readiness"]').value = j.score;
        }
      })
      .catch(() => {});
  }

  show(visible, force) {
    this.el.dataset.force = String(force);
    this.f.heading.textContent = force ? 'The Force' : 'Body tracking';
    this.el.classList.toggle('is-hidden', !visible);
  }

  update() {
    if (this.el.classList.contains('is-hidden')) return;
    const r = this.trainer.readout;
    this.f.level.textContent = `· level ${r.level}`;
    this.f.status.textContent = statusLine(r);
    this.f.status.dataset.phase = r.phase;
    this.bars.power.style.width = `${(r.power * 100).toFixed(1)}%`;
    this.bars.calm.style.width = `${(r.calm * 100).toFixed(1)}%`;
    this.bars.hold.style.width = `${(Math.min(1, r.hold) * 100).toFixed(1)}%`;
    const eegName = r.eegKind === 'muse' ? 'Muse' : r.eegKind === 'neuroskill' ? 'NeuroSkill' : 'sim';
    this.f.eeg.textContent = `${eegName} · ${r.eeg}${r.focus !== null ? ` · ${Math.round(r.focus)}` : ''}`;
    this.f.heart.textContent = r.heartRate ? `${Math.round(r.heartRate)} bpm · ${r.heart}` : r.heart;
    this.f.camera.textContent = r.palm ? `${r.camera} · ${r.palm}` : r.camera;
    this.f.imu.textContent = r.imu;
    this.f.phone.textContent = r.phone;
    this.f.readiness.textContent = r.readinessStatus;
    const { body } = this.trainer;
    const source = body.replay ? (body.replay.ended ? 'replay ended' : 'replay') : body.demo ? 'demo' : '';
    this.f.body.textContent = [source, r.gesture].filter(Boolean).join(' · ') || 'ready';
    for (const [action, text] of Object.entries({
      eeg: r.eegKind === 'neuroskill' || (r.eegKind === 'muse' && body.muse.session)
        ? 'Use sim' : r.eegKind === 'muse' ? 'Pair Muse' : 'Use Muse',
      demo: body.demo ? 'Stop demo' : 'Demo',
      record: body.bus.recording ? 'Save JSON' : 'Record',
      phone: body.phone.ws ? 'Disconnect' : 'Connect',
      replay: body.replay ? 'Stop replay' : 'Replay'
    })) this.el.querySelector(`[data-a="${action}"]`).textContent = text;
  }
}

function meter(label, key) {
  return `<div class="force-meter"><span>${label}</span><i><b data-bar="${key}"></b></i></div>`;
}

function statusLine(r) {
  if (r.phase === FocusPhase.NO_SIGNAL) {
    return r.eegKind === 'muse' || r.eegKind === 'neuroskill' ? `Waiting for EEG (${r.eeg})` : 'Waiting for EEG';
  }
  if (r.phase === FocusPhase.CALIBRATING) {
    return `Calibrating — breathe, stay still · ${Math.round(r.calibration * 100)}%`;
  }
  if (r.artifact) return 'Too much movement — be still';

  if (r.power > 0.6) return 'You are one with the Force';
  if (r.power > 0.1) return 'It moves…';
  return 'Focus.';
}
