import { Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import { DEFAULT_SETTINGS, ELEMENTS, MODES, settings } from '../config/settings.js';
import { s22Feed } from '../force/sources/CameraFeed.js';
import { gestures } from './commands.js';
import { TUNABLES } from './tunables.js';

const cameras = typeof __BODY_CAMERAS__ === 'undefined' ? ['s22'] : __BODY_CAMERAS__;
const at = (root, path) => path.slice(0, -1).reduce((node, key) => node[key], root);
const tuned = (key, root = settings) => at(root, TUNABLES[key].path)[TUNABLES[key].path.at(-1)];
const tuning = () => Object.fromEntries(Object.entries(TUNABLES).map(([key, { min, max, about }]) =>
  [key, { value: tuned(key), default: tuned(key, DEFAULT_SETTINGS), min, max, about }]));

const moves = new Map(ELEMENTS.flatMap((element) =>
  gestures.map((gesture) => [`${element}-${gesture}`, { element, gesture }])));
const cameraPresets = { close: 5, default: settings.camera.distance, wide: 19 };
const targetPositions = { left: [-2, 1.25, -3], center: [0, 1.25, -4], right: [2, 1.25, -3] };

export class GameCommands {
  constructor(app, immersive) {
    this.app = app;
    this.immersive = immersive;
    this.caption = document.getElementById('game-caption');
    this.targets = new Map();
  }

  scanState() {
    const { scan, profile } = this.app;
    return { active: scan.active, step: scan.state?.step ?? null, cue: scan.state?.cue ?? null,
      profile: profile && { at: profile.at, facing: profile.facing, swap: profile.swap, torso: profile.torso,
        shoulderWidth: profile.shoulderWidth, segments: profile.segments, floor: profile.floor, center: profile.center } };
  }

  tutorialState() {
    const t = this.app.tutorial;
    if (!t.lesson) return null;
    return {
      active: t.visible, element: t.element, lesson: t.lesson.id,
      lessons: [...t.n.move.options].map((option) => option.value),
      step: t.rep.step + 1, steps: t.lesson.steps.length, phase: t.rep.phase,
      precision: t.precision, assist: t.assist, input: t.input,
      ghost: { tempo: t.tempo, loop: t.n.loop.checked, source: t.n['ghost-source'].value, recording: Boolean(t.recording) }
    };
  }

  tutorial({ action, element, lesson, step, precision, assist }) {
    const app = this.app;
    const t = app.tutorial;
    if (action === 'show' || action === 'hide') app.toggleTutorial(action === 'show');
    else if (action === 'next') t.n.next.click();
    else if (action === 'reset') t.reset();
    else if (action === 'select') {
      if (!element && !lesson) return { error: 'lesson_required' };
      const before = { element: t.element, lesson: t.lesson.id };
      if (element) t.selectElement(element);
      if (lesson) {
        const ids = [...t.n.move.options].map((option) => option.value);
        if (!ids.includes(lesson)) {
          t.selectElement(before.element, before.lesson);
          return { error: 'unknown_lesson', lessons: ids };
        }
        t.select(lesson);
      }
    } else if (action === 'step') {
      if (!step) return { error: 'step_required' };
      if (step > t.lesson.steps.length) return { error: 'step_out_of_range', steps: t.lesson.steps.length };
      t.reset();
      t.rep = { ...t.rep, step: step - 1 };
      t.updateHUD(performance.now());
    } else if (action === 'set') {
      if (precision === undefined && assist === undefined) return { error: 'setting_required' };
      if (precision !== undefined) t.n.precision.value = String(precision);
      if (assist !== undefined) t.n.assist.checked = assist;
      t.syncRules();
      t.reset();
    }
    return { tutorial: this.tutorialState() };
  }

  async run(command) {
    const app = this.app;
    const force = app.force;
    switch (command.command) {
      case 'get_state': {
        const { eeg, heart, camera, imu, phone } = force.readout;
        return {
          mode: settings.mode === 'casting' ? 'cast' : settings.mode,
          element: app.abilities.selected,
          form: app.formState(),
          scene: app.sceneId,
          scenes: [...app.sceneLoaders.keys()],
          modes: MODES.map((mode) => mode === 'casting' ? 'cast' : mode),
          moves: [...moves.keys()],
          activeMoves: app.abilities.active.map(({ element, move }) => ({ element, move })),
          sensors: { eeg, heart, camera, imu, phone },
          targets: [...this.targets.keys()],
          difficulty: force.difficulty,
          trainingWheels: force.trainingWheels,
          immersive: this.immersive.active,
          immersiveEnabled: this.immersive.enabled,
          tuning: tuning(),
          camera: { source: s22Feed.source, available: cameras, fusion: {
            calibrated: !!app.profile?.s25, rms: app.profile?.s25?.rms ?? null,
            weight: app.fusion.weight, s25: app.sidePose.session ? app.sidePose.status : 'idle'
          } },
          tutorial: this.tutorialState(),
          scan: this.scanState()
        };
      }
      case 'tune': {
        const { path } = TUNABLES[command.key];
        const before = tuned(command.key);
        at(settings, path)[path.at(-1)] = command.value;
        app.editor.refresh();
        return { key: command.key, before, value: tuned(command.key) };
      }
      case 'tutorial':
        return this.tutorial(command);
      case 'scan':
        if (command.action === 'start') app.scan.start();
        else app.scan.stop();
        return { scan: this.scanState() };
      case 'set_camera':
        if (!cameras.includes(command.source)) return { error: 'camera_unavailable', available: cameras };
        s22Feed.setSource(command.source);
        return { camera: s22Feed.source };
      case 'reset': {
        const scope = command.scope ?? 'effects';
        if (scope !== 'tuning') {
          app.clearEffects();
          for (const target of [...this.targets.keys()]) await this.run({ command: 'despawn', target });
        }
        if (scope !== 'effects') {
          for (const key of Object.keys(TUNABLES)) {
            const { path } = TUNABLES[key];
            at(settings, path)[path.at(-1)] = tuned(key, DEFAULT_SETTINGS);
          }
          app.editor.refresh();
        }
        return { reset: scope, targets: [...this.targets.keys()] };
      }
      case 'set_element':
        // Debug override only: the element normally comes from his form. 'auto' hands it back.
        app.selectElement(command.element);
        return { element: app.abilities.selected, override: app.elementOverride };
      case 'cast': {
        const move = command.move ? moves.get(command.move) : { gesture: command.gesture };
        if (!move) return { error: 'unknown_move' };
        if (app.paused) return { error: 'game_paused' };
        // A named move casts its own element once; it doesn't change what his form is bending.
        const ability = app.castGesture(move.gesture, command.aim ?? { x: 0, y: 0 }, {}, move.element ?? app.abilities.selected);
        if (!ability) return { error: 'cast_unavailable' };
        if (ability === true) return { move: move.gesture, element: app.abilities.selected };
        return { move: ability.move, element: ability.element };
      }
      case 'set_mode': {
        const mode = command.mode === 'cast' ? 'casting' : command.mode;
        if (!MODES.includes(mode)) return { error: 'mode_unavailable' };
        app.setMode(mode);
        return { mode: command.mode };
      }
      case 'load_scene':
        if (!await app.loadScene(command.id)) return { error: 'unknown_scene' };
        return { scene: app.sceneId };
      case 'spawn':
      case 'despawn': {
        const target = command.target;
        if (!Object.hasOwn(targetPositions, target)) return { error: 'unknown_target' };
        const existing = this.targets.get(target);
        if (command.command === 'spawn' && !existing) {
          const mesh = new Mesh(new SphereGeometry(0.38, 20, 12), new MeshStandardMaterial({
            color: '#ff9147', emissive: '#6f2710'
          }));
          mesh.position.set(...targetPositions[target]);
          app.scene.add(mesh);
          this.targets.set(target, mesh);
        } else if (command.command === 'despawn' && existing) {
          existing.removeFromParent();
          existing.geometry.dispose();
          existing.material.dispose();
          this.targets.delete(target);
        }
        return { target, spawned: this.targets.has(target) };
      }
      case 'camera':
        settings.camera.distance = cameraPresets[command.preset];
        app.editor.refresh();
        return { preset: command.preset, distance: settings.camera.distance };
      case 'immersive':
        return this.immersive.set(command.on, { remote: true });
      case 'set_difficulty':
        force.difficulty = command.level;
        force.holdTime = 0;
        return { difficulty: force.difficulty, trial: force.trial };
      case 'training_wheels':
        force.trainingWheels = command.on;
        force.holdTime = 0;
        return { trainingWheels: force.trainingWheels, trial: force.trial };
      case 'say':
      case 'toast':
        clearTimeout(this.captionTimer);
        this.caption.textContent = command.text;
        this.caption.hidden = false;
        this.captionTimer = setTimeout(() => { this.caption.hidden = true; }, 3000);
        return { displayed: true };
      case 'screenshot': {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 960 / app.canvas.width, 540 / app.canvas.height);
        canvas.width = Math.max(1, Math.round(app.canvas.width * scale));
        canvas.height = Math.max(1, Math.round(app.canvas.height * scale));
        app.post.render();
        canvas.getContext('2d').drawImage(app.canvas, 0, 0, canvas.width, canvas.height);
        return { image: canvas.toDataURL('image/jpeg', 0.85), width: canvas.width, height: canvas.height };
      }
    }
  }
}
