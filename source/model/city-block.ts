/** Materials a piece can be made of, in the order the shader knows them. */
export const cityKinds = ['concrete', 'steel', 'glass', 'brick', 'panel', 'soil'] as const;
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
   * How much of a charge it keeps off what lies behind. A pane or a thin wall lies in the picture's plane: most goes
   * past it, and breaks it on the way.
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

/** Metres: the side of a coarse piece, and the stretch of street the picture is made for, with the ground's height in it. */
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
 * The sling in metres and seconds: where a stone waits in it, how far it can be pulled, the least pull that throws,
 * which is also how near its middle it lets go, and how hard it draws the stone back for each metre, over the stone's
 * mass, whatever its size.
 */
export const citySling = { x: 7, y: 24, reach: 6, least: 2, pull: 28 } as const;
/** Heavy bodies at once: one ball, or this many stones before the oldest goes back into the sling. */
export const cityBodies = 8;

/** Where a stone let go in the sling flies: every 0.1 s from there, for so many seconds after it is free. */
export function throwPath(
  { x, y, vx, vy }: Readonly<{ x: number; y: number; vx: number; vy: number }>,
  seconds: number,
) {
  const dt = 0.002,
    path = [{ x, y }];
  let free: number | undefined;
  for (let k = 1; k * dt < 3 && (free === undefined || (k - free) * dt < seconds); k++) {
    const dx = citySling.x - x,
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
  /** Of glass, four numbers each: the place its pane cracks from in coarse pieces, the turn of the cracks, its shard. */
  readonly pane: Float32Array;
  /** 1 for the footing, which never moves. */
  readonly fixed: Uint8Array;
  /** How much smaller than its kind's a loose piece is, in 255ths of a half: no two grains of soil are alike. */
  readonly small: Uint8Array;
  readonly right: Int32Array;
  readonly up: Int32Array;
  /** Strength of the joints to the right and up, over the material's; of soil how well it sticks, in m²/s². */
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
}>;

/** Inside a chunk joints hold this much more than between chunks. */
const whole = 3.5;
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
      made = (c: number, r: number) => plan.cell(coarse(c), coarse(r)),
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
        pane.push(0, 0, 0, -1);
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
          (together ? whole : 1) *
          (0.35 + 0.6 * chance(plan.chunk(coarse(glass[0]), coarse(glass[1])), b, 3) ** 2)
        );
      }
      const together =
        r >= 0 &&
        made(c, r) === made(c2, r2) &&
        plan.chunk(coarse(c), coarse(r)) === plan.chunk(coarse(c2), coarse(r2));
      return (together ? whole : 1) * scale * (0.75 + 0.5 * chance(c + c2, r + r2, b));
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
    tough.push(ground!.sticks, 0);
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

/** Where the street is hit, at size 1: a charge at the foot of the tall building, and a column cut with a small charge. */
export const cityHits = {
  foot: { x: 26.75, y: 2, strength: 1800 },
  cut: { from: [22.25, 0.6], to: [22.25, 2.8], strength: 600 },
} as const;
/** A strip of soil on the rock, whose far edges are held; `sticks` in m²/s² like the stresses. */
type Ground = Readonly<{ left: number; right: number; sticks: number }>;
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
/** How well loose and firm soil sticks, in m²/s²: a cut in firm soil stands a few metres high. */
export const soilSticks = [1.5, 15] as const;
/** A street of lower houses, each on a foundation of its own in the soil. */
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
/** Where the soil's held edges are. */
export const soilEdges = { left: -10, right: 88 } as const;
export const soilStreet = (split: number, sticks: number) =>
  buildCity(soilHouses, split, { ...soilEdges, sticks });
/** What shows of each house over the street: its middle, width and height in metres. */
export const soilOutlines = soilHouses.map(
  ({ left, columns, rows, base }) =>
    [left + (columns * cityPiece) / 2, columns * cityPiece, base! + rows * cityPiece - soilDepth] as const,
);

/** The street from left to right; `frame` is what the concrete tower is built of. */
export const cityBlock = (split = 1, frame: CityKind = 'concrete') =>
  buildCity([carPark(1), officeTower(17.5, frame), brickHouse(40), glassTower(56.5), chimney(73)], split);
