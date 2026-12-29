/**
 * Snow on a mountainside, seen from the side: material points on a grid (MLS-MPM, Hu et al. 2018) with one law for the
 * slab, the weak layer and the debris, the cohesive Cam clay of Gaume et al. (Nature Communications 9, 3047, 2018).
 * Metres, seconds, pascals; x to the right and y up from the picture's lower left corner; plane strain, per metre of depth.
 * The mountain is on the right. The laws, the numbers and the snow as it lies; fields/avalanche.wgsl moves it.
 */
export const snowGravity = 9.81;

/** The law. Set after the tables of Gaume 2018 and Li et al. 2020 (The Cryosphere 14, 3381) unless named otherwise. */
export interface Snow {
  density: number;
  young: number;
  /** What it bears pressed from all sides before it is crushed, and the share of that it bears pulled. */
  strength: number;
  cohesion: number;
  /** Slope of the critical state: in plane strain, broken snow rubs with `friction` / √3. */
  friction: number;
  /** How fast it gets harder as it is packed. */
  hardening: number;
  /** A weak layer: how much it is crushed before it lets go, and how far its room then falls in. 0 for other snow. */
  brittle: number;
  collapse: number;
}
/** 1 MPa is softer than such snow is (3 to 6.5 MPa in Li 2020): the crack runs at half its speed, the rest looks alike. */
const young = 1e6;
export const slabSnow: Snow = {
  density: 250,
  young,
  strength: 25_000,
  // Stiff and brittle enough to part into blocks, which ride a while and crumble as they knock (set by trial).
  cohesion: 0.3,
  friction: 1.2,
  hardening: 30,
  brittle: 0,
  collapse: 0,
};
/** As stiff for its weight as the slab, so both allow the same step (set). */
const weakSnow: Snow = {
  density: 100,
  young: 0.4 * young,
  strength: 24_000,
  cohesion: 0.2,
  friction: 1,
  hardening: 10,
  brittle: 1e-3,
  collapse: 0.3,
};
/** Old snow under the weak layer, and where the slab is well frozen to it: at its ends, which taper off (set). */
const frozenSnow: Snow = { ...weakSnow, strength: 100_000 };
/** What a point is made of, by its number in fields/avalanche.wgsl. */
export const snowKinds = ['slab', 'weak', 'frozen'] as const;
const wallHalf = 0.5,
  wallBears = 100_000,
  /** A wall stands by its weight: where the ground falls away it bears less, and nothing on a slope as steep as this. */
  wallHolds = 0.5;
const poisson = 0.3;
/** Of the resistance to shear over that to pressing. */
export const shearShare = 1 - 2 * poisson;
export const bulkOf = (snow: Snow) => snow.young / (2 * (1 + poisson) * (1 - 2 * poisson));

/** A straight slope from the right edge, an arc and level ground from `foot` metres left of that edge on. */
export interface Slope {
  angle: number;
  foot: number;
  radius: number;
}
/**
 * What snow can break: spruces, which it flows round, so that they only brake it, and a hut and a wall, which it cannot enter
 * while they stand. `half` is how far each reaches to both sides at its foot, `bears` the push that breaks it, in
 * newtons per metre of depth: set for this small slope and lower than for a grown spruce or a real hut.
 */
export interface Stand {
  kind: 'tree' | 'hut' | 'wall';
  x: number;
  height: number;
  half: number;
  bears: number;
}
/** Braking per metre of way (set): among the boughs of a standing spruce, of a fallen one, and in what is left of a hut or a wall. */
export const standBrake = { tree: 0.12, fallen: 0.03, ruin: 0.4 } as const;
/** Seconds over which a push is felt (set). */
export const standSlow = 0.1;
export interface SnowSetup {
  width: number;
  height: number;
  cell: number;
  slope: Slope;
  /** Where the slab lies, along the slope from the right edge, how thick it is, the weak layer under it, the old snow
   * under that, on whose even surface it breaks, and how long its tapered ends are. */
  slab: { from: number; to: number; thick: number; weak: number; old: number; taper: number };
  /** In the order of `snowKinds`. */
  snows: readonly [Snow, Snow, Snow];
  /** Of loose snow on the ground. What is still frozen on does not slide. */
  bedFriction: number;
  /** The middle of a dam of earth, which never gives way, or undefined. */
  dam: number | undefined;
  stands: readonly Stand[];
  /** Share of the time an elastic wave needs for a cell. */
  courant: number;
}

/** Metres: what the picture shows, the ground under the level part, and how high the mountain rises over that at the right edge. */
export const snowView = { width: 72, height: 40.8, ground: 4, rise: 32 } as const;
/** Low enough to be overrun where the snow comes fast or piles up (set by trial). */
export const barrierHeight = 3;
/** What can stand in the way, in the order of the row's `barrier`. */
export const snowBarriers = ['none', 'wall', 'dam'] as const;
export interface SnowParams {
  /** Degrees. */
  angle: number;
  /** Of the weak layer, in kPa. */
  strength: number;
  barrier: number;
  /** Where the barrier stands, metres from the left edge. */
  place: number;
}
/** The wood in front of the hut: where each spruce stands and how tall it is, in metres. */
const wood = [
  [16.2, 9.5],
  [17.9, 7.2],
  [19.8, 11.5],
  [21.4, 8.4],
  [23.3, 10.6],
  [25.1, 6.8],
] as const;
/** The scene's mountain. The level ground begins where the slope has come down, so a gentle one starts lower. */
export function snowSetupOf(params: SnowParams, cell = 0.1): SnowSetup {
  const a = (params.angle * Math.PI) / 180,
    radius = 12,
    foot = Math.min(50, (snowView.rise - radius * (1 - Math.cos(a))) / Math.tan(a) + radius * Math.sin(a)),
    long = (foot - radius * Math.sin(a)) / Math.cos(a),
    kind = snowBarriers[params.barrier]!,
    stands = groundAt({ slope: { angle: params.angle, foot, radius }, width: snowView.width }, params.place);
  return {
    width: snowView.width,
    height: snowView.height,
    cell,
    slope: { angle: params.angle, foot, radius },
    slab: { from: 4, to: long - 4, thick: 2.5, weak: 0.3, old: 0.3, taper: 7 },
    snows: [slabSnow, { ...weakSnow, strength: 1000 * params.strength }, frozenSnow],
    bedFriction: 0.42,
    dam: kind === 'dam' ? params.place : undefined,
    stands: [
      { kind: 'hut', x: 10.6, height: 4.6, half: 2.6, bears: 5000 },
      ...wood.map(([x, height]) => ({ kind: 'tree', x, height, half: 0.6, bears: 120 * height }) as const),
      ...(kind === 'wall'
        ? [
            {
              kind,
              x: params.place,
              height: barrierHeight,
              half: wallHalf,
              bears: wallBears * Math.max(0.05, stands.ny + stands.nx / wallHolds),
            },
          ]
        : []),
    ],
    courant: 0.4,
  };
}

/** Height of the ground, and the way out of it. */
export function groundAt(
  { slope: s, width }: Pick<SnowSetup, 'slope' | 'width'>,
  x: number,
): { height: number; nx: number; ny: number } {
  const a = (s.angle * Math.PI) / 180,
    away = width - x,
    // The arc touches the level ground at `foot` and the slope at its other end.
    end = s.foot - s.radius * Math.sin(a);
  if (away >= s.foot) {
    return { height: snowView.ground, nx: 0, ny: 1 };
  }
  if (away >= end) {
    const nx = (away - s.foot) / s.radius,
      ny = Math.sqrt(1 - nx * nx);
    return { height: snowView.ground + s.radius * (1 - ny), nx, ny };
  }
  return {
    height: snowView.ground + s.radius * (1 - Math.cos(a)) + (end - away) * Math.tan(a),
    nx: -Math.sin(a),
    ny: Math.cos(a),
  };
}
/** A place `along` the slope from where it leaves the picture on the right and `out` of the ground, and back. */
export function onSlope(setup: SnowSetup, along: number, out: number): readonly [number, number] {
  const a = (setup.slope.angle * Math.PI) / 180,
    top = groundAt(setup, setup.width).height;
  return [
    setup.width - along * Math.cos(a) - out * Math.sin(a),
    top - along * Math.sin(a) + out * Math.cos(a),
  ];
}
export function toSlope(setup: SnowSetup, x: number, y: number): readonly [number, number] {
  const a = (setup.slope.angle * Math.PI) / 180,
    away = setup.width - x,
    up = y - groundAt(setup, setup.width).height;
  return [away * Math.cos(a) - up * Math.sin(a), away * Math.sin(a) + up * Math.cos(a)];
}

export const snowTile = 8;
/** Snow slower than this, m/s, for this long, s, is at rest and is left out until a neighbour moves (set). */
export const snowStill = 0.01,
  snowPatience = 0.25;

/** The grid over the picture, and the longest step: a share of what an elastic wave needs for a cell. */
export function snowGridOf(setup: SnowSetup) {
  const h = setup.cell,
    wave = Math.max(...setup.snows.map((s) => Math.sqrt((bulkOf(s) * (1 + shearShare)) / s.density)));
  return {
    h,
    nx: Math.ceil(setup.width / h / snowTile) * snowTile,
    ny: Math.ceil(setup.height / h / snowTile) * snowTile,
    dt: (setup.courant * h) / wave,
    /** Of a point, per metre of depth: four lie in a cell. */
    volume: (h / 2) ** 2,
  };
}
/** How packed snow of a kind is: the logarithm of its plastic change of volume. */
export const packedOf = (snow: Snow) => -Math.asinh(snow.strength / bulkOf(snow)) / snow.hardening;

/** The snow as it lies: points in rows along the slope, with the strain of an endless slab at rest. */
export function laySnow(setup: SnowSetup) {
  const a = (setup.slope.angle * Math.PI) / 180,
    co = Math.cos(a),
    si = Math.sin(a),
    { from, to, thick, weak: thin, old, taper } = setup.slab,
    gap = setup.cell / 2,
    under = old + thin,
    [slab, soft] = setup.snows,
    x: number[] = [],
    y: number[] = [],
    kind: number[] = [],
    strain: number[] = [],
    /** Where each lies: along the slope and out of the ground. */
    alongs: number[] = [],
    outs: number[] = [];
  for (let i = 0; i * gap < to - from; i++) {
    for (let j = 0; j < Math.round((thick + under) / gap); j++) {
      const along = from + (i + 0.5) * gap,
        out = (j + 0.5) * gap,
        end = Math.min(1, (along - from) / taper, (to - along) / taper);
      if (out > under + thick * end) {
        continue;
      }
      const [px, py] = onSlope(setup, along, out),
        k = out > under ? 0 : out < old || end < 1 ? 2 : 1,
        bulk = bulkOf(setup.snows[k]),
        // Carried by what lies on it and held back by shear.
        load =
          snowGravity *
          (slab.density * Math.min(thick * end, under + thick * end - out) +
            soft.density * Math.max(0, under - out)),
        down = -load * co,
        side = (down * poisson) / (1 - poisson),
        pull = load * si,
        sxx = side * co * co + down * si * si + 2 * pull * co * si,
        syy = side * si * si + down * co * co - 2 * pull * co * si,
        sxy = (side - down) * co * si - pull * (co * co - si * si),
        mean = (sxx + syy) / (4 * bulk),
        g = 2 * shearShare * bulk;
      x.push(px);
      y.push(py);
      kind.push(k);
      alongs.push(along);
      outs.push(out);
      strain.push(2 * (mean + (sxx - syy) / 2 / g), (2 * sxy) / g, 2 * (mean - (sxx - syy) / 2 / g));
    }
  }
  return { count: x.length, x, y, kind, strain, along: alongs, out: outs };
}

/** For each node how deep it lies in the ground or a barrier, the way out, and 1 + which stand is there, or 0. */
export function snowGround(setup: SnowSetup): Float32Array<ArrayBuffer> {
  const { nx, ny, h } = snowGridOf(setup),
    out = new Float32Array(4 * nx * ny),
    { dam, stands } = setup,
    feet = stands.map((s) => groundAt(setup, s.x).height),
    foot = dam === undefined ? 0 : groundAt(setup, dam).height;
  for (let i = 0; i < nx; i++) {
    const x = i * h,
      g = groundAt(setup, x),
      which = stands.findLastIndex((s) => Math.abs(x - s.x) < s.half),
      top = which < 0 ? 0 : feet[which]! + stands[which]!.height;
    for (let j = 0; j < ny; j++) {
      const n = 4 * (j * nx + i),
        y = j * h,
        deep = (g.height - y) * g.ny,
        // The sides of a dam rise at 45 degrees.
        inDam = dam === undefined ? 0 : Math.SQRT1_2 * (foot + barrierHeight - y - Math.abs(x - dam)),
        lies = inDam > 0 && inDam > deep;
      out[n] = lies ? inDam : deep;
      out[n + 1] = lies ? Math.SQRT1_2 * (Math.sign(x - dam!) || 1) : g.nx;
      out[n + 2] = lies ? Math.SQRT1_2 : g.ny;
      out[n + 3] = !lies && y < top ? 1 + which : 0;
    }
  }
  return out;
}
