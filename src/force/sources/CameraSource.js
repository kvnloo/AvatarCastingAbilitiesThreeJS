import { s22Feed } from './CameraFeed.js';

export class CameraSource {
  async run(onFrame, signal, status) {
    if (__S22_CONFIGURED__) {
      status('Waiting for S22 camera');
      return new Promise((resolve) => {
        if (signal.aborted) return resolve();
        signal.addEventListener('abort', resolve, { once: true });
        s22Feed.subscribe((canvas, at) => {
          status(canvas ? 'S22 / MJPEG' : 'S22 camera reconnecting');
          if (canvas) onFrame(canvas, at);
        }, signal);
      });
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
