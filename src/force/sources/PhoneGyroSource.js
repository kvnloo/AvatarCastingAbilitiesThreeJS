import { Euler, Quaternion, Vector3 } from 'three';
import { orientation } from '../SensorBus.js';

export function screenPose(alpha, beta, gamma, angle = 0) {
  if (![alpha, beta, gamma, angle].every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  return new Quaternion()
    .setFromEuler(new Euler(beta * rad, alpha * rad, -gamma * rad, 'YXZ'))
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2))
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -angle * rad)).toArray();
}

export function phoneSocketUrl(role, code) {
  const url = new URL('./body-phone', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = new URLSearchParams({ role, code });
  return url;
}

export class PhoneGyroSource {
  status = 'off';

  start(code, emit) {
    this.stop();
    if (!code) return;
    const ws = new WebSocket(phoneSocketUrl('game', code));
    this.ws = ws;
    this.status = 'connecting';
    ws.onopen = () => { if (this.ws === ws) this.status = 'waiting for phone'; };
    ws.onmessage = ({ data }) => {
      if (this.ws !== ws) return;
      const at = performance.now();
      try {
        const pose = JSON.parse(data);
        if (orientation(pose)) emit(pose, at);
      } catch { /* Ignore invalid wire data. */ }
    };
    ws.onclose = () => { if (this.ws === ws) this.stop('relay closed'); };
  }

  stop(status = 'off') {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.status = status;
  }
}
