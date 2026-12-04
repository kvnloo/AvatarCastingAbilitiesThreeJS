import { SensorBus, SensorReplay } from './SensorBus.js';
import { BodyFusion, GestureClassifier, handPose } from './BodyFusion.js';
import { bodyDemo } from './BodySim.js';
import { HandSource } from './sources/HandSource.js';
import { CameraSource } from './sources/CameraSource.js';
import { MuseImuSource } from './sources/MuseImuSource.js';
import { PhoneGyroSource } from './sources/PhoneGyroSource.js';

export class BodySensors {
  bus = new SensorBus();
  fusion = new BodyFusion();
  classifier = new GestureClassifier();
  hand = new HandSource();
  camera = new CameraSource();
  muse = new MuseImuSource();
  phone = new PhoneGyroSource();
  demo = false;
  replay = null;
  lastGesture = '';
  lastSim = -Infinity;
  lastHandMode = null;
  lastPhone = null;
  now = 0;

  resetTracking() {
    this.classifier = new GestureClassifier();
    this.fusion = new BodyFusion();
    this.lastHandMode = null;
    this.lastPhone = null;
    this.lastGesture = '';
  }

  stop() {
    this.hand.stop();
    this.muse.stop();
    this.phone.stop();
    this.bus.clear();
    this.resetTracking();
    this.demo = false;
    this.replay = null;
  }

  toggleCamera() {
    if (this.replay) return;
    this.bus.clear('hands');
    this.cameraOptOut = !!this.hand.session;
    if (this.hand.session) this.hand.stop();
    else return this.hand.start((data, at) => this.bus.push('hands', data, 'live', at));
  }

  /**
   * Force mode reads the camera's hands without a click (the camera button is hidden in immersive
   * mode). It joins the hand tracker the game already runs; turning the camera off with the button sticks.
   */
  ensureCamera() {
    if (this.replay || this.hand.session || this.cameraOptOut) return;
    return this.hand.start((data, at) => this.bus.push('hands', data, 'live', at));
  }

  toggleMuse() {
    if (this.replay) return;
    this.bus.clear('muse');
    if (this.muse.session) this.muse.stop();
    else return this.muse.connect((data, at) => this.bus.push('muse', data, 'live', at));
  }

  connectPhone(code) {
    if (this.replay) return;
    this.bus.clear('phone');
    this.lastPhone = null;
    this.phone.start(code, (data, at) => this.bus.push('phone', data, 'live', at));
  }

  play(recording) {
    const replay = new SensorReplay(recording, performance.now());
    this.stop();
    this.replay = replay;
  }

  toggleDemo() {
    if (this.replay) return;
    this.demo = !this.demo;
    this.demoStart = performance.now();
    this.lastSim = -Infinity;
    for (const source of ['hands', 'muse', 'phone']) {
      if (this.bus.latest.get(source)?.mode === 'sim') this.bus.clear(source);
    }
    this.resetTracking();
  }

  simulate(now) {
    if (now - this.lastSim < 33) return;
    const first = Number.isFinite(this.lastSim) ? Math.max(this.lastSim + 33, now - 198) : now;
    const fallback = (source, data, at) => {
      if (this.bus.get(source, now)?.mode !== 'live') this.bus.push(source, data, 'sim', at);
    };
    if (!this.demo) {
      this.lastSim = now;
      fallback('hands', [], now);
      fallback('muse', { kind: 'accel', values: [[0, 1, 0]] }, now);
      fallback('muse', { kind: 'gyro', values: [[0, 0, 0]] }, now);
      return;
    }
    for (let at = first; at <= now; at += 33) {
      this.lastSim = at;
      const t = at - this.demoStart;
      const yaw = Math.sin(t / 670) * 0.055;
      fallback('phone', [0, yaw, 0, Math.sqrt(1 - yaw ** 2)], at);
      fallback('hands', bodyDemo(t), at);
      fallback('muse', { kind: 'accel', values: [[0, 1, 0]] }, at);
      fallback('muse', { kind: 'gyro', values: [[0, 36 * Math.cos(t / 460), 0], [0, 36 * Math.cos(t / 460), 0]] }, at);
    }
  }

  update(now, pointer, consume, cast, handsOnly = false) {
    this.now = now;
    if (this.replay) this.replay.update(now, this.bus);
    else this.simulate(now);
    this.bus.drain(now, (sample) => {
      switch (sample.source) {
        case 'muse': this.fusion.pushMuse({ ...sample, mode: sample.origin }); break;
        case 'phone': this.lastPhone = { ...sample, mode: sample.origin }; break;
        case 'hands': {
          if (this.lastHandMode !== sample.origin) this.classifier = new GestureClassifier();
          this.lastHandMode = sample.origin;
          const hands = sample.data.map(handPose);
          const gesture = this.classifier.update(hands, sample.at);
          const phone = sample.at - this.lastPhone?.at <= 450 && sample.at >= this.lastPhone.at ? this.lastPhone : null;
          if (gesture === 'recenter') this.fusion.recenter(phone);
          else if (gesture) {
            const { hand, speed } = this.classifier.motion;
            cast(gesture, this.fusion.aim(hand, handsOnly ? null : phone, pointer), { hand, speed });
          }
          if (gesture) this.lastGesture = gesture;
          break;
        }
        default: consume(sample);
      }
    });
  }

  get phoneSample() { return this.bus.get('phone', this.now); }
  get head() { return this.fusion.head(this.bus.get('muse', this.now)); }

  get hands() {
    const sample = this.bus.get('hands', this.now);
    return sample?.data.map(handPose) ?? [];
  }

  get handCues() {
    if (this.classifier.recentered) return [];
    return this.hands.map(hand => ({ ...hand, winding: this.classifier.windup === hand.side }));
  }

  aim(pointer) {
    const hands = this.hands;
    return this.fusion.aim(hands.find((h) => h.side === 'Right') ?? hands[0], this.phoneSample ? this.lastPhone : null, pointer);
  }

  recenter() { this.fusion.recenter(this.phoneSample ? this.lastPhone : null); }

  describe(source, status) {
    return this.bus.describe(source, status, this.now);
  }
}
