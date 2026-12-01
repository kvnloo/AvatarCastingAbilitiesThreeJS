import moves from '../../data/bending/moves.json';
import curriculum from '../../data/bending/curriculum.json';
import forms from '../../data/bending/tutorial-forms.js';
import { introForms } from '../../data/bending/intro-forms.js';
import { playerSample } from './playerSample.js';
import { settings } from '../config/settings.js';
import { FocusPhase } from '../force/FocusModel.js';
import { MASTERY_REPS, JOINTS, makeLessons, makeIntroLessons, matchScore, lessonRules, freshRep, scorePose, advanceRep, practiceSample } from './lesson.js';
import { ORBIT, freshOrbit, advanceOrbit, orbitCues, orbitFeedback } from './rockOrbit.js';
import { ROCK_ORBIT_ID, rockOrbitLesson, stageStep, simulatedOrbitHands, drawOrbit } from './rockOrbitView.js';
import { TEMPOS, bodyRatios, formTrack, ghostPose, scaleKeyframe, normalizePose, makeRep, loadReps, keepBest } from './ghost.js';
import { markCue } from '../calibration/bodyScan.js';
import './tutorial.css';

// The four-nations intro (water, earth, fire, air) leads; the catalog curriculum follows.
const lessons = new Map([...makeIntroLessons(introForms), [ROCK_ORBIT_ID, rockOrbitLesson], ...makeLessons(moves, forms)]);
const order = { intro: introForms.map(form => form.id), ...curriculum, earth: [ROCK_ORBIT_ID, ...curriculum.earth] };
const elements = ['intro','water','earth','fire','air','energy'];
const accents = { intro:'#ffd27a', water:'#83e3ff', earth:'#dfbd84', fire:'#ffa788', air:'#c0e2ff', energy:'#efcaff' };
const elementLabels = { intro: 'Four nations intro' };
const series = { atla:'Avatar: The Last Airbender', korra:'The Legend of Korra', havens:'Seven Havens', netflix:'Netflix Avatar', 'film-2010':'The Last Airbender (2010)', 'film-aang':'Avatar: Aang' };
const storageKey = 'bending.tutorial.progress.v1';
const edges = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28]];
const limbs = [[11,13],[13,15],[12,14],[14,16],[23,25],[25,27],[24,26],[26,28]];
const MATCHED = 2 / 3; // joint similarity (1 - error/45°) at or above this is green: within 15°
const REP_MIN_FRAMES = 12;

const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
const title = value => value[0].toUpperCase() + value.slice(1);

function loadProgress() {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(storageKey) ?? '{}'))); }
  catch { return new Map(); }
}

/**
 * The overlay canvas: a translucent figure of him (his scanned proportions) doing the form, and
 * his live skeleton on top in the same space (hips pinned, torso length 1), joints green where
 * they match the ghost and red where to adjust, with a dashed pull toward the ghost's joint.
 */
function drawGhost(canvas, ghost, live, joints) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const s = h * .27, ox = w / 2, oy = h * .46;
  const xy = p => [ox - p[0] * s, oy + p[1] * s];
  const floor = oy + Math.max(ghost[27][1], ghost[28][1], 1.5) * s + 6;
  ctx.strokeStyle = '#ffffff30'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(ox, floor, s * .9, s * .12, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.fillStyle = '#9fe0ff38';
  ctx.beginPath(); for (const i of [11, 12, 24, 23]) ctx.lineTo(...xy(ghost[i])); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#9fe0ff5c'; ctx.lineWidth = s * .2;
  for (const [a, b] of limbs) { ctx.beginPath(); ctx.moveTo(...xy(ghost[a])); ctx.lineTo(...xy(ghost[b])); ctx.stroke(); }
  const neck = xy([(ghost[11][0] + ghost[12][0]) / 2, -1.1, 0]), head = xy(ghost[0]);
  ctx.beginPath(); ctx.moveTo(...neck); ctx.lineTo(head[0], head[1] + s * .12); ctx.stroke();
  ctx.fillStyle = '#9fe0ff4a'; ctx.beginPath(); ctx.arc(head[0], head[1], s * .2, 0, Math.PI * 2); ctx.fill();
  if (!live) return;
  const seen = i => live[i]?.[3] >= .55;
  ctx.strokeStyle = '#f2f8ffdd'; ctx.lineWidth = 4;
  for (const [a, b] of edges) {
    if (!seen(a) || !seen(b)) continue;
    ctx.beginPath(); ctx.moveTo(...xy(live[a])); ctx.lineTo(...xy(live[b])); ctx.stroke();
  }
  for (const key of Object.keys(JOINTS)) {
    const i = Number(key);
    if (!seen(i) || joints[i] === undefined) continue;
    const ok = joints[i] >= MATCHED;
    if (!ok) {
      ctx.setLineDash([6, 5]); ctx.strokeStyle = '#f9cb7aaa'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(...xy(live[i])); ctx.lineTo(...xy(ghost[i])); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.fillStyle = ok ? '#87efaf' : '#ff8b88';
    ctx.beginPath(); ctx.arc(...xy(live[i]), 7, 0, Math.PI * 2); ctx.fill();
  }
}

/**
 * In-game tutorial: a HUD card (lesson, step cue, score, feedback, ghost controls) and the moving
 * ghost canvas, both laid over the live game view. Lesson, rep, orbit and scoring logic come
 * from lesson.js / rockOrbit.js unchanged.
 */
export class Tutorial {
  constructor(root, { force, character, reduced, celebrate, profile, toggle }) {
    this.force = force;
    this.character = character;
    this.reduced = reduced;
    this.celebrate = celebrate;
    this.profile = profile;
    this.toggle = toggle;
    this.progress = loadProgress();
    this.reps = loadReps(localStorage);
    this.element = elements[0];
    this.input = 'camera';
    this.tempo = 1;
    this.el = document.createElement('section');
    this.el.id = 'bending-tutorial';
    this.el.className = 'bending-tutorial';
    this.el.hidden = true;
    this.el.setAttribute('aria-label', 'Bending tutorial');
    this.el.innerHTML = `
      <div class="tut-card">
        <header class="tut-head"><span class="lesson-kicker" data-t="chapter"></span><button data-t="hide" title="Hide the tutorial">Hide</button></header>
        <div class="lesson-select"><select data-t="element" aria-label="Element">${elements.map(e => `<option value="${e}">${elementLabels[e] ?? title(e)}</option>`).join('')}</select>
          <select data-t="move" aria-label="Lesson"></select></div>
        <h2 data-t="name"></h2>
        <div class="lesson-summary"><span class="lesson-kicker" data-t="beat"></span><b data-t="reps"></b></div>
        <p class="lesson-score" data-t="score" aria-live="polite"></p>
        <h3 data-t="cue"></h3><p class="lesson-cue" data-t="stance"></p><p class="lesson-cue" data-t="breath"></p>
        <div data-t="joints" class="lesson-joints"></div><p class="lesson-feedback" data-t="feedback" role="status"></p>
        <div class="lesson-actions"><button data-t="sim" aria-pressed="false">Simulate practice</button><button data-t="reset">Restart rep</button><button data-t="next">Next lesson →</button></div>
        <div class="lesson-actions tut-ghost-controls"><button data-t="slower" aria-label="Slower">−</button><output data-t="tempo"></output><button data-t="faster" aria-label="Faster">+</button>
          <label class="lesson-switch"><input type="checkbox" data-t="loop" checked> Loop</label>
          <button data-t="record" aria-pressed="false">● Record my rep</button>
          <select data-t="ghost-source" aria-label="Ghost source"><option value="form">Ghost: the form</option><option value="rep">Ghost: my best rep</option></select></div>
        <details class="lesson-settings"><summary>Practice settings</summary>
          <label class="lesson-switch"><input type="checkbox" data-t="assist" checked> Training wheels</label>
          <label class="lesson-range">Precision <output data-t="precision-value"></output><input type="range" min="0" max="100" value="40" data-t="precision"></label>
          <small data-t="thresholds"></small>
          <label class="lesson-switch"><input type="checkbox" data-t="focus"> Muse focus difficulty</label>
          <div data-t="focus-panel" hidden><label class="lesson-range">Required focus <output data-t="focus-value"></output><input type="range" min="0" max="100" value="55" data-t="focus-level"></label>
            <div class="lesson-actions"><button data-t="muse">Connect Muse</button><button data-t="focus-sim" aria-pressed="false">Simulate focus</button><button data-t="boost" hidden>Boost focus</button></div>
            <p data-t="focus-status"></p></div>
          <p data-t="basis"></p>
        </details>
        <button data-t="codex-button" aria-expanded="false">Move codex</button>
        <section class="lesson-codex" data-t="codex" hidden aria-label="Move codex"><h2>Move codex <small data-t="count"></small></h2>
          <p>Show appearances are sourced separately. The practice forms are original game drills, not canon choreography.</p><div data-t="appearances"></div></section>
      </div>
      <figure class="tut-ghost"><span class="tut-detected" data-t="detected"></span>
        <canvas data-t="mirror" width="420" height="600" aria-label="Ghost of you doing the form, with your live skeleton on top"></canvas>
        <figcaption>Ghost · <i class="ok">green matched</i> · <i class="bad">red adjust</i></figcaption></figure>`;
    root.append(this.el);
    this.n = Object.fromEntries([...this.el.querySelectorAll('[data-t]')].map(el => [el.dataset.t, el]));
    const on = (key, fn, event = 'click') => this.n[key].addEventListener(event, fn);
    // Controls keep their keys; the game's shortcuts stay live everywhere else.
    this.el.addEventListener('keydown', e => { if (e.target.matches('input, button, select, summary, a')) e.stopPropagation(); });
    on('hide', () => this.toggle(false));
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
    on('sim', () => this.setInput(this.input === 'sim' ? 'camera' : 'sim'));
    on('reset', () => this.reset());
    on('slower', () => this.setTempo(-1));
    on('faster', () => this.setTempo(1));
    on('loop', () => this.restartGhost());
    on('record', () => this.recording ? this.stopRecording(performance.now()) : this.startRecording());
    on('ghost-source', () => this.restartGhost(), 'change');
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
    this.setTempo(0);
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
    text(this.n.chapter, `${elementLabels[this.element] ?? title(this.element)} · Lesson ${order[this.element].indexOf(id) + 1} of ${order[this.element].length}`);
    const basis = this.lesson.martialArtBasis.elementContext?.style;
    text(this.n.basis, basis ? `Editorial practice form · ${basis} inspires the element` : 'Editorial practice form · Fictional movement study');
    this.stopRecording(null);
    this.reset();
  }

  buildCodex() {
    const counts = [...lessons.values()].filter(lesson => !lesson.intro);
    text(this.n.count, `${counts.length} moves`);
    const list = this.n.appearances;
    for (const element of elements.filter(e => e !== 'intro')) {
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

  get visible() { return !this.el.hidden; }

  setActive(active) {
    if (active === this.visible) return;
    this.el.hidden = !active;
    if (active) this.reset();
    else this.stopRecording(null);
  }

  setInput(input) {
    this.input = input;
    this.n.sim.setAttribute('aria-pressed', String(input === 'sim'));
    text(this.n.sim, input === 'sim' ? 'Stop simulation' : 'Simulate practice');
    this.stopRecording(null);
    this.reset();
  }

  /** Step through TEMPOS (−1 slower, +1 faster, 0 refresh) without a jump in the ghost's phase. */
  setTempo(delta, now = performance.now()) {
    const i = Math.min(TEMPOS.length - 1, Math.max(0, TEMPOS.indexOf(this.tempo) + delta));
    const next = TEMPOS[i];
    if (this.ghostStart !== undefined) this.ghostStart = now - (now - this.ghostStart) * this.tempo / next;
    this.tempo = next;
    text(this.n.tempo, `${next}×`);
    this.n.slower.disabled = i === 0;
    this.n.faster.disabled = i === TEMPOS.length - 1;
  }

  /** The track the ghost plays: his best recorded rep when chosen, else the authored form on his proportions. */
  track() {
    const steps = this.lesson.steps;
    if (!steps.length) return null;
    const rep = this.reps.get(this.lesson.id);
    this.n['ghost-source'].options[1].disabled = !rep;
    if (this.n['ghost-source'].value === 'rep' && rep) return rep;
    this.n['ghost-source'].value = 'form';
    const ratios = bodyRatios(this.profile());
    if (this.trackCache?.steps !== steps || this.trackCache.ratios !== JSON.stringify(ratios)) {
      this.trackCache = { steps, ratios: JSON.stringify(ratios), track: formTrack(steps, ratios) };
    }
    return this.trackCache.track;
  }

  restartGhost(now = performance.now()) { this.ghostStart = now; }

  ghostNow(now) {
    const track = this.track();
    if (!track) return null;
    if (this.reduced.matches) return scaleKeyframe(this.lesson.steps[this.rep.step]?.points ?? this.lesson.steps[0].points, bodyRatios(this.profile()));
    return ghostPose(track, now - this.ghostStart, { tempo: this.tempo, loop: this.n.loop.checked });
  }

  startRecording() {
    if (this.input !== 'camera' || !this.lesson.steps.length || this.lesson.orbit) {
      text(this.n.feedback, 'Recording needs the live camera and a form lesson.');
      return;
    }
    this.recording = { frames: [], scores: [], until: null };
    this.restartGhost();
    this.n.record.setAttribute('aria-pressed', 'true');
    text(this.n.record, '■ Stop recording');
  }

  /** Finish a recording (now = null discards it): keep it if it is his best rep for this form. */
  stopRecording(now) {
    const rec = this.recording;
    this.recording = null;
    this.n.record.setAttribute('aria-pressed', 'false');
    text(this.n.record, '● Record my rep');
    if (!rec || now === null) return;
    if (rec.frames.length < REP_MIN_FRAMES) { this.notice = 'Too short to save. Do the whole form while recording.'; this.noticeAt = now; return; }
    const score = rec.scores.reduce((a, b) => a + b, 0) / Math.max(1, rec.scores.length);
    const rep = makeRep(this.lesson.id, rec.frames, score);
    const kept = keepBest(localStorage, this.reps, rep);
    if (kept) this.n['ghost-source'].value = 'rep';
    this.noticeAt = now;
    this.notice = kept ? `Saved your rep (match ${rep.score}). The ghost now replays it.`
      : `Kept your best rep (match ${this.reps.get(rep.formId).score}); this one scored ${rep.score}.`;
    this.restartGhost(now);
  }

  reset(now = performance.now()) {
    this.sample = null;
    this.rep = freshRep();
    this.orbit = freshOrbit();
    this.started = now;
    this.stepStarted = now;
    this.lastDraw = -Infinity;
    this.boostUntil = -Infinity;
    this.result = null;
    this.restartGhost(now);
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

  /** Live full-body tracking is on: App runs PoseSource while this is true, in any game mode. */
  get tracking() { return this.visible && this.input === 'camera'; }

  update(now, body = null, status = '') {
    if (!this.visible) return;
    if (this.lesson.orbit) return this.updateOrbit(now);
    const { steps } = this.lesson;
    if (!steps.length) return;
    this.poseStatus = status;
    this.mark = body ? markCue(body.image, this.profile()) : '';
    if (this.input === 'camera') {
      const live = playerSample(body, this.character.trackedPose, this.force.body.hand.latest);
      if (live) this.sample = live;
    }
    if (now - this.lastDraw < 50) return;
    this.lastDraw = now;
    const focus = this.sampleFocus(now);
    if (this.rep.phase === 'complete' && this.input === 'sim' && now - this.completedAt > 850 && this.repCount < MASTERY_REPS) this.reset(now);
    if (this.input === 'sim' && this.rep.phase !== 'complete') {
      const step = steps[this.rep.step];
      const ideal = this.rep.anchor === null ? this.stepStarted + 580 : this.rep.anchor + step.at - this.rules.dwell;
      const points = now < ideal ? step.points.map((p, i) => (i === 15 || i === 16) ? [p[0], p[1] + .65, p[2] + .3] : p) : step.points;
      this.sample = practiceSample(points, step.angles, now);
    }
    const fresh = this.sample && now - this.sample.at <= 350;
    if (fresh && this.rep.phase !== 'complete') {
      const old = this.rep;
      const score = scorePose(this.sample, steps[old.step], this.rules);
      this.result = score;
      this.rep = advanceRep(old, { at: this.sample.at, score, focus: focus.value, focusRequired: this.focusRequired, steps, rules: this.rules });
      if (old.step !== this.rep.step) { this.stepStarted = now; this.result = null; }
      if (this.rep.phase === 'complete') {
        this.completedAt = now;
        this.progress.set(this.progressKey, this.repCount + 1);
        try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(this.progress))); } catch { /* session-only */ }
        this.celebrate(this.element, this.rep.power);
      }
    } else if (this.rep.phase !== 'complete') this.result = null;
    text(this.n['focus-status'], this.rep.focus !== null ? `Banked focus ${this.rep.focus} / 100 for this rep` : focus.label);
    this.updateHUD(now);
  }

  get repCount() {
    const n = this.progress.get(this.progressKey);
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }

  /** Rock orbit: hand landmarks (not body scoring) drive a forgiving meter; see rockOrbit.js. */
  updateOrbit(now) {
    const latest = this.force.body.hand.latest;
    const hands = this.input === 'camera' ? (latest && now - latest.at <= 350 ? latest.hands : [])
      : simulatedOrbitHands(now - this.started);
    this.orbitHands = hands;
    const was = this.orbit.stage;
    this.orbit = advanceOrbit(this.orbit, hands, now);
    if (was !== 'success' && this.orbit.stage === 'success') {
      this.progress.set(this.progressKey, this.repCount + 1);
      try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(this.progress))); } catch { /* session-only */ }
      this.celebrate(this.element, 1);
    }
    if (now - this.lastDraw < 50) return;
    this.lastDraw = now;
    this.updateHUD(now);
  }

  orbitHUD(now) {
    const s = this.orbit, step = this.lesson.steps[stageStep[s.stage]];
    text(this.n.beat, `Step ${stageStep[s.stage] + 1} / ${this.lesson.steps.length} · ${s.stage === 'success' ? 'Stones orbiting' : step.label}`);
    text(this.n.cue, orbitCues[s.stage]);
    text(this.n.stance, step.stance);
    text(this.n.breath, `${step.hand} · ${step.breath}`);
    text(this.n.score, `Orbit ${Math.round(s.progress * 100)} / 100 · ${s.seconds.toFixed(1)} / ${ORBIT.successSeconds} s`);
    this.n.score.dataset.level = s.stage === 'success' ? 'high' : s.stage === 'orbit' ? 'mid' : 'low';
    text(this.n.feedback, orbitFeedback(s));
    text(this.n.joints, '');
    const detected = this.orbitHands?.length > 0;
    text(this.n.detected, detected ? 'Hand detected' : 'No hand detected');
    this.n.detected.dataset.on = String(detected);
    drawOrbit(this.n.mirror, s, this.orbitHands, now, null);
  }

  updateHUD(now) {
    const step = this.lesson.steps[this.rep.step];
    const kind = this.progressKey.split(':')[0];
    const mode = { sim: 'Simulated', assist: 'Assisted', live: '' }[kind];
    const mastered = this.repCount >= MASTERY_REPS;
    text(this.n.reps, `${mode ? `${mode} ` : ''}${mastered ? 'mastered · ' : ''}${Math.min(MASTERY_REPS, this.repCount)} / ${MASTERY_REPS} reps`);
    this.n.reps.dataset.mastered = String(mastered);
    if (this.lesson.orbit) return this.orbitHUD(now);
    if (!step) {
      text(this.n.feedback, 'No practice target is available. Browse its sourced appearances in the codex.');
      this.n.mirror.getContext('2d').clearRect(0, 0, this.n.mirror.width, this.n.mirror.height);
      return;
    }
    text(this.n.beat, `Step ${this.rep.step + 1} / ${this.lesson.steps.length} · ${step.label}`);
    text(this.n.cue, step.cue);
    text(this.n.stance, step.stance);
    text(this.n.breath, `${step.hand} · ${step.breath}`);
    const sample = this.sample && now - this.sample.at <= 350 ? this.sample : null;
    const ghost = this.ghostNow(now);
    // You vs the ghost, per joint: bone directions and joint angles, so proportions don't count against him.
    this.score = sample && ghost ? matchScore(sample, { points: ghost }) : null;
    const live = sample && normalizePose(sample.world)?.map((p, i) => [...p, sample.world[i][3]]);
    drawGhost(this.n.mirror, ghost, live, this.score?.joints ?? {});
    if (this.recording && sample && sample.at !== this.recording.lastAt) {
      this.recording.lastAt = sample.at;
      this.recording.frames.push({ at: sample.at, points: normalizePose(sample.world) });
      if (this.score) this.recording.scores.push(this.score.score);
      if (now - this.ghostStart >= this.track().duration / this.tempo) this.stopRecording(now);
    }
    text(this.n.detected, sample ? 'Body detected' : 'Not detected');
    this.n.detected.dataset.on = String(Boolean(sample));
    text(this.n.score, this.score ? `Match ${this.score.score} / 100${this.score.legs ? ' · full body' : ' · legs not in view, arms only'}`
      : 'Match – · step into the frame');
    this.n.score.dataset.level = !this.score ? 'low' : this.score.score >= 80 ? 'high' : this.score.score >= 55 ? 'mid' : 'low';
    if (this.notice && now - this.noticeAt > 4000) this.notice = null;
    const feedback = this.recording ? `Recording · do the form with the ghost (${this.recording.frames.length} frames)`
      : this.notice ? this.notice
      : this.rep.phase === 'complete' ? 'Clean rep! Restart to practice again, or go to the next lesson.'
      : this.rep.phase === 'focus' ? 'Bank the required focus before starting the form.'
      : this.rep.phase === 'retry' ? 'Missed the timing window. Return to the first pose and try again.'
      : !this.result?.tracked ? this.mark || this.poseStatus || 'Step back until the camera sees your head, hands and feet.'
      : !sample?.leftHand || !sample?.rightHand ? 'Show both hands to the camera.'
      : this.result.pass ? 'Matched. Hold steady.' : this.assist ? 'Snap hint: follow the dashed lines to the ghost.' : 'Adjust the red joints to match the ghost.';
    text(this.n.feedback, feedback);
    const errors = Object.entries(this.score?.joints ?? {}).filter(([i, v]) => JOINTS[i] && v < MATCHED).sort((a, b) => a[1] - b[1]);
    text(this.n.joints, errors.length ? `Adjust · ${errors.slice(0, 3).map(([key]) => JOINTS[key]).join(' · ')}` : '');
  }

  dispose() { this.setActive(false); this.el.remove(); }

  /** Dev hot swap (src/dev/hotSwap.js): a rebuilt overlay takes over the live one's place and state. */
  hotRestore(prev) {
    const { element, lesson, input, simFocus, tempo } = prev;
    const active = prev.visible;
    for (const key of ['assist', 'precision', 'focus', 'focus-level', 'loop']) {
      if (this.n[key].type === 'checkbox') this.n[key].checked = prev.n[key].checked;
      else this.n[key].value = prev.n[key].value;
    }
    prev.el.replaceWith(this.el);
    prev.dispose();
    this.simFocus = simFocus;
    this.tempo = tempo;
    this.setTempo(0);
    this.syncRules();
    this.selectElement(element, lesson.id);
    this.setInput(input);
    this.setActive(active);
  }
}
