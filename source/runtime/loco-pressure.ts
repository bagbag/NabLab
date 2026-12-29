import pressureWgsl from '../fields/loco-pressure.wgsl?raw';

/** Room for the cells of a level along one axis. */
const mostCells = 256,
  /** How often the smallest of the grids is gone over. */
  settles = 8;

/** What stands in front of a shader that lets a flow's pressure work. */
export const pressureShared = `const METRES = ${mostCells};\nconst SETTLES = ${settles};\n${pressureWgsl}`;
/** The part of the shader that works on it, all of whose entries take a level as their slot. */
export const pressureEntries = {
  wall: [5, 6, 25],
  pile: [5, 6, 7, 8, 11, 24],
  sweep: [5, 6, 7, 8, 24],
  settle: [5, 6, 7, 8, 24],
  gather: [5, 6, 7, 8, 24],
  spread: [5, 6, 7, 24],
} as const;
export type Go<Entry> = (name: Entry, slot: number, size: readonly number[]) => void;

/**
 * The grids that the pressure of `cells` is worked out on, each of cells twice as wide as the one before, down to the first with
 * an odd side. `placed` tells where a face is, m; along an axis `outside` tells whether there is open air before the first
 * cell, and whether the last cell is open air. `blast`: a corner of the finest that is gone over once more by itself.
 */
export function layPressure(
  gpu: GPUDevice,
  grid: Readonly<{
    cells: readonly number[];
    placed: (axis: number, cell: number) => number;
    outside: readonly (readonly [boolean, boolean])[];
    blast?: readonly number[];
  }>,
) {
  const { cells, placed, outside, blast = [0, 0, 0] } = grid,
    all: { size: readonly number[]; start: number }[] = [];
  let count = 0;
  for (let size = cells; ; size = size.map((side) => side / 2)) {
    all.push({ size, start: count });
    count += size[0] * size[1] * size[2];
    if (size.some((side) => side % 2)) {
      break;
    }
  }
  /** Of the cells of each level along each axis: how strongly they are tied to the one before and after, width, middle. */
  const values = new Float32Array(4 * 3 * mostCells * all.length);
  all.forEach(({ size }, level) =>
    size.forEach((side, axis) => {
      const [before, after] = outside[axis],
        // Where the finest grid's last cells are the air outside, the air ends where they begin, on every level.
        end = cells[axis] - +after,
        face = (i: number) => placed(axis, Math.min(i * 2 ** level, end)),
        ends = (i: number) => i * 2 ** level >= end,
        middle = (i: number) => (i < 0 || ends(i) ? face(Math.max(i, 0)) : (face(i) + face(i + 1)) / 2);
      for (let i = 0; i < side; i++) {
        const width = ends(i) ? placed(axis, i + 1) - placed(axis, i) : face(i + 1) - face(i);
        values.set(
          [
            i === 0 && !before ? 0 : 1 / (width * (middle(i) - middle(i - 1))),
            ends(i) || (i === side - 1 && !after) ? 0 : 1 / (width * (middle(i + 1) - middle(i))),
            width,
            middle(i),
          ],
          4 * ((level * 3 + axis) * mostCells + i),
        );
      }
    }),
  );
  const // GPUBufferUsage as numbers: STORAGE, UNIFORM and COPY_DST.
    buffer = (size: number, usage = 0x80 | 0x08) => gpu.createBuffer({ size, usage }),
    level = buffer(256 * 2 * (all.length + 1), 0x40 | 0x08),
    metres = buffer(values.byteLength),
    pressure = buffer(4 * count),
    missing = buffer(4 * count),
    walls = buffer(4 * count);
  gpu.queue.writeBuffer(metres, 0, values);
  // The last two are the finest grid once more, begun at the blast.
  [...all, all[0]].forEach(({ size, start }, n) => {
    const k = n % all.length,
      next = all[k + 1];
    for (const colour of [0, 1]) {
      gpu.queue.writeBuffer(
        level,
        256 * (2 * n + colour),
        new Int32Array([
          ...size,
          start,
          ...(next?.size ?? [0, 0, 0]),
          next?.start ?? 0,
          k * 3 * mostCells,
          colour,
          0,
          0,
          ...(n > k ? blast : [0, 0, 0]),
        ]),
      );
    }
  });
  const most = all.length - 1;
  return {
    pressure,
    /** The slot of the corner. */
    local: 2 * all.length,
    resources: (slot: number): Record<number, GPUBindingResource> => ({
      5: { buffer: metres },
      6: { buffer: level, offset: 256 * slot, size: 64 },
      7: { buffer: pressure },
      8: { buffer: missing },
      24: { buffer: walls },
      25: { buffer: walls },
    }),
    /** What is solid, before anything else. */
    build(go: Go<'wall'>) {
      all.forEach(({ size }, deep) => go('wall', 2 * deep, size));
    },
    /** Through all the grids and back, `rounds` times. */
    solve(go: Go<'sweep' | 'settle' | 'gather' | 'spread'>, rounds: number) {
      const sweep = (deep: number, colour: number) => {
        const { size } = all[deep];
        go('sweep', 2 * deep + colour, [size[0] / 2, size[1], size[2]]);
      };
      for (let round = 0; round < rounds; round++) {
        for (let deep = 0; deep < most; deep++) {
          // A round ends with the first colour, which needs no second time.
          if (deep || !round) {
            sweep(deep, 0);
          }
          sweep(deep, 1);
          go('gather', 2 * deep, all[deep + 1].size);
        }
        go('settle', 2 * most, [1, 1, 1]);
        for (let deep = most - 1; deep >= 0; deep--) {
          const { size } = all[deep];
          go('spread', 2 * deep, [size[0] / 2, size[1], size[2]]);
          sweep(deep, 1);
          sweep(deep, 0);
        }
      }
    },
    destroy: () => [level, metres, pressure, missing, walls].forEach((one) => one.destroy()),
  };
}
