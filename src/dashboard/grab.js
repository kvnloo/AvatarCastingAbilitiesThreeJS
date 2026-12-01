const clamp = (value) => Math.max(0, Math.min(1, value));

export function dividerGrab() {
  let state = { kind: 'unarmed' };
  return {
    reset() { state = { kind: 'unarmed' }; },
    sample(hands, split) {
      const hand = state.side ? hands.find(({ side }) => side === state.side) : hands[0];
      if (!hand) {
        this.reset();
        return null;
      }
      const [tx, ty] = hand.points[4], [ix, iy] = hand.points[8];
      const [wx, wy] = hand.points[0], [mx, my] = hand.points[9];
      const span = Math.hypot(wx - mx, wy - my);
      if (!(span > .01)) {
        this.reset();
        return null;
      }
      const ratio = Math.hypot(tx - ix, ty - iy) / span;
      const x = clamp(1 - (tx + ix) / 2), y = clamp((ty + iy) / 2);
      if (ratio >= .34) state = { kind: 'ready', side: hand.side };
      else if (state.kind === 'ready' && ratio <= .22) {
        state = Math.abs(x - split) <= .075
          ? { kind: 'dragging', side: hand.side, offset: split - x }
          : { kind: 'unarmed', side: hand.side };
      }
      const dragging = state.kind === 'dragging';
      return { x, y, dragging, split: dragging ? clamp(x + state.offset) : split };
    }
  };
}
