import { sfx } from './sfxManifest.js';

const elements = ['fire', 'water', 'earth', 'wind'];
const cues = {
  charge: { at: 0, length: 0.27, level: 0.25, lowpass: 700 },
  release: { at: 2, length: 0.58, level: 0.65, lowpass: 4200 },
  impact: { at: 4, length: 0.44, level: 1.0, lowpass: 2400 },
  aftermath: { at: 6, length: 0.95, level: 0.4, lowpass: 1100 }
};
const pitches = { punch: 1.18, push: 0.92, lift: 1.08, pull: 0.82 };
export const AUDIO_KEY = 'bending.audio';

export class AudioEngine {
  buffers = new Map();
  voices = new Set();
  offsets = new Map();
  constructor() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(AUDIO_KEY)); } catch {}
    this.setPreferences({ muted: saved?.muted === true,
      volume: Number.isFinite(saved?.volume) ? Math.max(0, Math.min(1, saved.volume)) : 0.68 });
  }

  get enabled() { return !this.preferences.muted; }

  setPreferences(preferences) {
    this.preferences = preferences;
    if (this.master) this.master.gain.value = preferences.muted ? 0 : preferences.volume;
    try { localStorage.setItem(AUDIO_KEY, JSON.stringify(preferences)); } catch {}
  }

  async toggle() {
    this.setPreferences({ ...this.preferences, muted: this.enabled });
    if (this.enabled) void this.unlock();
    return this.enabled;
  }

  async unlock() {
    if (this.loading || (this.context?.state === 'running' && this.buffers.size === elements.length)) return;
    this.loading = true;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.capture = this.context.createMediaStreamDestination();
        const limiter = this.context.createDynamicsCompressor();
        this.master.connect(limiter);
        limiter.connect(this.context.destination);
        limiter.connect(this.capture);
        this.master.gain.value = this.enabled ? this.preferences.volume : 0;
      }
      await this.context.resume();
      await Promise.all(elements.map(async (element) => {
        if (this.buffers.has(element)) return;
        const response = await fetch(`${import.meta.env.BASE_URL}audio/${element}.m4a`);
        if (!response.ok) throw new Error(`Foley file unavailable: ${element}`);
        this.buffers.set(element, await this.context.decodeAudioData(await response.arrayBuffer()));
      }));
    } catch (error) {
      console.warn('[foley]', error);
    } finally {
      this.loading = false;
    }
  }

  /** A generated slot sound, loaded on first use and reloaded when its manifest file changes. */
  slot(key) {
    const entry = sfx[key];
    if (!entry || !this.context) return null;
    this.slots ??= new Map();
    const held = this.slots.get(key);
    if (held?.file === entry.file) return held.buffer;
    if (held?.loading === entry.file) return held.buffer ?? null;
    this.slots.set(key, { ...held, loading: entry.file });
    fetch(`${import.meta.env.BASE_URL}${entry.file}`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((data) => this.context.decodeAudioData(data))
      .then((buffer) => this.slots.set(key, { file: entry.file, buffer }))
      .catch((error) => { console.warn('[foley] slot', key, error); this.slots.set(key, held ?? {}); });
    return held?.buffer ?? null;
  }

  play(element, phase, power = 1, pan = 0, focus = 0.5, gesture) {
    const generated = this.slot(`${element}-${phase}`);
    if (generated && this.enabled && cues[phase] && this.voices.size < 16) {
      return this.playGenerated(generated, cues[phase], power, pan, gesture);
    }
    const buffer = this.buffers.get(element);
    const cue = cues[phase];
    if (!this.enabled || !buffer || !cue || this.voices.size >= 16) return;
    const c = this.context;
    const source = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const panner = c.createStereoPanner();
    const gain = c.createGain();
    source.buffer = buffer;
    source.playbackRate.value = (pitches[gesture] ?? 1) * 2 ** ((Math.random() * 4 - 2) / 12);
    filter.frequency.value = cue.lowpass * (0.75 + focus * 0.5);
    panner.pan.value = pan * 0.7;
    const key = `${element}:${phase}`;
    const variation = ((this.offsets.get(key) ?? -1) + 1) % 3;
    this.offsets.set(key, variation);
    const duration = cue.length / source.playbackRate.value;
    const now = c.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(cue.level * power, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter).connect(panner).connect(gain).connect(this.master);
    this.voices.add(source);
    source.onended = () => {
      this.voices.delete(source);
      gain.disconnect();
    };
    source.start(now, cue.at + variation * 0.28, cue.length);
  }

  playGenerated(buffer, cue, power, pan, gesture) {
    const c = this.context;
    const source = c.createBufferSource();
    const panner = c.createStereoPanner();
    const gain = c.createGain();
    source.buffer = buffer;
    source.playbackRate.value = (pitches[gesture] ?? 1) * 2 ** ((Math.random() * 2 - 1) / 12);
    panner.pan.value = pan * 0.7;
    gain.gain.value = Math.min(1.2, (0.35 + cue.level * 0.65) * power);
    source.connect(panner).connect(gain).connect(this.master);
    this.voices.add(source);
    source.onended = () => { this.voices.delete(source); gain.disconnect(); };
    source.start();
  }

  dispose() {
    this.context?.close();
  }
}
