export const WINDUP = 0.85;
const clamp = (x) => Math.max(0, Math.min(1, x));
export const responseWindow = (precision) => ({ open: 0.3 + precision * .006, close: 3.1 - precision * .012 });

export class Duel {
  constructor(fight, mode, emit) {
    this.fight = fight;
    this.mode = mode;
    this.emit = emit;
    this.index = 0;
    this.time = 0;
    this.score = 0;
    this.result = '';
    this.attacked = false;
    this.answered = false;
    this.responseAt = null;
  }

  get beat() { return this.fight.beats[this.index]; }
  get done() { return !this.beat; }

  tick(dt) {
    if (this.done || dt <= 0) return;
    this.time += dt;
    if (!this.attacked && this.time >= WINDUP) {
      this.attacked = true;
      this.emit('rival', this.beat.attack);
    }
    if (this.mode === 'watch' && !this.answered && this.time >= 1.45) this.respond();
    if (this.time >= this.beat.seconds) {
      this.index++;
      this.time = 0;
      this.attacked = this.answered = false;
      this.responseAt = null;
      this.result = '';
    }
  }

  respond() {
    this.answered = true;
    this.responseAt = this.time;
    this.emit('hero', this.beat.response);
  }

  tryCast(element, gesture, precision, assisted) {
    if (this.done || this.mode !== 'duel' || this.answered) return false;
    const { open, close } = responseWindow(precision);
    if (this.time < open || this.time > close) {
      this.result = this.time < open ? 'Too early' : 'Window closed';
      return false;
    }
    const expected = this.beat.response;
    if (gesture !== expected.gesture || (!assisted && element !== expected.element)) {
      this.result = 'Wrong counter';
      return false;
    }
    const quality = 1 - clamp(Math.abs(this.time - 1.32) / 1.8);
    this.score += Math.round(60 + quality * 40);
    this.result = 'Counter landed';
    this.respond();
    return true;
  }
}
