import type { MachineKind } from './two-machines';

/**
 * Where the parts of the two machines are drawn, in metres in the cut plane from the room's lower left-hand corner. Layout
 * as in real ones whose front is taken off, with the pipes and valves larger. Both have their compressor on the side
 * where their pipes leave.
 */
export type CutawayPoint = readonly [x: number, y: number, cell: number];
type Box = readonly [x: number, y: number, halfWidth: number, halfHeight: number];
export type Cutaway = Readonly<{
  /** Left, lower, right and upper edge of what is open, and where the compressor's room ends. */
  opening: readonly [number, number, number, number];
  partition: number;
  coil: readonly [number, number, number, number];
  fan: readonly [x: number, y: number, radius: number];
  compressor: Box;
  separator: Box;
  turner: Box;
  valve: Box;
  /** Half as wide as a pipe is drawn, in the coil and elsewhere. */
  pipe: readonly [number, number];
  /** Each way with the place it stands for: 0 to 16 in a coil and its two pipes, from the compressor to the valve; else 0 to 1. */
  outdoor: readonly CutawayPoint[];
  indoor: readonly CutawayPoint[];
  suction: readonly CutawayPoint[];
  discharge: readonly CutawayPoint[];
}>;

/** Cells of a coil (`heatPumpMachine`), each a level run of its pipe. */
const runs = 14;
/** A pipe that winds down through the fins, a run for each cell. */
const winding = (left: number, right: number, high: number, low: number): CutawayPoint[] =>
  Array.from({ length: runs }, (_, k) => {
    const y = high + ((low - high) * k) / (runs - 1),
      ends = k % 2 ? [right, left] : [left, right];
    return [
      [ends[0], y, 1 + k],
      [ends[1], y, 2 + k],
    ] as CutawayPoint[];
  }).flat();
/** The places between the first and the last of these, by how far along they are. */
const along = (points: readonly (readonly [number, number])[], from: number, to: number): CutawayPoint[] => {
  const far = [0];
  points.slice(1).forEach(([x, y], k) => far.push(far[k] + Math.hypot(x - points[k][0], y - points[k][1])));
  return points.map(([x, y], k) => [x, y, from + ((to - from) * far[k]) / far.at(-1)!]);
};

/** The wall unit's coil bends round its fan: there along the outer row, back along the inner one. */
const bent = [
    [0.066, 2.6, -0.8, 0.6],
    [0.096, 2.645, -0.8, 0.6],
    [0.14, 2.685, -0.25, 0.97],
    [0.186, 2.672, 0.6, 0.8],
    [0.218, 2.63, 0.87, 0.5],
    [0.237, 2.58, 0.98, 0.2],
    [0.242, 2.525, 1, 0],
  ] as const,
  row = (off: number) => bent.map(([x, y, nx, ny]) => [x + off * nx, y + off * ny] as const);
/** Its middle line, from the back to the front. */
export const bentCoil = bent.map(([x, y]) => [x, y] as const);
const wallCoil = [...row(0.0145), ...row(-0.0145).reverse()];

const floorCoil = winding(6.85, 7.4, 0.95, 0.085),
  unitCoil = winding(1.045, 1.61, 4.215, 3.65);
export const cutaways: Readonly<Record<MachineKind, Cutaway>> = {
  floor: {
    opening: [6.23, 0.03, 7.46, 1.015],
    partition: 6.775,
    coil: [6.875, 0.045, 7.375, 0.99],
    fan: [7.125, 0.51, 0.3],
    compressor: [6.605, 0.32, 0.083, 0.185],
    separator: [6.478, 0.28, 0.031, 0.12],
    turner: [6.6, 0.69, 0.1, 0.037],
    valve: [6.725, 0.085, 0.03, 0.03],
    pipe: [0.0165, 0.0145],
    outdoor: [
      ...along(
        [
          [6.66, 0.66],
          [6.66, 0.612],
          [6.812, 0.612],
          [6.812, 0.95],
          [6.85, 0.95],
        ],
        0,
        1,
      ),
      ...floorCoil,
      ...along(
        [
          [6.85, 0.085],
          [6.725, 0.085],
        ],
        15,
        16,
      ),
    ],
    indoor: [
      ...along(
        [
          [6.54, 0.66],
          [6.54, 0.622],
          [6.452, 0.622],
          [6.452, 0.972],
          [6.37, 0.972],
          [6.37, 0.92],
        ],
        0,
        1,
      ),
      // Through the plates, down.
      [6.37, 0.47, 15],
      ...along(
        [
          [6.37, 0.47],
          [6.37, 0.43],
          [6.42, 0.43],
          [6.42, 0.085],
          [6.725, 0.085],
        ],
        15,
        16,
      ),
    ],
    suction: along(
      [
        [6.6, 0.66],
        [6.6, 0.57],
        [6.478, 0.57],
        [6.478, 0.39],
        [6.478, 0.115],
        [6.53, 0.115],
        [6.53, 0.21],
        [6.55, 0.21],
      ],
      0,
      1,
    ),
    discharge: along(
      [
        [6.635, 0.49],
        [6.635, 0.54],
        [6.738, 0.54],
        [6.738, 0.79],
        [6.6, 0.79],
        [6.6, 0.72],
      ],
      0,
      1,
    ),
  },
  unit: {
    opening: [0.562, 3.592, 1.66, 4.25],
    partition: 0.995,
    coil: [1.065, 3.61, 1.59, 4.24],
    fan: [1.327, 3.93, 0.235],
    compressor: [0.835, 3.8, 0.062, 0.135],
    separator: [0.735, 3.775, 0.024, 0.085],
    turner: [0.835, 4.075, 0.083, 0.031],
    valve: [0.945, 3.65, 0.025, 0.025],
    pipe: [0.0125, 0.012],
    outdoor: [
      ...along(
        [
          [0.885, 4.05],
          [0.885, 4.015],
          [1.018, 4.015],
          [1.018, 4.215],
          [1.045, 4.215],
        ],
        0,
        1,
      ),
      ...unitCoil,
      ...along(
        [
          [1.045, 3.65],
          [0.945, 3.65],
        ],
        15,
        16,
      ),
    ],
    indoor: [
      ...along(
        [
          [0.785, 4.05],
          [0.785, 4.02],
          [0.655, 4.02],
          [0.655, 3.69],
          [-0.12, 3.69],
          [-0.12, 2.62],
          [0.03, 2.62],
          wallCoil[0],
        ],
        0,
        1,
      ),
      ...wallCoil.map(([x, y], k): CutawayPoint => [x, y, 1.5 + k]),
      ...along(
        [wallCoil.at(-1)!, [0.07, 2.56], [-0.168, 2.56], [-0.168, 3.632], [0.88, 3.632], [0.945, 3.65]],
        15,
        16,
      ),
    ],
    suction: along(
      [
        [0.835, 4.05],
        [0.835, 3.98],
        [0.735, 3.98],
        [0.735, 3.85],
        [0.735, 3.655],
        [0.776, 3.655],
        [0.776, 3.72],
        [0.79, 3.72],
      ],
      0,
      1,
    ),
    discharge: along(
      [
        [0.86, 3.92],
        [0.86, 3.955],
        [0.953, 3.955],
        [0.953, 4.155],
        [0.835, 4.155],
        [0.835, 4.1],
      ],
      0,
      1,
    ),
  },
};
/** The monoblock's plates and its water: pump, and the ways into the floor and back. */
export const monoblock = {
  plates: [6.355, 0.695, 0.066, 0.225],
  pump: [6.325, 0.235, 0.047],
  supply: [
    [6.312, 0.92],
    [6.312, 0.972],
    [6.262, 0.972],
    [6.262, -0.075],
    [5.81, -0.075],
  ],
  back: [
    [5.81, -0.138],
    [6.325, -0.138],
    [6.325, 0.43],
    [6.312, 0.43],
    [6.312, 0.47],
  ],
} as const;
