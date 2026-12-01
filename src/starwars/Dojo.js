import { Vector3, Quaternion } from 'three';
import { SensorReplay } from '../force/SensorBus.js';
import { FocusModel, FocusPhase } from '../force/FocusModel.js';
import { NeuroSkillSource } from '../force/sources/NeuroSkillSource.js';
import { WiimoteSource } from '../force/sources/WiimoteSource.js';
import { BUTTON, WII_TTL } from '../force/sources/WiimoteReports.js';
import { dojoReplay } from './Replay.js';
import { form, MOVE, SwingClassifier, sweptHit, ForceCast, impulse, DroidBeats } from './Rules.js';
import { buildArena, segment } from './Arena.js';
import { dojoHUD } from './DojoHUD.js';
import { DojoAvatar } from './DojoAvatar.js';
import { LESSON, firstLesson, lessonKey, lessonReps } from './Lessons.js';
import { settings } from '../config/settings.js';

const STEP = 1/120;
const EXTENSION_TTL = 90;
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));

const REST = new Vector3(.44,.57,-.69).normalize();
const SAVE = 'starwars-dojo-v1';
const yawPitch = (yaw,pitch) => new Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
const has = (bits, b) => Boolean(bits & b);
const audioFiles = {
  ignite:'591/591430_11069322-hq.mp3',
  hum:'324/324665_5583936-hq.mp3',
  swing:'816/816978_5287430-hq.mp3',
  contact:'50/50674_71257-hq.mp3'
};

export class Dojo {
  active = false;
  wheels = true;
  left = false;
  difficulty = 25;
  profile = 'mouse';
  remote = new WiimoteSource();
  cast = new ForceCast();
  focus = new FocusModel(settings.force);
  grip = new Vector3();
  rotation = new Quaternion();
  bias = new Vector3();
  axis = new Vector3();
  dq = new Quaternion();
  keys = new Set();
  message = '';
  audio = {};
  constructor({ scene,camera,body,input,root }) {
    Object.assign(this,{ scene,camera,body,input });
    this.arena = buildArena();
    this.arena.group.position.y = -100;
    this.arena.group.visible = false;
    scene.add(this.arena.group);
    this.hud = dojoHUD(root,this);
    this.crate = { mesh:this.arena.crate, velocity:new Vector3() };
    try { this.progress = JSON.parse(localStorage.getItem(SAVE)) ?? {}; } catch { this.progress = {}; }
    if (typeof this.progress !== 'object' || Array.isArray(this.progress)) this.progress = {};
    this.listeners = new AbortController();
    const signal = this.listeners.signal;
    addEventListener('blur', () => this.suspend(), { signal });
    addEventListener('visibilitychange', () => { if (document.hidden) this.suspend(); }, { signal });
    this.reset();
  }

  setActive(active) {
    if (active === this.active) return;
    this.active = active;
    this.hud.panel.hidden = !active;
    this.arena.group.visible = active;
    if (active) { this.reset(); this.suspend(); }
    else {
      this.stopInput('mouse');
      this.audioReady = false;
      this.hud.panel.querySelector('[data-action=audio]').setAttribute('aria-pressed','false');
      for (const sound of Object.values(this.audio)) sound.pause();
      this.eeg?.dispose(); this.eeg = null;
      this.body.stop();
    }
  }

  loadAvatar(character) {
    this.avatar = new DojoAvatar(character,this.arena.group);
  }

  reset(lesson = firstLesson(this.progress)) {
    this.resetInput();
    this.lesson = lesson;
    this.drills = [];
    this.assistedRun = false;
    this.lessonComplete = false;
    this.time = 0;
    this.accumulator = 0;
    this.health = 5;
    this.guards = 0;
    this.hits = 0;
    this.success = new Set();
    this.droid = new DroidBeats();
    this.guardEnergy = 1;
    this.bolt = null;
    this.effect = null;
    this.cargoEffect = null;
    this.crate.mesh.position.set(0,.39,-2.2);
    this.crate.mesh.rotation.y = 0;
    this.crate.velocity.set(0,0,0);
    this.arena.remotes.forEach((d,i) => {
      d.visible = lesson !== 'cargo' && (lesson !== 'defense' || i === 1);
      d.position.x = (i-1)*1.34;
      d.userData.hit = -100;
    });
    this.crate.mesh.visible = lesson === 'cargo' || lesson === 'mixed';
    this.message = LESSON[lesson].prompt;
  }

  resetInput() {
    this.avatar?.reset();
    this.swings = new SwingClassifier(); this.pose = null; this.lastWii = null;
    this.motion = null; this.rotation.identity(); this.bias.set(0,0,0); this.biasCount = 0;
    this.clip = null; this.previous = null; this.attackEnds = 0; this.victims = new Set();
    this.guard = false; this.guardAt = -Infinity; this.cast.reset(); this.aim = null; this.handStart = null;
    this.forceHeld = false; this.nunchuk = null;
    this.forceNeutral = false;
    this.keys.clear();
  }

  suspend() {
    if (!this.active) return;
    this.input.keys.clear();
    this.resetInput();
    this.body.bus.clear('wiimote');
    this.waitNeutral = true;
  }

  stopInput(profile) {
    const wasReplay = this.source;
    this.remote.stop();
    this.source = null;
    this.profile = profile;
    this.body.bus.clear('wiimote');
    this.resetInput();
    this.waitNeutral = true;
    if (wasReplay) this.reset();
  }

  play(recording, sim) {
    const origin = performance.now();
    const source = new SensorReplay(recording,origin);
    this.stopInput(sim ? 'sim' : 'replay');
    this.body.stop();
    this.reset('mixed');
    this.source = source;
    this.simClock = origin;
    this.hud.panel.querySelector('details').open = false;
  }

  sound(cue, volume = 0.5) {
    if (!this.audioReady) return;
    const sound = this.audio[cue] ??= new Audio(`https://cdn.freesound.org/previews/${audioFiles[cue]}`);
    sound.loop = cue === 'hum';
    sound.volume = volume; sound.currentTime = 0;
    sound.play().catch(() => { if (cue === 'ignite') this.message = 'Audio unavailable · firing and cuts still work'; });
  }

  action(action, button) {
    if (action === 'audio') {
      this.audioReady = !this.audioReady;
      button.setAttribute('aria-pressed',String(this.audioReady));
      if (this.audioReady) { this.sound('ignite'); this.sound('hum',.12); }
      else for (const sound of Object.values(this.audio)) sound.pause();
    } else if (action === 'next' && this.lessonComplete) {
      this.reset(LESSON[this.lesson].next);
      this.suspend();
    } else if (action === 'practice') {
      if (this.source) this.stopInput('mouse');
      this.reset('cuts'); this.suspend();
    } else if (action === 'restart') {
      if (!this.source) { this.reset(this.lesson); this.suspend(); }
    } else if (action === 'remote') {
      this.stopInput('remote');
      this.remote.connect(this.body.bus);
    } else if (action === 'mouse') this.stopInput('mouse');
    else if (action === 'camera') {
      if (!this.source) this.body.toggleCamera()?.catch(() => { this.message = 'Camera could not start'; });
    } else if (action === 'center') { this.suspend(); this.message = 'Centered · rest briefly before swinging'; }
    else if (['demo','replay','tracked'].includes(action)) {
      this.play(dojoReplay(action === 'tracked'),action === 'demo');
      this.sound('ignite');
    } else if (action === 'record') {
      const bus = this.body.bus;
      if (!bus.recording) { if (!this.source) bus.startRecording(performance.now()); }
      else {
        const recording = bus.stopRecording();
        const url = URL.createObjectURL(new Blob([JSON.stringify(recording)],{type:'application/json'}));
        const link = document.createElement('a'); link.href=url; link.download='dojo-replay.json'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      button.textContent = bus.recording ? 'Save recording' : 'Start recording';
    }
  }

  cameraPose() {
    this.camera.position.set(.95,-97.42,5.15);
    this.camera.lookAt(0,-98.78,-1.5);
    this.camera.updateMatrixWorld();
  }

  startMove(id) {
    this.avatar?.play(id,this.time);
    this.clip = { id, at:this.time, from:this.pose?.dir.clone() ?? REST.clone() };
    this.message = MOVE[id].label;
    if (['left','right','overhead'].includes(id)) {
      this.attackEnds = this.time+MOVE[id].duration;
      this.victims.clear();
      this.sound('swing',0.45);
    }
  }

  consumeRemote(sample, rules) {
    const { at, data } = sample;
    const last = this.lastWii;
    if (last && (at-last.at > WII_TTL || last.mode !== sample.mode || last.origin !== sample.origin)) {
      this.resetInput(); this.waitNeutral = true;
    }
    this.lastWii = sample;
    const old = last?.data.buttons ?? 0;
    if (has(data.buttons,BUTTON.MINUS) && !has(old,BUTTON.MINUS)) {
      this.resetInput(); this.waitNeutral = true; this.message = 'Centered'; return;
    }
    if (this.waitNeutral && (data.buttons || data.nunchuk?.z || data.nunchuk?.c)) return;
    this.waitNeutral = false;
    const prior = this.motion;
    if (data.gyro) {
      const speed = this.axis.fromArray(data.gyro).length();
      if (this.biasCount < 12 && speed < 0.23) {
        this.bias.lerp(this.axis,1/(++this.biasCount));
      } else if (prior && at-prior.at <= 85 && speed < 18) {
        const rate = this.axis.sub(this.bias).length();
        if (rate > 0.013) this.rotation.multiply(this.dq.setFromAxisAngle(this.axis.normalize(),rate*(at-prior.at)/1000)).normalize();
        if (rate > 1.6 && this.time > this.attackEnds + .12 && !this.guard && !this.cast.state) {
          this.attackEnds = this.time+.28; this.victims.clear(); this.sound('swing');
        }
      } else if (prior) this.previous = null;
      this.motion = { at };
    } else if (!prior || at-prior.at > WII_TTL) {
      if (prior) { this.previous = null; this.motion = null; this.rotation.identity(); this.swings = new SwingClassifier(); }
      if (!this.guard && !this.cast.state && !data.buttons && this.time >= this.attackEnds) {
        const move = this.swings.update(data.accel,at,rules.direction);
        if (move) this.startMove(move);
      }
    }
    this.setGuard(has(data.buttons,BUTTON.B));
    const ir = data.ir?.length ? data.ir.reduce((p,[x,y]) => ({x:p.x+(1-2*x)/data.ir.length,y:p.y+(1-2*y)/data.ir.length}),{x:0,y:0}) : null;
    const state = this.cast.state;
    this.aim = ir && state?.aim !== 'camera' ? { ...ir, source:'ir' } : this.cameraAim();
    const n = data.nunchuk;
    this.expireExtension(at);
    if (n) this.nunchuk = { data:n, at };
    const cached = this.nunchuk?.data;
    const remoteHeld = has(data.buttons,BUTTON.A);
    const anyHeld = !!(cached?.c || cached?.z || remoteHeld);
    if (this.cast.state && state.aim !== this.aim?.source) this.cancelCast('Aim lost');
    if (this.forceNeutral) {
      // After extension loss, an absent packet cannot re-arm the missing button.
      if (!anyHeld && (this.forceNeutral !== 'nunchuk' || n)) this.forceNeutral = false;
    } else {
      const authority = state?.source === 'remote' || state?.source === 'nunchuk' ? state.source : cached?.c || cached?.z ? 'nunchuk' : 'remote';
      if (authority === 'nunchuk' && n) {
        const type = state?.source === 'nunchuk' ? state.type : n.c ? 'grab' : 'charge';
        const held = type === 'grab' ? n.c : n.z;
        this.forceIntent(authority,held,type,held ? n.accel[2] > .58 ? 'push' : n.accel[2] < -.32 ? 'pull' : null : null,rules);
      } else if (authority === 'remote') {
        this.forceIntent(authority,remoteHeld,has(data.buttons,BUTTON.RIGHT) ? 'grab' : 'charge',has(data.buttons,BUTTON.UP) ? 'push' : has(data.buttons,BUTTON.DOWN) ? 'pull' : null,rules);
      }
    }
    this.forceHeld = anyHeld;
  }

  cancelCast(reason) {
    const {source,type,target} = this.cast.state;
    this.forceNeutral = source;
    if (type === 'grab') {
      this.avatar?.play('drop',this.time);
      this.cargoEffect = {at:this.time, point:target.mesh.position.clone(), dir:new Vector3(0,-1,0), verb:'drop'};
    }
    this.cast.reset();
    this.handStart = null;
    this.message = `${reason} · Force canceled`;
  }

  expireExtension(at) {
    if (!this.nunchuk || at-this.nunchuk.at < EXTENSION_TTL) return;
    this.nunchuk = null;
    if (this.cast.state?.source === 'nunchuk') this.cancelCast('Nunchuk input lost');
  }

  expireRemote(at) {
    if (this.lastWii && at-this.lastWii.at > WII_TTL) this.loseRemote();
    else this.expireExtension(at);
  }

  loseRemote() {
    this.resetInput();
    this.waitNeutral = true;
    this.message = 'Remote input lost · no cast committed';
  }

  setGuard(held) {
    const before = this.guard;
    this.guard = held && this.guardEnergy > .03;
    if (this.guard && !before) {
      this.guardAt = this.time;
      if (!this.motion) this.startMove('guard');
      else this.avatar?.play('guard',this.time);
    }
    if (!this.guard && this.clip?.id === 'guard') this.clip = null;
  }

  cameraAim() {
    const sample = this.body.bus.get('hands',this.body.now);
    if (sample?.origin !== 'live') return null;
    const hand = this.body.hands.find((p) => p.side === (this.left ? 'Right' : 'Left'));
    return hand ? { ...hand, source:'camera' } : null;
  }

  pick(rules) {
    if (!this.aim || !this.crate.mesh.visible) return null;
    const world = this.arena.group.localToWorld(this.crate.mesh.position.clone());
    world.project(this.camera);
    if (world.z < -1 || world.z > 1 || Math.hypot(world.x-this.aim.x,world.y-this.aim.y)>rules.aim) return null;
    return this.crate;
  }

  forceIntent(source, armed, type, direction, rules) {
    const state = this.cast.state;
    if (source === 'camera' && state?.source !== 'camera' && state) return;
    if (state && (state.source !== source || state.aim !== this.aim?.source)) this.cast.reset();
    if (!armed) {
      if (!this.cast.state) return;
      const result = this.cast.release(source,this.time*1000,Boolean(this.aim),this.focus.phase === FocusPhase.READY ? this.focus.power : 0);
      if (result) this.performForce(result);
      return;
    }
    if (!this.cast.state) {
      if (this.forceHeld) return;
      this.cast.begin(type,source,this.pick(rules),this.time*1000);
      if (this.cast.state) {
        this.cast.state.aim = this.aim.source;
        if (type === 'grab') this.avatar?.play('grab',this.time);
        this.message = type === 'grab' ? 'Cargo held · release to drop' : 'Charging Force';
      } else this.message = 'Aim at the cargo before charging';
    }
    if (this.cast.state && direction) this.cast.state.direction = direction;
  }

  performForce({ target,verb,power }) {
    impulse(target,verb,this.grip,power);
    this.avatar?.play(verb,this.time);
    this.message = {push:'Force push',pull:'Force pull',throw:'Force throw',drop:'Cargo dropped'}[verb];
    this.credit(verb);
    this.cargoEffect = { at:this.time,point:target.mesh.position.clone(),dir:verb === 'drop' ? new Vector3(0,-1,0) : target.velocity.clone().normalize(),verb };
  }

  manual(rules) {
    const keys = this.input.keys;
    const edge = (code) => keys.has(code) && !this.keys.has(code);
    if (edge('KeyR') || edge('Escape')) { this.suspend(); this.message = 'Centered · Force canceled'; return; }
    const cam = this.cameraAim();
    const aim = this.input.pointer;
    this.aim = { x:aim.x,y:aim.y,source:'pointer' };
    const push = keys.has('KeyU'), pull = keys.has('KeyI'), grab = keys.has('KeyO');
    const armed = push || pull || grab;
    if (armed || this.cast.state?.source === 'keys') this.forceIntent('keys',armed,grab ? 'grab' : 'charge',push ? 'push' : pull ? 'pull' : null,rules);
    else this.handIntent(cam,rules);
    this.forceHeld = armed;
    this.setGuard(keys.has('ShiftLeft') || keys.has('ShiftRight'));
    if (!this.cast.state && !this.guard && this.time >= this.attackEnds) {
      for (const [code,id] of [['KeyJ','left'],['KeyK','overhead'],['KeyL','right']]) if (edge(code)) { this.startMove(id); break; }
    }
    this.keys = new Set(keys);
  }

  handIntent(hand,rules) {
    if (!hand) { this.handStart = null; if (this.cast.state?.source === 'camera') this.cast.reset(); return; }
    if (this.cast.state && this.cast.state.source !== 'camera') return;
    this.aim = hand;
    if (hand.fist) {
      this.handStart ??= { at:this.time,size:hand.size };
      this.forceIntent('camera',true,'grab',hand.size > 1.2*this.handStart.size ? 'push' : null,rules);
    } else if (this.cast.state?.type === 'grab') {
      this.forceIntent('camera',false,'grab',null,rules); this.handStart = null;
    } else if (hand.open) {
      this.handStart ??= { at:this.time,size:hand.size };
      const ratio = hand.size/this.handStart.size;
      if (this.time-this.handStart.at >= .18 && (ratio > 1.24 || ratio < .79)) {
        this.forceIntent('camera',true,'charge',ratio > 1 ? 'push' : 'pull',rules);
        if (this.cast.state) this.cast.state.at = this.handStart.at*1000;
        this.forceIntent('camera',false,'charge',null,rules);
        this.handStart = { at:this.time+.45,size:hand.size };
      }
    } else this.handStart = null;
  }

  credit(id) {
    this.success.add(id);
    if (this.source) return;
    const key = `${this.wheels ? 'assisted' : 'unassisted'}:${id}`;
    this.progress[key] = Math.min(999,(Number(this.progress[key]) || 0)+1);
    if (!this.lessonComplete && LESSON[this.lesson].next) {
      this.drills.push(id);
      this.assistedRun ||= this.wheels;
      if (lessonReps(this.lesson,this.drills) === 3) {
        this.lessonComplete = true;
        this.progress[lessonKey(this.lesson,this.assistedRun)] = 1;
      }
    }
    try { localStorage.setItem(SAVE,JSON.stringify(this.progress)); } catch { /* Storage is optional. */ }
  }

  update(dt) {
    if (!this.active) return;
    const wall = performance.now();
    if (!dt || document.hidden) { this.suspend(); return; }
    const rules = form(this.difficulty,this.wheels);
    const bus = this.body.bus;
    if (!this.source) {
      if (settings.force.eegSource === 'muse') {
        this.eeg ??= new NeuroSkillSource();
        this.eeg.update(dt,(data,at) => bus.push('eeg',data,'live',at));
      } else if (this.eeg) { this.eeg.dispose(); this.eeg = null; bus.clear('eeg'); this.focus.reset(); }
    }
    this.accumulator += Math.min(.095,dt);
    if (this.profile === 'remote' && this.remoteGeneration !== this.remote.generation) {
      if (this.lastWii) this.loseRemote();
      this.remoteGeneration = this.remote.generation;
    }
    this.body.update(wall,this.input.pointer,(sample) => {
      if (sample.source === 'eeg' && sample.origin === 'live') this.focus.pushEeg(sample.data,sample.at/1000);
      if (sample.source === 'wiimote' && this.profile === 'remote') this.consumeRemote(sample,rules);
    },() => {});
    this.focus.update(Math.min(.1,dt),wall/1000);
    if (this.profile === 'remote') {
      this.expireRemote(wall);
      const hand = this.cameraAim();
      if (this.cast.state?.aim === 'camera' && !hand) this.cancelCast('Camera aim lost');
      if ((!this.cast.state || this.cast.state.source === 'camera') && !this.forceHeld && !this.forceNeutral) this.handIntent(hand,rules);
    }
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      if (this.source) {
        this.simClock += STEP*1000;
        this.source.update(this.simClock,bus);
        bus.drain(this.simClock,(sample) => { if (sample.source === 'wiimote') this.consumeRemote(sample,rules); });
        this.expireRemote(this.simClock);
        if (this.source.ended && this.cast.state) this.cancelCast('Replay ended');
      } else if (this.profile === 'mouse') this.manual(rules);
      if (!this.source?.ended) this.step(rules);
    }
    this.render(rules);
    const label = this.source ? `${this.profile === 'replay' ? 'Replay' : 'Sim'} · ${this.source.ended ? 'finished' : this.motion ? 'tracked orientation' : 'swing gestures'}` :
      this.profile === 'remote' ? `${this.remote.status}${this.lastWii ? ` · ${this.motion ? 'Tracked orientation' : 'Swing gestures'} · ${this.lastWii.data.ir?.length ? 'IR aim' : 'IR aim lost'}` : ''}` : 'Mouse / keyboard';
    const charge = this.cast.state ? clamp((this.time*1000-this.cast.state.at)/580,0,1) : 0;
    this.hud.update(label,this.message,charge,`Cuts ${this.hits} · Guards ${this.guards} · Shields ${this.health}/5${this.focus.phase === FocusPhase.READY ? ' · Muse focus active' : ''}`,{
      title:this.source ? 'Mixed drill · Demo' : LESSON[this.lesson].title,
      prompt:this.source ? 'Recorded inputs · no practice credit' : this.lessonComplete ? 'Lesson cleared' : LESSON[this.lesson].prompt,
      count:LESSON[this.lesson].next ? lessonReps(this.lesson,this.drills) : null,
      next:this.lessonComplete ? LESSON[LESSON[this.lesson].next].title : null,
      restart:!this.source && this.health <= 0
    });
  }


  bladeDirection() {
    if (this.motion) return REST.clone().applyQuaternion(this.rotation);
    if (this.clip) {
      const { id,at,from } = this.clip;
      const { duration,poses } = MOVE[id];
      const t = clamp((this.time-at)/duration,0,1)*4;
      if (t >= 4 && id !== 'guard') { this.clip = null; }
      else {
        const j = Math.min(3,Math.floor(t));
        const pose = ([yaw,pitch]) => yawPitch(yaw*(this.left ? -1 : 1),pitch);
        const start = j === 0 ? from : pose(poses[j-1]);
        return start.clone().lerp(pose(poses[j]),t-j).normalize();
      }
    }
    return this.profile === 'mouse' ? yawPitch(.48 + this.input.pointer.x*.58,.57+this.input.pointer.y*.38) : REST.clone();
  }

  contact(kind, point) {
    this.effect = { type:kind,at:this.time,atPoint:point.clone() };
    if (!this.source && this.lastWii?.mode === 'live') this.remote.rumble();
    this.sound('contact',kind === 'hit' ? .48 : .65);
  }

  defend(point, from, projectile, rules) {
    if (!this.guard || !sweptHit(this.previous,this.pose,from,point,rules.guard)) {
      this.health = Math.max(0,this.health-1); this.message = 'Missed guard · follow the amber warning'; return false;
    }
    this.guards++;
    if ((this.time-this.guardAt)*1000 <= rules.parry) {
      this.startMove('parry'); this.droid.phase = 'recover'; this.droid.time = -.4;
      this.credit('parry'); this.contact('parry',point); return true;
    }
    if (projectile) { this.startMove('deflect'); this.credit('deflect'); }
    else { this.message = 'Blocked'; this.credit('guard'); }
    this.contact(projectile ? 'deflect' : 'guard',point);
    return true;
  }

  step(rules) {
    this.time += STEP;
    if (!this.source && this.health <= 0) return;
    this.grip.set(this.left ? -.25 : .25,1.46,.18);
    const dir = this.bladeDirection();
    this.previous = this.pose;
    this.pose = { dir,base:this.grip.clone(),tip:this.grip.clone().addScaledVector(dir,2.15) };
    this.guardEnergy = clamp(this.guardEnergy+STEP*(this.guard ? -.31 : .41),0,1);
    if (this.guardEnergy <= 0) this.guard = false;
    const playerAttack = this.time < this.attackEnds && !this.cast.state && !this.guard;
    for (const [i,d] of this.arena.remotes.entries()) {
      if (!d.visible) continue;
      const old = d.position.clone();
      d.position.y = 1.47 + .11*Math.sin(this.time*2+i);
      d.rotation.y = Math.sin(this.time*1.2+i)*.36;
      if (this.lesson !== 'defense' && playerAttack && !this.victims.has(i) && sweptHit(this.previous,this.pose,old,d.position,.35)) {
        if (!this.victims.size) this.credit(this.clip?.id ?? 'tracked-cut');
        this.victims.add(i); this.hits++; d.userData.hit = this.time;
        this.message = 'Clean contact'; this.contact('hit',d.position);
      }
      const flinch = Math.max(0,1-(this.time-(d.userData.hit ?? -100))/0.24);
      d.scale.setScalar(1-.28*flinch); d.rotation.z = flinch*.8;
    }
    const phase = !this.lessonComplete && ['mixed','defense'].includes(this.lesson) ? this.droid.step(STEP,rules) : null;
    const droid = this.attackDroid();
    if (phase === 'telegraph') this.message = this.droid.attack === 'bolt' ? 'Amber charge · guard the bolt' : 'Incoming strike · guard now';
    if (phase === 'attack') {
      const landing = new Vector3(this.left ? -1.25 : 1.25,1.47,.14);
      if (this.droid.attack === 'bolt') this.bolt = { from:droid.position.clone(),to:landing,at:this.time,returned:false };
      else this.defend(landing,droid.position,false,rules);
    }
    if (this.bolt && this.time-this.bolt.at >= .38) {
      const bolt = this.bolt;
      if (bolt.returned) { this.contact('deflect',bolt.to); this.bolt = null; }
      else if (this.defend(bolt.to,bolt.from,true,rules)) this.bolt = { from:bolt.to,to:bolt.from,at:this.time,returned:true };
      else this.bolt = null;
    }
    const held = this.cast.state?.type === 'grab' && this.aim;
    const { mesh,velocity } = this.crate;
    if (held) {
      const goal = new Vector3(this.aim.x*3,1.23+this.aim.y*.45,-2.3);
      mesh.position.lerp(goal,STEP*5); velocity.set(0,0,0); mesh.rotation.y += STEP*.54;
    } else {
      velocity.y -= STEP*6;
      mesh.position.addScaledVector(velocity,STEP);
      if (mesh.position.y < .39) { mesh.position.y=.39; velocity.y=0; velocity.multiplyScalar(1-STEP*3.6); }
      mesh.position.x = clamp(mesh.position.x,-3.6,3.6);
      mesh.position.z = clamp(mesh.position.z,-6.4,-1.1);
      mesh.rotation.y += velocity.z*STEP*.34;
    }
  }

  attackDroid() {
    return this.arena.remotes[this.lesson === 'mixed' && this.droid.attack === 'bolt' ? 2 : 1];
  }

  render(rules) {
    const { hilt,collar,core,bladeRim,halo,ghost,flash,bolt,returnTip,signal,reticle,light,cargoArrow,tether,gripRing } = this.arena;
    const { dir,base,tip } = this.pose ?? { dir:REST,base:this.grip,tip:this.grip.clone().addScaledVector(REST,2.15) };
    this.avatar?.update({time:this.time,left:this.left,guard:this.guard,grab:this.cast.state?.type === 'grab',tracked:!!this.motion,blade:{dir,base}});
    segment(hilt,base.clone().addScaledVector(dir,-.33),base,.075);
    segment(collar,base.clone().addScaledVector(dir,-.1),base,.088);
    segment(core,base,tip,.016); segment(bladeRim,base,tip,.032); segment(halo,base,tip,.074);
    ghost.visible = this.wheels && this.time < .8;
    if (ghost.visible) segment(ghost,base,base.clone().addScaledVector(yawPitch(-1+this.time*2.5,.22),2.15),.037);
    reticle.visible = !!this.cast.state || (this.wheels && !!this.pick(rules));
    reticle.position.copy(this.crate.mesh.position); reticle.position.y = .026;
    const e = this.effect, age = e ? this.time-e.at : Infinity;
    flash.visible = age < .29;
    if (flash.visible) {
      flash.position.copy(e.atPoint);
      flash.material.color.set(e.type === 'parry' ? '#f5bcff' : e.type === 'guard' ? '#66dffe' : e.type === 'deflect' ? '#ff7beb' : '#fff3ce');
      flash.scale.setScalar(.12+age*1.05);
    }
    light.position.copy(tip); light.intensity = age < .13 ? 7*(1-age/.13) : 0;
    signal.visible = !this.lessonComplete && this.droid.phase === 'telegraph';
    if (signal.visible) {
      signal.position.copy(this.attackDroid().position);
      signal.scale.setScalar(1+this.droid.time*.65);
    }
    bolt.visible = !!this.bolt;
    returnTip.visible = !!this.bolt?.returned;
    if (this.bolt) {
      const {from,to,at,returned} = this.bolt;
      const t = clamp((this.time-at)/.38,0,1);
      bolt.material.color.set(returned ? '#f05ad8' : '#ff914d');
      const flight = (u) => {
        const point = from.clone().lerp(to,u);
        if (returned) point.y += .85*4*u*(1-u);
        return point;
      };
      const head = flight(t);
      segment(bolt,flight(Math.max(0,t-.24)),head,returned ? .032 : .04);
      returnTip.position.copy(head);
    }
    const cargo = this.crate.mesh.position;
    tether.visible = gripRing.visible = this.cast.state?.type === 'grab';
    if (tether.visible) {
      gripRing.position.copy(cargo); gripRing.position.y -= .31;
      segment(tether,this.avatar?.offHand ?? this.grip,cargo,.013);
    }
    const cue = this.cargoEffect;
    const cargoAge = cue ? this.time-cue.at : Infinity;
    cargoArrow.visible = !tether.visible && cargoAge < .65;
    if (cargoArrow.visible) {
      cargoArrow.setColor(cue.verb === 'throw' ? 0xc0ff77 : 0x68e6ba);
      cargoArrow.position.copy(cue.point).addScaledVector(cue.dir,cargoAge*.9);
      if (cue.verb !== 'drop') { cargoArrow.position.y += .5; cargoArrow.position.x -= .52; }
      cargoArrow.setDirection(cue.dir);
      cargoArrow.setLength(cue.verb === 'drop' ? .48 : 1.12,.27,.23);
    }
  }

  dispose() {
    this.setActive(false);
    this.avatar?.dispose();
    this.listeners.abort(); this.hud.panel.remove(); this.arena.group.removeFromParent();
    this.arena.group.traverse(({geometry}) => geometry?.dispose());
    for (const sound of Object.values(this.audio)) sound.pause();
  }
}
