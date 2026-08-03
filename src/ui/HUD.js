import { MODES, MODE_META } from '../config/settings.js';

/**
 * Heads-up display: mode switch, controls, live stats and toasts. The element his
 * form is bending has its own readout (src/forms/FormHUD.js).
 *
 * Plain DOM — no framework. The mode switch is the only interactive part; it
 * mirrors the keyboard shortcut and reports back through `onMode`. There is no
 * element picker.
 */
export class HUD {
  constructor(root) {
    this.root = root;
    this.onMode = null;
    this.onSound = null;
    this._statsAccumulator = 0;
    this._frames = 0;
    this._fps = 0;

    root.innerHTML = `
      <div class="hud__panel hud__title">
        Bending Sandbox
        <span data-blurb>Draw a path. Release to cast.</span>
        <strong data-cast></strong>
        <span data-status role="status"></span>
        <button type="button" data-sound aria-pressed="false">Enable sound</button>
        <a href="./audio/credits.html" target="_blank" rel="noopener">Sound credits</a>
      </div>

      <div class="hud__panel hud__stats">
        <div>FPS <b data-stat="fps">—</b></div>
        <div>Particles <b data-stat="particles">0</b></div>
        <div>Draw calls <b data-stat="calls">0</b></div>
        <div>Abilities <b data-stat="abilities">0</b></div>
      </div>

      <div class="hud__panel hud__help">
        <div><strong>Hold left mouse</strong> — draw a path on the ground</div>
        <div><strong>Release</strong> — cast the element your form is bending</div>
        <div><strong>Right drag</strong> — orbit the camera</div>
        <div><strong>Scroll</strong> — zoom in / out</div>
        <div style="margin-top:6px">
          Element follows your form: flowing circles = water, low wide stance = earth,<br>
          fast straight strikes = fire, circles while stepping = air
        </div>
        <div><kbd>G</kbd> editor &nbsp; <kbd>C</kbd> clear &nbsp; <kbd>P</kbd> pause &nbsp; <kbd>H</kbd> hide</div>
        <div><kbd>T</kbd> sit / stand &nbsp; <kbd>M</kbd> cast / walk / force</div>
      </div>

      <div class="hud__modes">
        ${MODES.map((mode) => {
          const meta = MODE_META[mode];
          return `
            <button type="button" class="mode-card" data-mode="${mode}">
              <span class="mode-card__glyph" aria-hidden="true">${meta.glyph}</span>${meta.label}
            </button>`;
        }).join('')}
        <span class="hud__modes-key">M</span>
      </div>

    `;

    this.modeCards = new Map();
    for (const card of root.querySelectorAll('.mode-card')) {
      this.modeCards.set(card.dataset.mode, card);
      card.addEventListener('click', (event) => {
        event.stopPropagation();
        this.onMode?.(card.dataset.mode);
      });
    }

    this.stats = {
      fps: root.querySelector('[data-stat="fps"]'),
      particles: root.querySelector('[data-stat="particles"]'),
      calls: root.querySelector('[data-stat="calls"]'),
      abilities: root.querySelector('[data-stat="abilities"]')
    };
    this.help = root.querySelector('.hud__help');
    this.status = root.querySelector('[data-status]');
    this.cast = root.querySelector('[data-cast]');
    this.sound = root.querySelector('[data-sound]');
    this.sound.addEventListener('click', () => this.onSound?.());
    this.blurb = root.querySelector('[data-blurb]');
  }

  /** Reflect the interaction mode. */
  setMode(mode) {
    for (const [key, card] of this.modeCards) {
      card.classList.toggle('is-active', key === mode);
      card.setAttribute('aria-pressed', String(key === mode));
    }
    const meta = MODE_META[mode];
    if (!meta) return;
    this.blurb.textContent = meta.blurb;
  }

  toggleHelp() {
    this.help.classList.toggle('is-visible');
  }

  showToast(message) {
    this.status.textContent = message;
  }

  showCast(name, phase) {
    this.cast.textContent = `${name} · ${phase}`;
  }

  setSound(enabled) {
    this.sound.textContent = enabled ? 'Mute sound' : 'Enable sound';
    this.sound.setAttribute('aria-pressed', enabled);
  }

  /**
   * @param {number} dt
   * @param {() => {particles:number, calls:number, abilities:number}} collect
   *   Called only when the readout actually refreshes, so gathering the numbers
   *   (which means walking the particle pools) stays off the hot path.
   */
  update(dt, collect) {
    this._frames++;
    this._statsAccumulator += dt;
    if (this._statsAccumulator < 0.4) return;

    this._fps = Math.round(this._frames / this._statsAccumulator);
    this._frames = 0;
    this._statsAccumulator = 0;

    const info = collect();
    this.stats.fps.textContent = this._fps;
    this.stats.particles.textContent = info.particles;
    this.stats.calls.textContent = info.calls;
    this.stats.abilities.textContent = info.abilities;
  }
}

/** Boot screen helper. */
export class LoadingScreen {
  constructor() {
    this.element = document.getElementById('loader');
    this.fill = document.getElementById('loader-fill');
    this.status = document.getElementById('loader-status');
  }

  setProgress(ratio, message) {
    this.fill.style.width = `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
    if (message) this.status.textContent = message;
  }

  hide() {
    this.setProgress(1);
    setTimeout(() => this.element.classList.add('is-hidden'), 220);
  }

  fail(message) {
    this.status.textContent = message;
    this.status.style.color = '#ff7a6a';
  }
}
