import { MjpegCameraSource } from './MjpegCameraSource.js';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export class HandSource {
  status = 'off';
  session = null;

  async start(emit) {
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
      try {
        this.status = 'waiting for MJPEG';
        await new MjpegCameraSource().run((canvas, at) => {
          detect(canvas, at);
          this.status = 'MJPEG live';
        }, signal);
      } catch (err) {
        signal.throwIfAborted();
        console.info('[HandSource] MJPEG unavailable; trying local camera', err.message);
      }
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
      document.body.appendChild(video);
      signal.addEventListener('abort', () => { release(); video.remove(); }, { once: true });
      await video.play();
      signal.throwIfAborted();
      this.status = 'local camera live';
      const frame = (now) => {
        if (signal.aborted) return;
        try {
          detect(video, now);
          video.requestVideoFrameCallback(frame);
        } catch (err) {
          console.warn('[HandSource]', err);
          this.stop('tracking failed');
        }
      };
      video.requestVideoFrameCallback(frame);
      stream.getVideoTracks()[0].addEventListener('ended', () => this.stop('camera ended'), { signal });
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
