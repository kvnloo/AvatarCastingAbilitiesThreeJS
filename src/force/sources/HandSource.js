import { MjpegCameraSource } from './MjpegCameraSource.js';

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
      worker.onerror = () => this.stop('tracking worker failed');
      worker.onmessage = ({ data }) => {
        busy = false;
        if (signal.aborted) return;
        if (data.error) this.stop('tracking failed');
        else emit(data.hands, data.at);
      };
      const detect = async (input, at) => {
        if (busy || at - last < 28 || signal.aborted) return;
        last = at;
        busy = true;
        try {
          const bitmap = await createImageBitmap(input);
          if (signal.aborted) bitmap.close();
          else worker.postMessage({ bitmap, at }, [bitmap]);
        } catch (err) {
          busy = false;
          if (!signal.aborted) this.stop('camera frame unavailable');
        }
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
