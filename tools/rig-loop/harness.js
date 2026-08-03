// Headless rig harness: the game's real character, idle clip and TrackedPose, driven by recorded or
// synthetic landmark clips. window.rig.run(clip, { tune, frames }) → critic metrics (+ composite frames).
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { SittingPose } from '../../src/animation/SittingPose.js';
import { TrackedPose as Current, TUNE } from '../../src/animation/TrackedPose.js';
import { TrackedPose as Baseline } from '../../src/animation/TrackedPose.baseline.js';
import { toAvatarSpace } from '../../src/pose/PoseSource.js';
import { BodyPresence } from '../../src/pose/presence.js';
import { Critic } from './critic.js';

const W = 480, H = 480;
const out = document.getElementById('out');
const ctx = out.getContext('2d');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1f27);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(2, 4, 3); scene.add(sun);
const grid = new THREE.GridHelper(4, 16, 0x88aaff, 0x445066); scene.add(grid);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color: 0x2a3140, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -0.001; scene.add(floor);
const front = new THREE.PerspectiveCamera(35, 1, 0.1, 50); front.position.set(0, 1.15, 4.4); front.lookAt(0, 0.85, 0);
const side = new THREE.PerspectiveCamera(35, 1, 0.1, 50); side.position.set(4.4, 0.9, 0.2); side.lookAt(0, 0.8, 0);

const root = new THREE.Group(), tilt = new THREE.Group();
root.add(tilt); scene.add(root);
let model, sitting, mixer, pose, critic;
const defaults = JSON.parse(JSON.stringify(TUNE));

function deepAssign(target, source) {
  for (const [k, v] of Object.entries(source)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) deepAssign(target[k], v);
    else if (Array.isArray(v)) v.forEach((x, i) => { target[k][i] = x; });
    else target[k] = v;
  }
}

async function load() {
  const fbx = await new FBXLoader().loadAsync('/models/Standing Idle.fbx');
  fbx.scale.setScalar(0.01);
  fbx.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(fbx), size = new THREE.Vector3(), c = new THREE.Vector3();
  box.getSize(size);
  fbx.scale.setScalar(0.01 * (1.78 / size.y));
  fbx.updateMatrixWorld(true);
  box.setFromObject(fbx); box.getCenter(c);
  fbx.position.x -= c.x; fbx.position.z -= c.z; fbx.position.y -= box.min.y;
  fbx.traverse((n) => { if (n.isMesh) { n.frustumCulled = false; n.material = new THREE.MeshStandardMaterial({ color: 0xd9a066, roughness: 0.8 }); } });
  tilt.add(fbx);
  model = fbx;
  sitting = new SittingPose(fbx);
  mixer = new THREE.AnimationMixer(fbx);
  const clip = fbx.animations[0];
  if (clip) mixer.clipAction(clip).play();
}

const modules = {};
function fresh(tune, impl) {
  const TrackedPose = impl === 'baseline' ? Baseline : modules[impl] ?? Current;
  deepAssign(TUNE, defaults);
  if (tune) deepAssign(TUNE, tune);
  // Back to the bind pose, then a new tracker (fresh filters and state) on the same rig.
  for (const [bone, rest] of sitting.rest) { bone.quaternion.copy(rest.quaternion); bone.position.copy(rest.position); }
  tilt.updateMatrixWorld(true);
  pose = new TrackedPose(sitting, tilt);
  critic = new Critic({ bones: sitting.bones, tilt, axes: sitting.axes });
  critic.calibrateBind();
  mixer.setTime(0);
}

const LINKS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];
const imageCache = new Map();
async function frameImage(url) {
  if (!url) return null;
  if (!imageCache.has(url)) {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => null);
    imageCache.set(url, img);
  }
  return imageCache.get(url);
}

/** Camera panel: his frame (or a dark card for synthetic clips) with the keypoints and their visibility. */
async function drawCamera(f, label) {
  ctx.fillStyle = '#0d0f14'; ctx.fillRect(0, 0, W, H);
  const img = await frameImage(f.frame);
  let fit = { x: 0, y: 0, w: W, h: H };
  if (img?.naturalWidth) {
    const s = Math.min(W / img.naturalWidth, H / img.naturalHeight);
    fit = { w: img.naturalWidth * s, h: img.naturalHeight * s }; fit.x = (W - fit.w) / 2; fit.y = (H - fit.h) / 2;
    ctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
  }
  const P = (q) => [fit.x + q.x * fit.w, fit.y + q.y * fit.h];
  ctx.lineWidth = 3;
  for (const [a, b] of LINKS) {
    const pa = f.image[a], pb = f.image[b];
    if (!pa || !pb) continue;
    const v = Math.min(pa.visibility ?? 1, pb.visibility ?? 1);
    ctx.strokeStyle = v >= 0.5 ? '#3ce0a0' : 'rgba(255,90,90,0.6)';
    ctx.beginPath(); ctx.moveTo(...P(pa)); ctx.lineTo(...P(pb)); ctx.stroke();
  }
  for (const i of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]) {
    const q = f.image[i]; if (!q) continue;
    ctx.fillStyle = (q.visibility ?? 1) >= 0.5 ? (i >= 29 ? '#ffd23c' : '#ffffff') : '#ff5a5a';
    ctx.beginPath(); ctx.arc(...P(q), i >= 29 ? 5 : 4, 0, 7); ctx.fill();
  }
  ctx.fillStyle = '#fff'; ctx.fillText(label, 8, 16);
}

function drawAvatar(x, camera, label) {
  renderer.render(scene, camera);
  ctx.drawImage(renderer.domElement, x, 0, W, H);
  ctx.fillStyle = '#fff'; ctx.fillText(label, x + 8, 16);
}

window.rig = {
  ready: load().then(() => true),
  TUNE, defaults, get pose() { return pose; }, get critic() { return critic; }, get sitting() { return sitting; },
  /** Replay a clip. `frames`: indices to capture as composite JPEG data URLs. */
  async run(clip, { tune = null, frames = [], label = '', impl = 'current' } = {}) {
    if (impl.startsWith('/') && !modules[impl]) modules[impl] = (await import(/* @vite-ignore */ impl)).TrackedPose;
    fresh(tune, impl);
    const dt = 1 / (clip.fps ?? 30);
    const presence = new BodyPresence();
    // Settle the idle clip, then calibrate the critic on the untracked pose.
    for (let i = 0; i < 10; i++) { pose.restore(); mixer.update(dt); pose.apply(null, dt); }
    tilt.updateMatrixWorld(true);
    critic.calibrate();
    const shots = {};
    const want = new Set(frames);
    let at = 1000;
    for (let i = 0; i < clip.frames.length; i++) {
      const f = clip.frames[i];
      at += dt * 1000;
      let sample = null;
      if (f.world && f.image) {
        const avatar = toAvatarSpace({ at, aspect: f.aspect ?? 16 / 9, world: f.world, image: f.image }, clip.swap ?? false);
        const pres = presence.update(avatar.image, at);
        if (pres.present) sample = { ...avatar, presence: pres };
      }
      pose.restore();
      mixer.update(dt);
      sitting.apply(0, 0);
      pose.apply(sample, dt);
      tilt.updateMatrixWorld(true);
      if (sample) critic.frame(sample.world, sample.image.map((q) => q.visibility ?? 0), dt);
      if (want.has(i)) {
        await drawCamera(f, `${clip.name}${clip.synthetic ? ' (synthetic)' : ''} · frame ${i}`);
        drawAvatar(W, front, `avatar front ${label}`);
        drawAvatar(2 * W, side, 'avatar side');
        shots[i] = out.toDataURL('image/jpeg', 0.85);
      }
    }
    return { ...critic.result(), shots };
  }
};

/** MediaPipe pose on still frames (urls), with the game's lite model or `full`. Returns raw camera-space landmarks per frame. */
window.rig.landmarks = async (urls, { model = 'lite', video = true } = {}) => {
  const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
  const files = await FilesetResolver.forVisionTasks('/node_modules/@mediapipe/tasks-vision/wasm');
  const landmarker = await PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `/@fs${window.RIG_STATE}/models/pose_landmarker_${model}.task`, delegate: 'CPU' },
    runningMode: video ? 'VIDEO' : 'IMAGE', numPoses: 1
  });
  const out = [];
  let at = 0;
  for (const url of urls) {
    const img = new Image(); img.src = url; await img.decode();
    const bitmap = await createImageBitmap(img);
    const r = video ? landmarker.detectForVideo(bitmap, at += 100) : landmarker.detect(bitmap);
    out.push({ frame: url, aspect: bitmap.width / bitmap.height, image: r.landmarks[0] ?? null, world: r.worldLandmarks[0] ?? null });
    bitmap.close();
  }
  landmarker.close();
  return out;
};

/** Score a tune on the synthetic set, built in the page (clip × seed). Returns per-clip results. */
window.rig.evalSet = async ({ tune = null, impl = 'current', seeds = [1, 2, 3], moves = null } = {}) => {
  const { syntheticClip, MOVES } = await import('./clips.mjs');
  const out = [];
  for (const name of moves ?? Object.keys(MOVES)) for (const seed of seeds) {
    const r = await window.rig.run(syntheticClip(name, { seed }), { tune, impl });
    out.push({ name, seed, score: r.score, metrics: r.metrics });
  }
  return out;
};
