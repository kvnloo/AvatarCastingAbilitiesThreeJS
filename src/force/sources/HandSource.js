import { CameraSource } from './CameraSource.js';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export class HandSource {
  status = 'off';
  session = null;

  async start(emit, camera = new CameraSource()) {
    if (this.session) return;
    const session = new AbortController();
    const { signal } = session;
    this.session = session;
    this.status = 'loading hand model';
    try {
      const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks(WASM);
      signal.throwIfAborted();
      const options = { baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2 };
      let model;
      try {
        model = await HandLandmarker.createFromOptions(files, options);
      } catch {
        options.baseOptions.delegate = 'CPU';
        model = await HandLandmarker.createFromOptions(files, options);
      }
      if (signal.aborted) {
        model.close();
        return;
      }
      signal.addEventListener('abort', () => model.close(), { once: true });
      let last = -Infinity;
      const detect = (input, at) => {
        if (at - last < 28) return;
        last = at;
        const result = model.detectForVideo(input, at);
        emit(result.landmarks.map((hand, i) => ({
          side: result.handedness[i][0].categoryName,
          points: hand.map(({ x, y, z }) => [x, y, z])
        })), at);
      };
      await camera.run(detect, signal, (status) => { this.status = status; });
    } catch (err) {
      if (signal.aborted) return;
      console.warn('[HandSource]', err);
      this.stop(err.name === 'NotAllowedError' ? 'camera blocked' : 'camera unavailable');
    }
  }

  stop(status = 'off') {
    this.session?.abort();
    this.session = null;
    this.status = status;
  }
}
