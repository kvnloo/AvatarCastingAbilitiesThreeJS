import { s22Feed } from './CameraFeed.js';
import { HandPresence } from '../../pose/presence.js';

export class HandSource {
  status = 'off';
  presence = new HandPresence();
  session = null;
  #tracker = null;
  #emit = null;
  #preview = null;

  preview(emit) {
    this.#preview = emit;
    void this.#startTracker();
    return () => {
      if (this.#preview !== emit) return;
      this.#preview = null;
      if (!this.session) this.stop();
    };
  }

  start(emit) {
    if (this.session) return;
    this.session = new AbortController();
    this.#emit = emit;
    return this.#startTracker();
  }

  async #startTracker() {
    if (this.#tracker) return;
    const tracker = this.#tracker = new AbortController();
    const { signal } = tracker;
    this.status = 'loading hand model';
    try {
      const [{ default: vision }, { default: runner }] = await Promise.all([
        import('../../../node_modules/@mediapipe/tasks-vision/vision_bundle.cjs?raw'),
        import('./hand.worker.js?raw')
      ]);
      signal.throwIfAborted();
      const url = URL.createObjectURL(new Blob(['self.exports = {};\n', vision, '\n', runner], { type: 'text/javascript' }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      signal.addEventListener('abort', () => worker.terminate(), { once: true });
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve();
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage({});
      });
      signal.throwIfAborted();
      let last = -Infinity;
      let busy = false;
      let droppedAt = -Infinity;
      worker.onerror = () => this.#fail('tracking worker failed');
      worker.onmessage = ({ data }) => {
        busy = false;
        if (signal.aborted) return;
        if (data.error) this.#fail('tracking failed');
        else if (data.at > droppedAt) {
          // Only hands that are (still) in frame: a hand leaving stops just that hand.
          const hands = this.presence.filter(data.hands, data.at);
          this.latest = { hands, at: data.at };
          this.#preview?.(hands, data.at);
          this.#emit?.(hands, data.at);
        }
      };
      const detect = async (input, at) => {
        if (signal.aborted || busy || at - last < 28) return;
        last = at;
        busy = true;
        try {
          const bitmap = await createImageBitmap(input);
          if (signal.aborted) bitmap.close();
          else worker.postMessage({ bitmap, at }, [bitmap]);
        } catch {
          if (!signal.aborted) this.#fail('camera frame unavailable');
        }
      };
      if (!__S22_CONFIGURED__) {
        await this.#startLocalCamera(detect, signal);
        return;
      }
      this.status = 'waiting for MJPEG';
      s22Feed.subscribe((canvas, at) => {
        if (!canvas) {
          droppedAt = performance.now();
          this.presence = new HandPresence();
          this.status = 'camera reconnecting';
          this.#preview?.([], droppedAt);
          this.#emit?.([], droppedAt);
          return;
        }
        this.status = 'MJPEG live';
        void detect(canvas, at);
      }, signal);
    } catch (err) {
      if (!signal.aborted) {
        console.warn('[HandSource]', err);
        this.#fail(err.name === 'NotAllowedError' ? 'camera blocked' : 'tracking unavailable');
      }
    }
  }

  async #startLocalCamera(detect, signal) {
    this.status = 'opening local camera';
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
    const release = () => stream.getTracks().forEach((track) => track.stop());
    if (signal.aborted) {
      release();
      return;
    }
    const video = Object.assign(document.createElement('video'), {
      srcObject: stream, muted: true, playsInline: true, className: 'force-cam'
    });
    document.body.append(video);
    signal.addEventListener('abort', () => { release(); video.remove(); }, { once: true });
    await video.play();
    signal.throwIfAborted();
    this.status = 'local camera live';
    const frame = (at) => {
      if (signal.aborted) return;
      void detect(video, at);
      video.requestVideoFrameCallback(frame);
    };
    video.requestVideoFrameCallback(frame);
    stream.getVideoTracks()[0].addEventListener('ended', () => this.#fail('camera ended'), { signal });
  }

  #fail(status) {
    this.#tracker?.abort();
    this.#tracker = null;
    this.#preview?.([], performance.now());
    this.#emit?.([], performance.now());
    this.stop(status);
  }

  stop(status = 'off') {
    this.session?.abort();
    this.session = null;
    this.#emit = null;
    if (this.#preview && this.#tracker) return;
    this.#tracker?.abort();
    this.#tracker = null;
    this.status = status;
  }
}