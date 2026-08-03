/**
 * Muse S via the local NeuroSkill daemon.
 *
 * The daemon pairs the headset, computes band powers and composite scores and
 * broadcasts `EegBands` at ~4 Hz on `/v1/events`. `EegBands` is a high-rate
 * event, so it must be opted into with a `subscribe` command.
 *
 * The browser connects to `/neuro/...` on the Vite dev server, which proxies to
 * the daemon and attaches the bearer token server-side (see vite.config.js), so
 * the token never reaches page JavaScript.
 */
export class NeuroSkillSource {
  constructor(url = defaultUrl()) {
    this.url = url;
    this.status = 'connecting';
    this._queue = [];
    this._lifetime = new AbortController();
    this._lastSample = 0;
    this._connect();
  }

  async _connect() {
    const { signal } = this._lifetime;
    let ws;
    try {
      const response = await fetch('./neuro/availability', { signal });
      const available = response.ok && (await response.json()).available === true;
      signal.throwIfAborted();
      if (!available) {
        this.status = 'not installed';
        return;
      }
      ws = new WebSocket(this.url);
    } catch {
      if (!signal.aborted) this.status = 'not installed';
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.status = 'waiting for headset';
      ws.send(JSON.stringify({ command: 'subscribe', events: ['EegBands'] }));
    };
    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === 'DeviceDisconnected') {
        this.status = 'waiting for headset';
        this._queue.length = 0;
      }
      if (msg.type !== 'EegBands' || !msg.payload) return;
      const p = msg.payload;
      if (!Number.isFinite(p.focus ?? p.engagement)) return;
      this._lastSample = performance.now();
      this.status = 'live';
      this._queue.push({ at: this._lastSample, data: {
        focus: p.focus ?? p.engagement,
        stillness: p.stillness,
        hr: p.hr,
        relaxation: p.relaxation
      } });
      if (this._queue.length > 32) this._queue.shift();
    };
    ws.onclose = () => { if (!signal.aborted) this.status = 'daemon offline'; };
  }

  update(_dt, emit) {
    if (this.status === 'live' && performance.now() - this._lastSample > 3000) {
      this.status = 'waiting for headset';
    }
    for (const { data, at } of this._queue) emit(data, at);
    this._queue.length = 0;
  }

  dispose() {
    this._lifetime.abort();
    this.ws?.close();
  }
}

function defaultUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/neuro/v1/events`;
}
