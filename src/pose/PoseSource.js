import { s22Feed } from '../force/sources/CameraFeed.js';
import { BodyPresence, LIMBS } from './presence.js';


export const visible = (point) => point?.visibility >= 0.55;
const torso = [11, 12, 23, 24];

/** MediaPipe's left/right landmark pairs (0 is the nose, which has no twin). */
const twin = Array.from({ length: 33 }, (_, i) => i);
for (const [a, b] of [[1,4],[2,5],[3,6],[7,8],[9,10],[11,12],[13,14],[15,16],[17,18],
  [19,20],[21,22],[23,24],[25,26],[27,28],[29,30],[31,32]]) [twin[a], twin[b]] = [b, a];

/**
 * The single place camera space becomes avatar space. The rig, gestures and
 * skeleton HUD read the avatar as the player's reflection, so a raw (unmirrored)
 * camera frame is reflected here: sides swap and x flips. Net effect: the
 * player's right arm drives the avatar's right arm and casts from its right hand.
 * `swap` is the body scan's left/right lock: set when MediaPipe labelled his sides reversed.
 */
export function toAvatarSpace(data, swap = false) {
  const reflect = (points, flip) => twin.map((t, i) => ({ ...points[swap ? i : t], x: flip(points[swap ? i : t].x) }));
  return { ...data, image: reflect(data.image, (x) => 1 - x), world: reflect(data.world, (x) => -x) };
}

/** Camera-space preview frame with out-of-frame limbs blanked (presence is in avatar space). */
function hideAbsent(data, presence) {
  const hidden = new Set(Object.entries(presence.limbs).filter(([, limb]) => !limb.present)
    .flatMap(([name]) => LIMBS[name].points.map((i) => twin[i])));
  return hidden.size ? { ...data, image: data.image.map((p, i) => hidden.has(i) ? { ...p, visibility: 0 } : p) } : data;
}

export class PoseSource {
  sample = null;
  presence = new BodyPresence();
  session = null;
  retryAt = 0;
  /** Left/right lock from the body scan (calibration/bodyScan.js). */
  swap = false;
  #preview = null;

  /** One tracker per phone: `feed` is its CameraFeed, `name` labels its status. */
  constructor(feed = s22Feed, name = 'S22') {
    this.feed = feed;
    this.name = name;
    this.status = `Starting ${name}…`;
  }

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
    return this.presence.body.present && this.sample && now - this.sample.at < 350 ? this.sample : null;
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
      this.status = `Connecting to ${this.name}…`;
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
        const full = data.world?.length === 33 && data.image?.length === 33;
        const avatar = full ? toAvatarSpace(data, this.swap) : null;
        const presence = this.presence.update(avatar?.image, data.at);
        this.#preview?.(full && presence.present ? hideAbsent(data, presence) : null);
        // A frame that loses the torso keeps the last good sample until read() ages
        // it out, so one bad frame doesn't snap the whole body to idle and back.
        if (full && presence.present && torso.every((i) => visible(data.image[i]))) {
          this.sample = { ...avatar, presence };
        }
        this.status = !presence.present && presence.epoch ? 'Out of frame · step back in' : 'Step back until shoulders and hips are visible';
      };
      this.feed.subscribe(async (canvas, at) => {
        if (!canvas) {
          droppedAt = performance.now();
          this.sample = null;
          this.presence.drop();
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
    this.status = `${this.name} tracking unavailable · retrying`;
  }

  stop() {
    this.session?.abort();
    this.session = null;
    this.sample = null;
    this.presence.drop();
    this.#preview?.(null);
  }
}
