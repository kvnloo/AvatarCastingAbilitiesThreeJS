export class Immersive {
  constructor(canvas) {
    this.canvas = canvas;
    this.button = document.getElementById('immersive-toggle');
    this.hint = document.getElementById('immersive-hint');
    this.button.addEventListener('click', () => void this.toggle());
    canvas.addEventListener('dblclick', () => void this.toggle());
    window.addEventListener('keydown', (event) => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
          event.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (event.code === 'KeyI' || (event.key === 'Enter' && event.target === canvas)) {
        event.preventDefault();
        void this.toggle();
      } else if (event.key === 'Escape' && this.active) {
        void this.set(false);
      }
    });
    document.addEventListener('fullscreenchange', () => {
      const wasActive = document.body.classList.contains('immersive');
      document.body.classList.toggle('immersive', this.active);
      if (this.active && !wasActive) {
        this.canvas.focus({ preventScroll: true });
        this.showHint('Esc, I or Enter to exit');
      } else if (wasActive && !this.active) {
        clearTimeout(this.timer);
        this.hint.hidden = true;
        this.button.focus({ preventScroll: true });
      }
    });
  }

  get active() {
    return document.fullscreenElement === document.documentElement;
  }

  async toggle() {
    await this.set(!this.active);
  }

  async set(on, { remote = false } = {}) {
    if (this.active === on) return { active: on };
    if (on && (remote || !navigator.userActivation?.isActive)) {
      this.button.focus({ preventScroll: true });
      this.showHint('Press Enter or click Fullscreen');
      return { active: false, error: 'user_activation_required' };
    }
    try {
      if (on) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      else await document.exitFullscreen();
      return { active: this.active };
    } catch {
      this.showHint('Fullscreen unavailable');
      return { active: this.active, error: 'fullscreen_unavailable' };
    }
  }

  showHint(text) {
    clearTimeout(this.timer);
    this.hint.textContent = text;
    this.hint.hidden = false;
    this.timer = setTimeout(() => { this.hint.hidden = true; }, 2000);
  }
}
