import { Vector3, MathUtils } from 'three';

import { Renderer } from './Renderer.js';
import { Time } from './Time.js';
import { CameraRig } from './CameraRig.js';
import { frame } from './FrameUniforms.js';

import { Environment } from '../world/Environment.js';
import { Ground } from '../world/Ground.js';
import { DustMotes } from '../world/DustMotes.js';
import { ContactShadows } from '../world/ContactShadows.js';

import { AssetLoader } from '../loaders/AssetLoader.js';
import { CharacterController } from '../animation/CharacterController.js';
import { WalkController } from '../animation/WalkController.js';

import { InputManager } from '../input/InputManager.js';
import { PathDrawer } from '../input/PathDrawer.js';
import { SceneDirector } from '../scenes/SceneDirector.js';

import { ParticleEngine } from '../particles/ParticleEngine.js';
import { LightPool } from '../effects/LightPool.js';
import { DecalSystem } from '../effects/GroundDecals.js';
import { BurstSystem } from '../effects/BurstSphere.js';
import { CameraShake } from '../effects/CameraShake.js';
import { HandWisps } from '../effects/HandWisps.js';

import { castIntent, castPath } from '../abilities/moves.js';
import { fights } from '../scenes/fights.js';
import { BurstMode } from '../effects/BurstSphere.js';
import { DecalType } from '../effects/GroundDecals.js';
import { getColor } from '../utils/color.js';
import { AbilityManager } from '../abilities/AbilityManager.js';
import { ForceTrainer } from '../force/ForceTrainer.js';
import { ForceHUD } from '../force/ForceHUD.js';
import { SpellClass } from '../hp/SpellClass.js';
import { PostProcessing } from '../postprocessing/PostProcessing.js';

import { HUD, LoadingScreen } from '../ui/HUD.js';
import { Editor } from '../ui/Editor.js';
import { PoseSource } from '../pose/PoseSource.js';
import { TwoCameraFusion } from '../pose/fusion.js';
import { s22Feed, s25Feed } from '../force/sources/CameraFeed.js';
import { mountCameraViewport } from '../ui/CameraViewport.js';
import { PoseHUD } from '../pose/PoseHUD.js';
import { PoseGestures } from '../pose/PoseGestures.js';
import { Tutorial } from '../tutorial/Tutorial.js';
import { SpiritAang } from '../tutorial/spirit.js';
import { BodyScanView } from '../calibration/BodyScanView.js';
import { loadProfile, saveProfile } from '../calibration/bodyScan.js';

import { settings, ELEMENTS, MODES, MODE_META } from '../config/settings.js';
import { createFormClassifier } from '../forms/classifier.js';
import { FormHUD } from '../forms/FormHUD.js';

const HDR_URL = './hdri/spruit_sunrise.hdr';

/**
 * Application root: owns every subsystem and the frame loop.
 *
 * The wiring is deliberately one-directional — App builds the systems, hands
 * each ability a context object of the shared services, and then does nothing
 * but order the per-frame updates. No subsystem reaches back into App.
 */
export class App {
  constructor(canvas, audio) {
    this.canvas = canvas;
    this.audio = audio;
    this.time = new Time();
    this.elapsed = 0;
    this.paused = false;
    this.hitStopUntil = 0;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this._raf = 0;

    /* ---- core ---- */
    this.renderer = new Renderer(canvas);
    this.rig = new CameraRig(canvas);
    this.camera = this.rig.camera;

    this.environment = new Environment(this.renderer, this.camera);
    this.scene = this.environment.scene;
    this.sceneLoaders = new Map(fights.map(({ id }) => [id, () => this.load_scene(id)]));

    /* ---- world ---- */
    this.ground = new Ground(this.environment);
    this.dust = new DustMotes();
    this.contactShadows = new ContactShadows(this.renderer, { size: 2.6, height: 2.4, blur: 2.0 });

    this.scene.add(this.ground.mesh, this.dust.points, this.contactShadows.group);
    this.dust.setPixelRatio(this.renderer.gl.getPixelRatio());

    /* ---- shared VFX services ---- */
    this.particles = new ParticleEngine(this.scene);
    this.lights = new LightPool(this.scene);
    this.decals = new DecalSystem(this.scene);
    this.bursts = new BurstSystem(this.scene);
    this.shake = new CameraShake(this.rig);
    this.handWisps = new HandWisps(this.scene);
    this._wispAnchor = (hand, out) => this.handAnchor(hand, out);

    this.abilities = new AbilityManager({
      scene: this.scene,

      camera: this.camera,
      environment: this.environment,
      particles: this.particles,
      lights: this.lights,
      decals: this.decals,
      bursts: this.bursts,
      shake: this.shake,
      onPhase: (ability) => this.castPhase(ability)
    });

    /* ---- character ---- */
    this.character = new CharacterController(this.environment);
    this.scene.add(this.character.root);

    // Walk mode: the same drawn path, ridden instead of cast.
    this.walk = new WalkController(this.character, {
      scene: this.scene,
      particles: this.particles,
      lights: this.lights,
      decals: this.decals,
      bursts: this.bursts,
      shake: this.shake
    });

    /* ---- input ---- */
    this.input = new InputManager(canvas);
    this.pathDrawer = new PathDrawer(this.camera);
    this.scene.add(this.pathDrawer.object3D);

    /* ---- post ---- */
    this.post = new PostProcessing(this.renderer, this.scene, this.camera);

    /* ---- UI ---- */
    this.loading = new LoadingScreen();
    this.hud = new HUD(document.getElementById('hud'));
    this.editor = new Editor({
      onClear: () => this.clearEffects(),
      onToast: (message) => this.hud.showToast(message)
    });

    // Force mode: focus (EEG), calm (heart rate) and aim (camera) lift stones.
    this.force = new ForceTrainer({
      scene: this.scene,
      camera: this.camera,
      environment: this.environment,
      particles: this.particles,
      lights: this.lights,
      decals: this.decals,
      bursts: this.bursts,
      shake: this.shake,
      input: this.input,
      character: this.character,
      cast: (gesture, aim, motion) => this.castGesture(gesture, aim, motion),
      onLand: (power) => this.audio.play('earth', 'impact', power),
      toast: (message) => this.hud.showToast(message)
    });
    this.pose = new PoseSource();
    // The S25 is a second view: its own tracker, fused into the S22's samples once the body scan calibrated it.
    this.sidePose = new PoseSource(s25Feed, 'S25');
    this.fusion = new TwoCameraFusion();
    // Body scan: his profile locks left/right in PoseSource and gives the rig his proportions as targets.
    this.profile = loadProfile(localStorage);
    this.scan = new BodyScanView(document.body, {
      onStart: () => { this.pose.swap = false; },
      onStop: () => this.applyProfile(this.profile),
      onSave: (profile) => { saveProfile(localStorage, profile); this.applyProfile(profile); }
    });
    document.getElementById('scan-toggle').addEventListener('click', () => this.scan.start());
    this.forceHud = new ForceHUD(document.getElementById('hud'), this.force, this.pose);
    // One S25 view (Kevin 12-01): it lives on the desktop panel (JarvisCam loads camera-panel.html, this
    // same card). The in-app S25 card stays available behind ?s25card for debugging; tracking and fusion are unaffected.
    if (typeof __BODY_CAMERAS__ !== 'undefined' && __BODY_CAMERAS__.includes('s25') && new URLSearchParams(location.search).has('s25card')) {
      mountCameraViewport(null, this.sidePose, { feed: s25Feed, name: 'S25' });
    }
    this.poseHud = new PoseHUD(document.getElementById('hud'));
    this.poseGestures = new PoseGestures();
    // The tutorial is an overlay on the live game (any mode), not a mode or screen of its own.
    this.tutorialToggle = document.getElementById('tutorial-toggle');
    this.tutorial = new Tutorial(document.body, {
      force: this.force, character: this.character, reduced: this.motion,
      profile: () => this.profile,
      toggle: (on) => this.toggleTutorial(on),
      celebrate: (element, power) => {
        const key = element === 'air' || element === 'energy' ? 'wind' : element;
        const color = getColor(settings[key].lightColor);
        this.bursts.spawn(BurstMode.AIR, this.character.position.clone().add(new Vector3(0, 1, 0)), {
          radius: .18, endRadius: .45 + power * .7, life: .6, opacity: .4 + power * .35, colorA: color, colorB: color, colorC: color
        });
        this.audio.play(key, 'impact', .3 + power * .55);
      }
    });
    this.scenes = new SceneDirector(this);
    this.sceneLoaders = new Map(fights.map(({ id }) => [id, () => this.load_scene(id)]));
    this.spells = new SpellClass(this.hud.root, {
      scene: this.scene, camera: this.camera, character: this.character, body: this.force.body
    });

    this._bindEvents();
    this.tutorialToggle.addEventListener('click', () => this.toggleTutorial());
    this._mode = null;
    this._lastWorkshopRender = -Infinity;
    this.setMode(settings.mode);
    // He is the Avatar: no picker. The form he performs picks the element (src/forms/classifier.js).
    // A hidden debug override pins one: ?element=fire, or game-control set_element (auto clears it).
    this.forms = createFormClassifier();
    this.formHud = new FormHUD();
    this.formHud.setMode(this._mode);
    this.elementOverride = null;
    this.form = this.forms.update(null);
    this.abilities.select(this.form.element);
    this.selectElement(new URLSearchParams(location.search).get('element'));

    this._focusPoint = new Vector3();
  }

  /* ------------------------------------------------------------------ */

  _bindEvents() {
    this.renderer.onResize((width, height, pixelRatio) => {
      this.rig.resize(width, height);
      this.post.setSize(width, height, pixelRatio);
      this.dust.setPixelRatio(pixelRatio);
    });

    // Force mode has no strokes: the pointer only aims.
    this.input.on('draw:start', (pointer) => (settings.mode === 'casting' || settings.mode === 'walk') && !this.scenes.clock && this.pathDrawer.begin(pointer));
    this.input.on('draw:move', (pointer) => this.pathDrawer.move(pointer));
    this.input.on('draw:end', () => this.pathDrawer.end());

    this.input.on('action', (action) => this._handleAction(action));

    // One gesture, two meanings — the mode decides what a finished stroke does.
    this.pathDrawer.on('cast', (curve) => {
      if (settings.mode === 'walk') {
        if (!this.walk.begin(curve)) this.hud.showToast('Path too short to ride');
      } else if (settings.mode === 'casting' && !this.paused) {
        const element = this.abilities.selected;
        this.abilities.cast(curve, element, castIntent(element, 'stroke', { pan: this.input.pointer.x }));
      }
    });

    this.hud.onSound = async () => {
      this.hud.setSound(await this.audio.toggle());
    };
    this.hud.onMode = (mode) => this.setMode(mode);
  }

  _handleAction(action) {
    switch (action) {
      case 'toggleHelp':
        this.hud.toggleHelp();
        break;
      case 'toggleEditor':
        this.editor.toggle();
        break;
      case 'clear':
        this.clearEffects();
        this.hud.showToast('Effects cleared');
        break;
      case 'togglePause':
        this.paused = !this.paused;
        this.hud.showToast(this.paused ? 'Paused' : 'Resumed');
        break;
      case 'togglePose': {
        const pose = this.character.togglePose();
        this.editor.refresh();
        this.hud.showToast(pose === 'sitting' ? 'Meditation pose' : 'Standing idle');
        break;
      }
      case 'recalibrate':
        if (settings.mode === 'force') this.force.recalibrate();
        break;
      case 'toggleHandsOnly':
        if (settings.mode === 'force') {
          this.force.toggleHandsOnly();
          this.editor.refresh();
        }
        break;
      case 'toggleMode':
        this.setMode(MODES[(MODES.indexOf(settings.mode) + 1) % MODES.length]);
        break;
      default:
        break;
    }
  }

  toggleTutorial(on = !this.tutorial.visible) {
    this.tutorial.setActive(on);
    this.tutorialToggle.setAttribute('aria-pressed', String(on));
  }

  /** Use a body scan profile (or none): the side lock for PoseSource, proportion targets for the rig. */
  applyProfile(profile) {
    this.profile = profile;
    this.pose.swap = profile?.swap ?? false;
    if (this.character.trackedPose) this.character.trackedPose.profile = profile;
  }

  /** Debug override: pin an element (air = wind), or null / 'auto' to go back to form detection. */
  selectElement(element) {
    const pinned = element === 'air' ? 'wind' : element;
    this.elementOverride = ELEMENTS.includes(pinned) ? pinned : null;
    this.applyForm(this.form);
  }

  /** The detected (or pinned) element drives moves, effects and the HUD. */
  applyForm(form) {
    this.form = form;
    const element = this.elementOverride ?? form.element;
    const changed = element !== this.abilities.selected;
    this.abilities.select(element);
    this.formHud.set({ ...form, element, override: !!this.elementOverride });
    // A soft burst in the new element's colour marks the change on his body, not just the HUD.
    if (changed && this.character?.position && this.bursts) {
      const color = getColor(settings[element].lightColor);
      this.bursts.spawn(BurstMode.AIR, this.character.position.clone().add(new Vector3(0, 1, 0)), {
        radius: .2, endRadius: .9, life: .5, opacity: .35, colorA: color, colorB: color, colorC: color
      });
    }
  }

  formState() {
    const { element, confidence, scores, previous, mix, model } = this.form;
    return { detected: element, element: this.abilities.selected, override: this.elementOverride, confidence, scores, previous, mix, model };
  }

  castGesture(gesture, aim, motion = {}, element = this.abilities.selected) {
    if (this.paused || this._mode === 'walk') return;
    if (this.scenes.clock) return this.scenes.counter(element, gesture);
    const origin = this.character.position.clone().add(new Vector3(0, 0.95, 0));
    const direction = new Vector3(aim.x, aim.y, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
    const anchor = motion.anchor ?? (motion.hand ? this.handAnchor(motion.hand) : origin);
    const intent = castIntent(element, gesture, { ...motion, anchor, pan: aim.x });
    if (!intent?.move) return;
    if (motion.form) {
      const { id, name, path } = motion.form;
      intent.formId = id;
      intent.move = { ...intent.move, name, path: path ?? intent.move.path };
    }
    return this.abilities.cast(castPath(intent.move, origin, direction), element, intent);
  }

  handAnchor(hand, out = new Vector3()) {
    const yaw = this.camera.rotation.y;
    const lateral = hand.x * 0.9;
    return out.set(lateral * Math.cos(yaw) + 0.25 * Math.sin(yaw), 0.95 + hand.y * 0.65,
      0.25 * Math.cos(yaw) - lateral * Math.sin(yaw)).add(this.character.position);
  }

  castPhase({ element, phase, intent, position, tangent, power, config }) {
    this.hud.showCast(intent.name, phase);
    this.audio.play(element, phase, power, intent.pan, intent.focus, intent.gesture);
    if (phase === 'impact') this.scenes.arena?.cast(element, position);
    if (phase === 'charge') {
      const color = getColor(config.lightColor);
      this.bursts.spawn(BurstMode.AIR, position, {
        radius: 0.18, endRadius: 0.38, life: 0.24, opacity: 0.65, colorA: color, colorB: color, colorC: color
      });
    }
    if (phase === 'impact' && !this.motion.matches) {
      const hold = { fire: 60, water: 40, earth: 80, wind: 32 }[element];
      if (power >= 0.7) this.hitStopUntil = Math.max(this.hitStopUntil, performance.now() + hold * power);
      this.shake.impulse(tangent, power);
    }
  }

  /**
   * Switch between casting and walking.
   *
   * `settings.mode` is the source of truth — the editor writes it directly and
   * the frame loop notices — so this is also the sync point for presets and
   * "reset to defaults".
   */
  setMode(mode) {
    const next = MODES.includes(mode) ? mode : MODES[0];
    const changed = this._mode !== next;
    this._mode = next;
    settings.mode = next;
    if (next !== 'casting' && this.scenes.clock) this.scenes.load(this.scenes.fight.id, 'explore', false);

    if (next !== 'walk') this.walk.cancel();
    this.force.setActive(next === 'force');
    this.forceHud.show(next !== 'walk' && next !== 'hp', next === 'force');
    this.spells.setActive(next === 'hp');
    this.hud.root.classList.toggle('is-spell-mode', next === 'hp');
    this.hud.setMode(next);
    this.formHud?.setMode(next);
    if (changed) this.hud.showToast(`${MODE_META[next].hint} — ${MODE_META[next].blurb}`);
    this.editor.refresh();
  }

  get sceneId() {
    return this.scenes.fight?.id ?? null;
  }

  loadScene(id) {
    return this.sceneLoaders.get(id)?.() ?? false;
  }

  clearEffects() {
    this.walk.cancel();
    this.force.reset();
    this.abilities.clear();
    this.particles.reset();
    this.decals.clear();
    this.bursts.clear();
    this.lights.reset();
    this.shake.reset();
    this.hitStopUntil = 0;
    this.pathDrawer.trail.hide();
  }

  /* ------------------------------------------------------------------ */

  get sceneId() {
    return this.scenes.fight?.id ?? null;
  }

  loadScene(id) {
    return this.sceneLoaders.get(id)?.() ?? false;
  }

  load_scene(id, mode = 'explore') {
    return this.scenes.load(id, mode);
  }

  performSceneCast(element, gesture, origin, direction, { power, name }) {
    const intent = castIntent(element, gesture, { anchor: origin, pan: origin.x / 5 });
    intent.power = power;
    intent.name = name.replaceAll('-', ' ');
    this.abilities.cast(castPath(intent.move, origin, direction), element, intent);
  }

  /** Load assets, warm the shader cache, then start the loop. */
  async load() {
    const assets = new AssetLoader();

    this.loading.setProgress(0.05, 'Loading environment…');
    const hdr = await assets.loadHDR(HDR_URL);
    await this.environment.loadEnvironment(hdr);
    frame.uEnvMap.value = this.environment.equirect;

    this.loading.setProgress(0.5, 'Loading character…');
    await this.character.load(assets);
    this.applyProfile(this.profile);
    this.scenes.load('final-agni-kai', 'explore', false);

    this.loading.setProgress(0.85, 'Compiling shaders…');
    const origin = new Vector3();
    for (const mode of Object.values(BurstMode)) this.bursts.spawn(mode, origin);
    for (const type of Object.values(DecalType)) this.decals.spawn(type, origin);
    const mask = this.camera.layers.mask;
    this.camera.layers.enableAll();
    try {
      await this.renderer.gl.compileAsync(this.scene, this.camera);
      this.post.sync(0);
      this.camera.layers.mask = mask;
      this.post.render();
    } finally {
      this.camera.layers.mask = mask;
      this.decals.clear();
      this.bursts.clear();
    }

    this.loading.setProgress(1, 'Ready');
    this.loading.hide();

    this.start();
    // First run: scan before play. Re-run any time from the Body scan button or the scan command.
    if (!this.profile) this.scan.start();
  }

  start() {
    this.time.reset();
    const loop = () => {
      this._raf = requestAnimationFrame(loop);
      this.frame();
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this._raf);
  }

  /* ------------------------------------------------------------------ */

  frame() {
    const gl = this.renderer.gl;
    gl.info.reset();

    const raw = this.time.tick();
    this.shake.reducedMotion = this.motion.matches;
    const hold = !this.motion.matches && performance.now() < this.hitStopUntil;
    const dt = this.paused ? 0 : raw * settings.global.timeScale * (hold ? 0.04 : 1);
    this.elapsed += dt;

    /* ---- shared uniforms ---- */
    frame.uTime.value = this.elapsed;
    frame.uDelta.value = dt;
    frame.uShaderIntensity.value = settings.global.shaderIntensity;
    frame.uGlobalGlow.value = settings.global.glow;
    frame.uCameraNear.value = this.camera.near;
    frame.uCameraFar.value = this.camera.far;

    /* ---- simulation ---- */
    this.renderer.syncSettings();
    // The editor and the preset system write `settings.mode` directly.
    if (settings.mode !== this._mode) this.setMode(settings.mode);

    this.environment.setFocus(this.character.position.x, this.character.position.z);
    this.environment.update();
    this.scenes.applyLighting(this.environment);
    this.scenes.update(dt);
    // Walk mode places the character; the controller then animates him there.
    this.walk.update(dt);
    const { hand, replay, demo } = this.force.body;
    // Full-body tracking runs in cast mode, in the tutorial overlay (any mode) and during the body scan.
    const casting = this._mode === 'casting';
    const poseEnabled = (casting || this.tutorial.tracking || this.scan.active) && !hand.session && !replay && !demo;
    const now = performance.now();
    const primary = this.pose.read(now, poseEnabled);
    // The S25 tracks while it is the second phone and the scan needs it or has calibrated it.
    const sideEnabled = poseEnabled && s22Feed.source !== 's25' && (this.scan.active || !!this.profile?.s25);
    const side = this.sidePose.read(now, sideEnabled);
    this.scan.update(primary && side ? { ...primary, secondary: side } : primary, now);
    // Fused samples are still suggestions: the rig clamps and blends them like any S22 sample.
    const sample = this.fusion.update(primary, side, this.profile?.s25, now);
    const controlling = !this.paused && !this.character.isSitting ? sample : null;
    this.character.update(dt, controlling, raw);
    if (casting) this.applyForm(this.forms.update(controlling));
    const bending = casting ? this.poseGestures.update(controlling) : null;
    if (bending) {
      // The gesture says punch/push/pull/lift; his form says which element. A catalog cue
      // (octopus, shield, flame ring) keeps its own shape only when it is that element's form.
      const { gesture, aim, side, speed } = bending;
      const element = this.abilities.selected;
      const cue = bending.element === element ? bending : undefined;
      const anchor = element === 'earth' || cue?.path ? undefined : this.character.trackedPose?.hand(side);
      this.castGesture(gesture, aim, { speed, anchor, form: cue }, element);
      this.character.perform(bending.id, side);
    }
    this.poseHud.update(poseEnabled && casting, sample, this.pose.status);

    this.ground.update(this.elapsed);
    this.dust.update(this.elapsed, this.character.position);

    this.pathDrawer.update(raw); // the preview keeps animating while paused
    this.abilities.update(dt);
    this.force.update(dt, this.elapsed, this._mode !== 'walk');
    this.tutorial.update(performance.now(), controlling, this.pose.status);
    // The spirit Aang beside him performs the tutorial's form (created once his Aang has loaded).
    if (!this.spirit && this.character.trackedPose) this.scene.add((this.spirit = new SpiritAang(this.character)).root);
    this.spirit?.update(raw, this.tutorial.guide(performance.now()));
    const cues = this.paused || this._mode === 'walk' || this.scenes.clock ? [] : this.force.body.handCues;
    this.handWisps.update(cues, this._wispAnchor, settings[this.abilities.selected].lightColor, raw, this.motion.matches);
    this.spells.update(dt, this.elapsed);
    this.particles.flush();
    this.decals.update(dt);
    this.bursts.update(dt);
    this.lights.update(dt);

    /* ---- camera ---- */
    const focus = this.abilities.focus;
    if (focus) this.rig.lookAt(focus.position, MathUtils.clamp(1 - focus.u * 0.4, 0, 1));
    this.rig.setAnchor(this.character.position.x, 0, this.character.position.z);
    this.shake.update(raw);
    this.rig.update(raw, this.force.active ? this.force.body.head : null);
    this.scenes.frameCamera(this.camera);

    if (this._mode === 'hp') {
      // Leave compositor time for the workshop HUD without slowing input or simulation.
      const now = performance.now();
      if (now - this._lastWorkshopRender >= 31) {
        this._lastWorkshopRender = now;
        gl.shadowMap.needsUpdate = true;
        gl.render(this.scene, this.camera);
      }
    } else {
      this.contactShadows.setPosition(this.character.position.x, this.character.position.z);
      this.contactShadows.render(this.scene);
      gl.shadowMap.needsUpdate = true;
      this.post.sync(this.elapsed);
      this.post.render();
    }

    this.forceHud.update();
    this.hud.update(raw, () => ({
      particles: this.particles.countLive(this.elapsed),
      calls: gl.info.render.calls,
      abilities: this.abilities.active.length
    }));
  }

  /* ------------------------------------------------------------------ */

  dispose() {
    this.stop();
    this.pose.stop();
    this.sidePose.stop();
    this.scenes.dispose();
    this.input.dispose();
    this.audio.dispose();
    this.handWisps.dispose();
    this.pathDrawer.dispose();
    this.abilities.dispose();
    this.particles.dispose();
    this.decals.dispose();
    this.bursts.dispose();
    this.lights.dispose();
    this.walk.dispose();
    this.tutorial.dispose();
    this.formHud.dispose();
    this.spirit?.dispose();
    this.force.dispose();
    this.spells.dispose();
    this.character.dispose();
    this.ground.dispose();
    this.dust.dispose();
    this.contactShadows.dispose();
    this.post.dispose();
    this.environment.dispose();
    this.editor.dispose();
    this.rig.dispose();
    this.renderer.dispose();
  }
}
