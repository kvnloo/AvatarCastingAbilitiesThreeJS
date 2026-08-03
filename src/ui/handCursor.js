import { HandPointer } from '../input/HandPointer.js';

const CLICKABLE = 'button, a[href], [role="button"], input, select, summary, label, [tabindex]:not([tabindex="-1"])';

/**
 * Draws the hand cursor over the game and clicks the DOM element under it.
 * Reads the hand tracker the game already runs (app.force.body.hand.latest);
 * it never opens a camera or a second tracker.
 */
export class HandCursor {
  constructor(app, { source = () => app.force?.body?.hand?.latest, pointer = new HandPointer() } = {}) {
    this.app = app;
    this.source = source;
    this.pointer = pointer;
    this.lastAt = -1;
    this.el = document.createElement('div');
    this.el.className = 'hand-cursor';
    this.el.id = 'hand-cursor';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML = '<svg viewBox="0 0 44 44"><circle class="ring" cx="22" cy="22" r="18"/><circle class="dot" cx="22" cy="22" r="5"/></svg>';
    const style = document.createElement('style');
    style.textContent = `
      .hand-cursor{position:fixed;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;pointer-events:none;
        z-index:2147483000;display:none;filter:drop-shadow(0 0 6px rgba(255,190,110,.8))}
      .hand-cursor.on{display:block}.hand-cursor svg{width:100%;height:100%}
      .hand-cursor .dot{fill:#ffd9a0}.hand-cursor .ring{fill:none;stroke:#ffb35c;stroke-width:3;
        stroke-dasharray:113.1;stroke-dashoffset:var(--dwell,113.1);transform:rotate(-90deg);transform-origin:center}
      .hand-cursor.click .dot{fill:#fff;r:9}.hand-target{outline:3px solid #ffb35c!important;outline-offset:2px}
      .hand-armed-toast{position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:2147483000;pointer-events:none;
        background:rgba(20,22,28,.85);color:#ffd9a0;font:600 14px system-ui;padding:6px 14px;border-radius:99px}
      /* immersive mode hides every other body child; the cursor and its toast stay */
      [data-immersive="on"] body > #hand-cursor.on, [data-immersive="on"] body > #hand-toast { display: block !important; }`;
    document.head.append(style);
    this.style = style;
    document.body.append(this.el);
    this.target = null;
  }

  start() {
    const loop = () => { this.frame(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
    return this;
  }

  stop() { cancelAnimationFrame(this.raf); this.el.remove(); this.style?.remove(); }

  /** hot-swap: take over a running cursor (its pointer state and loop). */
  hotRestore(previous) {
    this.pointer = previous.pointer;
    this.source = previous.source;
    const running = previous.raf != null;
    previous.stop();
    if (running) this.start();
  }

  /** One hand frame (exposed so a recorded fixture can drive it). */
  feed(hands, at) {
    const r = this.pointer.push(hands, at, innerWidth, innerHeight);
    if (r.event) this.toast(r.event === 'arm' ? 'Pointer on: point to move, pinch or hold to click' : 'Pointer off');
    this.el.classList.toggle('on', !!r.cursor);
    if (r.cursor) {
      this.el.style.transform = `translate(${r.cursor.x}px, ${r.cursor.y}px)`;
      const d = this.pointer.dwell;
      const p = d && !d.fired ? Math.min(1, (at - d.since) / this.pointer.dwellMs) : 0;
      this.el.style.setProperty('--dwell', String(113.1 * (1 - p)));
      this.hover(this.under(r.cursor));
    } else this.hover(null);
    if (r.click) this.click(r.click);
    return r;
  }

  frame() {
    const latest = this.source();
    if (!latest || latest.at === this.lastAt) return;
    this.lastAt = latest.at;
    this.feed(latest.hands, latest.at);
  }

  under({ x, y }) {
    return document.elementFromPoint(x, y)?.closest(CLICKABLE) ?? null;
  }

  hover(el) {
    if (el === this.target) return;
    this.target?.classList.remove('hand-target');
    this.target = el;
    el?.classList.add('hand-target');
  }

  click(at) {
    const el = this.under(at);
    this.el.classList.add('click');
    setTimeout(() => this.el.classList.remove('click'), 180);
    if (!el) return null;
    const opts = { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    el.click();
    if (typeof el.focus === 'function' && el.matches('input, select')) el.focus();
    this.lastClicked = { el, by: at.by, at: performance.now() };
    return el;
  }

  toast(text) {
    const t = document.createElement('div');
    t.className = 'hand-armed-toast';
    t.id = 'hand-toast';
    t.textContent = text;
    document.body.append(t);
    setTimeout(() => t.remove(), 1800);
  }
}
