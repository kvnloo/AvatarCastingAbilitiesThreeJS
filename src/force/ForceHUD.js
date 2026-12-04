import { settings } from '../config/settings.js';
import { FocusPhase } from './FocusModel.js';
import { mountCameraViewport } from '../ui/CameraViewport.js';

/**
 * Force-mode panel: meters for power / calm, the trial, and one row per
 * signal source with its connect control. Plain DOM, like the rest of the HUD.
 */
export class ForceHUD {
  constructor(root, trainer, pose) {
    this.trainer = trainer;
    if (__S22_CONFIGURED__) mountCameraViewport(trainer.body.hand, pose);
    this.el = document.createElement('div');
    this.el.className = 'hud__panel force-panel is-hidden';
    this.el.innerHTML = `
      <div class="force-panel__title"><span data-f="heading">The Force</span> <span data-f="level"></span></div>
      <div class="force-panel__hint" data-f="hands-hint" hidden></div>
      <details class="force-panel__setup"><summary>Sensor setup</summary>
      <div class="force-panel__status" data-f="status"></div>
      ${meter('Power', 'power')}
      ${meter('Calm', 'calm')}
      ${meter('Trial', 'hold')}
      <div class="force-panel__rows">
        <div>EEG <b data-f="eeg"></b>
          <select data-a="eeg" aria-label="Force input">
            <option value="auto">Auto</option><option value="none">Hands-only</option>
            <option value="muse">Muse</option><option value="neuroskill">NeuroSkill</option>
            <option value="sim">Simulator</option>
          </select></div>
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
      <div class="force-panel__hint" data-f="eeg-hint"><kbd>Space</kbd> focus (sim) · <kbd>R</kbd> recalibrate · raise both palms to recenter</div>
      </details>
    `;
    root.appendChild(this.el);
    this.f = Object.fromEntries([...this.el.querySelectorAll('[data-f]')].map((n) => [n.dataset.f, n]));
    this.bars = Object.fromEntries([...this.el.querySelectorAll('[data-bar]')].map((n) => [n.dataset.bar, n]));

    const on = (a, type, fn) => this.el.querySelector(`[data-a="${a}"]`).addEventListener(type, fn);
    this.source = this.el.querySelector('[data-a="eeg"]');
    on('heart', 'click', () => trainer.connectHeart());
    const { body } = trainer;
    on('eeg', 'change', (event) => {
      settings.force.eegSource = event.target.value;
      // Muse reads EEG over the shared Bluetooth session; pair it on first pick.
      if (event.target.value === 'muse' && !body.replay && !body.muse.session) body.toggleMuse();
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
    const force = this.el.dataset.force === 'true';
    this.f.level.textContent = r.handsOnly ? (force ? '· Hands-only' : '') : `· level ${r.level}`;
    this.f['hands-hint'].hidden = !force;
    this.f['hands-hint'].textContent = r.handsOnly ? 'Open palm to lift. Push to cast. B: switch input.' : 'B: switch to Hands-only';
    this.f.status.textContent = statusLine(r);
    this.f.status.dataset.phase = r.phase;
    this.bars.power.style.width = `${(r.power * 100).toFixed(1)}%`;
    this.bars.calm.style.width = `${(r.calm * 100).toFixed(1)}%`;
    this.bars.hold.style.width = `${(Math.min(1, r.hold) * 100).toFixed(1)}%`;
    const eegName = { muse: 'Muse', neuroskill: 'NeuroSkill', replay: 'replay' }[r.eegKind] ?? 'sim';
    this.f.eeg.textContent = r.handsOnly ? 'Bypassed' : `${eegName} · ${r.eeg}${r.focus !== null ? ` · ${Math.round(r.focus)}` : ''}`;
    if (this.source.value !== settings.force.eegSource) this.source.value = settings.force.eegSource;
    this.f.heart.textContent = r.handsOnly ? 'Bypassed' : r.heartRate ? `${Math.round(r.heartRate)} bpm · ${r.heart}` : r.heart;
    this.bars.calm.closest('.force-meter').hidden = r.handsOnly;
    this.bars.hold.closest('.force-meter').hidden = r.handsOnly;
    this.f['eeg-hint'].hidden = r.handsOnly;
    this.f.camera.textContent = r.palm ? `${r.camera} · ${r.palm}` : r.camera;
    this.f.imu.textContent = r.imu;
    this.f.phone.textContent = r.phone;
    this.f.readiness.textContent = r.readinessStatus;
    const { body } = this.trainer;
    const source = body.replay ? (body.replay.ended ? 'replay ended' : 'replay') : body.demo ? 'demo' : '';
    this.f.body.textContent = [source, r.gesture].filter(Boolean).join(' · ') || 'ready';
    for (const [action, text] of Object.entries({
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
  if (r.handsOnly) return r.palm ?? 'Turn on the camera and show an open palm';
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
