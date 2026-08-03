import { Mesh, Vector3, TorusGeometry, MeshBasicMaterial, AdditiveBlending, Group, Color } from 'three';
import { createRockGeometry } from '../assets/ProceduralGeometry.js';
import { createRockMaterial } from '../materials/RockMaterial.js';
import { ParticleShape } from '../particles/ParticleSystem.js';
import { RateEmitter } from '../particles/ParticleEngine.js';
import { DecalType } from '../effects/GroundDecals.js';
import { BurstMode } from '../effects/BurstSphere.js';
import { LAYER } from '../core/Layers.js';
import { settings } from '../config/settings.js';
import { getColor } from '../utils/color.js';
import { FocusModel, FocusPhase } from './FocusModel.js';
import { SimSource } from './sources/SimSource.js';
import { NeuroSkillSource } from './sources/NeuroSkillSource.js';
import { HeartRateSource } from './sources/HeartRateSource.js';
import { BodySensors } from './BodySensors.js';

/**
 * Training stones. The avatar turns to face −Z in force mode, so the stones sit
 * in front of him and the default camera looks over his shoulder at them.
 */
const ROCKS = [
  { x: -2.6, z: -3.4, size: 0.5, seed: 3 },
  { x: 0.2, z: -4.6, size: 0.75, seed: 9 },
  { x: 2.8, z: -3.2, size: 0.4, seed: 17 }
];

const _ndc = new Vector3();
const _emit = {};
const _pos = new Vector3();

/**
 * Force mode: focus lifts the stone you point at.
 *
 *   EEG focus (Muse Bluetooth, NeuroSkill, or Space-bar sim) ────┐
 *   heart rate (WHOOP broadcast, or the Muse PPG) ── calm ───────┼─ FocusModel → lift
 *   Oura readiness ── strength ──────────────────────────────────┘
 *   camera palm / mouse ── which stone
 *
 * Owns no render loop of its own; App calls `update(dt, elapsed)` once a frame.
 */
export class ForceTrainer {
  /** @param {object} ctx { scene, camera, environment, particles, lights, decals, bursts, shake, input, character, toast } */
  constructor(ctx) {
    this.ctx = ctx;
    this.active = false;
    this.model = new FocusModel(settings.force);
    this.heart = new HeartRateSource();
    this.body = new BodySensors();
    this.simEeg = new SimSource(() => this.ctx.input.keys.has('Space'));
    this.readiness = null;
    this.eeg = null;
    this._eegKind = null;
    this._eegPreference = null;
    this._resumeEeg = 'muse';
    this._handLift = 0;
    this.level = 1;
    this.difficulty = 'normal';
    this.trainingWheels = false;
    this.holdTime = 0;
    this.target = 1;

    this.group = new Group();
    this.group.name = 'ForceTrainer';
    this.group.visible = false;
    ctx.scene.add(this.group);

    this.rocks = ROCKS.map((r) => {
      const material = createRockMaterial(ctx.environment, 0.4);
      const mesh = new Mesh(createRockGeometry(r.seed, 1), material);
      mesh.scale.setScalar(r.size);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return { ...r, mesh, material, rest: r.size * 0.55, y: r.size * 0.55, vy: 0, glow: 0, airborne: false };
    });
    for (const rock of this.rocks) rock.mesh.position.set(rock.x, rock.y, rock.z);

    // The trial ring: hold the stone inside it.
    this.ring = new Mesh(
      new TorusGeometry(1, 0.025, 8, 96),
      new MeshBasicMaterial({ color: new Color(settings.force.auraColor), transparent: true, blending: AdditiveBlending, depthWrite: false })
    );
    this.ring.rotation.x = Math.PI / 2;
    this.ring.layers.set(LAYER.VFX);
    this.group.add(this.ring);

    this.dust = ctx.particles.get('force.dust', {
      capacity: 1600,
      shape: ParticleShape.SMOKE,
      additive: false,
      curl: true,
      softFade: 1.1
    });
    this.dust.uniforms.uGravity.value.set(0, 0.4, 0);
    this.dust.uniforms.uDrag.value = 2.4;
    this.dust.uniforms.uEndSize.value = 2.0;
    this.dust.uniforms.uFadeIn.value = 0.15;
    this.dust.uniforms.uFadeOut.value = 0.4;
    // Grey stone dust, not the default fire ramp.
    this.dust.setGradient(new Color('#c9c3b8'), new Color('#9a948a'), new Color('#5d5852'), new Color('#2a2826'));
    this.dustEmitter = new RateEmitter();
  }

  /* ------------------------------------------------------------------ */

  setActive(active) {
    if (active === this.active) return;
    this.active = active;
    this.group.visible = active;
    if (active) {
      this._prevPose = settings.character.pose;
      this._prevFacing = this.ctx.character.facing;
      this.ctx.character.setPose('sitting');
      this.ctx.character.setFacing(Math.PI);
      if (!this.handsOnly) this.model.recalibrate();
    } else {
      this.ctx.character.setPose(this._prevPose ?? 'idle');
      this.ctx.character.setFacing(this._prevFacing ?? 0);
      this._releaseLight();
      this.eeg?.dispose();
      this.eeg = null;
      this._eegKind = null;
      this._eegPreference = null;

    }
  }

  recalibrate() {
    if (this.handsOnly) return;
    this.model.recalibrate();
    this.ctx.toast('Recalibrating — sit still and relax');
  }

  connectHeart() {
    return this.heart.connect();
  }

  get handsOnly() { return this._eegKind === 'none'; }

  toggleHandsOnly() {
    const cfg = settings.force;
    if (this.handsOnly) cfg.eegSource = this._resumeEeg;
    else {
      this._resumeEeg = cfg.eegSource === 'sim' || cfg.eegSource === 'neuroskill' ? cfg.eegSource : 'muse';
      cfg.eegSource = 'none';
    }
  }

  setReadiness(score) {
    this.readiness = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : null;
    if (!this.body.replay) this.body.bus.push('readiness', this.readiness, this.readiness === null ? 'sim' : 'live');
  }

  play(recording) {
    this.body.play(recording);
    this.eeg?.dispose();
    this.eeg = null;
    this._eegKind = null;
    this._eegPreference = null;
    this._replayHasEeg = this.body.replay.samples.some((sample) => sample.source === 'eeg');
    this.model = new FocusModel(settings.force);
    this.reset();
  }

  reset() {
    for (const rock of this.rocks) Object.assign(rock, { y: rock.rest, vy: 0, glow: 0, airborne: false });
    this.holdTime = 0;
  }

  /* ------------------------------------------------------------------ */

  _syncEegSource(preference) {
    if (preference === this._eegPreference) return;
    this.eeg?.dispose();
    // The daemon source checks /neuro/availability once and stays quiet when no daemon is configured.
    this.eeg = preference === 'neuroskill' || preference === 'auto' ? new NeuroSkillSource() : null;
    this.lastMuseEeg = null;
    this.body.bus.clear('eeg');
    this._eegPreference = preference;
    this._eegKind = null;
  }

  /**
   * Which stone you are pointing at. Measured against each stone's spot on the
   * floor, not its current height — a rising stone would otherwise slide away
   * from the cursor and hand the Force to its neighbour every few frames.
   * Switching also needs a clear margin (hysteresis).
   */
  _pickTarget(aim) {
    const dist = this.rocks.map((rock) => {
      _ndc.set(rock.x, rock.rest, rock.z).project(this.ctx.camera);
      return Math.hypot(_ndc.x - aim.x, _ndc.y - aim.y);
    });
    const best = dist.indexOf(Math.min(...dist));
    if (best !== this.target && dist[best] < 0.45 && dist[best] + 0.12 < dist[this.target]) {
      this.target = best;
    }
  }

  update(dt, elapsed, casting = this.active) {
    if (!casting) return;
    if (this.active) void this.body.ensureCamera();
    const cfg = settings.force;
    const now = performance.now();
    const t = now / 1000;

    const { bus, muse, replay } = this.body;
    const preference = cfg.eegSource;
    if (!replay) {
      this._syncEegSource(preference);
      this.eeg?.update(dt, (data, at) => bus.push('eeg', data, 'live', at));
      if ((preference === 'muse' || preference === 'auto') && muse.eeg !== this.lastMuseEeg) {
        this.lastMuseEeg = muse.eeg;
        if (!muse.eeg) bus.clear('eeg');
        else if (now - muse.eeg.at < 1000) bus.push('eeg', muse.eeg.data, 'live', muse.eeg.at);
      }
    }
    let kind = preference;
    if (preference !== 'none') {
      if (replay) kind = this._replayHasEeg ? 'replay' : 'none';
      else if (preference === 'auto') {
        // Live EEG only while its source still says so: a disconnected headset drops to hands-only at once.
        const live = bus.get('eeg', now)?.origin === 'live';
        kind = !live ? 'none'
          : this.eeg?.status === 'live' ? 'neuroskill'
            : muse.eeg && now - muse.eeg.at < 1000 ? 'muse' : 'none';
      }
    }
    if (kind !== this._eegKind) {
      this._eegKind = kind;
      this.holdTime = 0;
      if (!this.handsOnly) this.model = new FocusModel(cfg);
    }
    const handsOnly = this.handsOnly;
    if (!replay && !handsOnly) {
      this.simEeg.update(dt, (data) => {
        if (bus.get('eeg', now)?.mode !== 'live') bus.push('eeg', data, 'sim', now);
      });
      this.heart.update(dt, (bpm, at) => bus.push('heart', bpm, 'live', at));
      if (!bus.get('heart', now)) bus.push('heart', 65, 'sim', now);
      if (!bus.get('readiness', now)) bus.push('readiness', this.readiness, this.readiness === null ? 'sim' : 'live', now);
    }
    this.body.update(now, this.ctx.input.pointer, (sample) => {
      if (handsOnly) return;
      const seconds = sample.at / 1000;
      if (sample.source === 'eeg') {
        if (this._focusMode !== sample.origin) this.model.recalibrate();
        this._focusMode = sample.origin;
        this.model.pushEeg(sample.data, seconds);
      }
      if (sample.source === 'heart' && sample.origin !== 'sim') this.model.pushHeartRate(sample.data, seconds, 'whoop');
      if (sample.source === 'readiness') this.model.setReadiness(sample.data);
    }, (gesture, aim, motion) => this.ctx.cast(gesture, aim, handsOnly ? motion : {
      ...motion, focus: this.model.lift, heartRate: this.model.heartRate
    }), handsOnly && this.active);
    // Biosignals live in wall-clock time; the sim clock may be slowed or clamped.
    const wallDt = Math.min(0.5, t - (this._lastT ?? t));
    this._lastT = t;
    if (!handsOnly) this.model.update(wallDt, t);
    if (!this.active) return;
    const hands = this.body.hands;
    const palm = hands.find((h) => h.open && h.side === 'Right') ?? hands.find((h) => h.open);
    const tracked = this.body.bus.get('hands', now)?.origin === 'live';
    if (handsOnly) {
      if (palm) this._pickTarget(palm);
    } else this._pickTarget(this.body.aim(this.ctx.input.pointer));
    this._handLift = Number(!!palm);
    const lift = handsOnly ? this._handLift : this.model.lift * (tracked && cfg.requireOpenPalm ? this._handLift : 1);
    const shake = handsOnly ? 0 : 1 - this.model.calm;

    this.rocks.forEach((rock, i) => {
      const held = i === this.target && lift > 0.02;
      if (held) {
        const goalY = rock.rest + lift * cfg.liftHeight;
        rock.vy += (cfg.stiffness * (goalY - rock.y) - cfg.damping * rock.vy) * dt;
        rock.airborne = true;
      } else {
        rock.vy -= 14 * dt;
      }
      rock.y += rock.vy * dt;

      if (rock.y <= rock.rest) {
        if (rock.airborne && rock.vy < -2) this._land(rock, -rock.vy);
        rock.y = rock.rest;
        rock.vy = rock.vy < -2 ? -rock.vy * 0.18 : 0;
        if (rock.vy === 0) rock.airborne = false;
      }

      const height = rock.y - rock.rest;
      const w = cfg.wobble * shake * Math.min(1, height);
      rock.mesh.position.set(
        rock.x + w * Math.sin(elapsed * 23 + i),
        rock.y + w * 0.5 * Math.sin(elapsed * 31 + i * 2),
        rock.z + w * Math.cos(elapsed * 19 + i)
      );
      if (height > 0.05) {
        rock.mesh.rotation.y += cfg.spin * dt;
        rock.mesh.rotation.x += cfg.spin * 0.4 * dt;
      }
      rock.glow += ((held ? lift : 0) - rock.glow) * (1 - Math.exp(-dt / 0.25));
      rock.material.userData.sync?.(rock.glow * 2.5);
      rock.material.userData.uniforms.uGlowColor.value.copy(getColor(cfg.auraColor));
    });

    const rock = this.rocks[this.target];
    this._updateAura(rock, lift, dt, elapsed);
    this.ring.visible = !handsOnly;
    if (!handsOnly) this._updateTrial(rock, dt);
  }

  _updateAura(rock, lift, dt, elapsed) {
    const cfg = settings.force;
    if (!this.light) this.light = this.ctx.lights.acquire();
    _pos.set(rock.x, rock.y + 0.4, rock.z);
    this.ctx.lights.set(this.light, _pos, getColor(cfg.auraColor), cfg.lightIntensity * (0.15 + lift), cfg.lightRadius, dt);

    // Dust kicked off the floor under a stone that is being pulled up.
    const count = this.dustEmitter.tick(dt, cfg.dustRate * lift * Math.max(0, 1 - (rock.y - rock.rest) / 2.5));
    if (count > 0) {
      Object.assign(_emit, {
        position: _pos.set(rock.x, 0.06, rock.z),
        radius: rock.size * 1.4,
        direction: null,
        speed: 0.8,
        spread: 1,
        size: 0.3,
        sizeVariance: 0.5,
        life: 1.2,
        lifeVariance: 0.4,
        spin: 0.6,
        tint: null,
        inherit: null,
        anchor: null,
        time: elapsed
      });
      this.dust.emit(count, _emit);
    }
  }

  get trial() {
    const factors = { easy: [1.5, 0.7], normal: [1, 1], hard: [0.7, 1.3] };
    const [width, duration] = factors[this.difficulty];
    return {
      band: settings.force.goalBand * width * (this.trainingWheels ? 1.5 : 1),
      hold: settings.force.goalHold * duration * (this.trainingWheels ? 0.75 : 1)
    };
  }

  _updateTrial(rock, dt) {
    const cfg = settings.force;
    const goal = cfg.goalHeight + (this.level - 1) * cfg.goalStep;
    this.ring.position.set(rock.x, rock.rest + goal, rock.z);
    this.ring.scale.setScalar(rock.size * 1.8);

    const { band, hold } = this.trial;
    const inRing = Math.abs(rock.y - rock.rest - goal) < band;
    this.holdTime = inRing ? this.holdTime + dt : Math.max(0, this.holdTime - dt * 2);
    this.ring.material.opacity = 0.35 + 0.65 * Math.min(1, this.holdTime / hold);

    if (this.holdTime >= hold) {
      this.holdTime = 0;
      this.level += 1;
      const aura = getColor(cfg.auraColor);
      this.ctx.bursts.spawn(BurstMode.AIR, rock.mesh.position, { radius: 0.3, endRadius: 3.5, life: 0.9, colorA: aura, colorB: aura, colorC: aura });
      this.ctx.toast(`Trial passed — level ${this.level}`);
    }
  }

  _land(rock, speed) {
    const cfg = settings.force;
    const strength = Math.min(1, speed / 8);
    this.ctx.onLand?.(strength);
    this.ctx.shake.add(cfg.landShake * strength, 4, 17);
    this.ctx.decals.spawn(DecalType.DUSTRING, _pos.set(rock.x, 0, rock.z), {
      radius: rock.size * 2,
      life: 1.1,
      intensity: 0.8 * strength,
      colorA: getColor(settings.earth.colorRock),
      colorB: getColor(settings.earth.colorRockDark)
    });
  }

  _releaseLight() {
    this.ctx.lights.release(this.light);
    this.light = null;
  }

  /** Snapshot for the HUD. */
  get readout() {
    const m = this.model;
    const body = this.body;
    const hands = body.hands;
    return {
      phase: this.handsOnly ? 'hands' : m.phase,
      calibration: m.calibrationProgress,
      focus: this.handsOnly ? null : m.focus,
      z: m.z,
      power: this.handsOnly ? this._handLift : m.lift,
      calm: m.calm,
      heartRate: this.handsOnly ? null : m.heartRate,
      readiness: m.readiness,
      artifact: m.artifact,
      eeg: body.describe('eeg', this._eegKind === 'muse' ? body.muse.focusStatus(body.now) : this.eeg?.status ?? 'hold Space'),
      eegKind: this._eegKind,
      handsOnly: this.handsOnly,
      heart: body.describe('heart', this.heart.status),
      camera: body.describe('hands', body.hand.status),
      imu: body.describe('muse', body.muse.status),
      phone: body.describe('phone', body.phoneSample?.mode === 'live' ? 'live' : body.phone.status),
      readinessStatus: body.describe('readiness', String(m.readiness ?? '—')),
      palm: hands.length ? `${hands.length} hand${hands.length === 2 ? 's' : ''} · ${hands.some((h) => h.open) ? 'open' : 'closed'}` : null,
      gesture: body.lastGesture,
      level: this.level,
      hold: Math.min(1, this.holdTime / this.trial.hold)
    };
  }

  dispose() {
    this.setActive(false);
    this.heart.dispose();
    this.ctx.scene.remove(this.group);
    for (const rock of this.rocks) {
      rock.mesh.geometry.dispose();
      rock.material.dispose();
    }
    this.ring.geometry.dispose();
    this.ring.material.dispose();
  }
}

export { FocusPhase };
