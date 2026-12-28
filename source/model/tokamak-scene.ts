import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { Drive, Machine, Ring } from './tokamak';

/** A smooth D: its middle, half its width and height, how far its nose leans in and how full its shoulders are. */
const roundD =
  (r: number, wide: number, z: number, high: number, lean: number, full: number) =>
  (turn: number): Ring => ({
    r: r + wide * Math.cos(turn + lean * Math.sin(turn)),
    z: z + high * Math.sin(turn + full * Math.sin(2 * turn)),
  });
const chamber = roundD(6.15, 2.2, 0.1, 4.05, 0.42, 0.08),
  steel = roundD(6.3, 2.72, -0.2, 4.97, 0.35, 0.05),
  /** The turns at which the chamber goes over into the divertor, outside and inside. */
  ends = [-0.95, Math.PI + 0.98] as const,
  /** Two troughs beside a ridge. */
  divertor: readonly Ring[] = [
    chamber(ends[0]),
    { r: 6.42, z: -3.62 },
    { r: 6.22, z: -4.45 },
    { r: 5.75, z: -4.5 },
    { r: 5.35, z: -3.95 },
    { r: 4.95, z: -4.4 },
    { r: 4.5, z: -4.35 },
    { r: 4.3, z: -3.55 },
    chamber(ends[1]),
  ];
/** Cuts the corners of an open line, its ends kept. */
const cutCorners = (line: readonly Ring[]): Ring[] => [
  line[0],
  ...line.slice(0, -1).flatMap((one, k) => {
    const other = line[k + 1],
      between = (share: number) => ({
        r: one.r + (other.r - one.r) * share,
        z: one.z + (other.z - one.z) * share,
      });
    return [between(0.18), between(0.82)];
  }),
  line[line.length - 1],
];
/** The first wall, that the gas may touch: the one line that is worked with and drawn. Invented, as all of the machine. */
export const firstWall: readonly Ring[] = [
  ...Array.from({ length: 96 }, (_, k) => chamber(ends[0] + ((ends[1] - ends[0]) * k) / 96)),
  ...cutCorners(cutCorners(divertor)).slice(1).reverse(),
];
/** The vessel's two steel shells, taken as one. */
export const shell: readonly Ring[] = Array.from({ length: 144 }, (_, k) => steel((2 * Math.PI * k) / 144));

function evenly(shape: readonly Ring[], count: number): Ring[] {
  const long = shape.map((one, k) => {
      const other = shape[(k + 1) % shape.length];
      return Math.hypot(other.r - one.r, other.z - one.z);
    }),
    all = long.reduce((sum, value) => sum + value, 0);
  let side = 0,
    before = 0;
  return Array.from({ length: count }, (_, n) => {
    const place = (n / count) * all;
    while (before + long[side] < place) {
      before += long[side++];
    }
    const share = (place - before) / long[side],
      one = shape[side],
      other = shape[(side + 1) % shape.length];
    return { r: one.r + (other.r - one.r) * share, z: one.z + (other.z - one.z) * share };
  });
}

/** In this order everywhere: the middle column's four, six rings round the machine, and the two in the vessel that the hand steers. */
export const coils: readonly Ring[] = [
  { r: 1.75, z: 4.6 },
  { r: 1.75, z: 1.55 },
  { r: 1.75, z: -1.55 },
  { r: 1.75, z: -4.6 },
  { r: 3.9, z: 7.5 },
  { r: 8.4, z: 6.6 },
  { r: 11.9, z: 3 },
  { r: 11.9, z: -3 },
  { r: 8.4, z: -6.8 },
  { r: 4.1, z: -7.6 },
  { r: 8.06, z: 2.5 },
  { r: 8.1, z: -2.4 },
];
export const machine: Machine = {
  box: { left: 3.5, right: 8.8, bottom: -4.85, top: 4.45 },
  wall: firstWall,
  vessel: evenly(shell, 48).map((piece) => ({
    ...piece,
    // Set: 50 mm of copper plates at 150 °C behind the tiles hold the gas for about a second. The steel alone, two shells of
    // 60 mm, would for a tenth, too short for a hand. The plates have gaps at the two coils inside, or they would shield them.
    sheet: coils.slice(10).some(({ r, z }) => Math.hypot(piece.r - r, piece.z - z) < 0.6) ? 6.5e-6 : 5.2e-7,
  })),
  coils,
  round: 5.3 * 6.1,
};
/** Ampere round the ring at the start, and the most. */
export const ringCurrent = { least: 9e6, most: 12e6 } as const;

/**
 * Current in the ten outer coils as a multiple of the ring's, for 9, 10.5 and 12 MA: fitted to rings 1.6, 1.7 and 1.8 times as high as
 * wide at 3 to 4.5 keV, ending in a crossing over the divertor, with nothing that pulls them up or down.
 */
const shaping = [
  [0.311, 0.274, -1.436, 0.236, 0.261, -0.151, -0.217, -0.448, -0.566, 1.858],
  [0.362, -0.035, -1.288, 0.346, 0.403, -0.033, -0.31, -0.507, -0.358, 1.651],
  [0.379, -0.334, -1.091, 0.43, 0.526, 0.027, -0.377, -0.532, -0.191, 1.46],
];
/** Where the gas lights up, and its keV on average: set, the minute in which a real current rises is left out. */
export const spark = { place: { r: 6.13, z: -0.6 }, warmth: 0.5 } as const;

export type Controls = Readonly<{
  /** Ampere wanted round the ring. More holds heat better, and the coils stretch the ring with it, or it would kink. */
  current: number;
  /** W of waves and fast atoms. */
  watts: number;
  /** Mega-ampere that the pair in the vessel pushes with: outwards and upwards. */
  out: number;
  up: number;
}>;
export const mostPush = 0.6;

const stretched = (current: number) =>
  Math.max(0, Math.min(1, (current - ringCurrent.least) / (ringCurrent.most - ringCurrent.least)));

/** What the machine does for these controls. The coils go with the current that flows, not with the one that is wanted. */
export function driveFor({ current, watts, out, up }: Controls, flows: number): Drive {
  const place = 2 * stretched(flows),
    k = Math.min(1, Math.floor(place));
  return {
    watts,
    current,
    coils: [
      ...shaping[k].map((value, n) => flows * (value + (shaping[k + 1][n] - value) * (place - k))),
      1e6 * (out + up),
      1e6 * (out - up),
    ],
  };
}

/** The middle a ring of this current rests at. */
export const restingPlace = (current: number): Ring => ({ r: 6.2, z: -0.6 + 0.55 * stretched(current) });

/**
 * The pull that brings the ring back, from where it is and how fast it moves, m/s, over a tenth of a second or so: single steps
 * jitter with the grid. What the hand does, and the machine when asked.
 */
export function steer(at: Ring, moves: Ring, current: number) {
  const { r, z } = restingPlace(current),
    held = (value: number) => Math.max(-mostPush, Math.min(mostPush, value));
  return { up: held(1.6 * (z - at.z) - 0.4 * moves.z), out: held(0.6 * (r - at.r) - 0.1 * moves.r) };
}

/** Half width and half height of the windings of the six outer rings, in the order of `coils`. */
const windings = [
  [0.5, 0.45],
  [0.42, 0.42],
  [0.38, 0.45],
  [0.38, 0.45],
  [0.45, 0.42],
  [0.55, 0.5],
] as const;
/** The outer rings as they are drawn: middle, then half width and height. */
export const packs = coils.slice(4, 10).map(({ r, z }, k) => [r, z, ...windings[k]] as const);
/**
 * Middle line of the coils that stand round the ring. Drawn only: the model has the field that they make. A coil with such a D
 * is pulled along its line alone and bent nowhere: how sharply it turns goes with how far from the axis it is.
 */
export const arch: readonly Ring[] = (() => {
  const least = 2.9,
    most = 10.95,
    lean = Math.log(most / least) / 2,
    pieces = 60,
    upper: Ring[] = [];
  let z = 0;
  for (let n = 0; n <= pieces; n++) {
    const turn = Math.PI / 2 - (n / pieces) * Math.PI,
      r = Math.sqrt(least * most) * Math.exp(lean * Math.sin(turn));
    upper.push({ r, z });
    const half = turn - Math.PI / pieces / 2;
    z +=
      ((lean * Math.sqrt(least * most) * Math.exp(lean * Math.sin(half)) * Math.sin(half)) / pieces) *
      Math.PI;
  }
  return [
    ...upper,
    ...upper
      .slice(1)
      .reverse()
      .map((one) => ({ r: one.r, z: -one.z })),
  ];
})();

/** The picture: metres right of the axis and up from the middle plane that lie in its middle, metres of a world unit and of a node. */
export const tokamakView = { x: 0, y: -0.75, unit: 17.5, cell: 0.25 } as const;

export const tokamakSceneCatalogue = [
  {
    id: 'fusion-reactor',
    name: 'Fusion reactor',
    group: 'Machines',
    description:
      'A ring of gas far hotter than the middle of the Sun floats in magnetic fields. Stretched tall it holds its heat better, but then it drifts up or down until it hits the wall. Two coils inside push it back: you steer them. Forces and heat are worked out all the time.',
    tryThis: 'Start it, then hold the ring and keep it off the walls. How long can you, also at 12 MA?',
    play: {
      events: [{ buttons: [{ label: 'Start', event: 'ignite' }] }],
      sliders: [
        { label: 'Heating', role: '@grid.params.heating', range: [0, 120], unit: ' MW' },
        { label: 'Current in the ring', role: '@grid.params.current', range: [9, 12], unit: ' MA' },
      ],
      switches: [{ label: 'Machine steers', role: '@grid.params.steers' }],
    } satisfies ScenePlay,
  },
] as const;
export type TokamakSceneId = (typeof tokamakSceneCatalogue)[number]['id'];

/** The machine, and the Look that leaves the picture to it. */
export function tokamakSceneParts(id: TokamakSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Fusion reactor',
      appearance: 'tokamak',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('tokamak'),
        size: tokamakView.unit / tokamakView.cell,
        extent: { width: 1.6, height: 0.9 },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
