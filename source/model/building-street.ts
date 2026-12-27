/** What stands round the house, and the balls thrown at it (runtime/field-building.ts). */
export const streetKinds = ['house', 'roof', 'post', 'lamp', 'crown', 'car', 'cabin', 'ball'] as const;
type StreetKind = (typeof streetKinds)[number];
/** The street before the house runs along x and the one beside it along y: from the kerb to the kerb, in metres. */
export const streets = Object.freeze({ front: [14.2, 20.2], side: [14, 21] } as const);
export type StreetThing = Readonly<{
  kind: StreetKind;
  /** Its middle and half its size in metres. */
  at: readonly [number, number, number];
  half: readonly [number, number, number];
  /** Its own chance, from 0 to 1. */
  seed: number;
}>;

/** Neighbours, trees, lamps and parked cars. */
export function streetThings(): readonly StreetThing[] {
  let state = 11;
  const chance = () => (state = (state * 16807) % 2147483647) / 2147483647,
    things: StreetThing[] = [],
    add = (kind: StreetKind, at: StreetThing['at'], half: StreetThing['half'], seed = chance()) =>
      things.push({ kind, at, half, seed }),
    house = (x: number, y: number, wide: number, deep: number, storeys: number) => {
      const high = 1.5 * storeys + 0.2,
        seed = chance();
      add('house', [x, y, high], [wide / 2, deep / 2, high], seed);
      add('roof', [x, y, 2 * high + 0.15], [wide / 2 + 0.25, deep / 2 + 0.25, 0.15], seed);
      add('roof', [x + 0.2 * wide, y - 0.1 * deep, 2 * high + 0.9], [0.9, 1.2, 0.7], seed);
    },
    tree = (x: number, y: number, high: number) => {
      add('post', [x, y, 0.3 * high], [0.13, 0.13, 0.3 * high], 0);
      add('crown', [x, y, 0.68 * high], [0.3 * high, 0.3 * high, 0.33 * high]);
      add('crown', [x + 0.16 * high, y - 0.1 * high, 0.55 * high], [0.2 * high, 0.2 * high, 0.2 * high]);
    },
    lamp = (x: number, y: number, way: number) => {
      add('post', [x, y, 2.6], [0.06, 0.06, 2.6], 1);
      add('post', [x, y + 0.5 * way, 5.2], [0.05, 0.55, 0.05], 1);
      add('lamp', [x, y + way, 5.12], [0.14, 0.3, 0.06]);
    },
    car = (x: number, y: number, along: boolean) => {
      const seed = chance(),
        turned = (long: number, across: number, high: number) =>
          along ? ([long, across, high] as const) : ([across, long, high] as const);
      add('car', [x, y, 0.62], turned(2.15, 0.87, 0.36), seed);
      add('cabin', [along ? x - 0.2 : x, along ? y : y - 0.2, 1.2], turned(1.15, 0.76, 0.27), seed);
    };
  // Across the yard behind, across both streets, and beyond the garden.
  for (const [x, wide, storeys] of [
    [-31, 13, 3],
    [-17, 14, 4],
    [-2, 15, 3],
    [11, 10, 4],
    [32, 15, 4],
    [48, 15, 3],
  ]) {
    house(x, -33, wide, 11, storeys);
    house(x + 3, 37, wide - 1, 11, 2);
  }
  for (const [y, deep, storeys] of [
    [-14, 14, 4],
    [1, 14, 3],
    [15, 12, 3],
  ]) {
    house(35, y, 11, deep - 0.5, storeys - 1);
    house(-36, y - 1, 11, deep - 1, storeys - 1);
  }
  for (const [x, y, high] of [
    [-19, -17, 7.5],
    [-11, -20, 6.5],
    [-1.5, -18.5, 8],
    [8, -20.5, 6.8],
    [-22, -5, 7],
    [-20.5, 5, 8],
    [-25, 9.5, 6.2],
    [-16, 22.2, 5.8],
    [3, 22.2, 6.2],
    [23, 9, 5.6],
    [23, -7, 6],
    [23, -20, 5.4],
  ]) {
    tree(x, y, high);
  }
  for (const x of [-24, -7, 10]) {
    lamp(x, 20.4, -1.4);
  }
  lamp(22, 20.4, -1.4);
  lamp(22, -13, -1.4);
  for (const x of [-20, -13.5, -2.5, 5]) {
    car(x, 18, true);
  }
  car(19.9, -2, false);
  car(19.9, -14, false);
  return things;
}

/** The town behind the neighbours: only seen, nothing gets there. */
export function townBeyond(): readonly StreetThing[] {
  let state = 5;
  const chance = () => (state = (state * 16807) % 2147483647) / 2147483647,
    places = [-84, -68, -52, -36, -20, -4, 12, 28, 44, 60, 76].flatMap((along) => [
      [along, -56],
      [along, -76],
      [along, 61],
      ...(Math.abs(along) < 45
        ? [
            [-59, along],
            [-79, along],
            [58, along],
            [78, along],
          ]
        : []),
    ]);
  return places.flatMap(([x, y]): StreetThing[] => {
    const high = 1.5 * (2 + Math.floor(3 * chance())) + 0.2,
      [wide, deep] = [6.2 + 1.4 * chance(), 5.8 + 1.4 * chance()],
      seed = chance();
    return [
      { kind: 'house', at: [x, y, high], half: [wide, deep, high], seed },
      { kind: 'roof', at: [x, y, 2 * high + 0.15], half: [wide + 0.25, deep + 0.25, 0.15], seed },
    ];
  });
}

/** How many balls there can be; the next one takes the place of the first. */
export const buildingBalls = 6;
/** A box in the way of what falls: `parked` moves when it is hit, and holds on to the box before it if `joined`. */
export type StreetBody = Readonly<{
  thing: StreetThing;
  at: StreetThing['at'];
  half: StreetThing['half'];
  parked: boolean;
  joined: boolean;
}>;
/** The boxes of the street that things can hit, parked cars first. Leaves and lamp heads give way. */
export function streetBodies(things: readonly StreetThing[]): readonly StreetBody[] {
  const bodies = things.flatMap((thing): StreetBody[] => {
    const { kind, at, half } = thing,
      parked = kind === 'car' || kind === 'cabin';
    if (kind === 'crown' || kind === 'lamp') {
      return [];
    }
    // A car is seen to float on its wheels, but bears on the ground.
    const high = (at[2] + half[2]) / 2;
    return [
      {
        thing,
        at: kind === 'car' ? [at[0], at[1], high] : at,
        half: kind === 'car' ? [half[0], half[1], high] : half,
        parked,
        joined: kind === 'cabin',
      },
    ];
  });
  return [...bodies.filter(({ parked }) => parked), ...bodies.filter(({ parked }) => !parked)];
}
