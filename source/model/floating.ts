/**
 * Rigid bodies that float in moving water, in a section seen from the side: what they are made of and where they lie.
 * fields/ship.wgsl moves them and the water. Metres, seconds, kilograms per metre of depth; y points down.
 */
export const waterDensity = 1000;
export const floatingGravity = 9.81;
/** Seconds of a slice. */
export const floatingSlice = 1 / 120;
/** Kilograms per cubic metre. */
export const floatingMaterials = { cork: 100, wood: 600, ice: 917, steel: 7850 } as const;

/** A slab: its middle, half its length, half its thickness and its turn, all in the body's own frame. */
export type Slab = readonly [x: number, y: number, long: number, thick: number, turn: number];
export type FloatingBody = {
  slabs: readonly Slab[];
  density: number;
  mass: number;
  inertia: number;
  x: number;
  y: number;
  turn: number;
  vx: number;
  vy: number;
  spin: number;
};

/** What fields/ship.wgsl goes by. Set, not worked out. */
export const floatingParts = {
  /** Trapped air against water. Real air is a tenth of this; it makes no visible difference and is harder to solve. */
  airWeight: 0.01,
  /** Share of a particle's own speed it keeps beyond what the grid can hold. */
  flip: 0.97,
  /** What stays open of a joint between two bodies, so that the water's pressure gets in. */
  joint: 0.05,
  friction: 0.4,
  touchTurns: 12,
} as const;

/** The covered area, its middle and its inertia about it, per unit of density. Where slabs overlap each has its share. */
function measure(slabs: readonly Slab[]) {
  let area = 0,
    sx = 0,
    sy = 0,
    square = 0;
  for (const [x, y, long, thick, turn] of slabs) {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      rows = 8,
      columns = Math.ceil((rows * long) / thick);
    for (let k = 0; k < rows * columns; k++) {
      const a = long * ((2 * (k % columns) + 1) / columns - 1),
        d = thick * ((2 * Math.floor(k / columns) + 1) / rows - 1),
        px = x + c * a - s * d,
        py = y + s * a + c * d,
        share = (4 * long * thick) / (rows * columns * slabs.filter((slab) => within(slab, px, py)).length);
      area += share;
      sx += share * px;
      sy += share * py;
      square += share * (px * px + py * py);
    }
  }
  const x = sx / area,
    y = sy / area;
  return { area, x, y, inertia: square - area * (x * x + y * y) };
}
function within([x, y, long, thick, turn]: Slab, px: number, py: number) {
  const c = Math.cos(turn),
    s = Math.sin(turn),
    dx = px - x,
    dy = py - y;
  return Math.abs(c * dx + s * dy) <= long && Math.abs(c * dy - s * dx) <= thick;
}

/** A body from slabs placed as in the world, at rest. */
export function floatingBody(slabs: readonly Slab[], density: number): FloatingBody {
  const { area, x, y, inertia } = measure(slabs);
  return {
    slabs: slabs.map(([sx, sy, ...rest]) => [sx - x, sy - y, ...rest]),
    density,
    mass: density * area,
    inertia: density * inertia,
    x,
    y,
    turn: 0,
    vx: 0,
    vy: 0,
    spin: 0,
  };
}
export const block = (x: number, y: number, width: number, height: number, density: number, turn = 0) =>
  floatingBody([[x, y, width / 2, height / 2, turn]], density);

/** Slabs from corner to corner, as a hull is drawn. */
export const slabsAlong = (points: readonly (readonly [number, number])[], thickness: number): Slab[] =>
  points.slice(1).map(([x, y], i) => {
    const [ax, ay] = points[i];
    return [
      (ax + x) / 2,
      (ay + y) / 2,
      Math.hypot(x - ax, y - ay) / 2 + thickness / 2,
      thickness / 2,
      Math.atan2(y - ay, x - ax),
    ];
  });

export function inBody(body: FloatingBody, x: number, y: number) {
  const c = Math.cos(body.turn),
    s = Math.sin(body.turn),
    dx = x - body.x,
    dy = y - body.y;
  return body.slabs.some((slab) => within(slab, c * dx + s * dy, c * dy - s * dx));
}
