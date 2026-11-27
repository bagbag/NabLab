import { useLayoutEffect, useState } from 'preact/hooks';

/** Keep the live control reachable while leaving the field, markers and stills in their original positions. */
export function useStageOverviewClearance(
  overview: HTMLElement | null,
  minX = 0,
  maxX = Infinity,
  anchorX?: number,
  anchorY?: number,
) {
  const [control, ref] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const stage = control?.parentElement;
    if (!control || !stage || !overview) {
      return;
    }
    let x = 0;
    let y = 0;
    const position = () => {
      const rect = control.getBoundingClientRect();
      const card = overview.getBoundingClientRect();
      const pane = stage.getBoundingClientRect();
      const left = rect.left - x;
      const right = rect.right - x;
      const top = rect.top - y;
      const bottom = rect.bottom - y;
      let nextX = 0;
      let nextY = 0;
      const overlaps =
        rect.width &&
        rect.height &&
        left < card.right &&
        right > card.left &&
        top < card.bottom &&
        bottom > card.top;
      if (overlaps) {
        const gap = 8;
        const candidates = [
          { x: card.right + gap - left, y: 0 },
          { x: card.left - gap - right, y: 0 },
          { x: 0, y: card.bottom + gap - top },
          { x: 0, y: card.top - gap - bottom },
        ];
        const available = candidates
          .filter(
            ({ x: dx, y: dy }) =>
              left + dx >= pane.left + minX &&
              right + dx <= Math.min(pane.right, pane.left + maxX) &&
              top + dy >= pane.top &&
              bottom + dy <= pane.bottom,
          )
          .sort((a, b) => Math.abs(a.x + a.y) - Math.abs(b.x + b.y))[0];
        if (available) {
          nextX = available.x;
          nextY = available.y;
        }
      }
      if (x !== nextX || y !== nextY) {
        x = nextX;
        y = nextY;
        control.style.translate = x || y ? `${x}px ${y}px` : '';
      }
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(stage);
    observer.observe(overview);
    observer.observe(control);
    return () => {
      observer.disconnect();
      control.style.translate = '';
    };
    // A probe can move without changing the size of any of the three elements.
  }, [control, overview, minX, maxX, anchorX, anchorY]);
  return ref;
}
