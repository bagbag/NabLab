import type { ViewPoint } from './view-transform';

/** Metres to a world unit of the dam's flume: they make its gravity of 3 units per square second 9.81 m/s². */
export const flumeMetres = 3.27;
/** Where the water stands behind the gate at the start, in world units. */
export const flumeGate = 0.2;

/** A block in the water, in cells. */
export type FlumeBlock = Readonly<ViewPoint & { halfWidth: number; halfHeight: number; rotation: number }>;
/** The push of the water on a piece of the block's face: where, which way is out, and its mean pressure in pascals. */
export type FlumePressure = Readonly<{ at: ViewPoint; out: ViewPoint; pressure: number }>;

/** Pieces that each face is shown in. */
const pieces = 6;

/**
 * What the water does to a block: its pressure along the four faces, taken a cell off them, and what that adds up to in
 * newtons for each metre of the flume's width. `pressure` gives pascals in a cell; `cell` is a cell's width in metres.
 */
export function flumeLoad(
  { x, y, halfWidth, halfHeight, rotation }: FlumeBlock,
  cell: number,
  pressure: (i: number, j: number) => number,
): Readonly<{ push: ViewPoint; faces: readonly FlumePressure[] }> {
  const c = Math.cos(rotation),
    s = Math.sin(rotation),
    push = { x: 0, y: 0 },
    faces: FlumePressure[] = [];
  for (const [outX, outY, deep, half] of [
    [1, 0, halfWidth, halfHeight],
    [-1, 0, halfWidth, halfHeight],
    [0, 1, halfHeight, halfWidth],
    [0, -1, halfHeight, halfWidth],
  ]) {
    const out = { x: c * outX - s * outY, y: s * outX + c * outY },
      each = Math.max(1, Math.ceil((2 * half) / pieces)),
      long = (2 * half) / pieces / each;
    for (let k = 0; k < pieces; k++) {
      let sum = 0;
      for (let n = 0; n < each; n++) {
        const along = -half + (k * each + n + 0.5) * long;
        sum += Math.max(
          0,
          pressure(
            Math.round(x + (deep + 1) * out.x - along * out.y),
            Math.round(y + (deep + 1) * out.y + along * out.x),
          ),
        );
      }
      const mean = sum / each,
        along = -half + (k + 0.5) * each * long,
        force = mean * each * long * cell;
      push.x -= force * out.x;
      push.y -= force * out.y;
      faces.push({
        at: { x: x + deep * out.x - along * out.y, y: y + deep * out.y + along * out.x },
        out,
        pressure: mean,
      });
    }
  }
  return { push, faces };
}
