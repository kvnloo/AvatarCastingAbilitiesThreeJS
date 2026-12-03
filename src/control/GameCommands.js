import { Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import { ELEMENTS, MODES, settings } from '../config/settings.js';
import { gestures } from './commands.js';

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

  async run(command) {
    const app = this.app;
    const force = app.force;
    switch (command.command) {
      case 'get_state': {
        const { eeg, heart, camera, imu, phone } = force.readout;
        const { width, height } = app.canvas;
        return {
          mode: settings.mode === 'casting' ? 'cast' : settings.mode,
          element: app.abilities.selected,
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
          frameTiming: {
            ...app.frameTiming.snapshot(performance.now()),
            visibilityState: document.visibilityState,
            devicePixelRatio: window.devicePixelRatio,
            canvas: { width, height }
          }
        };
      }
      case 'set_element':
        app.selectElement(command.element === 'air' ? 'wind' : command.element);
        return { element: app.abilities.selected };
      case 'cast': {
        const move = command.move ? moves.get(command.move) : { gesture: command.gesture };
        if (!move) return { error: 'unknown_move' };
        if (app.paused) return { error: 'game_paused' };
        if (move.element) app.selectElement(move.element);
        const ability = app.castGesture(move.gesture, command.aim ?? { x: 0, y: 0 });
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
