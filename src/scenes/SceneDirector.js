import { Color, Vector3 } from 'three';
import { Arena, arenas } from './Arena.js';
import { Duel, WINDUP, responseWindow } from './Duel.js';
import { Performer } from './Performer.js';
import { fights, getFight } from './fights.js';
import { settings } from '../config/settings.js';
import { look } from '../world/look.js';
import { MOVES } from '../abilities/moves.js';
import './scenes.css';

const gestures = { z: 'punch', x: 'push', v: 'lift', b: 'pull' };
const modes = ['explore', 'watch', 'duel'];
const names = { wind: 'Air', water: 'Water', earth: 'Earth', fire: 'Fire' };

export class SceneDirector {
  constructor(app) {
    this.app = app;
    this.panel = document.createElement('section');
    this.panel.className = 'scene-panel';
    this.panel.setAttribute('aria-label', 'Avatar scenes');
    this.panel.innerHTML = `
      <label class="scene-label" for="scene-picker">AVATAR / SCENES</label>
      <select id="scene-picker"></select>
      <div class="scene-modes" role="group" aria-label="Scene mode">
        <button data-play="explore">Explore</button><button data-play="watch">Watch</button><button data-play="duel">Duel</button>
      </div>
      <div class="scene-story" hidden>
        <p class="scene-cast"></p><strong class="scene-beat"></strong>
        <p class="scene-cue" aria-live="polite"></p><progress max="1" value="0" aria-label="Beat progress"></progress>
      </div>
      <div class="scene-training" hidden>
        <label><input type="checkbox" id="scene-training" checked> Training wheels</label>
        <label for="scene-precision">Precision <output id="scene-value">35</output></label>
        <input id="scene-precision" type="range" min="0" max="100" value="35">
        <div class="scene-forms" role="group" aria-label="Counter gestures"></div>
        <p class="scene-controls">Use buttons, Z / X / V / B, or tracked gestures. Elements: 1–4.</p>
      </div>`;
    document.body.append(this.panel);
    const find = (selector) => this.panel.querySelector(selector);
    this.picker = find('select');
    for (const fight of fights) this.picker.add(new Option(fight.name, fight.id));
    this.story = find('.scene-story');
    this.castLine = find('.scene-cast');
    this.beatLine = find('.scene-beat');
    this.cue = find('.scene-cue');
    this.progress = find('progress');
    this.training = find('.scene-training');
    this.assist = find('#scene-training');
    this.precision = find('#scene-precision');
    this.precision.oninput = () => { find('output').value = this.precision.value; };
    this.assist.onchange = () => this.refresh();
    this.picker.onchange = () => this.load(this.picker.value, this.mode);
    this.buttons = [...this.panel.querySelectorAll('[data-play]')];
    for (const button of this.buttons) button.onclick = () => this.load(this.picker.value, button.dataset.play);
    this.forms = new Map();
    for (const [key, gesture] of Object.entries(gestures)) {
      const button = document.createElement('button');
      button.textContent = `${gesture} · ${key.toUpperCase()}`;
      button.onclick = () => this.counter(app.abilities.selected, gesture);
      this.forms.set(gesture, button);
      find('.scene-forms').append(button);
    }
    this.onKey = (event) => {
      const gesture = gestures[event.key.toLowerCase()];
      if (!gesture || event.repeat || event.altKey || event.metaKey || event.ctrlKey || this.mode !== 'duel'
        || event.target.closest('input, select, textarea, [contenteditable]')) return;
      this.counter(app.abilities.selected, gesture);
    };
    window.addEventListener('keydown', this.onKey);
    this.look = new Vector3();
  }

  load(id, mode = 'explore', enterCasting = true) {
    const fight = getFight(id);
    if (!fight || !modes.includes(mode)) return false;
    const app = this.app;
    app.clearEffects();
    app.paused = false;
    if (enterCasting && app._mode !== 'casting') app.setMode('casting');
    this.arena?.dispose();
    this.mode = mode;
    this.fight = fight;
    this.arena = new Arena(fight.arena);
    app.scene.add(this.arena.root);
    app.ground.mesh.visible = false;
    app.character.root.visible = mode === 'explore';
    app.character.position.set(0, 0, 0);
    app.rig.focusWeight = 0;
    app.rig.headShift.set(0, 0, 0);
    app.rig.controls.target.set(0, 1.0, 0);
    app.camera.position.set(1.8, 4.1, 11.8);
    app.rig.controls.update();
    app.rig.distance = settings.camera.distance = 12;
    this.clock = mode === 'explore' ? null : new Duel(fight, mode, (role, move) => this.perform(role, move));
    if (this.clock) {
      this.hero = new Performer(this.arena, -3, fight.colors[0], true);
      this.rival = new Performer(this.arena, 3, fight.colors[1], false);
      this.bolt = Array.from({ length: 8 }, () => {
        const segment = this.arena.box(0, 0, 0, 1, .045, .045, 0x9bdcff, true);
        segment.visible = false;
        return segment;
      });
    }
    this.total = this.boltLife = 0;
    this.picker.value = id;
    this.story.hidden = !this.clock;
    this.training.hidden = mode !== 'duel';
    this.castLine.textContent = `${fight.hero}  /  ${fight.rival}`;
    this.picker.title = arenas[fight.arena].name;
    for (const button of this.buttons) button.setAttribute('aria-pressed', String(button.dataset.play === mode));
    this.panel.dataset.mode = mode;
    this.refresh();
    return true;
  }

  applyLighting(env) {
    const spec = this.arena.spec;
    env.scene.fog.color.setHex(spec.fog);
    env.scene.fog.near = look.fogNear;
    env.scene.fog.far = look.fogFar;
    env.sun.color.setHex(spec.light);
    env.sun.intensity = look.sun;
    env.hemi.intensity = look.hemi;
    env.hemi.color.setHex(spec.light);
    env.hemi.groundColor.setHex(spec.floor);
    env.ambient.intensity = look.ambient;
    env.rim.intensity = look.rim;
    env.rim.color.set(look.rimColor);
    env.scene.environmentIntensity = look.env;
    settings.environment.sunElevation = look.sunElevation;
    Object.assign(settings.post, look.post);
    for (const m of this.arena.materials.values()) {
      m.roughness = look.roughness;
      m.metalness = look.metalness;
      if (m.emissive.getHex()) m.emissiveIntensity = look.glow;
    }
  }

  perform(role, move) {
    const actor = this[role];
    const direction = new Vector3(actor.facing, 0, 0);
    const origin = actor.root.position.clone().add(new Vector3(actor.facing * .55, 1.08, 0));
    if (move.style === 'lightning') {
      let from = origin.clone();
      this.bolt.forEach((segment, i) => {
        const to = origin.clone().add(new Vector3(actor.facing * (i + 1) * .70, ((i * 11 % 7) - 3) * .115, ((i * 13 % 5) - 2) * .09));
        segment.position.copy(from).lerp(to, .5);
        segment.scale.x = from.distanceTo(to);
        segment.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), to.clone().sub(from).normalize());
        segment.visible = true;
        from = to;
      });
      this.boltLife = .32;
    }
    this.app.performSceneCast(move.element, move.gesture, origin, direction, { power: role === 'hero' ? 1.12 : 1, name: move.id });
  }

  counter(element, gesture) {
    return !this.app.paused && this.clock?.tryCast(element, gesture, Number(this.precision.value), this.assist.checked);
  }

  update(dt) {
    if (!this.arena) return;
    this.arena.update(dt);
    this.total += dt;
    const clock = this.clock;
    if (!clock) return;
    clock.tick(dt);
    const beat = clock.beat;
    this.rival.pose(beat?.attack.style, clock.time, WINDUP, !!beat);
    this.hero.pose(beat?.response.style, clock.time, clock.responseAt ?? 1.45, !!beat && (clock.answered || clock.mode === 'watch'));
    if (this.boltLife > 0) {
      this.boltLife -= dt;
      if (this.boltLife <= 0) this.bolt.forEach((segment) => { segment.visible = false; });
    }
    this.refresh();
  }

  frameCamera(camera) {
    if (!this.clock) return;
    const watch = this.mode === 'watch' && !this.app.motion.matches;
    const t = watch ? this.total : 0;
    const narrow = camera.aspect < 1;
    camera.position.set(1.9 + Math.sin(t * .24) * 4.3, 3.7 + Math.cos(t * .43) * .65, (narrow ? 20 : 11.8) + Math.cos(t * .38) * 1.5);
    this.look.set(0, narrow ? -.75 : 1.3, -1.5);
    camera.lookAt(this.look);
    camera.updateMatrixWorld();
  }

  refresh() {
    const clock = this.clock;
    if (!clock) return;
    const beat = clock.beat;
    const assisted = this.assist.checked;
    const { open, close } = responseWindow(Number(this.precision.value));
    const response = beat?.response;
    const title = beat ? `${clock.index + 1} / ${clock.fight.beats.length}  ·  ${beat.title}` : 'Sequence complete';
    let cue = '';
    if (clock.mode === 'duel') {
      const phase = clock.answered ? `${clock.score} pts` : clock.time < open ? 'Get ready' : clock.time > close ? 'Missed window' : 'Counter now';
      cue = !beat ? `${clock.score} / ${clock.fight.beats.length * 100} pts · Duel to rematch`
        : `${clock.result || phase}${assisted && !clock.answered ? ` · ${names[response.element]} ${response.gesture} (${MOVES[response.element][response.gesture].name})` : ''}`;
    } else {
      cue = beat ? `${clock.fight.rival} vs. ${clock.fight.hero}` : 'Watch to replay';
    }
    if (this.beatLine.textContent !== title) this.beatLine.textContent = title;
    if (this.cue.textContent !== cue) this.cue.textContent = cue;
    this.progress.value = beat ? clock.time / beat.seconds : 1;
    for (const [gesture, button] of this.forms) {
      button.disabled = !beat || clock.answered;
      button.classList.toggle('suggested', assisted && response?.gesture === gesture);
    }
  }

  dispose() {
    this.arena?.dispose();
    this.panel.remove();
    window.removeEventListener('keydown', this.onKey);
  }
}
