// The desktop's pinned phone panel (JarvisCam in rift-jarvis loads camera-panel.html in a web view).
// It is the game's own camera card, not a lookalike: same CameraViewport, same CSS, same skeleton,
// tracked by its own PoseSource on that phone's camhub feed (camhub turns a phone upright if needed).
import { CameraFeed } from '../force/sources/CameraFeed.js';
import { PoseSource } from '../pose/PoseSource.js';
import { mountCameraViewport } from './CameraViewport.js';
import './camera-panel.css';

const HUB = 'http://127.0.0.1:18790';

/**
 * camhub's MJPEG through an <img>. JarvisCam's web view is WebKit, whose network layer splits
 * multipart/x-mixed-replace itself, so the game's fetch-based reader never sees the stream there;
 * an <img> plays it natively. Frames are copied to a canvas (camhub allows CORS, so it stays
 * readable for pose and the dark-frame probe). camhub's /status catches a stalled phone, so the card
 * shows "reconnecting" and CameraFeed retries, as in the game.
 */
const imageFeed = (cam) => (onFrame, signal) => new Promise((resolve, reject) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let raf = 0, drawn = 0, poll = 0;
  const stop = (why) => {
    cancelAnimationFrame(raf);
    clearInterval(poll);
    img.src = '';
    reject(new Error(why));
  };
  signal.addEventListener('abort', () => stop('aborted'), { once: true });
  img.onerror = () => stop(`${cam} stream error`);
  const draw = (now) => {
    raf = requestAnimationFrame(draw);
    if (!img.naturalWidth || now - drawn < 30) return;
    drawn = now;
    if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
    }
    ctx.drawImage(img, 0, 0);
    onFrame(canvas, now);
  };
  poll = setInterval(async () => {
    const age = await fetch(`${HUB}/status`, { cache: 'no-store', signal: AbortSignal.timeout(1500) })
      .then((r) => r.json()).then((s) => s[cam]?.last_frame_age_s).catch(() => null);
    if (age == null || age > 2.5) stop(`${cam} stalled`);
  }, 2000);
  img.src = `${HUB}/${cam}?t=${Date.now()}`;
  raf = requestAnimationFrame(draw);
});

const cam = ['s22', 's25'].includes(new URLSearchParams(location.search).get('cam')) ? new URLSearchParams(location.search).get('cam') : 's25';
const feed = new CameraFeed(imageFeed(cam), 1000, cam);
const name = cam.toUpperCase();

const pose = new PoseSource(feed, name);
const card = mountCameraViewport(null, pose, { dashboard: true, feed, name });
card.view.classList.add('panel-camera');

// The card shows the skeleton whenever he's in view, like the in-app card while tracking.
const tick = () => {
  pose.read(performance.now(), true);
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

/** JarvisCam sets the gesture state (idle | armed | kill) so the border keeps showing it. */
window.jarvisState = (state) => {
  if (document.documentElement.dataset.jarvis !== state) document.documentElement.dataset.jarvis = state;
};

/** For receipts: what the panel shows and whether a body is tracked (JarvisCam /snapshot reads it). */
window.panelState = () => {
  const image = pose.sample?.image;
  const y = (...ids) => image && +(ids.reduce((sum, i) => sum + image[i].y, 0) / ids.length).toFixed(3);
  const [nose, shoulders, hips] = [y(0), y(11, 12), y(23, 24)];
  return {
    cam: name, state: card.view.dataset.state, status: pose.status,
    tracked: !!pose.sample, presence: pose.presence.body.present,
    // Image y grows downward: upright means nose above shoulders above hips.
    pose: image ? { nose, shoulders, hips, upright: nose < shoulders && shoulders < hips } : null
  };
};
