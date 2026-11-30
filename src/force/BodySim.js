export function simulatedHand({ side = 'Right', x = 0, y = 0, size = 0.08, open = true } = {}) {
  const palmX = (1 - x) / 2;
  const palmY = (1 - y) / 2;
  const points = Array.from({ length: 21 }, () => [palmX, palmY, 0]);
  points[0][1] += size;
  for (const tip of [8, 12, 16, 20]) points[tip][1] -= open ? size : -size * 0.4;
  return { side, points };
}

export function bodyDemo(t) {
  const phase = (t % 2400) / 2400;
  const motion = Math.max(0, Math.min(1, (phase - 0.17) / 0.15));
  return [simulatedHand({ x: -0.2, y: -0.2, size: 0.065 + motion * 0.039 }),
    simulatedHand({ side: 'Left', x: 0.42, y: -0.25 })];
}
