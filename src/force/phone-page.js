import { phoneSocketUrl, screenPose } from './sources/PhoneGyroSource.js';

const code = document.querySelector('#code');
const button = document.querySelector('#stream');
const state = document.querySelector('#state');
let socket;
let pending = false;
let last = -Infinity;
let timer;

function stop(message) {
  const ws = socket;
  socket = null;
  ws?.close();
  clearTimeout(timer);
  button.textContent = 'Start motion';
  state.textContent = message;
}

button.addEventListener('click', async () => {
  if (pending) return;
  if (socket) return stop('Not streaming');
  if (!isSecureContext || !window.DeviceOrientationEvent) return stop('Open this page over trusted HTTPS in a motion-capable browser.');
  if (!code.value) return stop('Enter the session code.');
  pending = true;
  try {
    if (typeof DeviceOrientationEvent.requestPermission === 'function' &&
        await DeviceOrientationEvent.requestPermission() !== 'granted') return stop('Motion access denied');
    const ws = new WebSocket(phoneSocketUrl('phone', code.value));
    socket = ws;
    button.textContent = 'Stop motion';
    state.textContent = 'Connecting…';
    ws.onopen = () => {
      if (socket !== ws) return;
      state.textContent = 'Waiting for motion data…';
      timer = setTimeout(() => {
        if (state.textContent === 'Waiting for motion data…') state.textContent = 'No motion data. Check browser motion permissions.';
      }, 3000);
    };
    ws.onclose = () => { if (socket === ws) stop('Relay closed. Check the code and dev server.'); };
  } catch {
    stop('Could not start motion');
  } finally {
    pending = false;
  }
});

window.addEventListener('deviceorientation', ({ alpha, beta, gamma }) => {
  const now = performance.now();
  if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount || now - last < 16) return;
  const pose = screenPose(alpha, beta, gamma, screen.orientation?.angle ?? 0);
  if (!pose) return;
  socket.send(JSON.stringify(pose));
  last = now;
  state.textContent = 'Streaming orientation';
});
window.addEventListener('pagehide', () => stop('Not streaming'));
