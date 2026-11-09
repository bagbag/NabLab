import { expect, test } from 'vite-plus/test';

import { createCombiner } from '../field';
import { shapeDistance, smoothMax, smoothMin, type Blend, type ShapeKind } from '../fields/shape-field';

type Placed = Readonly<{
  shape: ShapeKind;
  aspect: number;
  x: number;
  y: number;
  size: number;
  rotation: number;
}>;

/** World signed depth the way the generator evaluates it: local position, local distance times size. */
function depth(placed: Placed, wx: number, wy: number): number {
  const c = Math.cos(-placed.rotation),
    s = Math.sin(-placed.rotation),
    dx = wx - placed.x,
    dy = wy - placed.y;
  return (
    placed.size *
    shapeDistance(
      placed.shape,
      placed.aspect,
      (c * dx - s * dy) / placed.size,
      (s * dx + c * dy) / placed.size,
    )
  );
}

/** The outline as a dense world polyline, built independently of shapeDistance. */
function outline(placed: Placed): [number, number][] {
  const local: [number, number][] = [];
  const n = 4000;
  if (placed.shape === 'circle') {
    for (let i = 0; i < n; i++) {
      local.push([Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)]);
    }
  } else if (placed.shape === 'box') {
    const a = placed.aspect;
    for (let i = 0; i < n; i++) {
      const t = -1 + (2 * i) / n;
      local.push([a * t, -1], [a * t, 1], [-a, t], [a, t]);
    }
  } else {
    const r = Math.min(placed.aspect, 1),
      ex = placed.aspect - r,
      ey = 1 - r;
    for (let i = 0; i < n; i++) {
      const angle = (2 * Math.PI * i) / n,
        // Each end cap is the half circle facing away from the other end.
        cx = Math.cos(angle) * ex + Math.sin(angle) * ey >= 0 ? ex : -ex,
        cy = Math.cos(angle) * ex + Math.sin(angle) * ey >= 0 ? ey : -ey;
      local.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
      const t = -1 + (2 * i) / n;
      // The straight sides, offset by r from the segment.
      local.push(ex > 0 ? [ex * t, r] : [r, ey * t], ex > 0 ? [ex * t, -r] : [-r, ey * t]);
    }
  }
  const c = Math.cos(placed.rotation),
    s = Math.sin(placed.rotation);
  return local.map(([x, y]) => [
    placed.x + placed.size * (c * x - s * y),
    placed.y + placed.size * (s * x + c * y),
  ]);
}

const placements: Placed[] = [
  { shape: 'circle', aspect: 1, x: 0.4, y: 0.55, size: 0.12, rotation: 0.3 },
  { shape: 'box', aspect: 1.6, x: 0.52, y: 0.47, size: 0.07, rotation: 0.7 },
  { shape: 'box', aspect: 0.5, x: 0.5, y: 0.5, size: 0.2, rotation: -1.1 },
  { shape: 'capsule', aspect: 2.5, x: 0.45, y: 0.6, size: 0.05, rotation: 2.2 },
  { shape: 'capsule', aspect: 0.4, x: 0.6, y: 0.4, size: 0.15, rotation: 0 },
];

test('circle, box and capsule are exact distances, zero on the outline and positive inside', () => {
  for (const placed of placements) {
    const edge = outline(placed);
    expect(depth(placed, placed.x, placed.y)).toBeGreaterThan(0);
    for (const [x, y] of edge.filter((_, i) => i % 97 === 0)) {
      expect(Math.abs(depth(placed, x, y))).toBeLessThan(1e-9);
    }
    for (let i = 0; i < 300; i++) {
      const x = placed.x + placed.size * 3 * Math.sin(i * 12.9898),
        y = placed.y + placed.size * 3 * Math.cos(i * 78.233);
      const nearest = Math.min(...edge.map(([ex, ey]) => Math.hypot(x - ex, y - ey)));
      const value = depth(placed, x, y);
      // The dense polyline overestimates the distance by at most its spacing's sagitta.
      expect(Math.abs(Math.abs(value) - nearest)).toBeLessThan(placed.size * 2e-3);
    }
  }
  // Inside is positive, outside negative, by an independent membership test.
  const box = placements[1];
  expect(
    depth(box, box.x + 0.9 * box.size * 1.6 * Math.cos(0.7), box.y + 0.9 * box.size * 1.6 * Math.sin(0.7)),
  ).toBeGreaterThan(0);
  expect(
    depth(box, box.x + 1.1 * box.size * 1.6 * Math.cos(0.7), box.y + 1.1 * box.size * 1.6 * Math.sin(0.7)),
  ).toBeLessThan(0);
});

const cubic: Blend = { width: 0.02, profile: 'cubic' };
const circular: Blend = { width: 0.02, profile: 'circular' };

/** Where a smooth union of the half-planes x > 0 and y > 0 crosses zero along the bisector into the corner. */
function bisectorDepth(blend: Blend): number {
  let low = 0,
    high = blend.width;
  for (let i = 0; i < 80; i++) {
    const t = (low + high) / 2;
    if (smoothMax(-t, -t, blend) > 0) {
      low = t;
    } else {
      high = t;
    }
  }
  return Math.SQRT2 * low;
}

test('the blend width is the reach: bisector depths, largest shifts and nothing beyond the width', () => {
  const w = 0.02;
  expect(bisectorDepth(cubic) / w).toBeCloseTo(0.2357, 4);
  expect(bisectorDepth(circular) / w).toBeCloseTo(0.4142, 4);
  // The largest shift is where the operands are equal.
  expect(smoothMin(0.3, 0.3, cubic) - 0.3).toBeCloseTo(-w / 6, 12);
  expect(smoothMin(0.3, 0.3, circular) - 0.3).toBeCloseTo(-w / 3.41421356, 9);
  for (const blend of [cubic, circular]) {
    for (const [a, b] of [
      [0.1, 0.1 + w],
      [-0.4, 0.3],
      [0.05, 0.05 - 1.5 * w],
    ]) {
      expect(smoothMin(a, b, blend)).toBe(Math.min(a, b));
      expect(smoothMax(a, b, blend)).toBe(Math.max(a, b));
    }
    // Inside the reach it always rounds.
    expect(smoothMin(0.1, 0.1 + 0.9 * w, blend)).toBeLessThan(0.1);
  }
  // Width 0 is hard, with no 0/0.
  expect(smoothMin(0.2, 0.2, { width: 0, profile: 'circular' })).toBe(0.2);
  expect(smoothMax(0.2, -0.1, { width: 0, profile: 'cubic' })).toBe(0.2);
});

test("the circular profile's outline is the fillet arc of radius width", () => {
  const w = 0.02;
  // Union of x > 0 and y > 0: the concave corner fills along the circle of radius w about (-w, -w).
  for (let i = 1; i < 20; i++) {
    const angle = (Math.PI / 2) * (i / 20),
      x = -w + w * Math.cos(angle),
      y = -w + w * Math.sin(angle);
    expect(Math.abs(smoothMax(x, y, circular))).toBeLessThan(1e-12);
  }
});

test('Cut cuts a rounded notch from the first child', () => {
  const circle: Placed = { shape: 'circle', aspect: 1, x: 0.5, y: 0.5, size: 0.2, rotation: 0 },
    box: Placed = { shape: 'box', aspect: 1, x: 0.7, y: 0.5, size: 0.08, rotation: 0 },
    hard = createCombiner('cut'),
    soft = createCombiner('cut', { blend: { width: 0.03, profile: 'circular' } });
  const at = (x: number, y: number) => [depth(circle, x, y), depth(box, x, y)];
  // Inside the circle away from the box stays inside; inside both is cut away; the box alone adds nothing.
  expect(hard(at(0.4, 0.5))).toBeCloseTo(depth(circle, 0.4, 0.5), 12);
  expect(hard(at(0.66, 0.5))).toBeLessThan(0);
  expect(hard(at(0.75, 0.5))).toBeLessThan(0);
  expect(hard(at(0.64, 0.5))).toBeCloseTo(-0.02, 12);
  // Where the notch meets the circle's outline the joint rounds: a point just inside the hard corner falls outside.
  const corner = [0.675, 0.585] as const;
  expect(hard(at(...corner))).toBeGreaterThan(0);
  expect(soft(at(...corner))).toBeLessThan(0);
  // Order matters: the later children cut from the first, not the other way round.
  expect(hard([depth(box, 0.75, 0.5), depth(circle, 0.75, 0.5)])).toBeGreaterThan(0);
});

test('Union and Intersection fold left in child order', () => {
  const union = createCombiner('union', { blend: cubic }),
    intersection = createCombiner('intersection', { blend: circular }),
    values = [0.01, 0.015, 0.012];
  expect(union(values)).toBe(smoothMax(smoothMax(0.01, 0.015, cubic), 0.012, cubic));
  expect(intersection(values)).toBe(smoothMin(smoothMin(0.01, 0.015, circular), 0.012, circular));
  expect(createCombiner('union')([0.1, -0.2])).toBe(0.1);
  expect(createCombiner('intersection')([0.1, -0.2])).toBe(-0.2);
});
