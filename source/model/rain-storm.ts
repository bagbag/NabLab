import { windward } from './rain';
import type { ViewPoint } from './view-transform';

/** What a storm brings the town: hail behind its rain, the same rain alone, or that rain while hail passes by. */
export type StormKind = 'hail' | 'rain' | 'passes';
/** A storm by its kind and how many km further east and south it stands than the usual one. */
export type Storm = Readonly<{ kind: StormKind; east: number; south: number }>;
/** A part of the storm that rains, in km from the radar; `share` is its rain against the scene's amount. */
export type StormCell = Readonly<{
  east: number;
  south: number;
  size: number;
  share: number;
  seed: number;
  hail: number;
}>;
/** A tower of cloud: its middle, its width, its top and base (heights stretched), and how much of its top spreads. */
export type StormCloud = Readonly<{
  east: number;
  south: number;
  wide: number;
  top: number;
  base: number;
  anvil: number;
}>;

/** The town's middle in km from the radar. */
export const stormTown = { east: 33, south: -24 } as const;
/** Km a second for every m/s of wind: a second stands for a minute and a half. */
export const stormPace = 0.09;
/** Share of what stands still that this radar takes out of an echo's height, so that hills shine less than the storm. */
export const stormStill = 0.75;
/** Hail on a house does harm from here on, in the unit of the sheet of rain (fields/rain-land.wgsl). */
export const hailHurts = 0.9;
/** Parts of a storm that rain, and the most clouds there can be: the storm's and those over the player's showers. */
export const stormCells = 4;
export const stormClouds = 12;

// All set by hand. The two nearer to the radar pass the town in the south and hide the two behind them, which go for it.
const parts = [
    { east: -31.3, south: -23.1, size: 8, share: 1, seed: 31, near: true },
    { east: -26.8, south: -19.6, size: 5, share: 0.58, seed: 41, near: true },
    { east: -25.3, south: -36.1, size: 9, share: 0.75, seed: 11, near: false },
    { east: -31.3, south: -39.1, size: 7, share: 0.5, seed: 23, near: false },
  ] as const,
  towers = [
    { east: -28.3, south: -32.1, wide: [9, 14], top: [27, 37], base: 10, anvil: [0.35, 1] },
    { east: -31.3, south: -22.1, wide: [6, 9], top: [20, 27], base: 10, anvil: [0, 0] },
    { east: -25.3, south: -40.1, wide: [6, 9], top: [20, 30], base: 10, anvil: [0, 0] },
  ] as const,
  /** Km over which a storm grows to its full size. */
  grows = 9,
  /** Hail against what the setting gives: so much that a wave of 5 cm shows it two colours up. */
  heavy = 3;
const mix = ([from, to]: readonly [number, number], share: number) => from + (to - from) * share;
const soft = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const moved = ({ east, south }: Storm, gone: number, place: Readonly<{ east: number; south: number }>) => ({
  east: place.east + east + windward[0] * gone,
  south: place.south + south + windward[1] * gone,
});

/** The storm after it has gone so many km with the wind: what rains in it and the clouds over that. */
export function stormAt(storm: Storm, gone: number) {
  const grown = soft(gone / grows);
  return {
    cells: parts.map(({ near, ...part }): StormCell => ({
      ...part,
      ...moved(storm, gone, part),
      size: part.size * mix([0.7, 1], grown),
      share: part.share * mix([0.5, 1], grown),
      // Nothing but the radar tells where in the storm the hail is.
      hail: storm.kind === (near ? 'passes' : 'hail') ? heavy : 0,
    })),
    clouds: towers.map((tower): StormCloud => ({
      ...moved(storm, gone, tower),
      wide: mix(tower.wide, grown),
      top: mix(tower.top, grown),
      base: tower.base,
      anvil: mix(tower.anvil, grown),
    })),
  };
}
/** The cloud over a shower that the player made. */
export const showerCloud = (east: number, south: number, size: number): StormCloud => ({
  east,
  south,
  wide: 1.15 * size,
  top: 14 + 1.5 * size,
  base: 10,
  anvil: 0,
});
/** Nothing of the storm can reach the town any more. */
export const stormPast = (storm: Storm, gone: number): boolean =>
  stormAt(storm, gone).cells.every(({ east, size }) => east - size > stormTown.east + 9);

/** The first storm has its hail behind rain, so that it shows what the radar misses. */
export const firstStorm: Storm = { kind: 'hail', east: 0, south: 0 };
/** Draws a storm out of a bag that holds one of each kind and is filled again once it is empty. */
export function drawStorm(
  bag: readonly StormKind[],
  random: () => number,
): Readonly<{ storm: Storm; bag: readonly StormKind[] }> {
  const full = bag.length ? bag : (['hail', 'rain', 'passes'] as const),
    at = Math.floor(random() * full.length);
  return {
    storm: { kind: full[at]!, east: 4 * random() - 2, south: 3 * random() - 1.5 },
    bag: full.filter((_, k) => k !== at),
  };
}

/** Seconds that the town needs to take cover, and how long it then stays there. */
export const coverTakes = 10;
export const coverHolds = 50;
/** How far the town has taken cover, 0 to 1, so many seconds after the warning. */
export const coverAt = (since: number): number =>
  Math.max(0, Math.min(1, since / coverTakes, 1 + (coverTakes + coverHolds - since) / 3));
/** The same in words. */
export const coverWord = (since: number): string =>
  since < coverTakes
    ? 'Shutters close in the town.'
    : since <= coverTakes + coverHolds
      ? 'The town is under cover.'
      : 'The town has opened again.';

/** The same while the hail falls, by the houses it has hit so far. */
export const hailWord = ({ hit, ready }: Pick<HailTally, 'hit' | 'ready'>): string =>
  hit === ready
    ? `Hail on shut houses, ${hit} so far: all whole.`
    : `Hail breaks windows in ${hit - ready} ${hit - ready === 1 ? 'house' : 'houses'} so far.`;

/** What the hail did: houses it hit, those that were shut as it began, and seconds of storm at the first hit. */
export type HailTally = Readonly<{ hit: number; ready: number; first?: number }>;
/** The one line that ends a storm. */
export function stormVerdict(
  { hit, ready, first }: HailTally,
  warned: number | undefined,
  { kind, hail }: Readonly<{ kind: StormKind; hail: boolean }>,
): string {
  if (!hit) {
    const what = hail && kind !== 'rain' ? 'The hail passed by' : 'It was only rain';
    return warned === undefined ? `${what}. Well read.` : `${what}: the warning was for nothing.`;
  }
  const houses = hit === 1 ? '1 house' : `${hit} houses`;
  if (warned === undefined) {
    return `Hail hit ${houses}. Nobody had warned them.`;
  }
  if (ready === hit) {
    return `Hail hit ${houses}. All were ready.`;
  }
  return `Hail hit ${houses}, ${ready || 'none'} ${ready > 1 ? 'were' : 'was'} ready. The warning came too ${
    warned + coverTakes > (first ?? 0) ? 'late' : 'early'
  }.`;
}

/** Lightning from the storm so many seconds after it set off: which bolt it is and how bright. Only drawn. */
export function boltAt(since: number): Readonly<{ seed: number; light: number }> {
  const every = 7,
    seed = Math.floor(since / every),
    // Later or earlier in its seven seconds, so that they do not come like a clock.
    age = since - every * seed - 1 - 4 * ((seed * 0.618) % 1);
  return { seed, light: seed && age > 0 && age < 1.2 ? Math.exp(-3.2 * age) : 0 };
}

/** What stands in the town, in the numbers that fields/storm-town.wgsl gives them. */
export const houseKinds = ['cottage', 'gable', 'flats', 'church', 'barn', 'glasshouse', 'tree'] as const;
/** Km that a house's own unit of width and height is in the picture. */
export const houseUnit = 0.6;
/** Km north and east of the town's middle, width and height in its own unit; then its walls and its roof. */
type House = readonly [
  kind: (typeof houseKinds)[number],
  north: number,
  east: number,
  wide: number,
  tall: number,
  walls: number,
  roof: number,
];
/** Streets of houses: flats round the church in the middle, then gables and cottages, halls and a glasshouse at the edge. */
const houses: readonly House[] = Array.from({ length: 8 }, (_, row) =>
  Array.from({ length: 11 }, (_, k): House => {
    const at = 11 * row + k,
      chance = (n: number) => (0.5 + 0.618034 * (at + 1) * (2 * n + 1)) % 1,
      north = 2 * (k - 5) + (row % 2 ? 0.5 : -0.5) + 0.3 * (chance(1) - 0.5),
      east = 2.15 * (row - 3.5) + 0.3 * (chance(2) - 0.5),
      out = Math.hypot(north / 11.5, east / 9),
      place = [north, east] as const,
      look = [Math.floor(5 * chance(3)), Math.floor(4 * chance(4))] as const;
    if (row === 4 && k === 5) {
      return ['church', ...place, 1.7, 2.3, 1, 2];
    }
    if (row === 7 && k === 3) {
      return ['glasshouse', ...place, 3, 0.8, 0, 0];
    }
    if (chance(5) < 0.17) {
      return ['tree', ...place, 1.4, 1.8, 0, 0];
    }
    if (out < 0.5 && chance(6) < 0.6) {
      return ['flats', ...place, 2.2 + 0.6 * chance(7), 2.4 + 1.2 * chance(8), ...look];
    }
    if (out > 0.75 && chance(6) < 0.25) {
      return ['barn', ...place, 2.9, 1.4, ...look];
    }
    return chance(9) < 0.45
      ? ['gable', ...place, 2 + 0.3 * chance(7), 1.5 + 0.3 * chance(8), ...look]
      : ['cottage', ...place, 2.2 + 0.5 * chance(7), 1.2 + 0.3 * chance(8), ...look];
  }),
)
  .flat()
  .filter(([, north, east]) => Math.hypot(north / 11.5, east / 9) < 0.95);
/** Four numbers of place and four of look for each, the front ones first (fields/storm-house.wgsl). */
export const townHouses: Float32Array<ArrayBuffer> = Float32Array.from(
  houses
    .toSorted(([, , a], [, , b]) => b - a)
    .flatMap(([kind, north, east, wide, tall, walls, roof], k) =>
      [
        [north, east, wide, tall],
        [houseKinds.indexOf(kind), (0.5 + 0.618 * k) % 1, walls, roof],
      ].flat(),
    ),
);
export const townSize = houses.length;

/** Which part of the storm the hand takes hold of: the ground under its tallest cloud. */
export const stormFoot = (storm: Storm, gone: number): ViewPoint => {
  const { east, south } = moved(storm, gone, towers[0]);
  return { x: east, y: south };
};
