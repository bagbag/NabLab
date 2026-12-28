/** Materials a piece can be made of, in the order the shader knows them. */
export const cityKinds = ['concrete', 'steel', 'glass', 'brick', 'panel', 'stone', 'grain', 'soil'] as const;
export type CityKind = (typeof cityKinds)[number];

/**
 * Per material, relative to concrete's density: `density`; `stiff`, Young's modulus over the block's; the stress limits
 * in m²/s² (stress over concrete's density) for pull, push and shear; and the plastic strain it bears before it breaks.
 */
export type CityMaterial = Readonly<{
  density: number;
  stiff: number;
  pull: number;
  push: number;
  shear: number;
  ductile: number;
  /** Radius of a loose piece in piece sides: a pane or a thin wall leaves less rubble than its area. */
  loose: number;
  /** Dust a broken joint of it sets free. */
  dusty: number;
  /**
   * How much of the picture's depth it fills. A pane or a thin wall lies in the picture's plane: a blast takes it on its
   * whole side, and once broken it no longer closes the air.
   */
  cover: number;
}>;
export const cityMaterials: Readonly<Record<CityKind, CityMaterial>> = {
  concrete: {
    density: 1,
    stiff: 1,
    pull: 2600,
    push: 9000,
    shear: 2600,
    ductile: 0.05,
    loose: 0.5,
    dusty: 1.6,
    cover: 1,
  },
  steel: {
    density: 1,
    stiff: 1,
    pull: 4500,
    push: 4500,
    shear: 4500,
    ductile: 0.35,
    loose: 0.5,
    dusty: 0.05,
    cover: 1,
  },
  glass: {
    density: 0.3,
    stiff: 0.03,
    pull: 90,
    push: 400,
    shear: 90,
    ductile: 0,
    loose: 0.17,
    dusty: 0.02,
    cover: 0,
  },
  brick: {
    density: 0.8,
    stiff: 0.6,
    pull: 700,
    push: 6000,
    shear: 800,
    ductile: 0,
    loose: 0.46,
    dusty: 1.4,
    cover: 1,
  },
  panel: {
    density: 0.35,
    stiff: 0.05,
    pull: 260,
    push: 900,
    shear: 260,
    ductile: 0,
    loose: 0.32,
    dusty: 0.9,
    cover: 0.3,
  },
  // The pull is that of the mortar: little, so an arch leans on its neighbours and cannot do without its keystone.
  stone: {
    density: 1,
    stiff: 1,
    pull: 190,
    push: 9000,
    shear: 900,
    ductile: 0,
    loose: 0.5,
    dusty: 0.7,
    cover: 1,
  },
  // It keeps its shape in a silo and pours out of a broken one.
  grain: {
    density: 0.6,
    stiff: 0.05,
    pull: 50,
    push: 3000,
    shear: 50,
    ductile: 0,
    loose: 0.46,
    dusty: 0.3,
    cover: 1,
  },
  // Loose from the start: its grains only touch, and stick to each other a little (`tough`).
  soil: {
    density: 0.7,
    stiff: 0.1,
    pull: 0,
    push: 0,
    shear: 0,
    ductile: 0,
    loose: 0.5,
    dusty: 0.3,
    cover: 1,
  },
};

/** Metres: the side of a coarse piece, and the stretch of a common street in its picture, with the ground's height in it. */
export const cityPiece = 0.5;
export const cityView = { width: 78, height: 49, ground: 2 } as const;
/** Concrete's stiffness over its density, m²/s²: sound runs at 450 m/s in it, a ninth of the real speed. */
export const cityStiffness = 450 ** 2;
export const cityGravity = 9.81;
/** The wrecking ball in metres: the crane's tip, its chain down to the middle of the ball, and the ball's radius at size 1. */
export const cityCrane = { x: 40, y: 46, chain: 22, radius: 1.6 } as const;
/** Iron's density over concrete's. */
export const ironDensity = 3;
/** Granite's. */
export const stoneDensity = 1.1;
/**
 * The sling in metres and seconds: how high a stone waits in it, how far it can be pulled, the least pull that throws,
 * which is also how near its middle it lets go, and how hard it draws the stone back for each metre, over the stone's
 * mass, whatever its size.
 */
export const citySling = { y: 24, reach: 6, least: 2, pull: 28 } as const;
/** Heavy bodies at once: one ball, or this many stones before the oldest goes back into the sling. */
export const cityBodies = 8;

/** Where a stone let go in the sling at `sling` flies: every 0.1 s from there, for so many seconds after it is free. */
export function throwPath(
  { x, y, vx, vy }: Readonly<{ x: number; y: number; vx: number; vy: number }>,
  sling: number,
  seconds: number,
) {
  const dt = 0.002,
    path = [{ x, y }];
  let free: number | undefined;
  for (let k = 1; k * dt < 3 && (free === undefined || (k - free) * dt < seconds); k++) {
    const dx = sling - x,
      dy = citySling.y - y;
    if (free === undefined && vx * dx + vy * dy < 0 && Math.hypot(dx, dy) < citySling.least) {
      free = k;
    }
    const pull = free === undefined ? citySling.pull : 0;
    vx += pull * dx * dt;
    vy += (pull * dy - cityGravity) * dt;
    x += vx * dt;
    y += vy * dt;
    if (k % 50 === 0) {
      path.push({ x, y });
    }
  }
  return path;
}

/** Seconds of shaking: it grows, goes on until the last press is `lasts` old, and fades. */
export const cityShake = { grows: 3, lasts: 18, fades: 4 } as const;
/** How far the ground is off to the side `time` seconds into shaking of size 1, at a share of its full swing. */
export const groundShift = (time: number, swing: number) =>
  swing *
  swing *
  (3 - 2 * swing) *
  // Three sways that never fall into step.
  [
    [0.5, 0.12],
    [1.1, 0.05],
    [2.3, 0.015],
  ].reduce((sum, [rate, wide], k) => sum + wide * Math.sin(2 * Math.PI * rate * time + 2 * k), 0);

/**
 * An earthquake in the rock under the soil: waves of the elastic grid (fields/city-rock.wgsl), on cells of a metre from
 * `left` on, with a band round them that swallows what runs out. Rock carries them some twenty times faster in truth.
 */
export const cityQuake = {
  cell: 1,
  left: -70,
  columns: 220,
  rows: 90,
  band: 50,
  /** So many keep the edge they left in the rock until Replay. */
  faults: 8,
  /** Sound rock: metres a second that a squeeze runs, and a shear. */
  squeeze: 350,
  shear: 200,
  /** Over it the metres of weathered rock, how fast waves run there, and its weight over the other's: waves ring in it. */
  weathered: { deep: 14, squeeze: 87.5, shear: 50, weight: 0.5 },
  /** The fault's angle to the ground in degrees, the metres it reaches down, and its slip at strength 1. */
  dip: 60,
  long: 80,
  size: 0.25,
  /** Metres along the street where the button sets it off, unless one slipped before, which slips again. */
  first: 40,
  /** It breaks in so many patches over so many seconds, each this far to either side and for so long. */
  patches: 32,
  lasts: 8,
  reach: 4,
  slips: 0.15,
  /** The top so many metres break once, more slowly and so many times as far, and leave an edge. */
  top: { reach: 10, slips: 0.6, more: 1.4 },
  /** Metres a second that the break runs along the fault. */
  runs: 40,
  /** Seconds in which rock away from that edge goes back to its place. */
  settles: 3,
  /** Seconds after which all is still again. */
  rings: 18,
} as const;
/**
 * The patches of a fault: seconds after the first, metres down along it (below 0 where it starts), how far they reach and
 * how far they slip over `size`. The top comes first. Places and slips are uneven, but the same each time.
 */
export const faultPatches = (() => {
  const { patches, lasts, long, reach, top } = cityQuake,
    uneven = (k: number, step: number) => (k * step) % 1;
  return [
    [0, 0, top.reach, top.more],
    ...Array.from({ length: patches }, (_, k) => [
      k && (lasts * k) / patches + 0.15 * (uneven(k, 0.7548777) - 0.5),
      k ? reach + 2 + (long - reach - 2) * uneven(k + 0.1618, 0.618034) : -1,
      reach,
      0.5 + uneven(k, 0.5698403),
    ]),
  ] as const;
})();
/** Whether a click in the ground sets off an earthquake in the rock, anywhere under or beside the street. */
export const cityShakesSoil = ({ ground, tool }: Readonly<Record<string, number>>) =>
  ground > 0 && tool === 3;
/** Metres under the street: a fault slips no higher, as soil only slides. */
export const faultDepth = 3;

/** Pieces on a square lattice; `right` and `up` are the pieces they are joined to, or -1. */
export type CityBlock = {
  readonly side: number;
  readonly count: number;
  /** The first of the pieces kept for the gas of a charge in the ground; `count` where there is none. */
  readonly gas: number;
  /** Metres of soil its buildings stand in; without it their footing is fixed. */
  readonly ground: number;
  /** Middles in metres, y up from the ground, pressed together as far as the weight above does it. */
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly kind: Uint8Array;
  readonly building: Uint8Array;
  /** Place in its building in coarse pieces, for the drawing; row 0 stands on the ground. */
  readonly column: Float32Array;
  readonly row: Float32Array;
  /** The number of the chunk or pane it belongs to. */
  readonly chunk: Float32Array;
  /**
   * Four numbers each. Of glass the place its pane cracks from in coarse pieces, the turn of the cracks and its shard; of
   * others the line that trims a piece at a slope or a curve: its outward direction and how many sides from the middle.
   */
  readonly pane: Float32Array;
  /** 1 for the footing, which never moves. */
  readonly fixed: Uint8Array;
  /** How much smaller than its kind's a loose piece is, in 255ths of a half: no two grains of soil are alike. */
  readonly small: Uint8Array;
  readonly right: Int32Array;
  readonly up: Int32Array;
  /** Strength of the joints to the right and up, over the material's; of soil how well it sticks, in m²/s², and how stiff it is. */
  readonly tough: Float32Array;
  /** Per building its left and right edge, its height and its moving pieces. */
  readonly buildings: readonly Readonly<{ left: number; right: number; height: number; count: number }>[];
};

type Plan = Readonly<{
  left: number;
  /** Metres its lowest row lies up in the soil; without it a fixed footing holds the building. */
  base?: number;
  columns: number;
  rows: number;
  /** The material of a cell, or nothing where the building has none; row 0 stands on the ground. */
  cell: (column: number, row: number) => CityKind | undefined;
  /** Cells of one number break off together: a beam, a slab, a piece of wall. */
  chunk: (column: number, row: number) => number;
  /** For slopes and curves: metres from a place out to the building's edge, below 0 inside it. From its left end and the ground. */
  outside?: (x: number, y: number) => number;
}>;

/** Inside a chunk joints hold this much more than between chunks: a stone hardly breaks, the mortar round it does. */
const whole = (kind: CityKind | undefined) => (kind === 'stone' ? 40 : 3.5);
/** Of more joints side by side the weakest tears first and the rest follow: twice as fine a tower needs this to bear the loss of the same columns. Glass, held together in shards, does not. */
const finer = 1.25;
/** The shards of a pane: wedges of unequal width round the place it cracks from (`shard_of` in fields/field-city.wgsl). */
export const paneShards = 7;
const shardOf = (dx: number, dy: number, turn: number) => {
  const angle = Math.atan2(dy, dx),
    share = (angle + 0.35 * Math.sin(2 * angle + turn) + turn) / (2 * Math.PI);
  return Math.floor((share - Math.floor(share)) * paneShards);
};
const chance = (...parts: readonly number[]) => {
  const v =
    Math.sin(parts.reduce((sum, part, k) => sum + part * [12.9898, 78.233, 37.719][k % 3], 1)) * 43758.5453;
  return v - Math.floor(v);
};

/** `split` cuts every cell of the plans into that many pieces by that many. */
export function buildCity(plans: readonly Plan[], split = 1, ground?: Ground): CityBlock {
  const side = cityPiece / split;
  const x: number[] = [],
    y: number[] = [],
    kind: number[] = [],
    building: number[] = [],
    column: number[] = [],
    row: number[] = [],
    chunk: number[] = [],
    pane: number[] = [],
    fixed: number[] = [],
    right: number[] = [],
    up: number[] = [],
    tough: number[] = [],
    buildings: { left: number; right: number; height: number; count: number }[] = [];
  plans.forEach((plan, b) => {
    const at = new Map<number, number>(),
      columns = plan.columns * split,
      rows = plan.rows * split,
      key = (c: number, r: number) => (r + 1) * (columns + 1) + c,
      coarse = (k: number) => Math.max(0, Math.floor(k / split)),
      outside = (c: number, r: number) =>
        plan.outside?.((c + 0.5) * side, (Math.max(r, 0) + 0.5) * side) ?? -Infinity,
      made = (c: number, r: number) =>
        outside(c, r) < 0.45 * side ? plan.cell(coarse(c), coarse(r)) : undefined,
      first = x.length;
    const base = plan.base ?? 0;
    for (let r = base ? 0 : -1; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        const own = made(c, r);
        if (own) {
          at.set(key(c, r), x.length);
          x.push(plan.left + (c + 0.5) * side);
          y.push(base + (r + 0.5) * side);
          kind.push(cityKinds.indexOf(own));
          building.push(b);
          column.push((c + 0.5) / split - 0.5);
          row.push((r + 0.5) / split - 0.5);
          chunk.push(plan.chunk(coarse(c), coarse(r)));
          fixed.push(r < 0 ? 1 : 0);
        }
      }
    }
    const panes = new Map<number, number[]>();
    for (let i = first; i < x.length; i++) {
      if (cityKinds[kind[i]] === 'glass') {
        const [left, right, low, high] = panes.get(chunk[i]) ?? [Infinity, -Infinity, Infinity, -Infinity];
        panes.set(chunk[i], [
          Math.min(left, column[i]),
          Math.max(right, column[i]),
          Math.min(low, row[i]),
          Math.max(high, row[i]),
        ]);
      }
    }
    for (let i = first; i < x.length; i++) {
      const edges = cityKinds[kind[i]] === 'glass' && panes.get(chunk[i]);
      if (edges) {
        const [left, right, low, high] = edges,
          px = left + (right - left) * (0.25 + 0.5 * chance(chunk[i], b, 5)),
          py = low + (high - low) * (0.25 + 0.5 * chance(chunk[i], b, 6)),
          turn = 2 * Math.PI * chance(chunk[i], b, 7);
        pane.push(px, py, turn, shardOf(column[i] - px, row[i] - py, turn));
      } else {
        const c = Math.round((x[i] - plan.left) / side - 0.5),
          r = Math.round(y[i] / side - 0.5),
          out = outside(c, r);
        if (out > -0.75 * side) {
          const dx = outside(c + 0.1, r) - outside(c - 0.1, r),
            dy = outside(c, r + 0.1) - outside(c, r - 0.1),
            steep = Math.hypot(dx, dy) || 1;
          pane.push(dx / steep, dy / steep, -out / side, -1);
        } else {
          pane.push(0, 0, 0, -1);
        }
      }
    }
    const shard = (c: number, r: number) => pane[4 * at.get(key(c, r))! + 3];
    const scale = finer ** (split - 1);
    const own = (c: number, r: number) => plan.chunk(coarse(c), coarse(r));
    const strength = (c: number, r: number, c2: number, r2: number) => {
      const glass = [
        [c, r],
        [c2, r2],
      ].find(([i, j]) => made(i, j) === 'glass');
      if (glass) {
        // Every pane has its own strength, so they do not go all at once.
        const together = own(c, r) === own(c2, r2) && shard(c, r) === shard(c2, r2);
        return (
          (together ? whole('glass') : 1) *
          (0.35 + 0.6 * chance(plan.chunk(coarse(glass[0]), coarse(glass[1])), b, 3) ** 2)
        );
      }
      const together =
        r >= 0 &&
        made(c, r) === made(c2, r2) &&
        plan.chunk(coarse(c), coarse(r)) === plan.chunk(coarse(c2), coarse(r2));
      return (together ? whole(made(c, r)) : 1) * scale * (0.75 + 0.5 * chance(c + c2, r + r2, b));
    };
    for (let r = -1; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        if (at.has(key(c, r))) {
          const beside = c + 1 < columns ? at.get(key(c + 1, r)) : undefined,
            above = at.get(key(c, r + 1));
          right.push(beside ?? -1);
          up.push(above ?? -1);
          tough.push(
            beside === undefined ? 0 : strength(c, r, c + 1, r),
            above === undefined ? 0 : strength(c, r, c, r + 1),
          );
        }
      }
    }
    // Every row carries what stands on it, so the buildings start nearly at rest under their own weight.
    const rowOf = (i: number) => Math.floor((y[i] - base) / side) + 1,
      weight = new Float64Array(rows + 1),
      stiff = new Float64Array(rows + 1);
    for (let i = first; i < x.length; i++) {
      const r = rowOf(i);
      weight[r] += cityMaterials[cityKinds[kind[i]]].density * side * side * cityGravity;
      if (up[i] >= 0) {
        stiff[r] +=
          cityStiffness *
          Math.min(cityMaterials[cityKinds[kind[i]]].stiff, cityMaterials[cityKinds[kind[up[i]]]].stiff);
      }
    }
    const sunk = new Float64Array(rows + 1);
    let above = weight.slice(1).reduce((sum, own) => sum + own, 0);
    for (let r = 1; r <= rows; r++) {
      sunk[r] = sunk[r - 1] + (stiff[r - 1] && above / stiff[r - 1]);
      above -= weight[r];
    }
    for (let i = first; i < x.length; i++) {
      y[i] -= sunk[rowOf(i)];
    }
    buildings.push({
      left: plan.left,
      right: plan.left + plan.columns * cityPiece,
      height: plan.rows * cityPiece,
      count: x.length - first - fixed.slice(first).reduce((sum, own) => sum + own, 0),
    });
  });
  const small = x.map(() => 0);
  const walls = x.flatMap((at, i) => (y[i] < soilDepth ? [{ x: at, y: y[i], radius: side / 2 }] : []));
  for (const grain of ground ? grains(ground, plans, walls) : []) {
    x.push(grain.x);
    y.push(grain.y);
    kind.push(cityKinds.indexOf('soil'));
    building.push(plans.length);
    column.push(grain.x / cityPiece);
    row.push(grain.y / cityPiece);
    chunk.push(0);
    pane.push(0, 0, 0, -1);
    fixed.push(grain.held ? 1 : 0);
    small.push(grain.small);
    right.push(-1);
    up.push(-1);
    tough.push(ground!.sticks, ground!.stiff);
  }
  const gas = x.length;
  for (let k = 0; ground && k < gasPieces; k++) {
    x.push(0);
    y.push(0);
    kind.push(cityKinds.indexOf('soil'));
    building.push(plans.length);
    column.push(0);
    row.push(0);
    chunk.push(0);
    pane.push(0, 0, 0, -1);
    fixed.push(0);
    small.push(0);
    right.push(-1);
    up.push(-1);
    tough.push(0, 0);
  }
  return {
    side,
    count: x.length,
    gas,
    ground: ground ? soilDepth : 0,
    x: Float64Array.from(x),
    y: Float64Array.from(y),
    kind: Uint8Array.from(kind),
    building: Uint8Array.from(building),
    column: Float32Array.from(column),
    row: Float32Array.from(row),
    chunk: Float32Array.from(chunk),
    pane: Float32Array.from(pane),
    fixed: Uint8Array.from(fixed),
    small: Uint8Array.from(small),
    right: Int32Array.from(right),
    up: Int32Array.from(up),
    tough: Float32Array.from(tough),
    buildings,
  };
}

/** Columns and floors around infill: `bay` and `storey` count cells from one column or floor to the next. */
const framed = (
  frame: CityKind,
  bay: number,
  storey: number,
  infill: (c: number, r: number) => CityKind | undefined,
): Pick<Plan, 'cell' | 'chunk'> => ({
  cell: (c, r) => (c % bay === 0 || r % storey === storey - 1 ? frame : infill(c % bay, r % storey)),
  // A storey of a column, half a floor between two of them.
  chunk: (c, r) =>
    1000 * Math.floor(r / storey) +
    3 * Math.floor(c / bay) +
    (c % bay && 1 + Math.floor((2 * (c % bay) - 2) / (bay - 1))),
});
/** Pieces of wall 2 m wide, each course set off by half of one. */
const walls = (c: number, r: number) =>
  1000 * Math.floor(r / 3) + Math.floor((c + 2 * (Math.floor(r / 3) % 2)) / 4);

export const officeTower = (left: number, frame: CityKind = 'concrete'): Plan => ({
  left,
  columns: 37,
  rows: 13 * 7,
  ...framed(frame, 9, 7, (_, r) => (r < 2 ? 'panel' : 'glass')),
});
export const glassTower = (left: number): Plan => ({
  left,
  columns: 25,
  rows: 10 * 8,
  ...framed('steel', 8, 8, () => 'glass'),
});
export const brickHouse = (left: number): Plan => {
  const window = (c: number, r: number) => r < 28 && c % 6 >= 2 && c % 6 <= 4 && r % 7 >= 2 && r % 7 <= 5;
  return {
    left,
    columns: 25,
    rows: 4 * 7 + 7,
    cell(c, r) {
      const roof = Math.max(0, r - 28);
      if (c < 2 * roof || c > 24 - 2 * roof) {
        return undefined;
      }
      return window(c, r) ? 'glass' : 'brick';
    },
    chunk: (c, r) => (window(c, r) ? 100 * Math.floor(r / 7) + Math.floor(c / 6) : walls(c, r)),
  };
};
export const chimney = (left: number): Plan => ({
  left,
  columns: 6,
  rows: 70,
  cell: () => 'brick',
  chunk: walls,
});
export const carPark = (left: number): Plan => ({
  left,
  columns: 25,
  rows: 4 * 6,
  ...framed('concrete', 8, 6, () => undefined),
});

const arch = (x: number, y: number, middle: number, spring: number, radius: number) =>
  y > spring ? radius - Math.hypot(x - middle, y - spring) : radius - Math.abs(x - middle);

/** The stones round an arch, each pointing at its middle, or nothing where there are none. */
const wedge = (c: number, r: number, middle: number, spring: number, radius: number, count: number) => {
  const x = (c + 0.5) * cityPiece - middle,
    y = (r + 0.5) * cityPiece - spring;
  return y > 0 && Math.hypot(x, y) < radius + 1.1
    ? 100_000 + 1000 * Math.round(middle + 100 * spring) + Math.floor((count * Math.atan2(y, x)) / Math.PI)
    : undefined;
};

/** A house with a tiled gable: its roof is as steep as `pitch`. */
export const gableHouse = (
  left: number,
  columns: number,
  eaves: number,
  pitch: number,
  wall: CityKind = 'panel',
): Plan => {
  const half = (columns * cityPiece) / 2,
    slope = Math.hypot(1, pitch),
    roof = (x: number, y: number) => (y - eaves * cityPiece - pitch * (half - Math.abs(x - half))) / slope,
    middle = (columns - 1) / 2,
    window = (c: number, r: number) => {
      const from = Math.abs(c - middle),
        near = r < eaves ? Math.abs(from - 5) : from;
      return r < eaves + 4 && (near < 1.1 || from < 1.1) && r % 6 >= 2 && r % 6 <= 4;
    };
  return {
    left,
    columns,
    rows: eaves + Math.ceil(pitch * half * 2),
    outside: roof,
    cell: (c, r) => {
      if (roof((c + 0.5) * cityPiece, (r + 0.5) * cityPiece) > -0.8) {
        return 'brick';
      }
      if (window(c, r)) {
        return 'glass';
      }
      return r < 1 ? 'stone' : wall;
    },
    chunk: (c, r) => (window(c, r) ? 100_000 + 100 * Math.floor(r / 6) + Math.floor(c / 5) : walls(c, r)),
  };
};

/** Stone, with a gate below, a bell above and a tiled spire. */
export const bellTower = (left: number): Plan => {
  const middle = 4.25,
    top = 32,
    gate = [middle, 2.5, 0.8] as const,
    bell = (c: number, r: number) => r >= 56 && r < 62 && Math.abs(c - 8) <= (r === 56 ? 2 : r < 59 ? 1 : 0),
    slit = (c: number, r: number) => c === 8 && r > 20 && r < 48 && r % 12 < 3;
  return {
    left,
    columns: 17,
    rows: 2 * 44,
    outside: (x, y) =>
      Math.max(
        (y - top - 2.8 * (middle - Math.abs(x - middle))) / Math.hypot(1, 2.8),
        arch(x, y, ...gate),
        y < 26 || y > 31 || bell(Math.floor(x / cityPiece), Math.floor(y / cityPiece))
          ? -9
          : 2 - Math.abs(x - middle),
      ),
    cell: (c, r) => {
      if (bell(c, r)) {
        return 'steel';
      }
      if (r >= 2 * top) {
        return 'brick';
      }
      return slit(c, r) ? 'glass' : 'stone';
    },
    chunk: (c, r) => {
      if (bell(c, r) || slit(c, r)) {
        return -1 - Math.floor(r / 12);
      }
      // A stone as wide as the tower over each opening.
      return r >= 5 && r < 9 ? -20 : r >= 48 && r < 52 ? -21 : r >= 56 ? -22 : walls(c, r);
    },
  };
};

/** Round arches side by side: each leans on the next, so they stand together. */
export const viaduct = (left: number): Plan => {
  const spring = 9.75,
    radius = 4.75,
    middles = [7.5, 18.5, 29.5],
    near = (x: number) =>
      middles.reduce((best, own) => (Math.abs(own - x) < Math.abs(best - x) ? own : best));
  return {
    left,
    columns: 74,
    rows: 31,
    outside: (x, y) => arch(x, y, near(x), spring, radius),
    cell: () => 'stone',
    chunk: (c, r) => wedge(c, r, near((c + 0.5) * cityPiece), spring, radius, 9) ?? walls(c, r),
  };
};

/** A wide shell on thin legs, narrow in the middle. */
export const coolingTower = (left: number): Plan => ({
  left,
  columns: 30,
  rows: 58,
  outside: (x, y) => Math.abs(x - 7.5) - 4.6 * Math.hypot(1, (y - 21) / 14.7),
  cell: (c, r) => (r >= 9 || c % 5 < 3 ? 'concrete' : undefined),
  chunk: (c, r) =>
    r >= 9
      ? 1000 * Math.floor(r / 6) + Math.floor((c + 3 * (Math.floor(r / 6) % 2)) / 6)
      : -1 - Math.floor(c / 5),
});

/** Steel silos full of grain, side by side on thin legs. */
export const silos = (left: number, count: number): Plan => {
  const wide = 7,
    pitch = 9,
    low = 10,
    rows = 36;
  return {
    left,
    columns: pitch * count - 2,
    rows,
    outside: (x, y) => {
      const across = Math.abs((x % (pitch * cityPiece)) - (wide * cityPiece) / 2);
      return y < low / 2 ? -9 : Math.max((y - rows / 2 + 1.5 * (across - 0.5)) / 1.8, -9);
    },
    cell: (c, r) => {
      const at = c % pitch;
      if (at >= wide) {
        return undefined;
      }
      const edge = at === 0 || at === wide - 1;
      if (r < low) {
        return edge ? 'steel' : undefined;
      }
      return r === low ? 'steel' : edge || r >= rows - 6 ? 'panel' : 'grain';
    },
    chunk: (c, r) => (r <= low ? -1 - Math.floor(c / pitch) : walls(c, r)),
  };
};

/** Brick, thinner to the top. */
export const smokestack = (left: number, rows: number): Plan => ({
  left,
  columns: 8,
  rows,
  outside: (x, y) => Math.abs(x - 2) - 2 + (0.85 * y) / (rows * cityPiece),
  cell: () => 'brick',
  chunk: walls,
});

/** A saw-toothed roof in one piece on three rows of columns. */
export const hall = (left: number): Plan => {
  const eaves = 14,
    tooth = 9,
    columns = 5 * tooth;
  return {
    left,
    columns,
    rows: eaves + 3 + 6,
    outside: (x, y) => (y - (eaves + 3) * cityPiece - 3 + (x % 4.5) / 1.6) / 1.18,
    cell: (c, r) => {
      if (r < eaves) {
        return c === 0 || c === columns - 1 || c === 27 ? 'steel' : undefined;
      }
      return r < eaves + 3 || c % tooth === 0 ? 'steel' : 'panel';
    },
    chunk: (c, r) => (r < eaves ? 1 + c : 0),
  };
};

/** A thin block of flats: solid walls with small windows, over a ground floor that is open between its columns. */
export const slabHouse = (left: number, storeys: number): Plan => {
  const window = (c: number, r: number) =>
    (c === 2 || c === 3 || c === 6 || c === 7) && r % 6 >= 2 && r % 6 <= 3;
  return {
    left,
    columns: 10,
    rows: storeys * 6 + 1,
    cell: (c, r) => {
      if (r < 5) {
        return c === 0 || c === 9 ? 'concrete' : undefined;
      }
      return window(c, r) && r < storeys * 6 ? 'glass' : 'concrete';
    },
    chunk: (c, r) => (window(c, r) ? 100_000 + 10 * Math.floor(r / 6) + Math.floor(c / 4) : walls(c, r)),
  };
};

/** It stands on one thick stem, which opens like a glass and carries every floor. */
export const stemTower = (left: number): Plan => {
  const columns = 18,
    low = 12,
    storey = 6,
    stem = (c: number) => c >= 6 && c < 12,
    top = low + 12 * storey;
  return {
    left,
    columns,
    rows: top + 9,
    // The bowl, and a roof that slopes to one side.
    outside: (x, y) =>
      Math.max(
        (y - top * cityPiece - 0.5 * x) / 1.12,
        (Math.abs(x - 4.5) - 1.5 - Math.max(0, y - 2.5)) / 1.41,
      ),
    cell: (c, r) => {
      if (stem(c) || r < low) {
        return 'concrete';
      }
      if (r >= top) {
        return 'panel';
      }
      if (r % storey === 0 || c === 0 || c === columns - 1) {
        return 'steel';
      }
      // The lowest storey bends too much for glass.
      return r < low + storey ? 'panel' : 'glass';
    },
    chunk: (c, r) =>
      stem(c) || r < low
        ? walls(c, r)
        : 100_000 + 10 * Math.floor(r / storey) + (c < 6 ? 0 : 1) + (r % storey ? 2 : 0),
  };
};

/**
 * A high-rise of narrow bays that steps back three times under a mast. It stands on a hall whose columns are twice as far
 * apart, so its foot is where it is weakest.
 */
export const steppedTower = (left: number): Plan => {
  const bay = 4,
    storey = 7,
    columns = 8 * bay + 1,
    hall = 2 * storey,
    top = 26 * storey,
    mast = top + 14,
    middle = (columns - 1) / 2,
    floors = framed('concrete', bay, storey, (c, r) => (r < 2 ? 'panel' : 'glass')),
    // Half as wide as it is at a height, in bays.
    half = (r: number) => (r < 10 * storey ? 4 : r < 18 * storey ? 3 : r < 24 * storey ? 2 : 1) * bay;
  return {
    left,
    columns,
    rows: mast,
    cell: (c, r) => {
      const off = Math.abs(c - middle);
      if (r >= top) {
        return off < 1.5 ? 'steel' : undefined;
      }
      if (off > half(r)) {
        return undefined;
      }
      if (r < hall) {
        // Thinner ones would buckle under it.
        return r >= hall - 2 || (off > 1 && (off + 1) % (2 * bay) < 2) ? 'concrete' : undefined;
      }
      return floors.cell(c, r);
    },
    chunk: (c, r) => (r >= top ? 200_000 + Math.floor((r - top) / 4) : floors.chunk(c, r)),
  };
};

/** A slim tower of steel and glass on a concrete core, whose roof falls away to one side in a curve. */
export const sailTower = (left: number): Plan => {
  const columns = 23,
    storey = 6,
    rows = 26 * storey,
    // So that it does not lean, though the curve takes weight off one side.
    core = (c: number) => c >= 6 && c < 14,
    wide = columns * cityPiece,
    // Where the curve begins, and how far up and across it goes.
    low = 48,
    high = rows * cityPiece - low,
    across = wide - 3;
  return {
    left,
    columns,
    rows,
    outside: (x, y) =>
      y < low || x < 3 ? x - wide : (Math.hypot((x - 3) / across, (y - low) / high) - 1) * across,
    cell: (c, r) => {
      if (core(c)) {
        // On two legs, as nothing here breaks four metres of concrete.
        return r < 2 * storey && c >= 8 && c < 12 ? undefined : 'concrete';
      }
      if (r % storey === storey - 1 || c === 0 || c === columns - 1) {
        return 'steel';
      }
      return r < storey ? 'panel' : 'glass';
    },
    chunk: (c, r) =>
      core(c)
        ? walls(c, r)
        : 100_000 + 10 * Math.floor(r / storey) + (c < 6 ? 0 : 1) + (r % storey === storey - 1 ? 2 : 0),
  };
};

/** Two towers joined by a bridge high up. The left one stands on two legs. */
export const linkedTowers = (left: number): Plan => {
  const wide = 17,
    gap = 14,
    storey = 7,
    legs = 2 * storey,
    rows = 12 * storey,
    lower = 10 * storey,
    deck = 7 * storey - 1,
    floors = framed('steel', 4, storey, () => 'glass'),
    others = framed('concrete', 4, storey, () => 'glass'),
    leg = (c: number) => (c > 0 && c < 4) || (c > 12 && c < 16),
    beam = (r: number) => r < deck + 2 || r > deck + storey - 2;
  return {
    left,
    columns: 2 * wide + gap,
    rows,
    cell: (c, r) => {
      if (c < wide) {
        if (r < legs) {
          return r >= legs - 4 || leg(c) ? 'steel' : undefined;
        }
        const own = floors.cell(c, r);
        return own === 'glass' && r < legs + storey ? 'panel' : own;
      }
      if (c >= wide + gap) {
        return r < lower ? others.cell(c - wide - gap, r) : undefined;
      }
      if (r < deck || r > deck + storey) {
        return undefined;
      }
      return beam(r) || (c - wide) % 3 === 1 ? 'steel' : undefined;
    },
    chunk: (c, r) => {
      if (c < wide) {
        return r < legs ? -1 - Math.floor(c / 9) : floors.chunk(c, r);
      }
      return c < wide + gap ? 200_000 : 100_000 + others.chunk(c - wide - gap, r);
    },
  };
};

/** Every second metre of the top two courses is open. */
const battlement = (c: number, r: number, top: number) => r < top || (r < top + 2 && c % 4 < 2);

/** One stone reaches over each slit. */
const slitRow = (r: number) => r > 20 && r % 12 < 3;

/** A thick wall with a round tower under a pointed roof at one end. */
export const rampart = (
  left: number,
  columns: number,
  towerAt: 'left' | 'right',
  top: number,
  pitch: number,
): Plan => {
  const wide = 15,
    wall = top < 30 ? 16 : 20,
    from = towerAt === 'left' ? 0 : columns - wide,
    middle = (from + wide / 2) * cityPiece,
    tower = (c: number) => c >= from && c < from + wide,
    slit = (c: number, r: number) => c === from + 7 && r < top - 1 && slitRow(r);
  return {
    left,
    columns,
    rows: top + Math.ceil(pitch * wide),
    outside: (x, y) =>
      y > top * cityPiece
        ? (y - top * cityPiece - pitch * ((wide * cityPiece) / 2 - Math.abs(x - middle))) /
          Math.hypot(1, pitch)
        : -9,
    cell: (c, r) => {
      if (tower(c)) {
        return r >= top ? 'brick' : slit(c, r) ? 'glass' : 'stone';
      }
      return battlement(c - from - wide + 40, r, wall) ? 'stone' : undefined;
    },
    chunk: (c, r) => (slit(c, r) ? -1 - Math.floor(r / 12) : walls(c, r)),
  };
};
/** The tall tower of a castle, wider at its top. */
export const keep = (left: number): Plan => {
  const columns = 21,
    top = 64,
    slit = (c: number, r: number) => (c === 8 || c === 12) && r < 54 && slitRow(r);
  return {
    left,
    columns,
    rows: top + 2,
    outside: (x, y) => arch(x, y, 5.25, 2.5, 0.8),
    cell: (c, r) => {
      const over = Math.max(0, 2 - Math.max(0, Math.floor((r - 54) / 2)));
      if (c < over || c >= columns - over || !battlement(c, r, top)) {
        return undefined;
      }
      return slit(c, r) ? 'glass' : 'stone';
    },
    chunk: (c, r) => {
      if (slit(c, r)) {
        return -10 - 2 * Math.floor(r / 12) - (c > 10 ? 1 : 0);
      }
      // One stone over the door, and the ones that carry the wider top.
      return r >= 6 && r < 9 ? -1 : r >= 54 && r < 59 ? -2 : walls(c, r);
    },
  };
};
/** An arch with a room over it between two towers. */
export const gatehouse = (left: number): Plan => {
  const side = 10,
    middle = 17,
    spring = 5,
    radius = 3.5,
    top = 34;
  return {
    left,
    columns: 2 * middle,
    rows: top + 2,
    outside: (x, y) => arch(x, y, middle * cityPiece, spring, radius),
    cell: (c, r) => {
      const edge = c < side || c >= 2 * middle - side;
      return battlement(edge ? c % (2 * middle - side) : c - side, r, edge ? top : 20) ? 'stone' : undefined;
    },
    chunk: (c, r) => wedge(c, r, middle * cityPiece, spring, radius, 9) ?? walls(c, r),
  };
};

type Hit = Readonly<{ x: number; y: number; strength: number }>;
type Street = Readonly<{
  /** From left to right, no more than `cityMost`. */
  plans: readonly Plan[];
  /** Metres of street, where that is not `cityView.width`. */
  width?: number;
  /** How far right of its place in the other streets the crane stands, in whole metres. */
  crane?: number;
  /** Houses that nothing moves are left out of the work until something reaches them. */
  sleeps?: true;
  /** Hills behind it, not a skyline. */
  country?: true;
  /** Where its sling stands, in whole metres. */
  sling: number;
  /**
   * The charges at the foot of its tall building and in the air, at size 1. Within walls or under an arch the blast cannot
   * spread, so a small one does there what takes a large one in the open.
   */
  foot: Hit;
  air: Hit;
  /** What the one cut takes out, and how hard a charge goes with it. */
  cut: Readonly<{ from: readonly [number, number]; to: readonly [number, number]; strength: number }>;
}>;
/** The most buildings of a street. */
export const cityMost = 20;
const cityWith = (frame: CityKind): Street => ({
  plans: [carPark(1), officeTower(17.5, frame), brickHouse(40), glassTower(56.5), chimney(73)],
  sling: 7,
  foot: { x: 26.75, y: 2, strength: 2900 },
  air: { x: 49, y: 34, strength: 14000 },
  // Two columns on the side of its neighbours: it topples into them, and the row goes down. With one it is a toss-up.
  cut: { from: [31, 1.7], to: [36, 1.7], strength: 300 },
});
/**
 * All leave room for the ball and the stones: the tall building ends at 36 m, 4 m from the ball, and nothing else as high
 * as the ball stands within 10 m of it; the sling's mast stands in a gap or, in the city, in the open car park; and the crane comes after 78 m.
 * The last one, a whole city, keeps to that 88 m further right, and its crane stands behind a low house.
 */
export const cityStreets: readonly Street[] = [
  cityWith('concrete'),
  cityWith('steel'),
  {
    plans: [
      gableHouse(2, 15, 18, 1.3),
      gableHouse(11, 15, 24, 1.7, 'brick'),
      gableHouse(19, 15, 12, 1.2),
      bellTower(27.5),
      viaduct(41),
    ],
    country: true,
    sling: 10,
    foot: { x: 31.75, y: 1.5, strength: 150 },
    air: { x: 58, y: 19, strength: 6000 },
    // The keystones of the middle arch.
    cut: { from: [58.5, 15], to: [60.5, 15], strength: 600 },
  },
  {
    plans: [hall(7), smokestack(32, 84), silos(42.5, 3), coolingTower(56.5), smokestack(73, 68)],
    sling: 6,
    foot: { x: 64, y: 1, strength: 700 },
    air: { x: 50, y: 26, strength: 5000 },
    // A notch in the tall chimney, which then falls to that side.
    cut: { from: [34.3, 1.5], to: [37, 1.5], strength: 200 },
  },
  {
    plans: [slabHouse(3, 5), slabHouse(11, 6), slabHouse(19, 7), stemTower(27), linkedTowers(53.5)],
    sling: 9,
    foot: { x: 34, y: 1.5, strength: 7000 },
    air: { x: 46, y: 38, strength: 15000 },
    // Half the stem and more, so the tower falls across the thin blocks.
    cut: { from: [30, 1.5], to: [31.9, 1.5], strength: 300 },
  },
  {
    plans: [rampart(7, 36, 'left', 24, 1.6), keep(25.5), gatehouse(42), rampart(60, 36, 'right', 40, 2.9)],
    country: true,
    sling: 6,
    foot: { x: 30.75, y: 1.5, strength: 220 },
    air: { x: 40, y: 14, strength: 6000 },
    // The keep's foot on the side of the gate.
    cut: { from: [31.5, 1.5], to: [35.2, 1.5], strength: 500 },
  },
  {
    // The works, flats and offices, the old houses in the middle, and a castle at the end. Two high-rises stand over them.
    plans: [
      smokestack(3, 84),
      silos(9.5, 3),
      coolingTower(25),
      linkedTowers(43),
      slabHouse(69.5, 9),
      sailTower(77),
      carPark(90.5),
      officeTower(105.5),
      gableHouse(128, 15, 24, 1.7, 'brick'),
      bellTower(139),
      brickHouse(151),
      gableHouse(167, 15, 18, 1.3),
      steppedTower(178.5),
      stemTower(200),
      keep(214),
      gatehouse(229),
    ],
    width: 250,
    crane: 88,
    sleeps: true,
    sling: 97,
    // Between the columns of the tallest tower's hall, as strong as one by hand.
    foot: { x: 186.75, y: 1.4, strength: 1200 },
    air: { x: 137, y: 34, strength: 14000 },
    // The same two columns as in the first street.
    cut: { from: [119, 1.7], to: [124, 1.7], strength: 300 },
  },
];
/** Metres of street that a city's grid spans. */
export const streetWidth = ({ street, ground }: Readonly<Record<string, number>>) =>
  (!ground && cityStreets[street].width) || cityView.width;
export const wholeCity = (params: Readonly<Record<string, number>>) => streetWidth(params) > cityView.width;
export const cityBlock = (split = 1, street = 0) => buildCity(cityStreets[street].plans, split);
/** What the soil is like: how well it sticks, in m²/s² like the stresses, and its stiffness over that of `cityMaterials`. */
export type Soil = Readonly<{ sticks: number; stiff: number }>;
/** A strip of soil on the rock, whose far edges are held. */
type Ground = Readonly<{ left: number; right: number }> & Soil;
/** Metres of soil over the rock, and the side of its largest grains, whatever the houses' pieces measure. */
export const soilDepth = 10;
const gasPieces = 300;
export const soilGrain = 0.4;
type Grain = { x: number; y: number; radius: number };
/**
 * Grains laid one by one, each at the lowest place where it rests on two others, so that the soil starts nearly settled.
 * The last ones are cut to fit under the street or under the lowest cell of the house over them.
 */
function grains({ left, right }: Ground, houses: readonly Plan[], sides: readonly Grain[]) {
  const side = soilGrain,
    most = side / 2,
    ceilings = Array.from({ length: (right - left) / cityPiece }, (_, k) => {
      const x = left + (k + 0.5) * cityPiece,
        house = houses.find((own) => x > own.left && x < own.left + own.columns * cityPiece),
        column = house && Math.floor((x - house.left) / cityPiece),
        low =
          house && Array.from({ length: house.rows }, (__, r) => r).findIndex((r) => house.cell(column!, r));
      return house ? Math.min(soilDepth, house.base! + low! * cityPiece) : soilDepth;
    }),
    fits = ({ x, y, radius }: Grain) =>
      [-0.9, 0, 0.9].every(
        (k) => y + radius <= (ceilings[Math.floor((x + k * radius - left) / cityPiece)] ?? 0),
      ),
    placed = new Map<number, Grain[]>(),
    near = ({ x, y }: Grain) =>
      Array.from(
        { length: 25 },
        (_, k) =>
          placed.get(
            1000 * (Math.floor(y / side) + Math.floor(k / 5) - 2) +
              Math.floor((x - left) / side) +
              (k % 5) -
              2,
          ) ?? [],
      ).flat(),
    made: Grain[] = [],
    place = (grain: Grain) => {
      const key = 1000 * Math.floor(grain.y / side) + Math.floor((grain.x - left) / side);
      placed.set(key, [...(placed.get(key) ?? []), grain]);
    };
  /** Where a grain could lie on two others. */
  let free: Readonly<{ grain: Grain; on: readonly [Grain, Grain] }>[] = [];
  const rest = (a: Grain, b: Grain, radius: number): Grain | undefined => {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      apart = Math.hypot(dx, dy),
      toA = a.radius + radius,
      toB = b.radius + radius,
      along = (apart ** 2 + toA ** 2 - toB ** 2) / (2 * apart),
      up = Math.sqrt(toA ** 2 - along ** 2),
      x = a.x + (along * dx - up * dy) / apart;
    return x >= a.x && x <= b.x ? { x, y: a.y + (along * dy + up * dx) / apart, radius } : undefined;
  };
  const clear = (grain: Grain) =>
    near(grain).every(
      (own) => Math.hypot(own.x - grain.x, own.y - grain.y) > own.radius + grain.radius - 1e-6,
    );
  // Chance goes by a running number: by the places, a rounding error of one browser would grow into another soil.
  let turn = 0;
  /** As large as chance has it, or as the room there allows. */
  const seek = (a: Grain, b: Grain) => {
    for (let radius = most * (1 - uneven * chance(++turn)); radius >= most / 2; radius *= 0.96) {
      const grain = rest(a, b, radius);
      if (grain && fits(grain) && clear(grain)) {
        free.push({ grain, on: [a, b] });
        break;
      }
    }
  };
  const lay = (grain: Grain) => {
    place(grain);
    made.push(grain);
    const met = free.filter(
      (own) => Math.hypot(own.grain.x - grain.x, own.grain.y - grain.y) < own.grain.radius + grain.radius,
    );
    free = free.filter((own) => !met.includes(own));
    met.forEach(({ on }) => seek(...on));
    for (const other of near(grain)) {
      if (other !== grain) {
        seek(...((other.x < grain.x ? [other, grain] : [grain, other]) as [Grain, Grain]));
      }
    }
  };
  sides.forEach(place);
  // A level bed of small grains under every foundation: on the bare soil, a house leans by up to a degree.
  for (const { left: from, columns, base, cell } of houses) {
    const many = Math.floor((columns * cityPiece) / (2 * bedded));
    for (let k = 0; k < many; k++) {
      const along = ((k + 0.5) * columns) / many;
      let low = 0;
      while (!cell(Math.floor(along), low)) {
        low++;
      }
      const grain = { x: from + along * cityPiece, y: base! + low * cityPiece - bedded, radius: bedded };
      place(grain);
      made.push(grain);
    }
  }
  for (let y = most; y < soilDepth; y += side) {
    for (const x of [left + most, right - most]) {
      place({ x, y, radius: most });
      made.push({ x, y, radius: most });
    }
  }
  for (let x = left + side; x < right - side - most;) {
    const radius = most * (1 - uneven * chance(++turn));
    lay({ x: x + radius, y: radius, radius });
    x += 2 * radius;
  }
  while (free.length) {
    lay(free.reduce((low, own) => (own.grain.y < low.grain.y ? own : low)).grain);
  }
  return made.map(({ x, y, radius }) => ({
    x,
    y,
    small: Math.min(255, Math.round(512 * (1 - radius / most))),
    held: x === left + most || x === right - most,
  }));
}
/** The radius of a foundation's bed. */
const bedded = 0.12;
/** How much smaller than the largest grain the smallest is. */
const uneven = 0.4;

/** Rows of a foundation under a house's own, which reach down into the soil. */
const founded = (
  house: Omit<Plan, 'base'>,
  deep: number,
  foundation: (c: number, r: number) => CityKind | undefined,
): Plan => ({
  ...house,
  rows: house.rows + deep,
  base: soilDepth - deep * cityPiece,
  cell: (c, r) => (r < deep ? foundation(c, r) : house.cell(c, r - deep)),
  chunk: (c, r) => (r < deep ? -1 - Math.floor(c / 6) : house.chunk(c, r - deep)),
});
const gabled = (left: number, columns: number, storeys: number, wall: CityKind): Omit<Plan, 'base'> => {
  const tall = 6 * storeys,
    window = (c: number, r: number) =>
      r < tall && c % 5 >= 2 && c % 5 <= 3 && r % 6 >= 2 && r % 6 <= 4 && c < columns - 1;
  return {
    left,
    columns,
    rows: tall + Math.ceil(columns / 4),
    cell(c, r) {
      const roof = Math.max(0, r - tall + 1);
      return c < 2 * roof - 2 || c > columns + 1 - 2 * roof ? undefined : window(c, r) ? 'glass' : wall;
    },
    chunk: (c, r) => (window(c, r) ? 100 * Math.floor(r / 6) + Math.floor(c / 5) : walls(c, r)),
  };
};
const slab = (): CityKind => 'concrete';
/** Flats over a ground floor that is open between its columns. */
const shopHouse = (left: number): Omit<Plan, 'base'> => {
  const window = (c: number, r: number) => c % 4 >= 2 && c % 4 <= 3 && c < 15 && r % 6 >= 2 && r % 6 <= 4;
  return {
    left,
    columns: 17,
    rows: 6 + 4 * 6 + 1,
    cell: (c, r) => {
      if (r < 5) {
        return c % 8 === 0 ? 'concrete' : undefined;
      }
      return r > 5 && r < 30 && r % 6 !== 5 && window(c, r)
        ? 'glass'
        : r % 6 === 5 || r === 30
          ? 'concrete'
          : 'panel';
    },
    chunk: (c, r) =>
      r < 5
        ? c
        : window(c, r) && r % 6 !== 5
          ? 100_000 + 100 * Math.floor(r / 6) + Math.floor(c / 4)
          : walls(c, r),
  };
};
/** Loose and firm soil to dig in, where a cut in the firm one stands a few metres high; then soft and stiff soil to shake. */
export const soils: readonly Soil[] = [
  { sticks: 1.5, stiff: 1 },
  { sticks: 15, stiff: 1 },
  { sticks: 5, stiff: 0.5 },
  { sticks: 40, stiff: 3 },
];
/** Lower houses, each on a foundation of its own in the soil. */
const soilHouses: readonly Plan[] = [
  // Brick on a strip.
  founded(gabled(6, 21, 2, 'brick'), 2, slab),
  // A frame over a cellar with walls of its own.
  founded(
    {
      left: 23,
      columns: 25,
      rows: 5 * 6,
      ...framed('concrete', 8, 6, (_, r) => (r < 2 ? 'panel' : 'glass')),
    },
    6,
    (c, r) => (r < 1 || c < 1 || c > 23 || r > 4 || c % 8 === 0 ? 'concrete' : undefined),
  ),
  // A light house on a slab.
  founded(gabled(43, 16, 1, 'panel'), 1, slab),
  // A slim tower of brick on a short slab.
  founded(
    {
      left: 58,
      columns: 13,
      rows: 24,
      cell: (c) => (c > 1 && c < 11 ? 'brick' : undefined),
      chunk: walls,
    },
    2,
    slab,
  ),
];
/** A street for an earthquake: each house has its own way to fail. */
const quakeHouses: readonly Plan[] = [
  // Brick walls on a strip.
  founded(gabled(5, 19, 2, 'brick'), 2, slab),
  // Flats over a ground floor that is open between its columns.
  founded(shopHouse(19), 3, slab),
  // A concrete frame over a cellar.
  founded(
    {
      left: 32,
      columns: 25,
      rows: 6 * 6,
      ...framed('concrete', 8, 6, (_, r) => (r < 2 ? 'panel' : 'glass')),
    },
    6,
    (c, r) => (r < 1 || c < 1 || c > 23 || r > 4 || c % 8 === 0 ? 'concrete' : undefined),
  ),
  // A light house on a slab.
  founded(gabled(49, 16, 1, 'panel'), 1, slab),
  // A slim tower of brick on a short slab.
  founded(
    { left: 63, columns: 11, rows: 36, cell: (c) => (c > 1 && c < 9 ? 'brick' : undefined), chunk: walls },
    2,
    slab,
  ),
];
/** Where the soil's held edges are. */
export const soilEdges = { left: -18, right: 88 } as const;
const plansOnSoil = (street: number) => (street ? quakeHouses : soilHouses);
/** On soil there are two streets: 0 to dig under, any other for an earthquake. */
export const soilStreet = (split: number, soil: Soil, street = 0) =>
  buildCity(plansOnSoil(street), split, { ...soilEdges, ...soil });
/** What shows of each building over the street, in metres. */
export const cityOutlines = (street: number, ground: number) =>
  (ground ? plansOnSoil(street) : cityStreets[street].plans).map(
    ({ left, columns, rows, base = soilDepth }) => ({
      left,
      width: columns * cityPiece,
      height: base + rows * cityPiece - soilDepth,
    }),
  );
