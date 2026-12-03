import moves from '../../data/bending/moves.json';
import order from '../../data/bending/curriculum.json';
import forms from '../../data/bending/tutorial-forms.js';
import { settings } from '../config/settings.js';
import { FocusPhase } from '../force/FocusModel.js';
import { Mentor } from './Mentor.js';
import { MASTERY_REPS, JOINTS, makeLessons, lessonRules, freshRep, scorePose, advanceRep, practiceSample } from './lesson.js';
import './tutorial.css';

const lessons = makeLessons(moves, forms);
const elements = ['water','earth','fire','air','energy'];
const accents = { water:'#83e3ff', earth:'#dfbd84', fire:'#ffa788', air:'#c0e2ff', energy:'#efcaff' };
const series = { atla:'Avatar: The Last Airbender', korra:'The Legend of Korra', havens:'Seven Havens', netflix:'Netflix Avatar', 'film-2010':'The Last Airbender (2010)', 'film-aang':'Avatar: Aang' };
const storageKey = 'bending.tutorial.progress.v1';
const edges = [[0,11],[0,12],[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28]];

const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
const title = value => value[0].toUpperCase() + value.slice(1);

function loadProgress() {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(storageKey) ?? '{}'))); }
  catch { return new Map(); }
}

function tween(a, b, mix) {
  return a.map((p, i) => p.map((x, k) => x + (b[i][k] - x) * mix));
}

function mentorPose(steps, elapsed, slow, reduced, step) {
  if (reduced) return steps[step].points;
  const last = steps.at(-1);
  const time = (elapsed / (slow ? 1.65 : 1)) % (last.at + 1800);
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i - 1], b = steps[i];
    if (time < b.at) {
      const t = Math.min(1, Math.max(0, (time - a.at - 350) / (b.at - a.at - 350)));
      return tween(a.points, b.points, t * t * (3 - 2 * t));
    }
  }
  const t = Math.max(0, (time - last.at - 1150) / 650);
  return tween(last.points, steps[0].points, t * t * (3 - 2 * t));
}

function draw(canvas, target, sample, joints, assist) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height, scale = h * .222;
  ctx.clearRect(0, 0, w, h);
  const poses = [[target, true]];
  if (sample?.world && sample.world[11] && sample.world[24]) {
    const world = sample.world;
    const ox = (world[23][0] + world[24][0]) * .5;
    const oy = (world[23][1] + world[24][1]) * .5;
    const torso = Math.hypot(ox - (world[11][0] + world[12][0]) * .5, oy - (world[11][1] + world[12][1]) * .5,
      (world[23][2] + world[24][2] - world[11][2] - world[12][2]) * .5);
    if (torso > .05) poses.push([world.map(([x, y, , v]) => [(x - ox) / torso, (y - oy) / torso, v]), false]);
  }
  for (const [points, ghost] of poses) {
    const xy = i => [w * .5 - points[i][0] * scale, h * .48 + points[i][1] * scale];
    const visible = i => ghost || points[i]?.[2] >= .55;
    ctx.strokeStyle = ghost ? '#84d8ff91' : '#d6f1f8bb';
    ctx.lineWidth = ghost ? 3 : 4;
    ctx.setLineDash(ghost ? [7, 6] : []);
    for (const [a,b] of edges) {
      if (!visible(a) || !visible(b)) continue;
      ctx.beginPath(); ctx.moveTo(...xy(a)); ctx.lineTo(...xy(b)); ctx.stroke();
    }
    for (const i of [0, ...Object.keys(JOINTS).map(Number)]) {
      if (!visible(i)) continue;
      const [x,y] = xy(i);
      ctx.fillStyle = ghost ? '#93d9fd' : joints[i] === undefined ? '#e3eef7' : joints[i] <= 1 ? '#87efaf' : '#ff8b88';
      ctx.beginPath(); ctx.arc(x, y, i === 0 ? 10 : 5, 0, Math.PI * 2); ctx.fill();
      if (ghost && assist && joints[i] > 1 && Number.isFinite(joints[i])) {
        ctx.setLineDash([]); ctx.strokeStyle = '#f9cb7a';
        ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }
}

export class Tutorial {
  constructor(root, { force, character, reduced, celebrate, leave }) {
    this.force = force;
    this.mentor = new Mentor(character);
    this.reduced = reduced;
    this.celebrate = celebrate;
    this.progress = loadProgress();
    this.element = elements[0];
    this.el = document.createElement('section');
    this.el.className = 'bending-tutorial';
    this.el.hidden = true;
    this.el.setAttribute('aria-label', 'Bending tutorial');
    this.el.innerHTML = `
      <div class="lesson-wrap">
        <header class="lesson-header"><div><span class="lesson-kicker">AVATAR · PRACTICE HALL</span><h1>Bending tutorial</h1></div>
          <div class="lesson-nav"><button data-t="codex-button" aria-expanded="false">Move codex</button><button data-t="exit">Exit tutorial</button></div></header>
        <div class="lesson-select"><label>Element <select data-t="element">${elements.map(e => `<option value="${e}">${title(e)}</option>`).join('')}</select></label>
          <label>Curriculum <select data-t="move"></select></label></div>
        <section class="lesson-codex" data-t="codex" hidden aria-label="Move codex"><h2>Move codex <small data-t="count"></small></h2>
          <p>Show appearances are sourced separately. The practice forms are original game drills, not canon choreography.</p><div data-t="appearances"></div></section>
        <div class="lesson-layout">
          <section class="lesson-brief"><span class="lesson-kicker" data-t="chapter"></span><h2 data-t="name"></h2><p data-t="basis"></p>
            <div class="lesson-stage"><div class="lesson-actor" data-t="actor"><span>AANG · MENTOR DEMO</span></div>
              <div class="lesson-mirror"><span>YOUR MIRROR</span><canvas data-t="mirror" width="320" height="360" aria-label="Mirrored learner skeleton over the blue target pose"></canvas>
                <small>Blue target · Green matched · Red adjust</small></div></div>
            <div class="lesson-actions"><button class="lesson-primary" data-t="camera">Use camera</button><button data-t="sim">Simulate practice</button><button data-t="reset">Restart rep</button></div>
          </section>
          <section class="lesson-coach"><div class="lesson-summary"><span class="lesson-kicker" data-t="beat"></span><b data-t="reps"></b></div>
            <h3 data-t="cue"></h3><p class="lesson-cue" data-t="stance"></p><p class="lesson-cue" data-t="breath"></p>
            <div data-t="joints" class="lesson-joints"></div><p class="lesson-feedback" data-t="feedback" role="status"></p>
            <details class="lesson-settings" open><summary>Practice settings</summary>
              <label class="lesson-switch"><input type="checkbox" data-t="assist" checked> Training wheels</label>
              <label class="lesson-range">Precision <output data-t="precision-value"></output><input type="range" min="0" max="100" value="40" data-t="precision"></label>
              <small data-t="thresholds"></small>
              <label class="lesson-switch"><input type="checkbox" data-t="focus"> Muse focus difficulty</label>
              <div data-t="focus-panel" hidden><label class="lesson-range">Required focus <output data-t="focus-value"></output><input type="range" min="0" max="100" value="55" data-t="focus-level"></label>
                <div class="lesson-actions"><button data-t="muse">Connect Muse</button><button data-t="focus-sim" aria-pressed="false">Simulate focus</button><button data-t="boost" hidden>Boost focus</button></div>
                <p data-t="focus-status"></p></div>
            </details><p class="lesson-safety">Clear a small space, keep both feet near the floor, and use a comfortable range of motion.</p>
            <button data-t="next">Next lesson →</button>
          </section>
        </div>
      </div>`;
    root.append(this.el);
    this.n = Object.fromEntries([...this.el.querySelectorAll('[data-t]')].map(el => [el.dataset.t, el]));
    const on = (key, fn, event = 'click') => this.n[key].addEventListener(event, fn);
    this.el.addEventListener('keydown', e => {
      if (e.key === 'Escape') leave();
      else if (e.target.matches('input, button, select, summary, a')) e.stopPropagation();
    });
    on('exit', leave);
    on('codex-button', () => {
      this.n.codex.hidden = !this.n.codex.hidden;
      this.n['codex-button'].setAttribute('aria-expanded', String(!this.n.codex.hidden));
      if (!this.n.codex.hidden && !this.codexBuilt) this.buildCodex();
    });
    on('element', e => this.selectElement(e.target.value), 'change');
    on('move', e => this.select(e.target.value), 'change');
    on('next', () => {
      const i = order[this.element].indexOf(this.lesson.id) + 1;
      if (order[this.element][i]) this.select(order[this.element][i]);
      else this.selectElement(elements[(elements.indexOf(this.element) + 1) % elements.length]);
    });
    on('camera', () => this.setInput(this.input === 'camera' ? null : 'camera'));
    on('sim', () => this.setInput(this.input === 'sim' ? null : 'sim'));
    on('reset', () => this.reset());
    for (const key of ['assist','precision','focus','focus-level']) on(key, () => { this.syncRules(); this.reset(); }, 'input');
    on('muse', () => {
      this.simFocus = false;
      settings.force.eegSource = 'muse';
      if (!this.force.body.muse.session) void this.force.body.toggleMuse();
      this.reset();
    });
    on('focus-sim', () => { this.simFocus = !this.simFocus; this.reset(); });
    on('boost', () => { this.boostUntil = performance.now() + 3000; });
    this.syncRules();
    this.selectElement(this.element);
  }

  syncRules() {
    this.assist = this.n.assist.checked;
    this.precision = this.n.precision.valueAsNumber;
    this.rules = lessonRules(this.precision, this.assist);
    this.focusRequired = this.n.focus.checked ? this.n['focus-level'].valueAsNumber : null;
    this.n['focus-panel'].hidden = this.focusRequired === null;
    text(this.n['precision-value'], `${this.precision} / 100`);
    text(this.n['focus-value'], `${this.n['focus-level'].value} / 100`);
    text(this.n.thresholds, `±${this.rules.angle.toFixed(1)}° · stance ±${this.rules.stance.toFixed(2)} torso lengths · ${this.assist ? 'untimed' : `±${(this.rules.timing / 1000).toFixed(2)} s`}`);
  }

  selectElement(element, id = order[element][0]) {
    this.element = element;
    this.n.element.value = element;
    this.el.style.setProperty('--lesson-accent', accents[element]);
    this.n.move.replaceChildren(...order[element].map((move, i) => new Option(`${i + 1}. ${lessons.get(move).name.label}`, move)));
    this.select(id);
  }

  select(id) {
    this.lesson = lessons.get(id);
    this.n.move.value = id;
    text(this.n.name, this.lesson.name.label);
    text(this.n.chapter, `${title(this.element)} · Lesson ${order[this.element].indexOf(id) + 1} of ${order[this.element].length}`);
    const basis = this.lesson.martialArtBasis.elementContext?.style;
    text(this.n.basis, basis ? `Editorial practice form · ${basis} inspires the element` : 'Editorial practice form · Fictional movement study');
    this.reset();
  }

  buildCodex() {
    const counts = [...lessons.values()];
    text(this.n.count, `${counts.length} moves`);
    const list = this.n.appearances;
    for (const element of elements) {
      const group = document.createElement('details');
      group.open = element === this.element;
      const heading = document.createElement('summary');
      heading.textContent = `${title(element)} · ${order[element].length}`;
      group.append(heading);
      for (const id of order[element]) {
        const move = lessons.get(id);
        const entry = document.createElement('details');
        const name = document.createElement('summary');
        const n = move.appearances.length;
        name.textContent = `${move.name.label} · ${n} ${n === 1 ? 'appearance' : 'appearances'}`;
        const practice = document.createElement('button');
        practice.textContent = 'Practice this form';
        practice.onclick = () => { this.selectElement(element, id); this.n['codex-button'].click(); this.n.move.focus(); };
        entry.append(name, practice);
        const list = document.createElement('ul');
        for (const row of move.appearances) {
          const li = document.createElement('li');
          const link = document.createElement('a');
          link.textContent = `${series[row.series] ?? row.series}${row.episode ? ` · S${row.season} E${row.episode}` : ''} · ${row.title}`;
          if (/^https:\/\//.test(row.url)) { link.href = row.url; link.target = '_blank'; link.rel = 'noopener'; }
          li.append(link, document.createTextNode(` — ${row.scene}${row.status === 'unverified' ? ' (unverified lead)' : ''}`));
          list.append(li);
        }
        entry.append(list);
        group.append(entry);
      }
      list.append(group);
    }
    this.codexBuilt = true;
  }

  setActive(active) {
    if (active === !this.el.hidden) return;
    this.el.hidden = !active;
    if (active) { this.el.scrollTop = 0; this.mentor.enter(); this.reset(); this.n.element.focus({ preventScroll: true }); }
    else { this.setInput(null); this.mentor.leave(); }
  }

  setInput(input) {
    this.input = input;
    this.force.body.hand.trackPose(input === 'camera' ? sample => { this.sample = sample; } : null);
    text(this.n.camera, input === 'camera' ? 'Stop camera' : 'Use camera');
    text(this.n.sim, input === 'sim' ? 'Stop simulation' : 'Simulate practice');
    this.reset();
  }

  reset(now = performance.now()) {
    this.sample = null;
    this.rep = freshRep();
    this.started = now;
    this.stepStarted = now;
    this.lastDraw = -Infinity;
    this.boostUntil = -Infinity;
    this.result = null;
    this.updateHUD(now);
  }

  get progressKey() {
    const path = this.input === 'sim' || this.focusRequired !== null && this.simFocus ? 'sim' : this.assist ? 'assist' : 'live';
    return `${path}:${this.lesson.id}`;
  }

  sampleFocus(now) {
    if (this.focusRequired === null) return { value: null, label: '' };
    this.n['focus-sim'].setAttribute('aria-pressed', String(Boolean(this.simFocus)));
    const simulation = this.simFocus || this.input === 'sim';
    this.n.boost.hidden = !simulation;
    if (simulation) {
      const value = now < this.boostUntil || this.force.ctx.input.keys.has('Space') ? 100 : (this.input === 'sim' ? 80 : 25);
      return { value, label: `Simulated focus ${value} / 100` };
    }
    const sample = this.force.body.bus.get('eeg', now);
    const model = this.force.model;
    if (sample?.mode !== 'live') return { value: null, label: 'No live EEG · Connect Muse or simulate focus' };
    if (model.phase !== FocusPhase.READY) return { value: null, label: `Calibrating · Stay still (${Math.round(model.calibrationProgress * 100)}%)` };
    if (model.artifact) return { value: null, label: 'Hold still to bank focus' };
    const value = Math.round(model.power * 100);
    return { value, label: `Live focus ${value} / 100` };
  }

  update(now) {
    if (this.el.hidden) return;
    const { steps } = this.lesson;
    if (!steps.length) return;
    this.mentor.apply(mentorPose(steps, now - this.started, this.assist, this.reduced.matches, this.rep.step));
    if (now - this.lastDraw < 65) return;
    this.lastDraw = now;
    const focus = this.sampleFocus(now);
    if (this.rep.phase === 'complete' && this.input === 'sim' && now - this.completedAt > 850 && this.reps < MASTERY_REPS) this.reset(now);
    if (this.input === 'sim' && this.rep.phase !== 'complete') {
      const step = steps[this.rep.step];
      const ideal = this.rep.anchor === null ? this.stepStarted + 580 : this.rep.anchor + step.at - this.rules.dwell;
      const points = now < ideal ? step.points.map((p, i) => (i === 15 || i === 16) ? [p[0], p[1] + .65, p[2] + .3] : p) : step.points;
      this.sample = practiceSample(points, step.angles, now);
    }
    if (this.sample && now - this.sample.at <= 350 && this.rep.phase !== 'complete') {
      const old = this.rep;
      const score = scorePose(this.sample, steps[old.step], this.rules);
      this.result = score;
      this.rep = advanceRep(old, { at: this.sample.at, score, focus: focus.value, focusRequired: this.focusRequired, steps, rules: this.rules });
      if (old.step !== this.rep.step) { this.stepStarted = now; this.result = null; }
      if (this.rep.phase === 'complete') {
        this.completedAt = now;
        this.progress.set(this.progressKey, this.reps + 1);
        try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(this.progress))); } catch { /* session-only */ }
        this.celebrate(this.element, this.rep.power);
      }
    } else if (this.rep.phase !== 'complete') this.result = null;
    text(this.n['focus-status'], this.rep.focus !== null ? `Banked focus ${this.rep.focus} / 100 for this rep` : focus.label);
    this.updateHUD(now);
  }

  get reps() {
    const n = this.progress.get(this.progressKey);
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }

  updateHUD(now) {
    const step = this.lesson.steps[this.rep.step];
    const kind = this.progressKey.split(':')[0];
    const mode = { sim: 'Simulated', assist: 'Assisted', live: '' }[kind];
    const mastered = this.reps >= MASTERY_REPS;
    text(this.n.reps, `${mode ? `${mode} ` : ''}${mastered ? 'mastered · ' : ''}${Math.min(MASTERY_REPS, this.reps)} / ${MASTERY_REPS} reps`);
    this.n.reps.dataset.mastered = String(mastered);
    if (!step) { text(this.n.feedback, 'No practice target is available. Browse its sourced appearances in the codex.'); return; }
    text(this.n.beat, `Step ${this.rep.step + 1} / ${this.lesson.steps.length} · ${step.label}`);
    text(this.n.cue, step.cue);
    text(this.n.stance, step.stance);
    text(this.n.breath, `${step.hand} · ${step.breath}`);
    const sample = this.sample && now - this.sample.at <= 350 ? this.sample : null;
    const joints = this.result?.joints ?? {};
    draw(this.n.mirror, step.points, sample, joints, this.assist);
    const feedback = this.rep.phase === 'complete' ? 'Clean rep! Restart to practice again, or go to the next lesson.'
      : this.rep.phase === 'focus' ? 'Bank the required focus before starting the form.'
      : this.rep.phase === 'retry' ? 'Missed the timing window. Return to the first pose and try again.'
      : !this.input ? 'Watch the mentor, then turn on your camera or try simulated practice.'
      : !this.result?.tracked ? this.force.body.hand.poseStatus || 'Step back until the camera sees your head, hands and feet.'
      : !sample?.leftHand || !sample?.rightHand ? 'Show both hands to the camera.'
      : this.result.pass ? 'Matched. Hold steady.' : this.assist ? 'Snap hint: move the red joints toward the outlined blue targets.' : 'Adjust the red joints to match the blue target.';
    text(this.n.feedback, feedback);
    const errors = Object.entries(joints).filter(([, v]) => v > 1).sort((a, b) => b[1] - a[1]);
    text(this.n.joints, errors.length ? `Adjust · ${errors.slice(0, 3).map(([key]) => JOINTS[key]).join(' · ')}` : '');
  }

  render(gl, scene) {
    gl.clear();
    if (this.n.codex.hidden) this.mentor.render(gl, scene, this.n.actor.getBoundingClientRect());
  }

  dispose() { this.setActive(false); this.el.remove(); }
}
