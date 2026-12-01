import { ELEMENTS, ELEMENT_META } from '../config/settings.js';
import { ELEMENT_SIGILS } from '../ui/glyphs.js';
import './form-hud.css';

/**
 * The element his form is bending, as a small pill at the bottom centre of the game.
 * Read-only (no picker). Lives directly under <body> so it stays visible in immersive view.
 * `set()` is called every frame and touches the DOM only when what is shown changes;
 * glyphs crossfade so a switch blends instead of snapping.
 */
export class FormHUD {
  constructor(parent = document.body) {
    const root = this.root = document.createElement('div');
    root.id = 'form-hud';
    root.setAttribute('role', 'status');
    root.setAttribute('aria-label', 'Element from your form');
    root.innerHTML = `
      <span class="form-hud__stack">${ELEMENTS.map((element) => {
        const meta = ELEMENT_META[element];
        return `<span class="form-hud__glyph" data-element="${element}" style="--accent:${meta.accent}">${ELEMENT_SIGILS[element] ?? meta.glyph}</span>`;
      }).join('')}</span>
      <span class="form-hud__label" data-label></span>
      <span class="form-hud__bar"><i data-bar></i></span>`;
    parent.append(root);
    this.glyphs = new Map([...root.querySelectorAll('.form-hud__glyph')].map((g) => [g.dataset.element, g]));
    this.label = root.querySelector('[data-label]');
    this.bar = root.querySelector('[data-bar]');
    this.shown = {};
  }

  /** @param {{element:string, confidence:number, override?:boolean}} form */
  set({ element, confidence = 0, override = false }) {
    const level = Math.round(confidence * 10) / 10;
    const shown = this.shown;
    if (shown.element === element && shown.level === level && shown.override === override) return;
    if (shown.element !== element) {
      for (const [key, glyph] of this.glyphs) glyph.classList.toggle('is-active', key === element);
      this.root.style.setProperty('--accent', ELEMENT_META[element].accent);
      this.root.dataset.element = element;
    }
    this.label.textContent = `${ELEMENT_META[element].label}${override ? ' · pinned' : ''}`;
    this.bar.style.width = `${Math.round(level * 100)}%`;
    this.shown = { element, level, override };
  }

  /** Walk mode doesn't bend: keep the readout but quiet it. */
  setMode(mode) {
    this.root.classList.toggle('is-dimmed', mode === 'walk');
  }

  dispose() {
    this.root.remove();
  }
}
