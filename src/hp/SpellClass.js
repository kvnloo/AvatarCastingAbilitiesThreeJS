import { SensorReplay } from '../force/SensorBus.js';
import { FocusModel, FocusPhase } from '../force/FocusModel.js';
import { NeuroSkillSource } from '../force/sources/NeuroSkillSource.js';
import { settings } from '../config/settings.js';
import { WandSource } from './WandSource.js';
import { SpellVoice } from './SpellVoice.js';
import { SpellEffects } from './SpellEffects.js';
import { castVerdict, motionVerdict, resample } from './gesture.js';
import { spells } from './spells.js';
import './hp.css';

const steps = ['motion', 'voice', 'both'];
const tutorial = ['Watch the gold point, then trace the shape.', 'Say the incantation. Follow the stressed syllables.', 'Trace the shape and finish the incantation together.'];
const path = (points) => points.map(([x, y]) => `${(x * 1000).toFixed(1)},${(y * 1000).toFixed(1)}`).join(' ');

export class SpellClass {
  voice = new SpellVoice();
  stage = 0;
  serial = 0;
  matches = 0;

  constructor(root, { scene, camera, character, body }) {
    Object.assign(this, { camera, character, bus: body.bus });
    this.wand = new WandSource(this.bus, body.camera);
    this.focus = new FocusModel(settings.force);
    this.effects = new SpellEffects(scene);
    this.hud = document.createElement('section');
    this.hud.className = 'hp';
    this.hud.hidden = true;
    this.hud.innerHTML = `
      <div class="hp-guide" aria-label="Wand drawing area">
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <polyline class="hp-template" fill="none" vector-effect="non-scaling-stroke"/>
          <polyline class="hp-trace" fill="none" vector-effect="non-scaling-stroke"/>
        </svg><i class="hp-tip" hidden></i><i class="hp-ghost" hidden></i>
        <div class="hp-target">◇ <span></span></div>
      </div>
      <div class="hp-panel">
        <header><div class="hp-kicker">WAND WORKSHOP</div><h1>Harry Potter</h1></header>
        <label class="hp-control">Spell <select class="hp-spell">${spells.map((s) => `<option value="${s.id}">${s.name}</option>`).join('')}</select></label>
        <div class="hp-lesson"></div><p class="hp-instruction"></p><div class="hp-cue"></div>
        <div class="hp-actions"><button class="hp-arm">Begin</button><button class="hp-watch">Watch motion</button><button class="hp-toggle">Free cast</button></div>
        <div class="hp-result" role="status" aria-live="polite"></div><div class="hp-syllables"></div>
        <details class="hp-settings"><summary>Wand, mic &amp; precision</summary>
          <div class="hp-actions"><button class="hp-camera">Use camera</button><button class="hp-mic">Enable mic</button></div>
          <div class="hp-device" role="status">Pointer practice · mic off</div>
          <canvas class="hp-preview" width="240" height="180" hidden></canvas>
          <label class="hp-control">Tracker <select class="hp-tracker"><option value="auto">Auto</option><option value="reflection">IR / bright tip</option><option value="marker">Cyan marker</option><option value="shaft">Dark shaft</option></select></label>
          <label class="hp-control">Precision <input class="hp-precision" type="range" min="0" max="100"><output></output></label>
          <label><input type="checkbox" class="hp-training"> Training wheels</label>
          <label><input type="checkbox" class="hp-mirror"> Left-handed path</label>
          <label><input type="checkbox" class="hp-focus"> Require Muse focus</label>
          <label class="hp-control hp-focus-row" hidden>Focus difficulty <input class="hp-difficulty" type="range" min="0" max="100"></label>
          <details><summary>Replay practice files</summary>
            <label>Wand recording <input class="hp-replay" type="file" accept=".json,application/json"></label>
            <label>Local WAV <input class="hp-audio" type="file" accept=".wav,audio/wav"></label>
            <button class="hp-record">Record wand run</button>
          </details>
        </details>
      </div>`;
    root.append(this.hud);
    this.ui = Object.fromEntries(['guide','tip','ghost','trace','template','target','panel','spell','lesson','instruction','cue','result','syllables','arm','watch','toggle','camera','mic','device','preview','tracker','precision','training','mirror','focus','focus-row','difficulty','replay','audio','record','settings'].map((id) => [id, this.hud.querySelector(`.hp-${id}`)]));
    this.ui.spell.onchange = () => this.select();
    this.ui.toggle.onclick = () => { this.free = !this.free; this.select(); };
    this.ui.arm.onclick = () => this.advance();
    this.ui.watch.onclick = () => { if (!this.attempt) this.demoAt = performance.now(); };
    this.ui.camera.onclick = () => this.toggleCamera();
    this.ui.mic.onclick = () => this.toggleMic();
    this.ui.tracker.onchange = () => { this.cancel(); this.wand.override = this.ui.tracker.value; this.wand.tracker.probes.clear(); };
    for (const [key, input] of Object.entries({ precision: this.ui.precision, training: this.ui.training, mirror: this.ui.mirror, focusGate: this.ui.focus, focusDifficulty: this.ui.difficulty })) {
      const checkbox = input.type === 'checkbox';
      input[checkbox ? 'checked' : 'value'] = settings.hp[key];
      input.oninput = () => {
        settings.hp[key] = checkbox ? input.checked : Number(input.value);
        if (key === 'focusGate') { this.cancel(); this.syncFocus(); }
        this.refreshGuide();
      };
    }
    this.ui.replay.onchange = () => this.loadReplay();
    this.ui.audio.onchange = () => this.loadAudio();
    this.ui.record.onclick = () => this.record();
    const guide = this.ui.guide;
    guide.onpointerdown = (e) => {
      if (this.wand.session || this.replayData || this.step === 'voice') return;
      if (!this.attempt) this.start();
      if (this.attempt?.phase !== 'collecting') return;
      this.pointer = e.pointerId;
      guide.setPointerCapture(e.pointerId);
      this.pointerSample(e);
    };
    guide.onpointermove = (e) => { if (e.pointerId === this.pointer) this.pointerSample(e); };
    guide.onpointerup = (e) => {
      if (e.pointerId !== this.pointer) return;
      this.pointerSample(e);
      this.pointer = null;
      this.endMotion(performance.now());
    };
    guide.onpointercancel = () => this.cancel();
    this.onKey = (event) => {
      if (event.repeat || event.target.closest?.('input, button, select, summary')) return;
      if (event.code === 'Escape') this.cancel();
      if (event.code === 'Space') { event.preventDefault(); this.advance(); }
    };
    this.select();
  }

  get step() { return this.free ? 'both' : steps[this.stage]; }

  setActive(active) {
    if (this.active === active) return;
    this.active = active;
    this.hud.hidden = !active;
    this.effects.root.visible = active;
    if (active) {
      this.voice.warm((result) => this.onVoice(result));
      document.addEventListener('keydown', this.onKey);
      this.syncFocus();
      return;
    }
    document.removeEventListener('keydown', this.onKey);
    this.cancel();
    this.voice.stop();
    this.wand.stop();
    this.ui.preview.hidden = true;
    this.ui.camera.textContent = 'Use camera';
    this.ui.mic.textContent = 'Enable mic';
    this.ui.device.textContent = 'Pointer practice · mic off';
    if (this.recording) this.record();
    this.syncFocus();
  }

  syncFocus() {
    this.ui['focus-row'].hidden = !settings.hp.focusGate;
    if (this.active && settings.hp.focusGate) this.eeg ??= new NeuroSkillSource();
    else { this.eeg?.dispose(); this.eeg = null; this.bus.clear('eeg'); this.focus.reset(); }
  }

  async toggleCamera() {
    this.cancel();
    if (this.wand.session) {
      this.wand.stop(); this.ui.preview.hidden = true; this.ui.camera.textContent = 'Use camera';
      this.ui.device.textContent = 'Pointer practice'; return;
    }
    this.replayData = null; this.ui.replay.value = '';
    this.ui.preview.hidden = false;
    this.ui.camera.textContent = 'Use pointer';
    this.say('Point near the camera center, then move the tip to choose a tracker. Use a bright background for a dark wand.');
    await this.wand.start(this.ui.preview, (status) => { this.cameraStatus = status; });
    if (!this.wand.session && this.active) {
      this.ui.camera.textContent = 'Use camera'; this.ui.preview.hidden = true;
      this.ui.device.textContent = this.cameraStatus;
    }
  }

  async toggleMic() {
    this.cancel();
    if (this.voice.ready) {
      this.voice.closeMic(); this.ui.mic.textContent = 'Enable mic'; return;
    }
    this.ui.mic.disabled = true;
    try {
      await this.voice.open();
      if (this.voice.ready) this.ui.mic.textContent = 'Disable mic';
    } catch (error) { if (this.active) this.say(`Mic unavailable. ${error.message}`); }
    finally { this.ui.mic.disabled = false; }
  }

  select() {
    this.spell = spells.find((s) => s.id === this.ui.spell.value);
    this.stage = 0;
    this.cancel();
    this.effects.select(this.spell.id);
    this.refreshGuide();
  }

  refreshGuide() {
    const configuration = this.attempt?.settings ?? settings.hp;
    this.shape = configuration.mirror ? this.spell.points.map(([x, y]) => [1 - x, y]) : this.spell.points;
    this.ui.precision.nextElementSibling.value = settings.hp.precision;
    this.ui.lesson.textContent = this.free ? 'Practice targets · free cast' : `Lesson ${this.stage + 1} / 3 · ${['Wand motion', 'Incantation', 'Cast together'][this.stage]}`;
    this.ui.instruction.textContent = this.free ? 'Draw the shape and say the spell together.' : tutorial[this.stage];
    this.ui.cue.textContent = this.spell.cue;
    this.ui.target.querySelector('span').textContent = this.spell.target;
    this.ui.template.setAttribute('points', configuration.training && this.step !== 'voice' ? path(this.shape) : '');
    this.ui.toggle.textContent = this.free ? 'Start lesson' : 'Free cast';
  }

  say(text, verdict = '') { this.ui.result.textContent = text; this.ui.result.dataset.verdict = verdict; }

  pointerSample(event) {
    const rect = this.ui.guide.getBoundingClientRect();
    const fraction = (n) => Math.max(0, Math.min(1, n));
    this.wand.pointer([fraction((event.clientX - rect.left) / rect.width), fraction((event.clientY - rect.top) / rect.height)], performance.now());
  }

  advance() {
    const a = this.attempt;
    if (!a) this.start();
    else if (a.phase === 'collecting' && a.stage !== 'voice') this.endMotion(performance.now());
    else this.cancel();
  }

  start() {
    const now = performance.now();
    const stage = this.step;
    if (this.wand.session && stage !== 'voice' && !this.bus.get('wand', now)) {
      this.say('Wand not visible. Move its tip in view before starting.'); return;
    }
    if (stage !== 'motion' && !this.voice.ready && !this.replayAudio) {
      this.ui.settings.open = true;
      this.say('Enable the mic for this step. Without it, only the wand drill is available.'); return;
    }
    this.bus.clear('wand');
    const recent = this.bus.get('eeg', now);
    this.attempt = { id: ++this.serial, phase: 'collecting', stage, start: now, spellId: this.spell.id, settings: { ...settings.hp }, samples: [],
      focus: recent?.mode === 'live' && now - recent.at < 2500 && this.eeg?.status === 'live' && !this.focus.artifact && this.focus.phase === FocusPhase.READY ? this.focus.power : null };
    this.wand.locked = true;
    this.demoAt = null;
    this.ui.syllables.replaceChildren();
    this.ui.trace.setAttribute('points', '');
    this.ui.arm.textContent = stage === 'voice' ? 'Cancel' : 'Finish stroke';
    this.say(stage === 'voice' ? 'Listening…' : this.replayData ? 'Replay · wand samples' : 'Draw the stroke now.');
    if (this.replayData && stage !== 'voice') this.replay = new SensorReplay(this.replayData, now);
    if (stage !== 'motion') {
      if (this.replayAudio) {
        const { id } = this.attempt;
        // Replay timing includes the fixture's audio duration, not decode time.
        this.replayTimer = setTimeout(() => {
          if (this.attempt?.id === id) this.voice.score(id, this.replayAudio.slice(), now);
        }, this.replayAudio.length / 16);
      } else this.voice.arm(this.attempt);
    }
  }

  consume(sample) {
    if (sample.source === 'eeg') { this.focus.pushEeg(sample.data, sample.at / 1000); return; }
    const a = this.attempt;
    if (sample.source !== 'wand' || !a || a.stage === 'voice' || a.phase !== 'collecting' || sample.at < a.start) return;
    if (!sample.data.tip) { a.lost ||= a.samples.length > 0; return; }
    if (a.samples.length >= 320 || (a.samples.length && a.samples.at(-1).data.frameId >= sample.data.frameId)) return;
    a.samples.push(sample);
    this.ui.trace.setAttribute('points', path(a.samples.map((s) => s.data.tip)));
  }

  endMotion(now) {
    const a = this.attempt;
    if (!a || a.phase !== 'collecting' || a.stage === 'voice') return;
    this.bus.drain(now, (sample) => this.consume(sample));
    a.motionStart = a.samples[0]?.at ?? now;
    a.motionEnd = a.samples.at(-1)?.at ?? now;
    a.motion = motionVerdict(a.samples, spells, a.settings.mirror);
    a.phase = 'evaluating';
    this.ui.arm.textContent = 'Cancel';
    if (a.stage === 'motion' || a.voice) this.resolve();
    else this.say(`Motion ${a.motion.score}/100 · waiting for voice`);
  }

  onVoice(result) {
    const a = this.attempt;
    if (!a || a.id !== result.attemptId || a.stage === 'motion') return;
    a.voice = result;
    if (a.stage === 'voice' || a.phase === 'evaluating') this.resolve();
  }

  resolve() {
    const a = this.attempt;
    const result = castVerdict(a);
    this.lastAttempt = { result, motion: a.motion, voice: a.voice };
    const motionScore = a.motion ? `Motion ${a.motion.score}` : '';
    const voiceScore = a.voice?.status === 'scored' ? `Voice ${a.voice.pronunciation}` : '';
    const scores = [motionScore, voiceScore].filter(Boolean).join(' · ');
    this.ui.syllables.replaceChildren(...(a.voice?.syllables ?? []).map(({ label, score }) => {
      const chip = document.createElement('span'); chip.textContent = `${label} ${score}`; chip.classList.toggle('hp-weak', score < 65); return chip;
    }));
    this.finish();
    if (result.cast) {
      this.matches++;
      this.effects.cast(spells.indexOf(this.spell), a.samples.at(-1)?.data.tip ?? [0.5, 0.5], this.camera);
      this.say(`${this.spell.name}! ${scores}${this.replayAudio || this.replayData ? ' · Replay' : ''}`, 'pass');
      if (!this.free) this.ui.lesson.textContent = 'Lesson complete · repeat or choose another spell';
    } else if (result.advance) {
      this.stage++;
      this.refreshGuide();
      this.say(`${scores}/100 · next step`, 'pass');
    } else {
      const wrongWord = a.voice?.spellId && a.voice.spellId !== this.spell.id ? `Heard ${spells.find((s) => s.id === a.voice.spellId)?.name}. ` : '';
      const weak = a.voice?.syllables?.find((s) => s.stressed && s.score < 65);
      const voiceHint = a.voice?.status === 'no-speech' ? 'No speech detected.' : a.voice?.status === 'uncertain' ? 'Could not score the words. Speak clearly near the mic.' : weak ? `Try stressing ${weak.label}.` : '';
      const hint = a.lost ? 'Wand lost. Keep the tip in view.' :
        ((!a.motion || result.motionOk) && !result.voiceOk && (wrongWord || voiceHint)) || result.failure || 'Try this step again.';
      this.say(`${hint}${scores ? ` ${scores}` : ''}`, 'retry');
      if (a.motion && !result.motionOk) this.demoAt = performance.now();
    }
  }

  finish() {
    clearTimeout(this.replayTimer);
    this.attempt = this.replay = this.pointer = this.voice.capture = null;
    this.wand.locked = false;
    this.ui.arm.textContent = 'Begin';
    this.refreshGuide();
  }

  cancel() {
    this.finish();
    this.demoAt = null;
    this.ui.trace.setAttribute('points', '');
    this.ui.syllables.replaceChildren();
    this.say('');
  }

  async loadReplay() {
    this.cancel(); this.replayData = null;
    const file = this.ui.replay.files[0];
    if (!file) return;
    try {
      if (file.size > 4_000_000) throw new Error('Wand replay is limited to 4 MB.');
      const candidate = JSON.parse(await file.text());
      new SensorReplay(candidate, 0);
      if (candidate.samples.some((s) => s.source !== 'wand') || candidate.samples.at(-1).at > 4200) throw new Error('Use a wand-only recording up to 4.2 seconds.');
      if (!this.active || this.ui.replay.files[0] !== file) return;
      this.cancel(); this.replayData = candidate;
      this.wand.stop(); this.ui.preview.hidden = true; this.ui.camera.textContent = 'Use camera';
      this.say('Wand replay loaded');
    } catch (error) { this.say(error.message, 'retry'); }
  }

  async loadAudio() {
    this.cancel(); this.replayAudio = null;
    const file = this.ui.audio.files[0];
    if (!file) return;
    try {
      const pcm = await this.voice.readFixture(file);
      if (!this.active || this.ui.audio.files[0] !== file) return;
      this.cancel(); this.replayAudio = pcm; this.say('Audio replay loaded. No microphone needed.');
    } catch (error) { this.say(error.message, 'retry'); }
  }

  record() {
    if (!this.recording) {
      this.bus.startRecording(performance.now()); this.recording = true; this.ui.record.textContent = 'Save wand run';
      this.say('Recording the next 4.2 seconds of wand movement.'); return;
    }
    this.recording = false; this.ui.record.textContent = 'Record wand run';
    const { samples } = this.bus.stopRecording();
    const wand = samples.filter((s) => s.source === 'wand' && s.at <= 4200 && s.mode !== 'replay');
    if (!wand.length) { this.say('No live or pointer wand samples recorded.'); return; }
    const first = wand[0].at;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, samples: wand.map((s) => ({ ...s, at: s.at - first + 20 })) })], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'wand.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  update(dt, elapsed) {
    if (!this.active) return;
    const now = performance.now();
    this.eeg?.update(dt, (data, at) => this.bus.push('eeg', data, 'live', at));
    this.focus.update(dt, now / 1000);
    this.replay?.update(now, this.bus);
    this.bus.drain(now, (sample) => this.consume(sample));
    const a = this.attempt;
    if (a?.stage !== 'voice' && a?.phase === 'collecting' && this.replay?.ended) this.endMotion(now);
    if (a && this.attempt === a && now - a.start > 4700) {
      if (a.phase === 'collecting' && a.stage !== 'voice') this.endMotion(now);
      if (this.attempt === a) this.resolve();
    }
    const sample = this.bus.get('wand', now);
    if (this.wand.session) this.ui.device.textContent = `${this.cameraStatus ?? 'Camera'} · ${sample ? `${sample.data.tracker} ${Math.round(sample.data.quality * 100)}%` : 'looking for tip'}`;
    if (this.eeg) this.ui['focus-row'].title = this.eeg.status;
    this.place(this.ui.tip, sample?.data.tip);
    const progress = (now - (this.demoAt ?? -Infinity)) / 1450;
    if (progress < 1) {
      const points = resample(this.shape);
      this.ui.template.setAttribute('points', path(this.shape));
      this.place(this.ui.ghost, points[Math.floor(progress * (points.length - 1))]);
    } else {
      this.place(this.ui.ghost);
      if (this.demoAt) { this.demoAt = null; this.refreshGuide(); }
    }
    this.effects.update(dt, elapsed, this.character.position);
  }

  place(element, point) {
    element.hidden = !point;
    if (point) { element.style.left = `${point[0] * 100}%`; element.style.top = `${point[1] * 100}%`; }
  }

  dispose() { this.setActive(false); this.effects.dispose(); this.hud.remove(); }
}
