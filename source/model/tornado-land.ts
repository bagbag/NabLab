import { tornadoShader } from './tornado';

type Zone = Readonly<{ left: number; right: number; front: number; back: number }>;
/** The barn, in heights of the box (1 km): its middle, its turn, half its length and width, its walls and the ridge over them. */
const barn = {
    x: 0.125,
    y: -0.68,
    turn: -0.35,
    long: 0.0125,
    wide: 0.0062,
    wall: 0.005,
    ridge: 0.0042,
  } as const,
  /** A straight road, away from the eye. */
  road = 0.024,
  /** Two bins for grain and a silo: along the barn and across it from its middle, width and height. */
  bins = [
    [0.02, 0.004, 0.0072, 0.0088],
    [0.0285, 0.003, 0.0072, 0.0088],
    [0.0165, 0.0125, 0.005, 0.0175],
  ] as const,
  /** A side road over the river, from the wood through the hamlet: where it runs, and how far. */
  lane = { y: -0.4, left: -0.76, right: 0.36 } as const,
  /** What stands and grows in a rectangle: a wood, an orchard, and the mown grass of the hamlet. */
  wood = { left: -0.74, right: -0.25, front: -0.385, back: -0.13 } as const,
  orchard = { left: 0.2, right: 0.34, front: -0.56, back: -0.415 } as const,
  hamlet = { left: -0.148, right: 0.009, front: -0.444, back: -0.352 } as const,
  zone = ({ left, right, front, back }: Zone) => vector(left, right, front, back),
  /** An invented river: where its middle goes on the way to the back, and half its width, some 32 m across. */
  river = { x: -0.19, bends: [0.07, 5.2, 2.07], ripples: [0.015, 13, 0], half: 0.016, ends: 1.2 } as const,
  vector = (...values: number[]) => `vec${values.length}f(${values.join(', ')})`;
/** Where the river's middle is, so far to the back. */
const riverAt = (y: number) => {
  const swing = ([far, often, from]: readonly [number, number, number]) => far * Math.sin(often * y + from);
  return river.x + swing(river.bends) + swing(river.ripples);
};
/** How far a place is from the river's edge; below 0 it is in the water. The shaders have the same rule in `river`. */
export const fromRiver = (x: number, y: number) =>
  y > river.ends ? 1 : Math.abs(x - riverAt(y)) - river.half;
/**
 * What the wind takes, by its number in the shaders: sheets of the roof, rails and posts of the fence, bales, straw, boards of
 * the barn's walls, twigs of the trees, clods of earth, panels of the other roofs, a turbine's blade and spray fly; vehicles
 * roll; a frame of the power line, a water tower, a steeple, a span of the irrigation machine and a turbine fall over; walls of
 * wood (`wall`) and brick (`masonry`) fold at their foot. What is `fixed` stays: floors and the bridge.
 */
export const pieceKinds = {
  sheet: 0,
  rail: 1,
  bale: 2,
  straw: 3,
  board: 4,
  twig: 5,
  post: 6,
  frame: 7,
  clod: 8,
  panel: 9,
  wall: 10,
  tractor: 11,
  trailer: 12,
  tank: 13,
  mill: 14,
  blade: 15,
  spray: 16,
  masonry: 17,
  steeple: 18,
  span: 19,
  car: 20,
  lorry: 21,
  fixed: 22,
} as const;
/** How a part hangs on its piece: fast to it, or on a turbine's top, which turns with the wind, or on its rotor. */
export const partJoints = { fast: 0, top: 1, rotor: 2 } as const;
/** Its surface; those up to `tin` are round. */
export const partLooks = {
  mast: 0,
  tin: 1,
  blade: 2,
  boards: 3,
  shingles: 4,
  ribs: 5,
  steel: 6,
  paint: 7,
  tyre: 8,
  wood: 9,
  wheel: 10,
  glass: 11,
  brick: 12,
  tiles: 13,
  lacquer: 14,
  canvas: 15,
  concrete: 16,
} as const;
/**
 * For the kinds from `clod` on: the wind that tears one off or breaks it, and the speed at which it falls, 50 m/s being 0.62.
 * Roofs, walls and the steeple hold up to about the winds that `damageSigns` (model/tornado-damage.ts) names for them; the rest
 * is set. Vehicles have only the second: they go once the wind pushes harder than the ground holds.
 */
const strengths: readonly (readonly [holds: number, sinks: number])[] = [
  [0.44, 0.15],
  [0.54, 0.24],
  [0.8, 0.42],
  [0, 1.4],
  [0, 1],
  [0.72, 1],
  [0.84, 1],
  [0.7, 0.46],
  [0.42, 0.04],
  [0.94, 1],
  [0.7, 1],
  [0.48, 1],
  [0, 1.1],
  [0, 0.95],
  [99, 1],
];
const list = (values: readonly number[]) => `array(${values.map((value) => value.toFixed(3)).join(', ')})`,
  named = {
    ...Object.fromEntries(
      Object.entries(pieceKinds)
        .filter(([, kind]) => kind >= pieceKinds.clod)
        .map(([name, kind]) => [name.toUpperCase(), kind]),
    ),
    HELD: list(strengths.map(([holds]) => holds)),
    SUNK: list(strengths.map(([, sinks]) => sinks)),
    // The wind that fells a tree, for the weakest and the strongest: 42 to 61 m/s, about from the least that uproots a hardwood on
    // the scale of `damageSigns` to the most that snaps one.
    TREE_HOLDS: vector(0.52, 0.76),
    // How hard the ground holds what slides on it, as a share of its weight.
    RUBS: '0.35',
    // Set: a turbine works from 3 m/s on, turns fully at 12 m/s, 12 times a minute, and brakes at 25 m/s; last, how fast it
    // turns to the wind.
    MILL_STARTS: '0.04',
    MILL_FULL: '0.15',
    MILL_BRAKES: '0.31',
    MILL_TURNS: '15.7',
    MILL_YAWS: '0.11',
    ON_TOP: `${partJoints.top}.0`,
    ON_ROTOR: `${partJoints.rotor}.0`,
    // By `partLooks`.
    ROUND: `${partLooks.tin}.5`,
    BOARDED: `${partLooks.boards}.0`,
    SHINGLED: `${partLooks.shingles}.0`,
    RIBBED: `${partLooks.ribs}.0`,
    WHEEL: `${partLooks.wheel}.0`,
    GLASS: `${partLooks.glass}.0`,
    BRICKED: `${partLooks.brick}.0`,
    CLAYED: `${partLooks.tiles}.0`,
    LACQUERED: `${partLooks.lacquer}.0`,
    CANVAS: `${partLooks.canvas}.0`,
    PAINTS: `array(${[
      [0.52, 0.53, 0.53],
      [0.42, 0.45, 0.46],
      [0.72, 0.73, 0.73],
      [0.52, 0.5, 0.46],
      [0.095, 0.088, 0.085],
      [0.36, 0.39, 0.4],
      [0.13, 0.135, 0.14],
      [0.045, 0.135, 0.05],
      [0.022, 0.022, 0.022],
      [0.17, 0.115, 0.07],
      [0.03, 0.03, 0.03],
      [0.05, 0.06, 0.065],
      [0.26, 0.1, 0.065],
      [0.3, 0.12, 0.07],
      [0.3, 0.3, 0.3],
      [0.42, 0.42, 0.4],
      [0.3, 0.29, 0.27],
    ]
      .map((color) => vector(...color))
      .join(', ')})`,
  },
  kindRules = `
fn held(kind: i32) -> f32 {
  if (kind < CLOD) { return HOLDS[kind]; }
  return HELD[kind - CLOD];
}
fn sinks(kind: i32) -> f32 {
  if (kind < CLOD) { return SINKS[kind]; }
  return SUNK[kind - CLOD];
}
/** Vehicles, which slide and roll. */
fn rolls(kind: i32) -> bool { return kind == TRACTOR || kind == TRAILER || kind == CAR || kind == LORRY; }
/** What breaks at its foot and falls over whole. */
fn falls_over(kind: i32) -> bool { return kind == TANK || kind == STEEPLE || kind == SPAN; }
/** Whether a tree breaks above the ground, and does not go over with its roots. */
fn snaps(seed: f32) -> bool { return fract(13.7 * seed) < 0.45; }
/** How far into a rectangle a place is; below 0 it is outside. */
fn inside_of(p: vec2f, zone: vec4f) -> f32 { return min(min(p.x - zone.x, zone.y - p.x), min(p.y - zone.z, zone.w - p.y)); }
/** How fast a turbine's rotor turns in a wind it can work in. */
fn rotor_pace(speed: f32) -> f32 { return MILL_TURNS * clamp((speed - MILL_STARTS) / (MILL_FULL - MILL_STARTS), 0.0, 1.0); }
/** How far a place is from the river's edge; below 0 it is in the water. */
fn river(p: vec2f) -> f32 {
  let middle = ${river.x} + ${river.bends[0]} * sin(${river.bends[1]} * p.y + ${river.bends[2]}) + ${river.ripples[0]} * sin(${river.ripples[1]}.0 * p.y);
  return select(abs(p.x - middle) - ${river.half}, 1.0, p.y > ${river.ends});
}
`;
export const landShader = (wgsl: string) =>
  tornadoShader(
    [
      `const ROAD = ${road};`,
      `const LANE = ${vector(lane.y, lane.left, lane.right)};`,
      `const WOOD = ${zone(wood)};`,
      `const ORCHARD = ${zone(orchard)};`,
      `const HAMLET = ${zone(hamlet)};`,
      `const BARN = ${vector(barn.long, barn.wide, barn.wall, barn.ridge)};`,
      `const BARN_AT = ${vector(barn.x, barn.y, barn.turn)};`,
      `const BINS = array(${bins.map(([along, across, wide, high]) => vector(along, across, wide / 2, high)).join(', ')});`,
      ...Object.entries(named).map(([name, value]) => `const ${name} = ${value};`),
      kindRules,
      wgsl,
    ].join('\n'),
  );

/** What stands: `Thing` of fields/field-tornado.wgsl. */
export const thingKinds = {
  tree: 0,
  frame: 1,
  shadow: 2,
  silo: 3,
  wire: 4,
  leaves: 5,
  trunk: 6,
  shade: 7,
  scud: 8,
} as const;
/**
 * Place, kind, width and height, turn, seed. A frame of the power line has the number of its piece for its turn. A piece of
 * wire has those of the two frames it hangs between for its turn and seed, how far along between them it begins for its
 * height, the length of a piece as a share of the way for its width, and how far aside it hangs for its height.
 */
type Thing = readonly [
  x: number,
  y: number,
  z: number,
  kind: number,
  wide: number,
  high: number,
  turn: number,
  seed: number,
];
export const thingFloats = 8;
/** `Part` of fields/tornado-parts.wgsl. */
type Part = readonly [
  along: number,
  up: number,
  across: number,
  look: number,
  wide: number,
  high: number,
  deep: number,
  taper: number,
  piece: number,
  joint: number,
  tilt: number,
  seed: number,
];
export const partFloats = 12;
/** A building: its pieces from the first up to, not with, the last, where it stands, how wide and how high it is. */
export type Building = Readonly<{
  kind: 'barn' | 'house' | 'shed' | 'church' | 'tower';
  from: number;
  to: number;
  x: number;
  y: number;
  wide: number;
  high: number;
}>;
export type TornadoLand = Readonly<{
  pieces: readonly Thing[];
  things: readonly Thing[];
  parts: readonly Part[];
  buildings: readonly Building[];
  /** Trees that the wind can throw over, without the bushes of the hedgerows. */
  trees: readonly (readonly [x: number, y: number, seed: number])[];
}>;

/** An invented country, always the same, with ever more for the storm to break toward the eye. */
export function layLand(): TornadoLand {
  let state = 7;
  const chance = () => (state = (state * 48271) % 2147483647) / 2147483647,
    pieces: Thing[] = [],
    things: Thing[] = [],
    parts: Part[] = [],
    buildings: Building[] = [],
    trees: (readonly [number, number, number])[] = [],
    { x, y, turn, long, wide, wall, ridge } = barn,
    /** Along the barn and across it. */
    at = (along: number, across: number): readonly [number, number] => [
      x + along * Math.cos(turn) - across * Math.sin(turn),
      y + along * Math.sin(turn) + across * Math.cos(turn),
    ],
    tree = (list: Thing[], left: number, far: number, high: number) => {
      const seed = chance(),
        broad = high * (0.95 + 0.3 * chance());
      if (fromRiver(left, far) < 0.006) {
        return;
      }
      trees.push([left, far, seed]);
      list.push([left, far, 0, thingKinds.tree, broad, high, 0, seed]);
      list.push([left, far, 0, thingKinds.shadow, 0.9 * high, high, 0, seed]);
    },
    /** Bushes along a field's edge, too low for their shadows to be seen. */
    hedge = (from: readonly [number, number], to: readonly [number, number]) => {
      const count = Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.006);
      for (let i = 0; i < count; i++) {
        const share = (i + 0.7 * chance()) / count,
          left = from[0] + (to[0] - from[0]) * share,
          far = from[1] + (to[1] - from[1]) * share,
          high = 0.0028 + 0.0024 * chance() ** 2;
        if (chance() < 0.94 && fromRiver(left, far) > 0.006) {
          things.push([left, far, 0, thingKinds.tree, 0.0075, high, 0, chance()]);
        }
      }
    },
    /** A belt of trees from one place to another. */
    belt = (list: Thing[], from: readonly [number, number], to: readonly [number, number], count: number) => {
      for (let i = 0; i < count; i++) {
        const share = (i + 0.7 * chance()) / count;
        if (chance() < 0.93) {
          tree(
            list,
            from[0] + (to[0] - from[0]) * share,
            from[1] + (to[1] - from[1]) * share,
            0.0075 + 0.0055 * chance(),
          );
        }
      }
    };
  const over = 1.03,
    down = 1.06;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      for (let k = 0; k < 3; k++) {
        const share = ((k + 0.5) / 3) * down;
        pieces.push([
          ...at((((i + 0.5) / 9) * 2 - 1) * long * over, side * wide * share),
          wall + ridge * (1 - share) + 0.0001,
          pieceKinds.sheet,
          (2 * long * over) / 9,
          (Math.hypot(wide, ridge) * down) / 3,
          turn,
          // The sign says on which of the two slopes it lies.
          side * (0.1 + 0.9 * chance()),
        ]);
      }
    }
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 14; i++) {
      pieces.push([
        ...at((((i + 0.5) / 14) * 2 - 1) * long, side * wide),
        wall / 2,
        pieceKinds.board,
        (2 * long) / 14,
        wall,
        turn,
        // Over a half on the far side; the next digit says whether it has a window.
        (side < 0 ? 0.01 : 0.61) + 0.03 * chance() + (i % 2 ? 0 : 0.05),
      ]);
    }
  }
  buildings.push({ kind: 'barn', from: 0, to: pieces.length, x, y, wide: 0.02, high: wall + ridge });
  const posts: Thing[] = [],
    post = 0.004,
    fence = road - 0.0085;
  for (let k = 0; k < 160; k++) {
    const far = -1.12 + k * post;
    posts.push([fence, far, 0, pieceKinds.post, 0.0012 + 0.0002 * chance(), 0.00014, 0, chance()]);
    for (const high of [0.0005, 0.001]) {
      pieces.push([fence, far + post / 2, high, pieceKinds.rail, post, 0.00012, Math.PI / 2, chance()]);
    }
  }
  for (let k = 0; k < 26; k++) {
    pieces.push([
      -0.17 + 0.15 * chance(),
      -0.86 + 0.26 * chance(),
      0.0008,
      pieceKinds.bale,
      0.0016,
      0.0016,
      0,
      chance(),
    ]);
  }
  for (let k = 0; k < 500; k++) {
    const r = 0.6 * Math.sqrt(chance()),
      angle = 2 * Math.PI * chance();
    pieces.push([
      r * Math.cos(angle),
      -0.1 + r * Math.sin(angle),
      0.001,
      pieceKinds.straw,
      0.0008 + 0.0014 * chance(),
      0.00016,
      0,
      chance(),
    ]);
  }
  // The power line: frames of two poles, 24 m high and 170 m apart, with three wires that sag between them.
  const line = road + 0.0135,
    span = 0.17,
    lengths = 8,
    frames = 24;
  pieces.push(...posts);
  for (let k = 0; k < frames; k++) {
    const far = -1.1 + k * span,
      own = pieces.length;
    pieces.push([line, far, 0, pieceKinds.frame, 0.0104, 0.024, 0, chance()]);
    things.push([line, far, 0, thingKinds.frame, 0.0104, 0.024, own, 0]);
    if (k < frames - 1) {
      for (const aside of [-0.0046, 0, 0.0046]) {
        for (let i = 0; i < lengths; i++) {
          things.push([
            line,
            far + ((i + 0.5) / lengths) * span,
            i / lengths,
            thingKinds.wire,
            1 / lengths,
            aside,
            own,
            own + 1,
          ]);
        }
      }
    }
  }
  // Shelter belts at the edges of the fields, and the farm's own.
  belt(things, [0.66, 0.03], [1.5, 0.03], 60);
  belt(things, [-1.6, 0.43], [-0.5, 0.43], 70);
  belt(things, [0.05, 0.83], [1.4, 0.83], 70);
  belt(things, [-2.2, 1.23], [-0.05, 1.23], 100);
  hedge([0.3, -0.37], [0.64, -0.37]);
  hedge([-0.74, 0.03], [-0.17, 0.03]);
  hedge([0.07, 0.03], [0.6, 0.03]);
  hedge([-0.76, -0.37], [-0.76, 0.03]);
  hedge([0.644, -0.77], [0.644, 0.03]);
  hedge([0.36, -0.77], [0.64, -0.77]);
  hedge([-0.6, -0.77], [-0.28, -0.77]);
  /** Trees on a mesh, each a little beside its place. */
  const plant = (
      { left, right, front, back }: Zone,
      [across, along]: readonly [number, number],
      stray: number,
      high: () => number,
    ) => {
      const list: Thing[] = [];
      for (let i = 0; i < Math.floor((right - left) / across); i++) {
        for (let k = 0; k < Math.floor((back - front) / along); k++) {
          tree(
            list,
            left + (i + 0.5) * across + stray * (chance() - 0.5),
            front + (k + 0.5) * along + stray * (chance() - 0.5),
            high(),
          );
        }
      }
      return list;
    },
    planted = [
      ...plant(wood, [0.0125, 0.0125], 0.012, () => 0.012 + 0.006 * chance()),
      // Fruit trees in rows, 14 m apart for the machines between them.
      ...plant(orchard, [0.014, 0.0062], 0.0008, () => 0.0042 + 0.0008 * chance()),
    ];
  const near: Thing[] = [];
  belt(near, [0.1, -0.635], [0.2, -0.6], 9);
  belt(near, [0.215, -0.72], [0.21, -0.63], 7);
  // In the gardens of the hamlet.
  for (const [left, far] of [
    [-0.142, -0.369],
    [-0.113, -0.365],
    [-0.083, -0.386],
    [-0.024, -0.362],
    [0.006, -0.391],
    [-0.119, -0.437],
    [-0.08, -0.432],
    [-0.039, -0.418],
    [-0.043, -0.44],
    [0.001, -0.43],
  ] as const) {
    tree(things, left, far, 0.007 + 0.005 * chance());
  }
  for (let k = 0; k < 26; k++) {
    tree(things, -1.6 + 3.4 * chance(), -0.2 + 1.9 * chance(), 0.007 + 0.006 * chance());
  }
  for (const [along, across, wide, high] of bins) {
    things.push([...at(along, across), 0, thingKinds.silo, wide, high, 0, chance()]);
  }
  // Twigs with their leaves, in the trees the storm can reach.
  for (const one of [...things, ...near, ...planted]) {
    const [left, far, , kind, , high] = one;
    if (kind === thingKinds.tree && high > 0.0055 && Math.hypot(left, far) < 1) {
      // Of so many trees as in the wood, one each is enough.
      for (let k = far < wood.back && left < wood.right ? 4 : 0; k < 5; k++) {
        pieces.push([
          left + high * 0.4 * (chance() - 0.5),
          far,
          high * (0.4 + 0.5 * chance()),
          pieceKinds.twig,
          0.0008 + 0.001 * chance(),
          0.00025,
          0,
          chance(),
        ]);
      }
    }
  }
  things.push(...planted);
  // The trees by the farm, and one nearer, are seen from near by: a trunk with a crown of leaves about it.
  tree(near, 0.1235, -0.753, 0.012);
  for (const card of near) {
    const [left, far, , kind, wide, high, , seed] = card;
    if (kind !== thingKinds.tree) {
      things.push(card);
      continue;
    }
    things.push([left, far, 0, thingKinds.trunk, wide, high, 0, seed]);
    const count = 44;
    for (let k = 0; k < count; k++) {
      // Spread evenly over a ball that is somewhat flat below.
      const up = 1 - (2 * (k + 0.5)) / count,
        out = Math.sqrt(1 - up * up) * (0.75 + 0.3 * chance());
      things.push([
        left,
        far,
        high * (0.62 + 0.33 * up * (up < 0 ? 0.8 : 1)),
        thingKinds.leaves,
        high * (0.26 + 0.12 * chance()),
        0.4 * wide * out,
        2.4 * k + chance(),
        seed,
      ]);
    }
  }
  // Rags of low cloud: how high each is, how wide and high, on which side it comes in and when.
  for (let k = 0; k < 18; k++) {
    things.push([
      0,
      0,
      0.25 + 0.07 * chance(),
      thingKinds.scud,
      0.1 + 0.12 * chance(),
      0.03 + 0.03 * chance(),
      chance(),
      (k + chance()) / 18,
    ]);
  }
  /** Small things that wait unseen until the wind lifts them. */
  const loose = (kind: number, count: number, at: () => readonly [number, number], size: () => number) => {
    for (let k = 0; k < count; k++) {
      const wide = size();
      pieces.push([...at(), 0.0004, kind, wide, 0.8 * wide, 0, chance()]);
    }
  };
  loose(
    pieceKinds.clod,
    420,
    () => {
      const r = 0.6 * Math.sqrt(chance()),
        angle = 2 * Math.PI * chance();
      return [r * Math.cos(angle), -0.1 + r * Math.sin(angle)];
    },
    () => 0.0006 + 0.0012 * chance() ** 3,
  );
  loose(
    pieceKinds.spray,
    420,
    () => {
      for (;;) {
        const [left, far] = [river.x + 0.22 * (chance() - 0.5), -0.75 + 1.4 * chance()];
        if (fromRiver(left, far) < 0) {
          return [left, far];
        }
      }
    },
    () => 0.0006 + 0.001 * chance() ** 2,
  );

  const { fast, top, rotor } = partJoints,
    // A seed with which a piece holds just as `strengths` says (`fly`).
    even = 0.4 / 7.31,
    /** A piece of a house and its one part. */
    slab = (
      place: readonly [number, number, number],
      kind: number,
      size: readonly [number, number],
      turned: number,
      look: number,
      taper = 1,
      tilt = 0,
    ) => {
      const seed = chance();
      parts.push([0, 0, 0, look, ...size, 0.00018, taper, pieces.length, fast, tilt, seed]);
      pieces.push([...place, kind, ...size, turned, seed]);
    },
    /** A house with a gable at each end: half its length and width, its walls, the ridge over them, and how many panels long it is. */
    house = (
      [left, far, turned]: readonly [number, number, number],
      [long, wide, wall, ridge]: readonly [number, number, number, number],
      count: number,
      walls: number,
      roof: number,
      kind: Building['kind'] = 'house',
    ) => {
      const from = pieces.length,
        holds = walls === partLooks.brick ? pieceKinds.masonry : pieceKinds.wall,
        spot = (along: number, across: number, high: number): [number, number, number] => [
          left + along * Math.cos(turned) - across * Math.sin(turned),
          far + along * Math.sin(turned) + across * Math.cos(turned),
          high,
        ],
        each = (2 * long) / count,
        end = turned + Math.PI / 2;
      for (const side of [-1, 1]) {
        for (let i = 0; i < count; i++) {
          const along = (i + 0.5) * each - long;
          // The eaves stand out.
          slab(
            spot(along, side * wide * 0.56, wall + 0.44 * ridge + 0.0001),
            pieceKinds.panel,
            [1.02 * each, 1.12 * Math.hypot(wide, ridge)],
            turned,
            roof,
            1,
            Math.atan2(-side * wide, ridge),
          );
          slab(spot(along, side * wide, wall / 2), holds, [each, wall], turned, walls);
        }
        slab(spot(side * long, 0, wall / 2), holds, [2 * wide, wall], end, walls);
        slab(spot(side * long, 0, wall + ridge / 2), holds, [2 * wide, ridge], end, walls, 0);
      }
      buildings.push({
        kind,
        from,
        to: pieces.length,
        x: left,
        y: far,
        wide: 1.6 * long,
        high: wall + ridge,
      });
      // Its floor, which is left.
      parts.push([
        0,
        0,
        0,
        partLooks.concrete,
        2.02 * long,
        0.0003,
        2.02 * wide,
        1,
        pieces.length,
        fast,
        0,
        0.3,
      ]);
      pieces.push([left, far, 0.00012, pieceKinds.fixed, 2 * long, 0.0003, turned, even]);
    };
  const { boards, shingles, ribs, brick, tiles } = partLooks;
  house([0.176, -0.678, 0.25], [0.0056, 0.0042, 0.0056, 0.0036], 3, boards, shingles);
  house([0.086, -0.648, -0.35], [0.012, 0.0065, 0.0048, 0.0024], 5, ribs, ribs, 'shed');
  // The hamlet, on both sides of the lane; every other house has a shed behind it.
  for (const [k, [left, far, turned, long, wide, wall, ridge, walls, roof]] of (
    [
      [-0.13, -0.379, 0.04, 0.0062, 0.0044, 0.0031, 0.003, boards, shingles],
      [-0.099, -0.378, 1.55, 0.0066, 0.0046, 0.0056, 0.0034, brick, tiles],
      [-0.006, -0.3785, 0.08, 0.0062, 0.0044, 0.0056, 0.0034, boards, shingles],
      [-0.136, -0.4225, -0.03, 0.0068, 0.0045, 0.0056, 0.0036, boards, tiles],
      [-0.1, -0.4235, 1.6, 0.006, 0.0044, 0.0031, 0.0031, boards, shingles],
      [-0.061, -0.4215, 0.05, 0.0072, 0.0047, 0.0032, 0.0033, brick, tiles],
      [-0.017, -0.4235, -0.06, 0.0063, 0.0044, 0.0056, 0.0034, boards, tiles],
    ] as const
  ).entries()) {
    house([left, far, turned], [long, wide, wall, ridge], 4, walls, roof);
    if (k % 2 === 0) {
      const behind = far + (far < lane.y ? -0.013 : 0.013);
      house([left + 0.013, behind, turned + 0.1], [0.003, 0.0024, 0.0023, 0.0012], 2, boards, ribs, 'shed');
    }
  }
  // A brick church with its steeple, 33 m high: the landmark.
  const church = [-0.048, -0.3665] as const,
    nave = pieces.length;
  house([...church, 0], [0.0125, 0.0055, 0.0072, 0.0058], 6, brick, shingles, 'church');
  /** A piece and its boxes: the middle and size of each, in metres, its surface and how much it narrows. */
  const built = (
    piece: Thing,
    boxes: readonly (readonly [number, number, number, number, number, number, number, number?])[],
    tint = 0.2,
  ) => {
    for (const [along, up, across, wide, high, deep, look, taper = 1] of boxes) {
      const [x, y, z, a, b, c] = [along, up, across, wide, high, deep].map((metres) => metres / 1000);
      parts.push([x, y, z, look, a, b, c, taper, pieces.length, fast, 0, tint]);
    }
    pieces.push(piece);
  };
  const { tin, steel, paint, tyre, wood: planks, lacquer, canvas, glass, concrete } = partLooks;
  built(
    [church[0] - 0.0152, church[1], 0, pieceKinds.steeple, 0.0055, 0.033, 0, even],
    [
      [0, 9, 0, 5.4, 18, 5.4, brick],
      [0, 18.2, 0, 5.9, 0.4, 5.9, concrete],
      [0, 25.6, 0, 5.6, 14.6, 5.6, shingles, 0.02],
    ],
  );
  // With the nave.
  buildings.push({ ...buildings.pop()!, from: nave, to: pieces.length });
  // A water tower, 30 m high.
  built(
    [0.152, -0.648, 0, pieceKinds.tank, 0.008, 0.03, 0.4, even],
    [
      [0, 25, 0, 8.2, 6.2, 8.2, tin],
      [0, 29.2, 0, 8.8, 2.2, 8.8, tin, 0.1],
      [0, 11, 0, 1.1, 22, 1.1, tin],
      ...[-3.2, 3.2].flatMap((side) => [
        [side, 11, -3.2, 0.4, 22, 0.4, steel] as const,
        [side, 11, 3.2, 0.4, 22, 0.4, steel] as const,
        ...[7.5, 15].flatMap((up) => [
          [0, up, side, 6.4, 0.2, 0.2, steel] as const,
          [side, up, 0, 0.2, 0.2, 6.4, steel] as const,
        ]),
      ]),
    ],
  );
  buildings.push({
    kind: 'tower',
    from: pieces.length - 1,
    to: pieces.length,
    x: 0.152,
    y: -0.648,
    wide: 0.006,
    high: 0.03,
  });
  /** A wheel: where its middle is, how high and how wide it is. */
  const wheel = (along: number, up: number, across: number, high: number, wide: number) =>
    [-0.5, -0.17, 0.17, 0.5].map(
      (share) => [along, up, across + share * wide, high, high, 0.02, partLooks.wheel] as const,
    );
  // A tractor beside the track, and a trailer before the barn.
  built(
    [0.0985, -0.768, 0, pieceKinds.tractor, 0.0045, 0.003, 2.5, even],
    [
      [0.4, -0.5, 0, 3.4, 0.5, 0.55, steel],
      [1.25, 0.02, 0, 2.1, 0.85, 0.8, paint],
      [2.32, -0.05, 0, 0.06, 0.6, 0.66, tyre],
      [0.8, 0.85, 0.3, 0.09, 0.95, 0.09, steel],
      [-0.55, 0.62, 0, 1.35, 1.2, 1.35, partLooks.glass],
      [-0.55, 1.3, 0, 1.6, 0.16, 1.6, paint],
      ...[-1.25, 0.15].flatMap((along) =>
        [-0.7, 0.7].map((across) => [along, 0.62, across, 0.09, 1.25, 0.09, tyre] as const),
      ),
      ...[-0.95, 0.95].flatMap((across) => [
        [-0.75, 0.48, across, 1.5, 0.1, 0.6, paint] as const,
        ...wheel(-0.75, -0.55, across, 1.9, 0.5),
        ...wheel(1.55, -0.87, 0.92 * across, 1.26, 0.36),
      ]),
    ],
  );
  built(
    [0.1095, -0.7098, 0, pieceKinds.trailer, 0.006, 0.0024, barn.turn, even],
    [
      [0, 0.1, 0, 5.6, 0.25, 2.3, steel],
      [0, 0.7, 1.1, 5.6, 1, 0.1, planks],
      [0, 0.7, -1.1, 5.6, 1, 0.1, planks],
      [2.8, 0.7, 0, 0.1, 1, 2.3, planks],
      [-2.8, 0.7, 0, 0.1, 1, 2.3, planks],
      ...[-1.05, 1.05].flatMap((across) => [
        ...wheel(1.6, -0.7, across, 1, 0.3),
        ...wheel(-1.6, -0.7, across, 1, 0.3),
      ]),
    ],
  );
  /** A disc on each side of a wheel, for those seen from far off. */
  const disc = (along: number, up: number, across: number, high: number) =>
    [along, up, across, high, high, 0.22, partLooks.wheel] as const;
  // Cars and lorries stand along the lane, at the farm and beside the road.
  for (const [k, [left, far, turned]] of (
    [
      [0.0208, -1.06, 1.57],
      [-0.118, -0.3985, 0],
      [-0.081, -0.4015, 3.14],
      [-0.064, -0.3985, 0],
      [-0.034, -0.4015, 3.14],
      [0.158, -0.694, 0.4],
    ] as const
  ).entries()) {
    built(
      [left, far, 0, pieceKinds.car, 0.0044, 0.00147, turned, even],
      [
        [0, -0.18, 0, 4.4, 0.62, 1.76, lacquer],
        [-0.2, 0.36, 0, 2.7, 0.52, 1.6, glass, 0.76],
        [-0.25, 0.65, 0, 1.75, 0.08, 1.3, lacquer],
        ...[-1.35, 1.35].flatMap((along) => [-0.8, 0.8].map((across) => disc(along, -0.42, across, 0.63))),
      ],
      (k + 0.5) / 6,
    );
  }
  for (const [k, [left, far, turned]] of (
    [
      [0.0268, -0.63, 1.57],
      [0.052, -0.4015, 0],
    ] as const
  ).entries()) {
    built(
      [left, far, 0, pieceKinds.lorry, 0.009, 0.0036, turned, even],
      [
        [0, -1.05, 0, 8.6, 0.3, 2.2, steel],
        [-1.05, 0.45, 0, 6.5, 2.6, 2.45, canvas],
        [3.35, 0, 0, 1.9, 2.2, 2.3, lacquer],
        [3.85, 0.42, 0, 1, 0.75, 2.34, glass],
        ...[-3, -1.8, 3.1].flatMap((along) => [-1.02, 1.02].map((across) => disc(along, -1.3, across, 1))),
      ],
      0.25 + 0.5 * k,
    );
  }
  // An irrigation machine: spans of pipe on wheeled legs, which waters a field as it goes round one end.
  for (let k = 0; k < 5; k++) {
    built(
      [0.375 + 0.045 * k, -0.485 - 0.006 * k, 0, pieceKinds.span, 0.045, 0.0042, -0.133, even],
      [
        [0, 3.9, 0, 45, 0.24, 0.24, steel],
        [0, 3.1, 0, 37, 0.09, 0.09, steel],
        ...[-12, 0, 12].map((along) => [along, 3.5, 0, 0.08, 0.8, 0.08, steel] as const),
        ...[-1.3, 1.3].flatMap((across) => [
          [22.3, 2, across, 0.14, 4, 0.14, steel] as const,
          disc(22.3, 0.6, 1.3 * across, 1.2),
        ]),
      ],
    );
  }
  // The lane's bridge.
  built(
    [riverAt(lane.y), lane.y, 0, pieceKinds.fixed, 0.044, 0.002, 0, even],
    [
      [0, 0.45, 0, 44, 0.5, 6.6, concrete],
      ...[-9, 9].map((along) => [along, 0.1, 0, 1, 0.5, 6, concrete] as const),
      ...[-3.2, 3.2].flatMap((across) => [
        [0, 1.65, across, 44, 0.12, 0.12, steel] as const,
        ...[-21, -14, -7, 0, 7, 14, 21].map((along) => [along, 1.15, across, 0.14, 1, 0.14, steel] as const),
      ]),
    ],
  );
  // Two wind turbines, 90 m to the hub and 145 m to the tip: one the storm can reach, one far off.
  const hub = 0.09,
    blade = 0.053;
  for (const [left, far] of [
    [-0.4, -0.03],
    [-0.95, 0.62],
  ]) {
    const own = pieces.length;
    pieces.push([left, far, 0, pieceKinds.mill, 2 * blade, hub, 0, even]);
    parts.push([0, hub / 2, 0, partLooks.mast, 0.0044, hub, 0.0044, 0.58, own, fast, 0, 0]);
    parts.push([0, hub + 0.0004, -0.002, partLooks.blade, 0.0038, 0.004, 0.011, 1, own, top, 0, 0]);
    parts.push([0, hub, 0.0046, partLooks.blade, 0.003, 0.003, 0.0026, 1, own, top, 0, 0]);
    for (let k = 0; k < 3; k++) {
      // A blade widens from its round root to 4.4 m at a fifth of its length, then narrows to its tip.
      const root = 0.2 * blade,
        rest = blade - root;
      parts.push(
        [0, root / 2 + 0.001, 0.0048, partLooks.blade, 0.0022, root, 0.0018, 2, own, rotor, 0, k],
        [0, root + rest / 2 + 0.001, 0.0048, partLooks.blade, 0.0044, rest, 0.0011, 0.24, own, rotor, 0, k],
      );
    }
    built(
      [left, far, hub, pieceKinds.blade, 0.0032, 0.7 * blade, 0, even],
      [[0, 0, 0, 3.2, 700 * blade, 0.8, partLooks.blade, 0.3]],
    );
  }
  // What the buildings keep the sun from (barn and bins: `farm_shade`), the tractor too.
  for (const [left, far, wide, high] of [
    ...buildings.slice(1).map((one) => [one.x, one.y, one.wide, one.high] as const),
    [0.0985, -0.768, 0.003, 0.003] as const,
  ]) {
    things.push([left, far, 0, thingKinds.shade, wide, 7 * high, 0, 0]);
  }
  return { pieces, things, parts, buildings, trees };
}

/** The map of the ground's roughness: so many cells across the land, 2 km. */
const roughCells = 40;
/**
 * The roughness length of the land in metres, by cells of 50 m, from what stands on it: half its height times the share of the
 * ground that its outline covers (Lettau, 1969), over 0.03 m for open fields. Close together, things shelter each other: at most
 * a tenth of their height. Hedgerows, too, count by their outlines.
 */
export function landRoughness({
  things,
  buildings,
}: Pick<TornadoLand, 'things' | 'buildings'>): Float32Array {
  const cells = roughCells ** 2,
    rough = new Float32Array(cells).fill(0.03),
    tallest = new Float32Array(cells),
    add = (x: number, y: number, wide: number, high: number, filled: number) => {
      const [i, j] = [x, y].map((value) => Math.floor(((value + 1) / 2) * roughCells));
      if (Math.min(i, j) < 0 || Math.max(i, j) >= roughCells) {
        return;
      }
      const o = j * roughCells + i;
      tallest[o] = Math.max(tallest[o], 1000 * high);
      rough[o] += 500 * high * filled * wide * high * (roughCells / 2) ** 2;
    };
  for (const [x, y, , kind, wide, high] of things) {
    if (kind === thingKinds.tree || kind === thingKinds.trunk) {
      add(x, y, wide, high, 0.6);
    }
  }
  buildings.forEach(({ x, y, wide, high }) => add(x, y, wide, high, 0.8));
  return rough.map((value, o) => (tallest[o] ? Math.min(value, Math.max(0.03, tallest[o] / 10)) : value));
}
/** The roughness length under a storm: the mean of its logarithm, by how near each cell is to the funnel, within some 200 m. */
export function roughnessUnder(rough: Float32Array, [x, y]: readonly [number, number]): number {
  let sum = 0,
    all = 0;
  rough.forEach((value, o) => {
    const [left, far] = [o % roughCells, Math.floor(o / roughCells)].map(
        (k) => ((k + 0.5) / roughCells) * 2 - 1,
      ),
      weight = Math.exp(-((left - x) ** 2 + (far - y) ** 2) / 0.02);
    sum += weight * Math.log(value);
    all += weight;
  });
  return Math.exp(sum / all);
}
/** The color of what the storm tears up where it stands: soil, water over the river, leaves and litter in the wood, brick and plaster in the hamlet. */
export function dustUnder([x, y]: readonly [number, number]): readonly [number, number, number] {
  const near = (out: number) => Math.exp(-((Math.max(0, out) / 0.06) ** 2)),
    outOf = ({ left, right, front, back }: Zone) =>
      Math.hypot(Math.max(0, left - x, x - right), Math.max(0, front - y, y - back)),
    kinds = [
      [0.55 * near(fromRiver(x, y)), [0.2, 0.215, 0.22]],
      [0.8 * near(outOf(wood)), [0.098, 0.096, 0.06]],
      [0.75 * near(outOf(hamlet)), [0.2, 0.158, 0.135]],
    ] as const;
  return kinds.reduce<[number, number, number]>(
    (color, [share, own]) =>
      color.map((value, k) => value + share * (own[k] - value)) as [number, number, number],
    [0.185, 0.146, 0.112],
  );
}
