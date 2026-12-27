/**
 * Snow on a mountainside, seen from the side: material points on a grid (MLS-MPM, Hu et al. 2018) with one law for the
 * slab, the weak layer and the debris, the cohesive Cam clay of Gaume et al. (Nature Communications 9, 3047, 2018).
 * Metres, seconds, pascals; x to the right and y up from the picture's lower left corner; plane strain, per metre of depth.
 * The mountain is on the right. The scene runs fields/avalanche.wgsl; `snowslide` below is the same on the processor, which
 * tests and tuning use.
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

/** log(1 + x) and e^x - 1 for small x without losing digits, as the graphics chip has neither. */
function log1(x: number): number {
  const t = x / (2 + x),
    s = t * t;
  return 2 * t * (1 + s * (1 / 3 + s * (0.2 + s / 7)));
}
function exp1(x: number): number {
  return x * (1 + (x / 2) * (1 + (x / 3) * (1 + (x / 4) * (1 + x / 5))));
}

/** The pressure and shear that snow of this hardness bears, nearest to those tried in the sense of the flow rule. */
export function yieldTo(
  p: number,
  q: number,
  hard: number,
  cohesion: number,
  friction: number,
  bulk: number,
  shear: number,
): readonly [number, number] {
  if (hard <= 0) {
    return [0, 0];
  }
  const mm = friction * friction,
    c = 1 + 2 * cohesion,
    middle = ((1 - cohesion) * hard) / 2;
  const over = c * q * q + mm * (p + cohesion * hard) * (p - hard);
  if (over <= 0) {
    return [p, q];
  }
  // Both run to the middle of the ellipse as `g` grows, so Newton's steps never pass the edge.
  const a = 2 * mm,
    b = (6 * c * shear) / bulk;
  const half = ((1 + cohesion) * hard) / 2,
    edge = mm * half * half;
  let g = 0;
  for (let k = 0; k < 12; k++) {
    const u = 1 / (1 + a * g),
      w = 1 / (1 + b * g),
      dp = (p - middle) * u,
      dq = q * w;
    const f = c * dq * dq + mm * dp * dp - edge;
    if (f < 1e-4 * edge) {
      break;
    }
    g += f / (2 * (c * dq * dq * b * w + mm * dp * dp * a * u));
  }
  return [middle + (p - middle) / (1 + a * g), q / (1 + b * g)];
}

export interface SnowSim {
  readonly count: number;
  readonly dt: number;
  readonly nx: number;
  readonly ny: number;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  /** 1 in the weak layer, 2 where that is frozen on, 0 in the slab. */
  readonly weak: Uint8Array;
  /** 1 once a weak point has broken, or once other snow has been torn open. */
  readonly broken: Uint8Array;
  /** Natural log of the plastic change of volume, whose negative makes snow hard. */
  readonly swell: Float32Array;
  readonly mass: Float32Array;
  /** The elastic left Cauchy-Green strain less one: xx, xy, yy. */
  readonly strain: Float32Array;
  readonly awake: Uint8Array;
  /** Per stand: the push it feels, N per metre of depth, and when it broke, or -1. */
  readonly felt: Float32Array;
  readonly brokenAt: Float32Array;
  readonly time: number;
  /** Point updates so far. */
  readonly work: number;
  step(times: number, damping?: number): void;
  /** Breaks the weak layer in reach of a place, as a saw does. */
  cut(x: number, y: number, radius: number): void;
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

export function snowslide(setup: SnowSetup): SnowSim {
  const { h, nx, ny, dt, volume } = snowGridOf(setup),
    inv = 1 / h,
    { snows } = setup,
    bulk = snows.map(bulkOf),
    shear = bulk.map((k) => k * shearShare),
    laid = laySnow(setup),
    { count } = laid;
  const px = new Float32Array(laid.x),
    py = new Float32Array(laid.y),
    vx = new Float32Array(count),
    vy = new Float32Array(count),
    c = new Float32Array(4 * count),
    b = new Float32Array(laid.strain),
    weak = new Uint8Array(laid.kind),
    broken = new Uint8Array(count),
    firm = snows.map(packedOf),
    swell = new Float32Array(laid.kind.map((k) => firm[k]!)),
    mass = new Float32Array(laid.kind.map((k) => snows[k]!.density * volume));

  const nodes = nx * ny,
    gm = new Float32Array(nodes),
    gx = new Float32Array(nodes),
    gy = new Float32Array(nodes),
    gb = new Float32Array(nodes);
  const ground = snowGround(setup),
    push = new Float32Array(setup.stands.length),
    felt = new Float32Array(setup.stands.length),
    brokenAt = new Float32Array(setup.stands.length).fill(-1);

  const tile = snowTile,
    tx = nx / tile,
    ty = ny / tile,
    tiles = tx * ty,
    awake = new Uint8Array(tiles).fill(1),
    rested = new Float32Array(tiles),
    fast = new Float32Array(tiles),
    near = new Uint8Array(tiles),
    used = new Uint8Array(tiles);
  let time = 0,
    work = 0;
  const tileOf = (i: number) =>
    Math.min(ty - 1, Math.max(0, Math.floor((py[i]! * inv) / tile))) * tx +
    Math.min(tx - 1, Math.max(0, Math.floor((px[i]! * inv) / tile)));

  function ring(source: Uint8Array, into: Uint8Array): void {
    for (let j = 0; j < ty; j++) {
      for (let i = 0; i < tx; i++) {
        let any = 0;
        for (let v = Math.max(0, j - 1); v <= Math.min(ty - 1, j + 1); v++) {
          for (let u = Math.max(0, i - 1); u <= Math.min(tx - 1, i + 1); u++) {
            any |= source[v * tx + u]!;
          }
        }
        into[j * tx + i] = any;
      }
    }
  }

  function wake(x: number, y: number): void {
    const i = Math.floor((x * inv) / tile),
      j = Math.floor((y * inv) / tile);
    for (let v = Math.max(0, j - 1); v <= Math.min(ty - 1, j + 1); v++) {
      for (let u = Math.max(0, i - 1); u <= Math.min(tx - 1, i + 1); u++) {
        awake[v * tx + u] = 1;
        rested[v * tx + u] = 0;
      }
    }
  }

  function once(damping: number): void {
    ring(awake, near);
    ring(near, used);
    for (let t = 0; t < tiles; t++) {
      if (!used[t]) {
        continue;
      }
      const i0 = (t % tx) * tile,
        j0 = Math.floor(t / tx) * tile;
      for (let j = j0; j < j0 + tile; j++) {
        const n = j * nx + i0;
        gm.fill(0, n, n + tile);
        gx.fill(0, n, n + tile);
        gy.fill(0, n, n + tile);
        gb.fill(0, n, n + tile);
      }
    }
    const scale = -dt * volume * 4 * inv * inv;
    for (let i = 0; i < count; i++) {
      if (!near[tileOf(i)]) {
        continue;
      }
      const k = weak[i]!,
        m = mass[i]!,
        x = px[i]! * inv,
        y = py[i]! * inv,
        bi = Math.floor(x - 0.5),
        bj = Math.floor(y - 0.5),
        fx = x - bi,
        fy = y - bj;
      if (bi < 0 || bj < 0 || bi > nx - 3 || bj > ny - 3) {
        continue;
      }
      // Stress from the strain: Hencky's law, along the strain's own axes.
      const xx = b[3 * i]!,
        xy = b[3 * i + 1]!,
        yy = b[3 * i + 2]!,
        mid = (xx + yy) / 2,
        dif = (xx - yy) / 2,
        rad = Math.sqrt(dif * dif + xy * xy),
        e1 = 0.5 * log1(mid + rad),
        e2 = 0.5 * log1(mid - rad),
        iso = bulk[k]! * (e1 + e2),
        dev = shear[k]! * (e1 - e2),
        cs = rad > 1e-12 ? dif / rad : 0,
        sn = rad > 1e-12 ? xy / rad : 0,
        axx = scale * (iso + dev * cs) + m * c[4 * i]!,
        axy = scale * dev * sn + m * c[4 * i + 1]!,
        ayx = scale * dev * sn + m * c[4 * i + 2]!,
        ayy = scale * (iso - dev * cs) + m * c[4 * i + 3]!;
      const wx0 = 0.5 * (1.5 - fx) * (1.5 - fx),
        wx1 = 0.75 - (fx - 1) * (fx - 1),
        wx2 = 0.5 * (fx - 0.5) * (fx - 0.5),
        wy0 = 0.5 * (1.5 - fy) * (1.5 - fy),
        wy1 = 0.75 - (fy - 1) * (fy - 1),
        wy2 = 0.5 * (fy - 0.5) * (fy - 0.5);
      const mx = m * vx[i]!,
        my = m * vy[i]!,
        held = k && !broken[i] ? m : 0;
      for (let v = 0; v < 3; v++) {
        const wv = v === 0 ? wy0 : v === 1 ? wy1 : wy2,
          dy = (v - fy) * h;
        for (let u = 0; u < 3; u++) {
          const w = wv * (u === 0 ? wx0 : u === 1 ? wx1 : wx2),
            dx = (u - fx) * h,
            n = (bj + v) * nx + bi + u;
          gm[n] = gm[n]! + w * m;
          gx[n] = gx[n]! + w * (mx + axx * dx + axy * dy);
          gy[n] = gy[n]! + w * (my + ayx * dx + ayy * dy);
          gb[n] = gb[n]! + w * held;
        }
      }
    }
    push.fill(0);
    const keep = 1 - damping * dt;
    for (let t = 0; t < tiles; t++) {
      if (!used[t]) {
        continue;
      }
      const i0 = (t % tx) * tile,
        j0 = Math.floor(t / tx) * tile;
      for (let j = j0; j < j0 + tile; j++) {
        for (let i = i0; i < i0 + tile; i++) {
          const n = j * nx + i,
            m = gm[n]!;
          if (m <= 0) {
            continue;
          }
          let u = (gx[n]! / m) * keep,
            v = (gy[n]! / m) * keep - snowGravity * dt;
          const s = ground[4 * n + 3]! - 1;
          if (s >= 0) {
            const tree = setup.stands[s]!.kind === 'tree',
              stands = brokenAt[s]! < 0,
              brake = stands ? standBrake.tree : tree ? standBrake.fallen : standBrake.ruin,
              less = !tree && stands ? 0 : 1 / (1 + brake * dt * Math.sqrt(u * u + v * v));
            push[s] = push[s]! + (m * Math.abs(u) * (1 - less)) / dt;
            u *= less;
            v *= less;
          }
          if (ground[4 * n]! > 0) {
            const nxo = ground[4 * n + 1]!,
              nyo = ground[4 * n + 2]!,
              into = u * nxo + v * nyo;
            if (gb[n]! > 0.5 * m) {
              u = v = 0;
            } else if (into < 0) {
              const sx = u - into * nxo,
                sy = v - into * nyo,
                slide = Math.sqrt(sx * sx + sy * sy),
                left = slide > 0 ? Math.max(0, 1 + (setup.bedFriction * into) / slide) : 0;
              u = sx * left;
              v = sy * left;
            }
          }
          if (i < 2 || i > nx - 3) {
            u = 0;
          }
          gx[n] = u;
          gy[n] = v;
        }
      }
    }
    for (let s = 0; s < push.length; s++) {
      felt[s] = felt[s]! + (push[s]! - felt[s]!) * Math.min(1, dt / standSlow);
      if (brokenAt[s]! < 0 && felt[s]! > setup.stands[s]!.bears) {
        brokenAt[s] = time;
      }
    }
    fast.fill(0);
    for (let i = 0; i < count; i++) {
      const t0 = tileOf(i);
      if (!awake[t0]) {
        continue;
      }
      work++;
      const x = px[i]! * inv,
        y = py[i]! * inv,
        bi = Math.floor(x - 0.5),
        bj = Math.floor(y - 0.5),
        fx = x - bi,
        fy = y - bj;
      if (bi < 0 || bj < 0 || bi > nx - 3 || bj > ny - 3) {
        continue;
      }
      const wx0 = 0.5 * (1.5 - fx) * (1.5 - fx),
        wx1 = 0.75 - (fx - 1) * (fx - 1),
        wx2 = 0.5 * (fx - 0.5) * (fx - 0.5),
        wy0 = 0.5 * (1.5 - fy) * (1.5 - fy),
        wy1 = 0.75 - (fy - 1) * (fy - 1),
        wy2 = 0.5 * (fy - 0.5) * (fy - 0.5);
      let u0 = 0,
        v0 = 0,
        cxx = 0,
        cxy = 0,
        cyx = 0,
        cyy = 0;
      for (let v = 0; v < 3; v++) {
        const wv = v === 0 ? wy0 : v === 1 ? wy1 : wy2,
          dy = v - fy;
        for (let u = 0; u < 3; u++) {
          const w = wv * (u === 0 ? wx0 : u === 1 ? wx1 : wx2),
            dx = u - fx,
            n = (bj + v) * nx + bi + u,
            gu = w * gx[n]!,
            gv = w * gy[n]!;
          u0 += gu;
          v0 += gv;
          cxx += gu * dx;
          cxy += gu * dy;
          cyx += gv * dx;
          cyy += gv * dy;
        }
      }
      const f = 4 * inv;
      cxx *= f;
      cxy *= f;
      cyx *= f;
      cyy *= f;
      vx[i] = u0;
      vy[i] = v0;
      c[4 * i] = cxx;
      c[4 * i + 1] = cxy;
      c[4 * i + 2] = cyx;
      c[4 * i + 3] = cyy;
      px[i] = px[i]! + dt * u0;
      py[i] = py[i]! + dt * v0;
      fast[t0] = Math.max(fast[t0]!, u0 * u0 + v0 * v0);
      strain(i, dt * cxx, dt * cxy, dt * cyx, dt * cyy);
    }
    time += dt;
    let woken = false;
    const next = near; // reused
    next.fill(0);
    for (let t = 0; t < tiles; t++) {
      if (!awake[t]) {
        continue;
      }
      if (fast[t]! > snowStill ** 2) {
        rested[t] = 0;
        next[t] = 1;
        woken = true;
      } else {
        rested[t] = rested[t]! + dt;
      }
    }
    if (woken) {
      ring(next, used);
      for (let t = 0; t < tiles; t++) {
        if (used[t]) {
          [awake[t], rested[t]] = [1, 0];
        }
      }
    }
    for (let t = 0; t < tiles; t++) {
      if (rested[t]! > snowPatience) {
        awake[t] = 0;
      }
    }
  }

  /** Strains a point by a step's gradient of motion and lets it yield. */
  function strain(i: number, gxx: number, gxy: number, gyx: number, gyy: number): void {
    const k = weak[i]!,
      s = snows[k]!,
      K = bulk[k]!,
      G = shear[k]!,
      xx = b[3 * i]!,
      xy = b[3 * i + 1]!,
      yy = b[3 * i + 2]!;
    // (1 + g)(1 + b)(1 + g)ᵀ less one, with r = (1 + g) b.
    const r0 = xx + gxx * xx + gxy * xy,
      r1 = xy + gxx * xy + gxy * yy,
      r2 = xy + gyx * xx + gyy * xy,
      r3 = yy + gyx * xy + gyy * yy;
    const nxx = r0 + 2 * gxx + (gxx * gxx + gxy * gxy) + r0 * gxx + r1 * gxy,
      nxy = r1 + gxy + gyx + (gxx * gyx + gxy * gyy) + r0 * gyx + r1 * gyy,
      nyy = r3 + 2 * gyy + (gyx * gyx + gyy * gyy) + r2 * gyx + r3 * gyy;
    const mid = (nxx + nyy) / 2,
      dif = (nxx - nyy) / 2,
      rad = Math.sqrt(dif * dif + nxy * nxy),
      e1 = 0.5 * log1(mid + rad),
      e2 = 0.5 * log1(mid - rad),
      sum = e1 + e2,
      gap2 = e1 - e2;
    const crushed = weak[i] && broken[i],
      cohesion = crushed ? 0 : s.cohesion,
      hard = K * Math.sinh(s.hardening * Math.max(-swell[i]!, 0)),
      p = -K * sum,
      q = Math.sqrt(3) * G * gap2;
    const [p1, q1] = yieldTo(p, q, hard, cohesion, s.friction, K, G);
    if (p1 === p && q1 === q) {
      b[3 * i] = nxx;
      b[3 * i + 1] = nxy;
      b[3 * i + 2] = nyy;
      return;
    }
    const sum1 = -p1 / K,
      half1 = q1 / (Math.sqrt(3) * G) / 2,
      l1 = exp1(sum1 + 2 * half1),
      l2 = exp1(sum1 - 2 * half1),
      m1 = (l1 + l2) / 2,
      d1 = (l1 - l2) / 2,
      cs = rad > 1e-12 ? dif / rad : 0,
      sn = rad > 1e-12 ? nxy / rad : 0;
    b[3 * i] = m1 + d1 * cs;
    b[3 * i + 1] = d1 * sn;
    b[3 * i + 2] = m1 - d1 * cs;
    const flow = sum - sum1;
    if (k && !broken[i]) {
      // Any crushing or opening breaks bonds; with the last one the room between the grains falls in.
      swell[i] = swell[i]! + Math.abs(flow) * (-firm[k]! / s.brittle);
      if (swell[i]! >= 0) {
        breakAt(i);
      }
    } else {
      swell[i] = swell[i]! + flow;
      if (swell[i]! > 0) {
        broken[i] = 1;
      }
    }
  }
  function breakAt(i: number): void {
    broken[i] = 1;
    swell[i] = snows[1].collapse;
    b.fill(0, 3 * i, 3 * i + 3);
  }

  return {
    count,
    dt,
    nx,
    ny,
    px,
    py,
    vx,
    vy,
    weak,
    broken,
    swell,
    mass,
    strain: b,
    awake,
    felt,
    brokenAt,
    get time() {
      return time;
    },
    get work() {
      return work;
    },
    step(times, damping = 0) {
      for (let k = 0; k < times; k++) {
        once(damping);
      }
    },
    cut(x, y, radius) {
      for (let i = 0; i < count; i++) {
        if (weak[i] !== 1 || broken[i] || Math.hypot(px[i]! - x, py[i]! - y) > radius) {
          continue;
        }
        breakAt(i);
        wake(px[i]!, py[i]!);
      }
    },
  };
}
