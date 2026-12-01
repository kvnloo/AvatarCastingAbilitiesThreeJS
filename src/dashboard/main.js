import './dashboard.css';
import pipCss from '../ui/camera-viewport.css?inline';
import { mountCameraViewport } from '../ui/CameraViewport.js';
import { HandSource } from '../force/sources/HandSource.js';
import { dividerGrab } from './grab.js';

const el = (id) => document.getElementById(id);
const mode = el('mode'), picker = el('item'), stage = el('stage'), slider = el('divider');
const status = el('status'), camera = el('camera'), float = el('float');
const hand = el('hand'), approval = el('approval');
const grab = dividerGrab();
let items = [], displayed, preview, pip, tracking, watchdog;
let split = .5;

function move(value) {
  split = value;
  slider.value = Math.round(value * 100);
  stage.style.setProperty('--split', `${value * 100}%`);
}
function release() {
  clearTimeout(watchdog);
  grab.reset();
  hand.hidden = true;
  delete stage.dataset.grab;
}
function render() {
  const item = items.find(({ id }) => id === picker.value);
  const key = JSON.stringify(item);
  if (displayed === key) return;
  displayed = key;
  const compare = item?.kind === 'compare';
  const images = item && item.kind !== 'approval';
  release();
  move(.5);
  stage.hidden = !images;
  approval.hidden = item?.kind !== 'approval';
  el('empty').hidden = !!item;
  el('empty').textContent = mode.value === 'approval' ? 'No pending approvals to display. Answer in voice or Telegram.' : 'No review items in this view.';
  stage.toggleAttribute('data-compare', compare);
  el('before').src = images ? item.before : 'data:,';
  el('before').alt = images ? (compare ? item.beforeLabel : item.title) : '';
  el('after').src = compare ? item.after : 'data:,';
  el('after').alt = compare ? item.afterLabel : '';
  for (const id of ['after', 'line', 'divider', 'left-label', 'right-label']) el(id).hidden = !compare;
  if (compare) {
    el('left-label').textContent = item.beforeLabel;
    el('right-label').textContent = item.afterLabel;
  }
  approval.replaceChildren();
  if (!approval.hidden) {
    const title = document.createElement('h2');
    title.textContent = item.title;
    const list = document.createElement('dl');
    for (const label of ['What', 'Why', 'Risk', 'Undo', 'Choices']) {
      const term = document.createElement('dt'), detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = item[label.toLowerCase()];
      list.append(term, detail);
    }
    approval.append(title, list);
  }
}
function select() {
  const selected = picker.value;
  const options = items.filter(({ kind }) => kind === mode.value);
  const label = (item, i) => item.kind === 'approval' ? `Pending approval ${i + 1}` : item.title;
  if (JSON.stringify([...picker.options].map(({ value, text }) => [value, text])) !== JSON.stringify(options.map((item, i) => [item.id, label(item, i)]))) {
    picker.replaceChildren(...options.map((item, i) => new Option(label(item, i), item.id)));
  }
  if (options.some(({ id }) => id === selected)) picker.value = selected;
  picker.disabled = options.length === 0;
  render();
}
async function refresh() {
  try {
    const response = await fetch('/api/studio-review', { cache: 'no-store', signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error('Review feed unavailable');
    items = (await response.json()).filter((item) => item.kind !== 'approval' || item.until > Date.now());
    select();
  } catch {
    items = items.filter((item) => item.kind !== 'approval');
    select();
    if (!el('empty').hidden) el('empty').textContent = 'Review feed unavailable.';
  } finally { setTimeout(refresh, 2000); }
}
mode.addEventListener('change', () => { displayed = undefined; select(); });
picker.addEventListener('change', render);
for (const id of ['before', 'after']) el(id).addEventListener('error', () => {
  if (stage.hidden || el(id).hidden) return;
  stage.hidden = true;
  release();
  el('empty').hidden = false;
  el('empty').textContent = 'This review image could not be loaded.';
});
slider.addEventListener('input', () => move(Number(slider.value) / 100));
let pointer;
function pointerMove(event) {
  const { left, width } = stage.getBoundingClientRect();
  move(Math.max(0, Math.min(1, (event.clientX - left) / width)));
}
slider.addEventListener('pointerdown', (event) => {
  if (pointer !== undefined || event.button !== 0) return;
  event.preventDefault();
  slider.focus();
  release();
  pointer = event.pointerId;
  slider.setPointerCapture(pointer);
  pointerMove(event);
});
slider.addEventListener('pointermove', (event) => { if (pointer === event.pointerId) pointerMove(event); });
slider.addEventListener('lostpointercapture', () => { pointer = undefined; });
window.addEventListener('blur', release);
document.addEventListener('visibilitychange', release);

el('fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { status.textContent = 'Full screen is unavailable in this window.'; }
});
document.addEventListener('fullscreenchange', () => {
  el('fullscreen').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
});

function sample(hands, at) {
  if (stage.hidden || slider.hidden || !document.hasFocus() || pointer !== undefined || performance.now() - at > 350) return release();
  const frame = grab.sample(hands, split);
  if (!frame) return release();
  hand.hidden = false;
  hand.style.left = `${frame.x * 100}%`;
  hand.style.top = `${frame.y * 100}%`;
  stage.toggleAttribute('data-grab', frame.dragging);
  if (frame.dragging) move(frame.split);
  clearTimeout(watchdog);
  watchdog = setTimeout(release, 350);
}
function stopCamera() {
  pip?.close();
  preview?.destroy();
  tracking?.stop();
  preview = tracking = undefined;
  release();
  camera.textContent = 'Start S22';
  camera.setAttribute('aria-pressed', 'false');
  float.disabled = true;
  status.textContent = '';
}
camera.addEventListener('click', () => {
  if (preview) return stopCamera();
  tracking = new HandSource();
  preview = mountCameraViewport(tracking, null, { dashboard: true });
  tracking.start(sample);
  camera.textContent = 'Stop S22';
  camera.setAttribute('aria-pressed', 'true');
  float.disabled = !window.documentPictureInPicture;
  status.textContent = 'In Compare, open your fingers near the divider, then pinch and drag. You can also use a mouse or arrow keys.';
  if (float.disabled) status.textContent += ' Use desktop Chrome to float the camera.';
});
float.addEventListener('click', async () => {
  if (pip) return pip.close();
  const current = preview;
  float.disabled = true;
  try {
    const popup = await window.documentPictureInPicture.requestWindow({ width: 360, height: 203 });
    if (preview !== current) return popup.close();
    pip = popup;
    popup.document.title = 'Studio S22 camera';
    const style = popup.document.createElement('style');
    style.textContent = `${pipCss}\nbody { margin: 0; background: #10151e; } body > #s22-preview.dashboard-camera { inset: 0; width: 100%; height: 100%; border: 0; border-radius: 0; box-shadow: none; } #s22-preview canvas { object-fit: contain; }`;
    popup.document.head.append(style);
    popup.document.body.append(current.view);
    float.textContent = 'Close camera pop-up';
    popup.addEventListener('pagehide', () => {
      if (preview === current) document.body.append(current.view);
      pip = undefined;
      float.textContent = 'Float camera';
      float.disabled = !preview;
    }, { once: true });
  } catch { status.textContent = 'Chrome could not open the camera pop-up. The inline view is still available.'; }
  finally { float.disabled = !preview; }
});
void refresh();
