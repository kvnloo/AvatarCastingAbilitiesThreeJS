// Recorded-style hand fixture (MediaPipe hand landmarker shape, same builder as
// rift-jarvis tests/gesture_replay.mjs): arm with a raised open palm, point the
// index finger across to the top-right Tutorial button, hold (dwell), then pinch.
// Coordinates are the unmirrored S22 frame, so the player's hand moving to the
// screen's right moves toward smaller x.
export function hand(cx, cy, shape) {
  const pts = Array.from({ length: 21 }, () => [cx, cy, 0]);
  pts[0] = [cx, cy + 0.12, 0];
  pts[9] = [cx, cy, 0];
  const finger = (tip, pip, dx, ext) => { pts[pip] = [cx + dx, cy - 0.03, 0]; pts[tip] = ext ? [cx + dx, cy - 0.10, 0] : [cx + dx, cy + 0.02, 0]; };
  finger(8, 6, -0.03, shape !== 'fist');
  finger(12, 10, 0.0, shape === 'open');
  finger(16, 14, 0.03, shape === 'open');
  finger(20, 18, 0.06, shape === 'open');
  pts[4] = shape === 'pinch' ? [pts[8][0] + 0.004, pts[8][1], 0] : [cx - 0.07, cy + 0.03, 0];
  if (shape === 'fist') pts[4] = [cx + 0.02, cy + 0.06, 0];
  return { side: 'Right', points: pts };
}

/** frames that land the cursor at screen fraction (u, v): index tip = (1 - x0 - u*(x1-x0), y0 + v*(y1-y0)) - finger offset */
export function tutorialFixture({ u = 0.92, v = 0.03 } = {}) {
  const frames = [];
  let at = 1000;
  const step = (h, dt = 33) => frames.push({ at: (at += dt), hands: h ? [h] : [] });
  for (let i = 0; i < 36; i++) step(hand(0.5, 0.35, 'open'));          // arm: raised open palm, still 1.2 s
  const tipX = 1 - (0.2 + u * 0.6), tipY = 0.12 + v * 0.6;
  const cx = tipX + 0.03, cy = tipY + 0.10;                               // index tip sits at (cx-0.03, cy-0.10)
  for (let i = 0; i <= 20; i++) {                                         // sweep from screen centre to the button
    const k = i / 20;
    step(hand(0.53 + (cx - 0.53) * k, 0.62 + (cy - 0.62) * k, 'point'));
  }
  for (let i = 0; i < 24; i++) step(hand(cx, cy, 'point'));               // hold still: dwell click at ~600 ms
  for (let i = 0; i < 10; i++) step(hand(cx + 0.15, cy + 0.2, 'point'));  // move away
  for (let i = 0; i < 10; i++) step(hand(cx, cy, 'point'));               // back on the button
  for (let i = 0; i < 4; i++) step(hand(cx, cy, 'pinch'));                // pinch click
  for (let i = 0; i < 26; i++) step(hand(0.5, 0.6, 'fist'));              // disarm
  return frames;
}
