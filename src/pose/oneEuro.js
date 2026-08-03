/**
 * One-euro filter (Casiez et al. 2012): heavy smoothing while a joint is still,
 * almost none while it moves fast, so jitter dies without lagging real motion.
 * Times are in milliseconds; cutoffs in Hz.
 */
const smoothing = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

export class OneEuro {
  constructor({ minCutoff = 1, beta = 0, dCutoff = 1 } = {}) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.reset();
  }

  reset() {
    this.at = null;
    this.value = 0;
    this.speed = 0;
  }

  filter(value, at) {
    if (this.at === null) {
      this.at = at;
      this.value = value;
      return value;
    }
    const dt = (at - this.at) / 1000;
    if (dt <= 0) return this.value;
    this.at = at;
    this.speed += smoothing(this.dCutoff, dt) * ((value - this.value) / dt - this.speed);
    this.value += smoothing(this.minCutoff + this.beta * Math.abs(this.speed), dt) * (value - this.value);
    return this.value;
  }
}
