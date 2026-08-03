export const IMMERSIVE_KEY = 'bending.immersive';

export class Immersive {
  constructor(canvas, unlockAudio) {
    this.canvas = canvas;
    this.button = document.getElementById('immersive-toggle');
    this.hint = document.getElementById('immersive-hint');
    this.setPreference(document.documentElement.dataset.immersive !== 'off');
    this.button.addEventListener('click', () => void this.set(!this.enabled));
    canvas.addEventListener('dblclick', () => {
      if (performance.now() - (this.enteredAt ?? -Infinity) > 600) void this.set(!this.enabled);
    });
    const firstInput = (event) => {
      if (!event.isTrusted || !navigator.userActivation?.isActive || event.repeat) return;
      unlockAudio();
      if (!this.enabled || this.active || this.entering || event.key === 'Escape' ||
          event.target.closest?.('#bending-tutorial, #game-tools, #body-scan')) return;
      if (event.type === 'keydown' && event.code !== 'KeyV') {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      void this.set(true);
    };
    for (const type of ['keydown', 'pointerdown', 'pointerup', 'click']) {
      window.addEventListener(type, firstInput, { capture: true });
    }
    window.addEventListener('keydown', (event) => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
          event.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (event.code === 'KeyI' || (event.key === 'Enter' && event.target === canvas)) {
        event.preventDefault();
        void this.set(!this.enabled);
      } else if (event.key === 'Escape' && this.enabled) {
        void this.set(false);
      }
    });
    document.addEventListener('fullscreenchange', () => {
      if (this.active) {
        this.enteredAt = performance.now();
        this.canvas.focus({ preventScroll: true });
        this.showHint('Esc, I or Enter to exit');
      } else if (this.enteredAt !== undefined) {
        this.setPreference(false);
        clearTimeout(this.timer);
        this.hint.hidden = true;
        this.button.focus({ preventScroll: true });
      }
    });
  }

  get active() {
    return document.fullscreenElement === document.documentElement;
  }

  setPreference(on) {
    this.enabled = on;
    document.documentElement.dataset.immersive = on ? 'on' : 'off';
    try { localStorage.setItem(IMMERSIVE_KEY, on ? 'on' : 'off'); } catch {}
  }

  async set(on, { remote = false } = {}) {
    if (on && this.active) return { active: true };
    if (on && (remote || !navigator.userActivation?.isActive)) {
      this.setPreference(true);
      this.showHint('Press any key or click for fullscreen');
      return { active: false, armed: true, error: 'user_activation_required' };
    }
    this.setPreference(on);
    if (!on && !this.active) return { active: false };
    try {
      this.entering = on;
      if (on) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      else await document.exitFullscreen();
      return { active: this.active };
    } catch {
      this.showHint('Browser fullscreen unavailable. Press Esc for controls.');
      return { active: this.active, error: 'fullscreen_unavailable' };
    } finally {
      this.entering = false;
    }
  }

  showHint(text) {
    clearTimeout(this.timer);
    this.hint.textContent = text;
    this.hint.hidden = false;
    this.timer = setTimeout(() => { this.hint.hidden = true; }, 2000);
  }
}
