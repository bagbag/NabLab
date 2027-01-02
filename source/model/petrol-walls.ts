import { hotBulbGrid, hotBulbWalls } from './hot-bulb-parts';
import { boostGas } from './petrol-boost-parts';
import { headGrids, petrolWalls, type EngineShape } from './petrol-parts';
import { wankelGrid, wankelWalls } from './wankel-parts';

/**
 * The grid of the gas in an engine's head, in head units (model/petrol-parts.ts): how many cells, where its corner is and
 * how wide a cell is, and dots to a square head unit of air as in the room. A long stroke needs room far below the head,
 * in coarser cells.
 */
export function petrolGrid(shape: EngineShape) {
  const { gear, kind, boost } = shape,
    head = headGrids[gear === 'pushrods' ? 'pushrods' : 'overhead'],
    bulbous = kind === 'bulb',
    /** A grid of the engine's own parts, where it has one. */
    own = boost !== 'none' ? boostGas(shape).grid : bulbous ? hotBulbGrid : kind === 'wankel' ? wankelGrid : undefined,
    size = own?.size ?? head.size,
    cells = size[0] * size[1],
    levels = [0, 1, 2, 3].map((k) => cells / 4 ** k),
    all = levels.reduce((sum, one) => sum + one),
    /** Planes of numbers, one after the other: the first five with their coarser levels; `seen` has a cell's four together,
     * as the picture reads them. */
    planes = Object.fromEntries(
      (
        [
          ['push', all], ['owes', all], ['open_x', all], ['open_y', all], ['room', all], ['sum', cells], ['way', cells], ['does', cells], ['speed', 2 * cells], ['carried', 2 * cells],
          ['still', 3 * cells], ['walls', cells], ['trails', 2 * cells], ['petrol', 2 * cells], ['burnt', 2 * cells], ['fire', 2 * cells], ['seen', 4 * cells], ['moved', kind === 'wankel' ? 4 * cells : boost === 'belt' ? 2 * cells : 0], ['rows', 0],
        ] as const
      ).map(([name], k, list) => [name, list.slice(0, k).reduce((sum, [, long]) => sum + long, 0)]),
    ) as Record<'push' | 'owes' | 'open_x' | 'open_y' | 'room' | 'sum' | 'way' | 'does' | 'speed' | 'carried' | 'still' | 'walls' | 'trails' | 'petrol' | 'burnt' | 'fire' | 'seen' | 'moved' | 'rows', number>; // prettier-ignore
  return {
    size,
    low: own?.low ?? head.low,
    cell: own?.cell ?? head.cell,
    dense: own?.dense ?? head.dense,
    cells,
    levels,
    crowds: cells / 16,
    planes,
  };
}

/** What the gas's shader has of the still walls. */
export type GasWalls = Readonly<{
  /** The open part of each cell's left face, of its lower one and of the cell, and dm to the walls at its middle. */
  values: Float32Array<ArrayBuffer>;
  /** dm of the grid's left edge that are open, and the open share of all of it. */
  entry: number;
  free: number;
  /** Of each level the tiles of eight by eight cells that have gas in them or beside them: x and y in tiles, 16 bits each. */
  tiles: readonly (readonly number[])[];
  /** `layCoarsest`. */
  coarse: readonly number[];
}>;
/** How far places are from the still walls of an engine, below 0 where gas can be. */
const wallsOf = (shape: EngineShape) =>
  shape.boost !== 'none'
    ? boostGas(shape).walls
    : shape.kind === 'bulb'
      ? hotBulbWalls(shape.chosen.width)
      : shape.kind === 'wankel'
        ? wankelWalls(false, shape.chosen.width)
        : petrolWalls(shape);

const side = 8;
export function layWalls(shape: EngineShape): GasWalls {
  const grid = petrolGrid(shape),
    { size, cell, low, cells } = grid,
    [wide, high] = size,
    walls = wallsOf(shape),
    values = new Float32Array(4 * cells),
    parts = [0.125 * cell, 0.375 * cell, 0.625 * cell, 0.875 * cell] as const,
    lay = (k: number, x: number, y: number) => {
      const middle = walls(x + cell / 2, y + cell / 2);
      let [left, under, open] = [0, 0, 0];
      // Only a cell near a wall needs a closer look.
      if (Math.abs(middle) > 2.5 * cell) {
        left = under = open = +(middle < 0);
      } else {
        for (let n = 0; n < 4; n++) {
          const t = parts[n]!;
          left += 0.25 * +(walls(x, y + t) < 0);
          under += 0.25 * +(walls(x + t, y) < 0);
          open += 0.25 * +(walls(x + t, y + parts[(2 * n + 1) & 3]!) < 0);
        }
      }
      values[k] = left;
      values[cells + k] = k < wide ? 0 : under;
      values[2 * cells + k] = open;
      values[3 * cells + k] = middle;
    };
  // Tile by tile, the middle first: the walls answer fastest for places round that (`offLine`).
  for (let tile = 0; tile < cells / side ** 2; tile++) {
    const [i, j] = [side * (tile % (wide / side)), side * Math.floor(tile / (wide / side))];
    walls(low[0] + cell * (i + side / 2), low[1] + cell * (j + side / 2));
    for (let n = 0; n < side ** 2; n++) {
      const [x, y] = [i + (n % side), j + Math.floor(n / side)];
      lay(y * wide + x, low[0] + cell * x, low[1] + cell * y);
    }
  }
  let [entry, free] = [0, 0];
  for (let k = 0; k < cells; k++) {
    free += values[2 * cells + k]!;
  }
  for (let y = 0; y < high && shape.boost === 'none'; y++) {
    // The Wankel's exhaust ends at the left edge too, above the middle: nothing comes in there.
    if (shape.kind !== 'wankel' || low[1] + cell * y + cell / 2 <= 0) {
      entry += values[y * wide]!;
    }
  }
  return { values, entry: entry * cell, free: free / cells, ...layTiles(values, grid) };
}

function layTiles(values: Float32Array, { size, cells, levels }: ReturnType<typeof petrolGrid>) {
  let [wide, high]: [number, number] = [...size],
    coarse: number[] = [],
    free = new Uint8Array(cells);
  for (let k = 0; k < cells; k++) {
    free[k] = +(values[k]! + values[cells + k]! + values[2 * cells + k]! > 0);
  }
  const tiles = levels.map((_, level) => {
    if (level === levels.length - 1) {
      coarse = layCoarsest(free, wide);
    }
    const across = Math.ceil(wide / side),
      down = Math.ceil(high / side),
      has = new Uint8Array(across * down),
      half = new Uint8Array((wide >> 1) * (high >> 1)),
      mark = (x: number, y: number) => {
        const [i, j] = [Math.floor(x / side), Math.floor(y / side)];
        if (i >= 0 && j >= 0 && i < across && j < down) {
          has[j * across + i] = 1;
        }
      };
    for (let k = 0; k < free.length; k++) {
      if (free[k]) {
        const [x, y] = [k % wide, Math.floor(k / wide)];
        // The faces beside it take its speed, and what lies between two cells reads both.
        mark(x - 2, y - 2);
        mark(x + 2, y - 2);
        mark(x - 2, y + 2);
        mark(x + 2, y + 2);
        half[(y >> 1) * (wide >> 1) + (x >> 1)] = 1;
      }
    }
    [free, wide, high] = [half, wide >> 1, high >> 1];
    return [...has.keys()].filter((k) => has[k]).map((k) => (k % across) + 65536 * Math.floor(k / across));
  });
  return { tiles, coarse };
}

/** Threads that share the coarsest level's cells. */
export const threads = 240;
/** Of the coarsest level's cells with gas, those of one colour of the chessboard and then the other: where each is, and where
 * in this list its neighbours left, below, right and above are; the list's length for none. */
function layCoarsest(free: Uint8Array, wide: number) {
  const all = [...free.keys()].filter((k) => free[k]),
    colours = [0, 1].map((n) => all.filter((k) => ((k % wide) + Math.floor(k / wide)) % 2 === n)),
    half = threads * Math.ceil(Math.max(...colours.map((one) => one.length)) / threads),
    at = new Map(colours.flatMap((one, n) => one.map((k, m) => [k, n * half + m] as const))),
    list = Array.from({ length: 10 * half }, () => 0xffffffff);
  at.forEach((slot, k) => {
    const x = k % wide,
      near = [x > 0 ? k - 1 : -1, k - wide, x + 1 < wide ? k + 1 : -1, k + wide];
    [k, ...near.map((one) => at.get(one) ?? 2 * half)].forEach((v, n) => (list[5 * slot + n] = v));
  });
  return list;
}
