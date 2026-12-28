import { flumeLoad, flumeMetres, type FlumeBlock, type FlumePressure } from '../model/flume';
import { gridOutputPlane } from '../model/grid-field';
import type { ViewPoint } from '../model/view-transform';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Scene seconds in which the push is evened out, as a load cell does: shorter, and its peak hangs on the frame rate. */
const loadSeconds = 0.2;
/** Rows in which a level gauge looks for water. */
const rows = 96;
/** Kilograms in a cubic metre of water. */
const density = 1000;

export type FlumeReading = Readonly<{
  /** Scene seconds since the start: at 0 the gate is shut. */
  since: number;
  /** How much of the gauge at the left and at the right end is in water, in metres. */
  levels: readonly number[];
  /** The block's push by the water in newtons for each metre of width, the most since the start, and its pressures. */
  load?: Readonly<{ push: ViewPoint; peak: number; block: FlumeBlock; faces: readonly FlumePressure[] }>;
}>;

/** Cells between a level gauge and its end of the flume. */
export const levelInset = 20;

/** Reads the level gauges and the load on the block now and then, without holding up a frame. */
export function createFlumeGauge(context: WebGpuContext) {
  let of: GridAdapter | undefined,
    read: FlumeReading | undefined,
    asked = -Infinity,
    pending = false;
  /** `outputs` holds the water's cover from the word `offset` on. */
  return (
    grid: GridAdapter,
    outputs: GPUBuffer,
    offset: number,
    block: FlumeBlock | undefined,
  ): FlumeReading | undefined => {
    const { since, nodes, definition } = grid,
      [nx, ny] = nodes;
    if (grid !== of || since < asked) {
      of = grid;
      read = undefined;
      asked = -Infinity;
    }
    if (!pending && since > asked) {
      const at = (asked = since),
        cell = flumeMetres / definition.size,
        cover = offset + gridOutputPlane(definition, nx * ny, 'value').word,
        // The cells around the block, as far as they are in the flume.
        reach = block && Math.ceil(Math.hypot(block.halfWidth, block.halfHeight)) + 2,
        inFlume = (v: number, n: number) => Math.max(0, Math.min(n, Math.round(v))),
        left = block ? inFlume(block.x - reach!, nx) : 0,
        right = block ? inFlume(block.x + reach!, nx) : 0,
        top = block ? inFlume(block.y - reach!, ny) : 0,
        bottom = block ? inFlume(block.y + reach!, ny) : 0,
        wide = right - left,
        // The solve leaves the pressure as the speed it takes off within a slice (fields/grid-splash.wgsl), in cells.
        pascals = (density * cell ** 2 * 120) / definition.timeStep;
      pending = true;
      Promise.all([
        readWords(
          context,
          outputs,
          [levelInset, nx - 1 - levelInset].flatMap((x) =>
            Array.from({ length: rows }, (_, k) => ({
              word: cover + Math.floor(((k + 0.5) * ny) / rows) * nx + x,
              count: 1,
            })),
          ),
        ),
        wide > 0 && bottom > top
          ? readWords(
              context,
              grid.inspect().current,
              Array.from({ length: bottom - top }, (_, k) => ({
                word: 4 * ((top + k) * nx + left),
                count: 4 * wide,
              })),
            )
          : undefined,
      ])
        .then(([wet, phi]) => {
          // A Restart meanwhile starts over.
          if (grid !== of || at > asked) {
            return;
          }
          const levels = [0, 1].map(
              (end) =>
                (wet
                  .subarray(end * rows, (end + 1) * rows)
                  .reduce((sum, v) => sum + Math.max(0, Math.min(1, v)), 0) /
                  rows) *
                ny *
                cell,
            ),
            before = read?.load,
            now =
              block &&
              phi &&
              flumeLoad(block, cell, (i, j) =>
                i < left || i >= right || j < top || j >= bottom
                  ? 0
                  : pascals * phi[4 * ((j - top) * wide + i - left)],
              ),
            share = before ? 1 - Math.exp(-(at - read!.since) / loadSeconds) : 1,
            push = now && {
              x: (before?.push.x ?? 0) * (1 - share) + share * now.push.x,
              y: (before?.push.y ?? 0) * (1 - share) + share * now.push.y,
            };
          read = {
            since: at,
            levels,
            ...(now &&
              push &&
              block && {
                load: {
                  push,
                  peak: Math.max(before?.peak ?? 0, Math.hypot(push.x, push.y)),
                  block,
                  faces: now.faces,
                },
              }),
          };
        })
        .catch(() => {
          // The water goes on without its gauges.
        })
        .finally(() => (pending = false));
    }
    return read && { ...read, since };
  };
}
