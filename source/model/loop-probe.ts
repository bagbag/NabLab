import type { ProbePoint } from './scalar-probes';

export const maxLoopVertices = 32;

export type LoopProbe = Readonly<{ view: number; vertices: readonly ProbePoint[] }>;

function orient(a: ProbePoint, b: ProbePoint, c: ProbePoint): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Twice the area, positive for clockwise loops in the Explorer's y-down world. */
export function signedLoopAreaTwice(vertices: readonly ProbePoint[]): number {
  let twice = 0;
  for (let i = 1; i + 1 < vertices.length; i++) {
    twice += orient(vertices[0], vertices[i], vertices[i + 1]);
  }
  return twice;
}

function between(a: ProbePoint, b: ProbePoint, c: ProbePoint): boolean {
  return (
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1])
  );
}

function intersects(a: ProbePoint, b: ProbePoint, c: ProbePoint, d: ProbePoint): boolean {
  const abC = orient(a, b, c),
    abD = orient(a, b, d);
  const cdA = orient(c, d, a),
    cdB = orient(c, d, b);
  return (
    (abC * abD < 0 && cdA * cdB < 0) ||
    (abC === 0 && between(a, b, c)) ||
    (abD === 0 && between(a, b, d)) ||
    (cdA === 0 && between(c, d, a)) ||
    (cdB === 0 && between(c, d, b))
  );
}

/** Validate the polygon at the sampling precision while keeping its stored world coordinates. */
export function loopVerticesValid(vertices: unknown): vertices is readonly ProbePoint[] {
  if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > maxLoopVertices) {
    return false;
  }
  const polygon: ProbePoint[] = [];
  for (const position of vertices) {
    if (!Array.isArray(position) || position.length !== 2 || !position.every(Number.isFinite)) {
      return false;
    }
    const vertex: ProbePoint = [Math.fround(position[0]), Math.fround(position[1])];
    if (!vertex.every(Number.isFinite)) {
      return false;
    }
    polygon.push(vertex);
  }
  const area = signedLoopAreaTwice(polygon);
  if (!Number.isFinite(area) || area === 0) {
    return false;
  }
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length],
      c = polygon[(i + 2) % polygon.length];
    if (a[0] === b[0] && a[1] === b[1]) {
      return false;
    }
    // Collinear neighboring edges may continue through a vertex, but cannot retrace one another.
    if (orient(a, b, c) === 0 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) {
      return false;
    }
    for (let j = i + 2; j < polygon.length; j++) {
      if (i === 0 && j === polygon.length - 1) {
        continue;
      }
      if (intersects(a, b, polygon[j], polygon[(j + 1) % polygon.length])) {
        return false;
      }
    }
  }
  return true;
}
