const windowMs = 5000;

export class FrameTiming {
  #frames = [];
  #drawCalls = null;

  #expire(now) {
    while (this.#frames.length && this.#frames[0] < now - windowMs) this.#frames.shift();
  }

  record(at, drawCalls) {
    this.#expire(at);
    this.#frames.push(at);
    this.#drawCalls = drawCalls;
  }

  snapshot(now) {
    this.#expire(now);
    const frames = this.#frames;
    const drawCalls = frames.length ? this.#drawCalls : null;
    if (frames.length < 2) {
      return { windowMs, p50Ms: null, p95Ms: null, fps: null, samples: 0, drawCalls };
    }
    const intervals = frames.slice(1).map((at, i) => at - frames[i]).sort((a, b) => a - b);
    const samples = intervals.length;
    const percentile = (p) => intervals[Math.ceil(p * samples) - 1];
    return {
      windowMs,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      fps: 1000 * samples / (frames.at(-1) - frames[0]),
      samples,
      drawCalls
    };
  }
}
