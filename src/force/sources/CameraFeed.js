import { MjpegCameraSource } from './MjpegCameraSource.js';

export class CameraFeed {
  #listeners = new Set();
  #controller = null;
  #retry;
  #open;
  #retryMs;

  #source;

  constructor(open = (onFrame, signal, source) => new MjpegCameraSource(source).run(onFrame, signal), retryMs = 1000, source = 's22') {
    this.#open = open;
    this.#retryMs = retryMs;
    this.#source = source;
  }

  get source() { return this.#source; }

  // Switch phones at runtime: drop the current stream (one camera client at a time) and reconnect now.
  setSource(source) {
    if (source === this.#source) return;
    this.#source = source;
    clearTimeout(this.#retry);
    this.#retry = undefined;
    const controller = this.#controller;
    controller?.abort();
    if (!controller) this.#connect();
  }

  // The canvas is reused in place; null invalidates it until the next frame.
  subscribe(listener, signal) {
    if (signal.aborted) return;
    this.#listeners.add(listener);
    signal.addEventListener('abort', () => {
      this.#listeners.delete(listener);
      if (!this.#listeners.size) {
        clearTimeout(this.#retry);
        this.#retry = undefined;
        this.#controller?.abort();
      }
    }, { once: true });
    this.#connect();
  }

  async #connect() {
    if (this.#controller || this.#retry !== undefined || !this.#listeners.size) return;
    const controller = this.#controller = new AbortController();
    try {
      await this.#open((canvas, at) => {
        if (!controller.signal.aborted) {
          for (const listener of this.#listeners) listener(canvas, at);
        }
      }, controller.signal, this.#source);
    } catch {
      // Losing the camera is independent of game input and model lifetimes.
    } finally {
      this.#controller = null;
      if (this.#listeners.size) {
        this.#retry = setTimeout(() => {
          this.#retry = undefined;
          this.#connect();
        }, this.#retryMs);
        for (const listener of this.#listeners) listener(null);
      }
    }
  }
}

export const s22Feed = new CameraFeed();
/** The second phone: a side view for two-camera fusion (pose/fusion.js). */
export const s25Feed = new CameraFeed(undefined, undefined, 's25');
