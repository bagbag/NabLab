import type { Lattice } from './lattice';
import { signedLoopAreaTwice } from './loop-probe';
import type { ProbePoint } from './scalar-probes';

type Columns = readonly [first: number, last: number];
type Area = Readonly<{
  /** Triples of lattice-relative row, first column, and count. */
  spans: Uint32Array;
  /** Triples of lattice-relative column, row, and cell coverage between 0 and 1. */
  boundary: Float32Array;
}>;
export type LoopProbePlan = Readonly<{
  /** Positive for clockwise screen coordinates. */
  winding: number;
  /** Vector midpoint x/y and full step dx/dy. For a scalar, just each unique sampled endpoint x/y. */
  edge: Float32Array | null;
  /** Vector enclosure. A clipped/excessive enclosure is null independently of its sampled edge. */
  area: Area | null;
}>;

function edgePlan(
  vertices: readonly ProbePoint[],
  h: number,
  vector: boolean,
  sampleLimit: number,
): Float32Array | null {
  const steps = vertices.map(([x, y], i) => {
    const next = vertices[(i + 1) % vertices.length];
    const dx = next[0] - x,
      dy = next[1] - y;
    return { x, y, dx, dy, count: Math.max(1, Math.ceil(Math.hypot(dx, dy) / h)) };
  });
  const total = steps.reduce((count, edge) => count + edge.count, 0);
  if (total > sampleLimit) {
    return null;
  }
  const packed = new Float32Array(total * (vector ? 4 : 2));
  let index = 0;
  for (const { x, y, dx, dy, count } of steps) {
    for (let step = 0; step < count; step++) {
      const t = (step + (vector ? 0.5 : 0)) / count;
      packed[index++] = x + t * dx;
      packed[index++] = y + t * dy;
      if (vector) {
        packed[index++] = dx / count;
        packed[index++] = dy / count;
      }
    }
  }
  return packed;
}

function clip(
  polygon: readonly ProbePoint[],
  axis: 0 | 1,
  boundary: number,
  direction: 1 | -1,
): ProbePoint[] {
  const clipped: ProbePoint[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length];
    const aInside = direction * (a[axis] - boundary) >= 0;
    const bInside = direction * (b[axis] - boundary) >= 0;
    if (aInside) {
      clipped.push(a);
    }
    if (aInside !== bInside) {
      const t = (boundary - a[axis]) / (b[axis] - a[axis]);
      clipped.push(axis === 0 ? [boundary, a[1] + t * (b[1] - a[1])] : [a[0] + t * (b[0] - a[0]), boundary]);
    }
  }
  return clipped;
}

function coverage(vertices: readonly ProbePoint[], column: number, row: number): number {
  const left = clip(vertices, 0, column - 0.5, 1);
  const right = clip(left, 0, column + 0.5, -1);
  const top = clip(right, 1, row - 0.5, 1);
  return Math.min(1, Math.abs(signedLoopAreaTwice(clip(top, 1, row + 0.5, -1))) / 2);
}

function rowSegments(vertices: readonly ProbePoint[], row: number, columns: number) {
  const crossing: number[] = [];
  const candidates: Columns[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i],
      b = vertices[(i + 1) % vertices.length];
    const lo = Math.min(a[1], b[1]),
      hi = Math.max(a[1], b[1]);
    const hit = (y: number) => a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
    if (lo <= row && row < hi) {
      crossing.push(hit(row));
    }
    if (hi < row - 0.5 || lo > row + 0.5) {
      continue;
    }
    const [x0, x1] = lo === hi ? [a[0], b[0]] : [hit(Math.max(lo, row - 0.5)), hit(Math.min(hi, row + 0.5))];
    const start = Math.max(0, Math.ceil(Math.min(x0, x1) - 0.5));
    const end = Math.min(columns - 1, Math.floor(Math.max(x0, x1) + 0.5));
    if (start <= end) {
      candidates.push([start, end]);
    }
  }
  crossing.sort((a, b) => a - b);
  candidates.sort((a, b) => a[0] - b[0]);
  const boundary: Columns[] = [];
  for (const [lo, hi] of candidates) {
    const previous = boundary.at(-1);
    if (previous && lo <= previous[1] + 1) {
      boundary[boundary.length - 1] = [previous[0], Math.max(previous[1], hi)];
    } else {
      boundary.push([lo, hi]);
    }
  }
  return { crossing, boundary };
}

function areaPlan(vertices: readonly ProbePoint[], lattice: Lattice, workLimit: number): Area | null {
  const { h, i0, j0, nx, ny } = lattice;
  const polygon = vertices.map(([x, y]): ProbePoint => [x / h - i0, y / h - j0]);
  // A partially visible loop still owns its full boundary but cannot use a partial enclosure.
  if (polygon.some(([x, y]) => x < -0.5 || y < -0.5 || x > nx - 0.5 || y > ny - 0.5)) {
    return null;
  }
  const bottom = Math.min(ny - 1, Math.floor(Math.max(...polygon.map((point) => point[1])) + 0.5));
  const top = Math.max(0, Math.ceil(Math.min(...polygon.map((point) => point[1])) - 0.5));
  const spans: number[] = [],
    partial: number[] = [];
  let workLeft = workLimit;
  for (let row = top; row <= bottom; row++) {
    const { crossing, boundary } = rowSegments(polygon, row, nx);
    for (const [lo, hi] of boundary) {
      workLeft -= hi - lo + 1;
      if (workLeft < 0) {
        return null;
      }
      for (let column = lo; column <= hi; column++) {
        const weight = coverage(polygon, column, row);
        if (weight > 0) {
          partial.push(column, row, weight);
        }
      }
    }
    const span = (first: number, end: number) => {
      const count = end - first;
      if (count > 0) {
        spans.push(row, first, count);
        workLeft -= count;
      }
    };
    for (let i = 0; i + 1 < crossing.length; i += 2) {
      let first = Math.max(0, Math.ceil(crossing[i]));
      const end = Math.min(nx, Math.floor(crossing[i + 1]) + 1);
      for (const [lo, hi] of boundary) {
        if (lo >= end) {
          break;
        }
        span(first, Math.min(lo, end));
        first = Math.max(first, hi + 1);
      }
      span(first, end);
      if (workLeft < 0) {
        return null;
      }
    }
  }
  return { spans: new Uint32Array(spans), boundary: new Float32Array(partial) };
}

export function prepareLoopProbe(
  vertices: readonly ProbePoint[],
  lattice: Lattice,
  vector: boolean,
  budget: Readonly<{ edge: number; area: number }>,
): LoopProbePlan {
  return {
    winding: Math.sign(signedLoopAreaTwice(vertices)),
    edge: edgePlan(vertices, lattice.h, vector, budget.edge),
    area: vector ? areaPlan(vertices, lattice, budget.area) : null,
  };
}
