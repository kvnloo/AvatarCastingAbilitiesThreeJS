import { MjpegCameraSource } from './MjpegCameraSource.js';

/** One producer for the active camera consumer, with the same MJPEG → webcam fallback in both modes. */
export class CameraSource {
  async run(onFrame, signal, status) {
    try {
      status('Waiting for S22 camera');
      await new MjpegCameraSource().run((canvas, at) => {
        status('S22 / MJPEG');
        onFrame(canvas, at);
      }, signal);
    } catch {
      signal.throwIfAborted();
    }
    status('Opening local camera');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
    const video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true });
    try {
      signal.throwIfAborted();
      await video.play();
      signal.throwIfAborted();
      status('Local camera');
      await new Promise((resolve, reject) => {
        const track = stream.getVideoTracks()[0];
        if (track.readyState === 'ended') return reject(new Error('Camera ended'));
        signal.addEventListener('abort', resolve, { once: true });
        track.addEventListener('ended', () => reject(new Error('Camera ended')), { signal });
        const frame = (now) => {
          if (signal.aborted) return;
          try {
            onFrame(video, now);
            video.requestVideoFrameCallback(frame);
          } catch (error) { reject(error); }
        };
        video.requestVideoFrameCallback(frame);
      });
    } finally {
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    }
  }
}
