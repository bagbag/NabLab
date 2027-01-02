import { expect, test } from 'vite-plus/test';

import { offLine } from '../model/off-line';
import type { Point } from '../model/solid-shapes';

/** The same from all stretches each time. */
function plain(line: readonly Point[], closed: boolean, x: number, y: number) {
  let near = Infinity,
    inside = false;
  line.forEach((a, k) => {
    const b = line[(k + 1) % line.length]!,
      [u, v] = [b[0] - a[0], b[1] - a[1]],
      t = Math.max(0, Math.min(1, ((x - a[0]) * u + (y - a[1]) * v) / (u * u + v * v || 1)));
    if (k + 1 < line.length) {
      near = Math.min(near, Math.hypot(x - a[0] - t * u, y - a[1] - t * v));
    }
    if (closed && a[1] > y !== b[1] > y && x < a[0] + (u * (y - a[1])) / v) {
      inside = !inside;
    }
  });
  return inside ? -near : near;
}

test.each([false, true])('a line asked place after place says what all of it says (closed: %s)', (closed) => {
  // A star with 150 edges, whose bays and points lie close together; its last edge is left open.
  const line = Array.from({ length: 150 }, (_, k): Point => {
      const a = (2 * Math.PI * k) / 150,
        r = 0.6 + 0.35 * Math.cos(7 * a);
      return [r * Math.cos(a), 0.8 * r * Math.sin(a)];
    }),
    off = offLine(line, closed);
  let most = 0,
    within = 0;
  for (let j = 0; j < 130; j++) {
    for (let i = 0; i < 130; i++) {
      // A little askew, so that no place is level with a corner.
      const [x, y] = [-1.3 + 0.0201 * i, -1.3 + 0.0201 * j + 1e-5 * i],
        all = plain(line, closed, x, y);
      most = Math.max(most, Math.abs(off(x, y) - all));
      within += +(all < 0);
    }
  }
  expect(most).toBeLessThan(1e-12);
  expect(within > 1000).toBe(closed);
});
