import worklet from './spell-mic.js?url';
import { ENDPOINT_TAIL_MS, pcmWav, replayPcm } from './voice.js';

export class SpellVoice {
  ready = false;
  capture = null;

  warm(emit) {
    if (this.worker) return;
    this.worker = new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => emit({ ...data, verdictAt: performance.now() });
  }

  async open() {
    if (this.ready) return;
    if (this.session) throw new Error('Microphone is already opening.');
    const session = this.session = new AbortController();
    const context = this.context = new AudioContext({ sampleRate: 16000 });
    try {
      await context.resume();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (session.signal.aborted) { stream.getTracks().forEach((track) => track.stop()); return; }
      this.stream = stream;
      await context.audioWorklet.addModule(worklet);
      session.signal.throwIfAborted();
      const mic = new AudioWorkletNode(context, 'spell-mic');
      const silent = context.createGain();
      silent.gain.value = 0;
      context.createMediaStreamSource(stream).connect(mic).connect(silent).connect(context.destination);
      mic.port.onmessage = ({ data }) => this.frame(data);
      this.ready = true;
    } catch (error) {
      if (this.session === session) this.closeMic();
      throw error;
    }
  }

  arm(attempt) {
    this.capture = { id: attempt.id, armedAt: attempt.start, frames: [], lastLoud: -Infinity, streak: 0 };
  }

  frame({ pcm, index, end }) {
    const a = this.capture;
    if (!a || this.context.sampleRate !== 16000) return;
    const stamp = this.context.getOutputTimestamp();
    const at = stamp.performanceTime + (end - stamp.contextTime) * 1000;
    if (at <= a.armedAt) return;
    if (a.next !== undefined && a.next !== index) { this.capture = null; return; }
    a.next = index + pcm.length;
    a.start ??= at - 20;
    const rms = Math.sqrt(pcm.reduce((sum, x) => sum + x * x, 0) / pcm.length);
    if (rms > 0.009) {
      a.streak++;
      if (a.streak >= 2) a.lastLoud = at;
    } else a.streak = 0;
    a.frames.push(pcm);
    if ((Number.isFinite(a.lastLoud) && at - a.lastLoud >= ENDPOINT_TAIL_MS) || a.frames.length === 210) this.finish();
  }

  finish() {
    const a = this.capture;
    this.capture = null;
    if (!a?.frames.length) return;
    const pcm = new Float32Array(a.frames.length * 320);
    a.frames.forEach((f, i) => pcm.set(f, i * 320));
    this.score(a.id, pcm, a.start);
  }

  score(id, pcm, start) {
    this.worker.postMessage({ id, pcm, start, submittedAt: performance.now() }, [pcm.buffer]);
  }

  async readFixture(file) {
    if (file.size > 145000) throw new Error('Replay audio is limited to 4.5 seconds.');
    return replayPcm(pcmWav(await file.arrayBuffer()));
  }

  closeMic() {
    this.session?.abort();
    this.session = null;
    this.ready = false;
    this.capture = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.context?.close().catch(() => {});
    this.context = null;
  }

  stop() {
    this.closeMic();
    this.worker?.terminate();
    this.worker = null;
  }
}
