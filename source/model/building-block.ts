import {
  buildingJoints,
  buildingPieces,
  buildingStoreys,
  flats,
  type BuildingJoint,
  type BuildingPiece,
  type HousePlan,
} from './building';
import { streetThings, type StreetThing } from './building-street';

/** A small invented block whose houses fall against each other, and the single house. */
export const blockKinds = {
  /** Slender, on a close row of columns and two single ones across from it: without those two it leans and tips over. */
  tower: {
    long: 5,
    deep: 5,
    storeys: 10,
    column: (x, y) => x === 0 || (x === 4 && y % 4 === 0),
    pane: (storey, k, along) => (storey ? k > 0 && along % 2 === 1 : along % 4 !== 0),
    walls: [],
  },
  flats: flats(4),
  single: flats(buildingStoreys),
  /** Walls bear it, so that a hole in one brings down what stands on it. */
  brick: {
    long: 9,
    deep: 9,
    storeys: 3,
    column: () => false,
    pane: (_, k, along) => k > 0 && along % 3 === 1,
    walls: [
      ...[1, 3, 4, 5, 7].map((x) => [x, 4, 'x'] as const),
      ...[1, 3, 5, 7].map((y) => [4, y, 'y'] as const),
    ],
  },
} as const satisfies Readonly<Record<string, HousePlan>>;
export type BlockKind = keyof typeof blockKinds;
/** The outsides a house can have, only drawn. */
export const houseFaces = ['tower', 'flats', 'brick', 'plaster'] as const;
export type BlockHouse = Readonly<{
  kind: BlockKind;
  face: (typeof houseFaces)[number];
  at: readonly [number, number];
}>;

/** The lane in the middle leaves the tower's near columns open to a throw from where the scene would open. */
export const blockHouses: readonly BlockHouse[] = [
  { kind: 'tower', face: 'tower', at: [-12, -6.5] },
  { kind: 'flats', face: 'flats', at: [5, -6.5] },
  { kind: 'brick', face: 'brick', at: [-14, 8.5] },
  { kind: 'brick', face: 'plaster', at: [4, 8.5] },
];

/** All houses as one: concrete and brick first, then every pane, as the solver and the picture take them. */
export function blockPieces(houses: readonly BlockHouse[] = blockHouses) {
  const made = new Map<
      BlockKind,
      Readonly<{ pieces: readonly BuildingPiece[]; joints: readonly BuildingJoint[] }>
    >(),
    all = houses.flatMap(({ kind, at: [x, y] }, house) => {
      let one = made.get(kind);
      if (!one) {
        const pieces = buildingPieces(blockKinds[kind]);
        made.set(kind, (one = { pieces, joints: buildingJoints(pieces) }));
      }
      return one.pieces.map((piece, own) => ({
        house,
        own,
        piece: { ...piece, at: [piece.at[0] + x, piece.at[1] + y, piece.at[2]] as const },
      }));
    }),
    order = [...all.filter(({ piece }) => piece.kind !== 2), ...all.filter(({ piece }) => piece.kind === 2)],
    places = houses.map((): number[] => []);
  order.forEach(({ house, own }, i) => (places[house][own] = i));
  return {
    pieces: order.map(({ piece }) => piece),
    /** Which house each piece belongs to. */
    house: order.map(({ house }) => house),
    joints: houses.flatMap(({ kind }, house) =>
      made
        .get(kind)!
        .joints.map(({ a, b, numbers }) => ({ a: places[house][a], b: places[house][b], numbers })),
    ),
  };
}

/** The street without what stands less than 4 m from a house. */
const blockThings = (houses: readonly BlockHouse[]): readonly StreetThing[] =>
  streetThings().filter(({ at: [x, y] }) =>
    houses.every(({ kind, at }) => {
      const { long, deep } = blockKinds[kind];
      return Math.abs(x - at[0]) > long / 2 + 4 || Math.abs(y - at[1]) > deep / 2 + 4;
    }),
  );

type Vector = readonly [number, number, number];
/** What a scene can stand on its plot, by the row's `place`. */
export type BuildingPlace = Readonly<{
  houses: readonly BlockHouse[];
  things: readonly StreetThing[];
  /** From the middle, metres: a piece within it has none of the street's fixed boxes in reach. */
  plot: readonly [number, number];
  /** Metres from the middle that the houses reach, across the way to the eye and towards it: what hides them is not drawn. */
  reach: Readonly<{ aside: number; before: number }>;
  /** What the button aims at with a charge and with a ball, and the way from there to where it is looked at from. */
  charge: Vector;
  ball: Vector;
  from: Vector;
  /** The ground is counted by quarters for what is heard: the middle of each in metres, and how many times as wide as it is it is heard. */
  quarters: readonly (readonly [number, number])[];
  wide: number;
}>;
const quarters = (x: number, y: number) =>
    [
      [-x, -y],
      [x, -y],
      [-x, y],
      [x, y],
    ] as const,
  single: readonly BlockHouse[] = [{ kind: 'single', face: 'flats', at: [0, 0] }];
export const buildingPlaces: readonly [block: BuildingPlace, single: BuildingPlace] = [
  {
    houses: blockHouses,
    things: blockThings(blockHouses),
    plot: [19, 14.5],
    reach: { aside: 19, before: 11 },
    // The tower's near columns, as the scene opens: it goes down towards the flats.
    charge: [-10, -4.2, 1.3],
    ball: [-10, -4.2, 1.3],
    from: [0.45, 0.74, 0.5],
    quarters: quarters(9, 7.5),
    wide: 1,
  },
  {
    houses: single,
    things: streetThings(),
    plot: [12, 12],
    reach: { aside: 10, before: 9 },
    charge: [-1, 0, 1],
    // The columns at one end, a storey up: all of the house comes down.
    ball: [6, 0, 4.3],
    // Level from the street, so a charge bursts in the shop.
    from: [0, 1, 0],
    // Half as wide again as it looks beside the falling city: else its sides sound alike.
    quarters: quarters(3.25, 2.25),
    wide: 3,
  },
];
