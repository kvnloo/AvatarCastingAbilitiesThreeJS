import { s22Feed } from '../force/sources/CameraFeed.js';


export const visible = (point) => point?.visibility >= 0.55;
const torso = [11, 12, 23, 24];

export class PoseSource {
  status = 'Starting S22…';
  sample = null;
  session = null;
  retryAt = 0;
  #preview = null;

  /** Every pose frame (even without a full torso) for the camera overlay; null on drop. */
  preview(emit) {
    this.#preview = emit;
  }

  read(now, enabled) {
    if (!enabled) {
      this.stop();
      return null;
    }
    if (!this.session && now >= this.retryAt) void this.start();
    return this.sample && now - this.sample.at < 350 ? this.sample : null;
  }

  async start() {
    const session = new AbortController();
    const { signal } = session;
    this.session = session;
    this.status = 'Loading pose model…';
    let watchdog;
    try {
      const [{ default: vision }, { default: runner }, { default: wasmLoader }, { default: wasmBinary }] = await Promise.all([
        import('../../node_modules/@mediapipe/tasks-vision/vision_bundle.cjs?raw'),
        import('./pose.worker.js?raw'),
        import('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'),
        import('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url')
      ]);
      signal.throwIfAborted();
      const url = URL.createObjectURL(new Blob(['self.exports = {};\n', vision, '\n', runner], { type: 'text/javascript' }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      signal.addEventListener('abort', () => {
        clearTimeout(watchdog);
        worker.terminate();
      }, { once: true });
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        watchdog = setTimeout(() => reject(new Error('Pose model timed out')), 20000);
        worker.onerror = (event) => reject(new Error(event.message));
        worker.onmessage = ({ data }) => data.ready ? resolve() : reject(new Error(data.error));
        worker.postMessage({ files: {
          wasmLoaderPath: new URL(wasmLoader, location.href).href,
          wasmBinaryPath: new URL(wasmBinary, location.href).href
        } });
      });
      clearTimeout(watchdog);
      signal.throwIfAborted();
      this.status = 'Connecting to S22…';
      let busy = false;
      let last = -Infinity;
      let droppedAt = -Infinity;
      worker.onerror = (event) => this.fail(event.message);
      worker.onmessage = ({ data }) => {
        if (signal.aborted) return;
        clearTimeout(watchdog);
        busy = false;
        if (data.error) return this.fail(data.error);
        if (data.at <= droppedAt) return;
        this.#preview?.(data.image?.length === 33 ? data : null);
        this.sample = data.world?.length === 33 && data.image?.length === 33 && torso.every((i) => visible(data.image[i])) ? data : null;
        this.status = 'Step back until shoulders and hips are visible';
      };
      s22Feed.subscribe(async (canvas, at) => {
        if (!canvas) {
          droppedAt = performance.now();
          this.sample = null;
          this.#preview?.(null);
          this.status = 'Camera reconnecting…';
          return;
        }
        if (busy || at - last < 30) return;
        busy = true;
        last = at;
        watchdog = setTimeout(() => this.fail('Pose inference timed out'), 2000);
        try {
          const bitmap = await createImageBitmap(canvas);
          if (signal.aborted) bitmap.close();
          else worker.postMessage({ bitmap, at }, [bitmap]);
        } catch (err) {
          if (!signal.aborted) this.fail(err.message);
        }
      }, signal);
    } catch (error) {
      if (!signal.aborted) this.fail(error.message);
    }
  }

  fail(message) {
    console.warn('[PoseSource]', message);
    this.stop();
    this.retryAt = performance.now() + 3000;
    this.status = 'S22 tracking unavailable · retrying';
  }

  stop() {
    this.session?.abort();
    this.session = null;
    this.sample = null;
    this.#preview?.(null);
  }
}
