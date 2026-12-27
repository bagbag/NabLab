/** The outline of a cello's body and its two sound holes, as far as a picture of it needs them. Metres from the top end. */
import { stringsSite } from './strings-scene';

type Point = readonly [number, number];

/** Half as wide as the body is there: upper bout, waist and lower bout, which meet in corners. A full-size cello. */
const bouts: readonly (readonly Point[])[] = [
  [
    [0, 0],
    [0.002, 0.034],
    [0.012, 0.08],
    [0.034, 0.123],
    [0.07, 0.154],
    [0.115, 0.169],
    [0.16, 0.166],
    [0.2, 0.152],
    [0.232, 0.146],
  ],
  [
    [0.232, 0.146],
    [0.246, 0.128],
    [0.275, 0.1165],
    [0.315, 0.114],
    [0.36, 0.12],
    [0.4, 0.138],
    [0.425, 0.16],
    [0.44, 0.181],
  ],
  [
    [0.44, 0.181],
    [0.475, 0.19],
    [0.53, 0.21],
    [0.585, 0.219],
    [0.64, 0.213],
    [0.69, 0.187],
    [0.725, 0.146],
    [0.745, 0.095],
    [0.753, 0.045],
    [0.755, 0],
  ],
];
/** The middle line of a sound hole beside the bridge: metres from the bridge and from the middle, and half its width. */
const hole: readonly (readonly [number, number, number])[] = [
  [-0.05, 0.061, 0.0015],
  [-0.063, 0.063, 0.002],
  [-0.066, 0.074, 0.003],
  [-0.045, 0.082, 0.0036],
  [0, 0.0865, 0.0042],
  [0.045, 0.091, 0.0036],
  [0.069, 0.099, 0.003],
  [0.066, 0.112, 0.002],
  [0.052, 0.114, 0.0015],
];
/** The round ends of a hole. */
const eyes = [
  [-0.05, 0.0655, 0.0068],
  [0.052, 0.1085, 0.0085],
] as const;

/** A smooth line through points (Catmull-Rom), `each` steps between two. */
function smooth<T extends readonly number[]>(points: readonly T[], each: number): number[][] {
  return [
    ...points.slice(1).flatMap((to, k) => {
      const from = points[k],
        before = points[k - 1] ?? from,
        after = points[k + 2] ?? to;
      return Array.from({ length: each }, (_, i) => {
        const t = i / each;
        return from.map(
          (v, d) =>
            v +
            0.5 *
              t *
              (to[d] -
                before[d] +
                t *
                  (2 * before[d] -
                    5 * v +
                    4 * to[d] -
                    after[d] +
                    t * (3 * (v - to[d]) + after[d] - before[d]))),
        );
      });
    }),
    [...points.at(-1)!],
  ];
}

/** Metres between two values, how many along the body and across half of it, and where the first is on the table. */
export const celloMap = { cell: 0.002, across: 400, up: 125, x: -0.13, y: 0 } as const;

/** How high the plate stands `deep` metres from the rim: it dips a little, then rises to its middle. */
const arch = (deep: number) =>
  0.021 * (1 - Math.exp(-((deep / 0.075) ** 2))) - 0.0016 * Math.exp(-(((deep - 0.014) / 0.008) ** 2));
/** Passes that round the ridges off which run in from the corners. */
const rounds = 60;

/**
 * By place on the table: metres to the edge of the body and to that of its sound holes, below 0 inside, and how high the
 * plate stands there. The lower half mirrors it.
 */
export function celloMapped(): Float32Array {
  const { cell, across, up, x: left } = celloMap,
    body = stringsSite.nut + 0.285,
    rim = bouts.flatMap((bout) => smooth(bout, 10)).map(([x, y]) => [body + x, y] as const),
    line = smooth(hole, 6).map(([x, y, half]) => [stringsSite.bridge + x, y, half] as const),
    out = new Float32Array(4 * across * up);
  for (let j = 0; j < up; j++) {
    for (let i = 0; i < across; i++) {
      const x = left + i * cell,
        y = j * cell;
      let edge = Infinity,
        half = -1,
        gap = Infinity;
      for (let k = 1; k < rim.length; k++) {
        const [ax, ay] = rim[k - 1],
          [bx, by] = rim[k],
          dx = bx - ax,
          dy = by - ay,
          t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
        edge = Math.min(edge, Math.hypot(x - ax - t * dx, y - ay - t * dy));
        if (x >= ax && x <= bx && bx > ax) {
          half = ay + ((x - ax) / dx) * dy;
        }
      }
      for (let k = 1; k < line.length; k++) {
        const [ax, ay, from] = line[k - 1],
          [bx, by, to] = line[k],
          dx = bx - ax,
          dy = by - ay,
          t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
        gap = Math.min(gap, Math.hypot(x - ax - t * dx, y - ay - t * dy) - from - t * (to - from));
      }
      for (const [ex, ey, wide] of eyes) {
        gap = Math.min(gap, Math.hypot(x - stringsSite.bridge - ex, y - ey) - wide);
      }
      out[4 * (j * across + i)] = y < half ? -edge : edge;
      out[4 * (j * across + i) + 1] = gap;
      out[4 * (j * across + i) + 2] = arch(y < half ? edge : 0);
    }
  }
  let high = Float32Array.from({ length: across * up }, (_, k) => out[4 * k + 2]);
  for (let pass = 0; pass < rounds; pass++) {
    const at = (i: number, j: number) =>
      high[Math.min(up - 1, Math.abs(j)) * across + Math.max(0, Math.min(across - 1, i))];
    high = high.map((_, k) => {
      const i = k % across,
        j = (k - i) / across,
        // Near the rim it keeps its shape.
        eases = Math.max(0, Math.min(1, (-out[4 * k] - 0.012) / 0.03));
      return (
        at(i, j) + 0.25 * eases * (at(i - 1, j) + at(i + 1, j) + at(i, j - 1) + at(i, j + 1) - 4 * at(i, j))
      );
    });
  }
  high.forEach((value, k) => (out[4 * k + 2] = value));
  return out;
}
