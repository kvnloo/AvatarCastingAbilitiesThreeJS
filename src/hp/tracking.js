// Camera coordinates, x right and y down. A single image gives no reliable depth.
export function wandCandidates({ data, width: w, height: h }) {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    // A bright near-white or magenta point, or a deliberately cyan tip marker.
    mask[i] = g > 122 && b > 130 && g > r * 1.65 && b > r * 1.65 ? 2 :
      (Math.min(r, g, b) > 226 || (r > 224 && b > 222 && g > 125)) ? 1 :
      Math.max(r, g, b) < 79 ? 3 : 0;
  }
  const result = [];
  for (let p = 0; p < mask.length; p++) {
    const kind = mask[p];
    if (!kind) continue;
    const stack = [p], points = [];
    mask[p] = 0;
    let sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = Math.floor(i / w);
      points.push([x, y]);
      sx += x; sy += y; xx += x * x; yy += y * y; xy += x * y;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (mask[j] === kind) { mask[j] = 0; stack.push(j); }
      }
    }
    const n = points.length, x = sx / n, y = sy / n;
    if (kind !== 3 && n >= 2 && n <= (kind === 1 ? 55 : 180)) {
      result.push({ tip: [x / w, y / h], tracker: kind === 1 ? 'reflection' : 'marker', quality: 0.85 });
    }
    if (kind !== 3 || n < 28 || n > w * h / 9) continue;
    const a = xx / n - x * x, b = yy / n - y * y, c = xy / n - x * y;
    const spread = Math.hypot(a - b, 2 * c);
    if (a + b + spread < 90 || a + b + spread < 12 * Math.max(1, a + b - spread)) continue;
    const axis = Math.atan2(2 * c, a - b) / 2;
    const along = ([px, py]) => Math.cos(axis) * (px - x) + Math.sin(axis) * (py - y);
    let low = points[0], high = points[0];
    for (const pt of points) {
      if (along(pt) < along(low)) low = pt;
      if (along(pt) > along(high)) high = pt;
    }
    // Calibrate with the tip toward the center of frame and the grip toward its edge.
    const center = ([px, py]) => Math.hypot(px / w - 0.5, py / h - 0.5);
    const tip = center(low) < center(high) ? low : high;
    result.push({ tip: [tip[0] / w, tip[1] / h], tracker: 'shaft', quality: 0.65 });
  }
  return result;
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class TipTracker {
  tracker = null;
  previous = null;
  probes = new Map();

  update(candidates, locked = false, override = 'auto') {
    for (const kind of ['reflection', 'marker', 'shaft']) {
      const last = this.probes.get(kind);
      const choices = candidates.filter((c) => c.tracker === kind).sort((a, b) =>
        distance(a.tip, last?.tip ?? [0.5, 0.5]) - distance(b.tip, last?.tip ?? [0.5, 0.5]));
      const point = choices[0];
      if (!point) { this.probes.delete(kind); continue; }
      const step = last ? distance(last.tip, point.tip) : Infinity;
      this.probes.set(kind, { ...point, count: step < 0.18 ? last.count + 1 : 1,
        travel: step < 0.18 ? last.travel * 0.9 + step : 0 });
    }
    const valid = (kind) => {
      const probe = this.probes.get(kind);
      return probe?.count >= 3 && (kind !== 'reflection' || probe.travel > 0.025 || override === 'reflection');
    };
    if (!locked) this.tracker = (override === 'auto' ? ['reflection', 'marker', 'shaft'] : [override]).find(valid);
    const next = this.probes.get(this.tracker);
    if (!next || next.count < 2 || (locked && this.previous && distance(next.tip, this.previous.tip) > 0.21)) {
      this.previous = null;
      return null;
    }
    const previous = this.previous;
    const alpha = previous ? Math.min(0.94, 0.38 + 8 * distance(next.tip, previous.tip)) : 1;
    const tip = previous?.tracker === next.tracker ? next.tip.map((value, i) => previous.tip[i] + alpha * (value - previous.tip[i])) : next.tip;
    return this.previous = { tracker: next.tracker, quality: next.quality, tip };
  }
}
