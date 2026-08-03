/**
 * In-game point-and-click from hand tracking, on the same gesture engine as the
 * desktop (rift-jarvis: gestures/GestureClassifier.js for pinch and finger
 * extension, tracker.py for arming). Pure logic, no DOM, so it is testable.
 *
 * Input per frame: hands = [{ side, points: [[x,y,z] x21] }] from HandSource
 * (normalized to the unmirrored S22 frame), at = ms.
 *
 *   ARM     open palm in the upper part of the frame, held still 1 s
 *   DISARM  fist held 0.7 s, or 20 s with no pointing
 *   armed:  index finger (only index extended) moves the cursor;
 *           pinch (thumb to index) clicks, or hold the cursor still 600 ms (dwell)
 */
const TIP = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };
const PIP = { index: 6, middle: 10, ring: 14, pinky: 18 };
const WRIST = 0, MIDDLE_MCP = 9;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function handShape(points) {
  const size = dist(points[WRIST], points[MIDDLE_MCP]) || 1e-6;
  const extended = (f) => dist(points[TIP[f]], points[WRIST]) > dist(points[PIP[f]], points[WRIST]) * 1.15;
  const fingers = ['index', 'middle', 'ring', 'pinky'].filter(extended);
  return {
    size,
    pinching: dist(points[TIP.thumb], points[TIP.index]) / size < 0.35,
    open: fingers.length === 4,
    fist: fingers.length === 0 && !(dist(points[TIP.thumb], points[TIP.index]) / size < 0.35),
    pointing: extended('index') && fingers.length === 1
  };
}

export class HandPointer {
  constructor({ armMs = 1000, disarmMs = 700, idleMs = 20000, dwellMs = 600, dwellPx = 28,
    box = { x0: 0.2, x1: 0.8, y0: 0.12, y1: 0.72 }, smooth = 0.45 } = {}) {
    Object.assign(this, { armMs, disarmMs, idleMs, dwellMs, dwellPx, box, smooth });
    this.reset();
  }

  reset() {
    this.armed = false;
    this.cursor = null;
    this.hold = null;        // { kind: 'open'|'fist', since, x, y }
    this.wasPinching = false;
    this.dwell = null;       // { x, y, since, fired }
    this.lastActive = 0;
  }

  /** screen position of the index tip; the S22 frame is unmirrored, so flip x to match the player. */
  #toScreen(tip, w, h) {
    const { x0, x1, y0, y1 } = this.box;
    const u = Math.min(1, Math.max(0, (1 - tip[0] - x0) / (x1 - x0)));
    const v = Math.min(1, Math.max(0, (tip[1] - y0) / (y1 - y0)));
    return { x: u * w, y: v * h };
  }

  /**
   * One tracking frame. Returns { armed, cursor: {x,y}|null, click: {x,y}|null, event: 'arm'|'disarm'|null }.
   * w, h = viewport size in CSS px.
   */
  push(hands, at, w, h) {
    const out = { armed: this.armed, cursor: this.cursor, click: null, event: null };
    const all = (hands ?? []).filter((x) => x?.points?.length === 21);
    if (!all.length) {
      this.hold = null; this.dwell = null; this.wasPinching = false;
      if (this.armed && at - this.lastActive > this.idleMs) return this.#disarm(out);
      return out;
    }
    const shaped = all.map((x) => ({ hand: x, shape: handShape(x.points) }));
    const pick = shaped.find((s) => s.shape.pointing || s.shape.pinching) ?? shaped[0];
    const { hand, shape } = pick;
    const p = hand.points;

    // arming / disarming (tracker.py: open hold arms, fist hold disarms)
    const kind = shape.open && p[MIDDLE_MCP][1] < 0.55 ? 'open' : shape.fist ? 'fist' : null;
    const wx = p[WRIST][0], wy = p[WRIST][1];
    if (!kind || this.hold?.kind !== kind || Math.hypot(wx - this.hold.x, wy - this.hold.y) > 0.04) {
      this.hold = kind ? { kind, since: at, x: wx, y: wy } : null;
    }
    if (this.hold?.kind === 'open' && !this.armed && at - this.hold.since >= this.armMs) {
      this.armed = true; this.lastActive = at; this.hold = null;
      out.armed = true; out.event = 'arm';
      return out;
    }
    if (this.hold?.kind === 'fist' && this.armed && at - this.hold.since >= this.disarmMs) return this.#disarm(out);
    if (!this.armed) return out;
    if (at - this.lastActive > this.idleMs) return this.#disarm(out);

    // cursor follows the index tip while pointing or pinching (pinch keeps the last point steady)
    if (shape.pointing || shape.pinching) {
      const target = this.#toScreen(p[TIP.index], w, h);
      const k = shape.pinching ? 0.1 : this.smooth;
      this.cursor = this.cursor ? { x: this.cursor.x + (target.x - this.cursor.x) * k,
        y: this.cursor.y + (target.y - this.cursor.y) * k } : target;
      this.lastActive = at;
    }
    out.cursor = this.cursor;

    // click on pinch onset
    if (shape.pinching && !this.wasPinching && this.cursor) {
      out.click = { ...this.cursor, by: 'pinch' };
      this.dwell = { ...this.cursor, since: at, fired: true };
    }
    this.wasPinching = shape.pinching;

    // dwell: the cursor held within dwellPx for dwellMs clicks once, until it moves away
    if (shape.pointing && this.cursor && !out.click) {
      const d = this.dwell;
      if (!d || Math.hypot(this.cursor.x - d.x, this.cursor.y - d.y) > this.dwellPx) {
        this.dwell = { ...this.cursor, since: at, fired: false };
      } else if (!d.fired && at - d.since >= this.dwellMs) {
        d.fired = true;
        out.click = { ...this.cursor, by: 'dwell' };
      }
    }
    if (out.click) this.lastActive = at;
    return out;
  }

  #disarm(out) {
    this.reset();
    return { ...out, armed: false, cursor: null, event: 'disarm' };
  }
}
