/**
 * How a wine glass swings: its bowl as a thin shell of rings, each a truncated cone that stretches and bends. Round the bowl a
 * swing runs as the cosine of `lobes` times the angle, so one strip from the stem to the rim stands for all of them.
 * Metres, kilograms and seconds.
 */
export const wineGlass = {
  young: 63e9,
  poisson: 0.22,
  density: 2500,
  /**
   * Quality, as measured: 3500 to 4200 for the oval swing and about 1500 for three lobes (Skeldon 1998). It is the loss in the
   * glass: the sound it sends away takes less than a twentieth of the oval's.
   */
  quality: { oval: 4000, more: 1500 },
  /** Hertz the oval's tone rises for each square metre of swing times swing: measured on the cells of wine-glass-break.ts. */
  rises: 0.17e6,
  /** Wall, at the rim and at the stem. */
  rim: 0.001,
  foot: 0.002,
  /** Height of the bowl. */
  high: 0.1,
} as const;
const air = { density: 1.2, sound: 343 } as const,
  water = 1000,
  rings = 48;

/** The bowl's radius at a share of its height: 4 mm at the stem, widest below the middle, 60 mm across at the rim. */
export const bowlRadius = (share: number) => {
  const round = Math.sqrt(1 - (1 - Math.min(1, share / 0.42)) ** 2.4);
  return 0.004 + 0.032 * round - 0.006 * Math.max(0, (share - 0.42) / 0.58) ** 2;
};
export const bowlWall = (share: number) =>
  wineGlass.rim + (wineGlass.foot - wineGlass.rim) * Math.max(0, 1 - 3 * share) ** 2;

/** A symmetric matrix whose entries lie close to the diagonal. */
class Band {
  readonly at: Float64Array;
  readonly size: number;
  readonly wide: number;
  constructor(size: number, wide: number) {
    this.size = size;
    this.wide = wide;
    this.at = new Float64Array(size * (wide + 1));
  }
  add(i: number, j: number, value: number) {
    if (j <= i) {
      this.at[i * (this.wide + 1) + i - j] += value;
    }
  }
  /** Makes it ready for `solve` (Cholesky). */
  factor() {
    const { at, size, wide } = this,
      row = wide + 1;
    for (let i = 0; i < size; i++) {
      for (let j = Math.max(0, i - wide); j <= i; j++) {
        let sum = at[i * row + i - j];
        for (let k = Math.max(0, i - wide, j - wide); k < j; k++) {
          sum -= at[i * row + i - k] * at[j * row + j - k];
        }
        at[i * row + i - j] = i === j ? Math.sqrt(sum) : sum / at[j * row];
      }
    }
    return this;
  }
  solve(right: Float64Array) {
    const { at, size, wide } = this,
      row = wide + 1,
      x = right.slice();
    for (let i = 0; i < size; i++) {
      for (let k = Math.max(0, i - wide); k < i; k++) {
        x[i] -= at[i * row + i - k] * x[k];
      }
      x[i] /= at[i * row];
    }
    for (let i = size - 1; i >= 0; i--) {
      x[i] /= at[i * row];
      for (let k = Math.max(0, i - wide); k < i; k++) {
        x[k] -= at[i * row + i - k] * x[i];
      }
    }
    return x;
  }
}

/** Knots from the stem to the rim, close together where the bowl curves. */
const knots = Array.from({ length: rings + 1 }, (_, k) => {
  const share = (k / rings) ** 1.6;
  return { z: share * wineGlass.high, r: bowlRadius(share), wall: bowlWall(share) };
});
const gauss = [-1, 1].map((side) => 0.5 + side / Math.sqrt(12));

/** Where in a ring something is worked out: its radius, slope, and what each of the 8 freedoms of its two knots does there. */
function ringAt(k: number, t: number) {
  const a = knots[k],
    b = knots[k + 1],
    long = Math.hypot(b.r - a.r, b.z - a.z),
    out = (b.r - a.r) / long,
    up = (b.z - a.z) / long,
    r = a.r + t * (b.r - a.r),
    zero = () => new Float64Array(8),
    // Along the wall, round the bowl and square to the wall, with their slopes along the wall.
    along = zero(),
    alongSlope = zero(),
    round = zero(),
    roundSlope = zero(),
    square = zero(),
    squareSlope = zero(),
    squareBend = zero();
  for (const [end, near, slope] of [
    [0, 1 - t, -1 / long],
    [1, t, 1 / long],
  ] as const) {
    const o = 4 * end,
      s = end ? t : 1 - t,
      sign = end ? 1 : -1,
      hold = s * s * (3 - 2 * s),
      holdSlope = (sign * 6 * s * (1 - s)) / long,
      holdBend = (6 - 12 * s) / long ** 2;
    along[o] = near * out;
    along[o + 1] = near * up;
    alongSlope[o] = slope * out;
    alongSlope[o + 1] = slope * up;
    round[o + 2] = near;
    roundSlope[o + 2] = slope;
    square[o] = hold * up;
    square[o + 1] = -hold * out;
    squareSlope[o] = holdSlope * up;
    squareSlope[o + 1] = -holdSlope * out;
    squareBend[o] = holdBend * up;
    squareBend[o + 1] = -holdBend * out;
    square[o + 3] = -sign * s * s * (1 - s) * long;
    squareSlope[o + 3] = -s * (2 - 3 * s);
    squareBend[o + 3] = (-sign * (2 - 6 * s)) / long;
  }
  return {
    r,
    z: a.z + t * (b.z - a.z),
    wall: a.wall + t * (b.wall - a.wall),
    long,
    out,
    up,
    along,
    alongSlope,
    round,
    roundSlope,
    square,
    squareSlope,
    squareBend,
  };
}
type RingPoint = ReturnType<typeof ringAt>;
const points = Array.from({ length: rings }, (_, k) => gauss.map((t) => ringAt(k, t)));

/** Stretch along, round and askew, then bending along, round and twist, by each freedom. */
function strains(p: RingPoint, n: number) {
  const { r, out, up } = p,
    of = (f: (i: number) => number) => Float64Array.from({ length: 8 }, (_, i) => f(i));
  return [
    p.alongSlope,
    of((i) => (n * p.round[i] + p.along[i] * out + p.square[i] * up) / r),
    of((i) => p.roundSlope[i] - (p.round[i] * out + n * p.along[i]) / r),
    of((i) => -p.squareBend[i]),
    of((i) => (n * n * p.square[i] + n * p.round[i] * up) / r ** 2 - (p.squareSlope[i] * out) / r),
    of(
      (i) =>
        (2 * (n * p.squareSlope[i] + p.roundSlope[i] * up)) / r -
        (2 * out * (n * p.square[i] + p.round[i] * up)) / r ** 2,
    ),
  ] as const;
}

/**
 * Water that has to give way when the wall moves: it flows without friction (Laplace), and at its surface nothing holds it.
 * Gives what it adds to the inertia times a motion of the wall.
 */
function waterIn(level: number, n: number) {
  const across = 10,
    up = 24,
    row = across + 1,
    zAt = (j: number) => (j / up) * level,
    rAt = (j: number) => bowlRadius(zAt(j) / wineGlass.high),
    // The topmost row is the surface: pressure and push are zero there.
    flow = new Band(row * up, row + 1);
  for (let j = 0; j < up; j++) {
    for (let i = 0; i < across; i++) {
      const corners = [j * row + i, j * row + i + 1, (j + 1) * row + i, (j + 1) * row + i + 1],
        high = zAt(j + 1) - zAt(j),
        lean = (rAt(j + 1) - rAt(j)) / high;
      for (const s of gauss) {
        for (const t of gauss) {
          const wide = rAt(j) + t * (rAt(j + 1) - rAt(j)),
            share = (i + s) / across,
            r = share * wide,
            area = (wide / across) * high * r * 0.25,
            shape = [(1 - s) * (1 - t), s * (1 - t), (1 - s) * t, s * t],
            overR = [t - 1, 1 - t, -t, t].map((v) => (v * across) / wide),
            overZ = [s - 1, -s, 1 - s, s].map((v, k) => v / high - overR[k] * share * lean);
          corners.forEach((a, k) =>
            corners.forEach((b, l) => {
              if (a < row * up && b < row * up) {
                flow.add(
                  a,
                  b,
                  area * (overR[k] * overR[l] + overZ[k] * overZ[l] + (n * n * shape[k] * shape[l]) / r ** 2),
                );
              }
            }),
          );
        }
      }
    }
  }
  flow.factor();
  // How much each freedom of the wall pushes each spot of water at the wall.
  const pushes: { spot: number; freedom: number; by: number }[] = [];
  const fine = 4;
  for (let k = 0; k < rings; k++) {
    for (let part = 0; part < fine; part++) {
      const p = ringAt(k, (part + 0.5) / fine);
      if (p.z < level) {
        const j = Math.floor((p.z / level) * up),
          t = (p.z / level) * up - j;
        p.square.forEach((v, i) => {
          for (const [at, share] of [
            [j, 1 - t],
            [j + 1, t],
          ]) {
            if (at < up) {
              pushes.push({
                spot: at * row + across,
                freedom: 4 * k + i,
                by: (share * v * p.r * p.long) / fine,
              });
            }
          }
        });
      }
    }
  }
  return (motion: Float64Array) => {
    const push = new Float64Array(row * up),
      back = new Float64Array(motion.length);
    for (const { spot, freedom, by } of pushes) {
      push[spot] += by * motion[freedom];
    }
    const given = flow.solve(push);
    for (const { spot, freedom, by } of pushes) {
      back[freedom] += water * Math.PI * by * given[spot];
    }
    return back;
  };
}

/** One way the bowl swings, for a swing of the rim of 1 metre in and out. */
export type GlassSwing = Readonly<{
  /** Places round the rim that go outwards at once: 2 is an oval. */
  lobes: number;
  hertz: number;
  /** The mass that would swing alike on a spring. */
  mass: number;
  /** Quality: radians until the energy has fallen to 1/e. */
  q: number;
  /** Square metres: newtons for each pascal of a sound wave from the side. */
  catches: number;
  /** The greatest pull in the wall, pascals; it is at the rim, outside where the rim goes out and inside where it goes in. */
  pull: number;
  /** From the stem to the rim: motion outwards, upwards, round the bowl, and the turn along the wall. */
  shape: readonly Readonly<{ z: number; r: number; out: number; up: number; round: number; turn: number }>[];
}>;

/** The lowest swing with so many lobes, with water up to a share of the bowl's height. */
export function glassSwing(lobes: number, filled = 0): GlassSwing {
  const { young, poisson, density, quality } = wineGlass,
    n = lobes,
    size = 4 * (rings + 1),
    stiff = new Band(size, 7),
    heavy = new Band(size, 7);
  points.forEach((pair, k) => {
    for (const p of pair) {
      const [along, round, askew, bendAlong, bendRound, twist] = strains(p, n),
        area = Math.PI * p.r * p.long * 0.5,
        stretch = (area * young * p.wall) / (1 - poisson ** 2),
        bend = (stretch * p.wall ** 2) / 12,
        // The air that swings along on both sides.
        carried = (2 * air.density * p.r) / n;
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j <= i; j++) {
          const plate = (a: Float64Array, b: Float64Array, c: Float64Array) =>
            a[i] * a[j] +
            b[i] * b[j] +
            poisson * (a[i] * b[j] + b[i] * a[j]) +
            ((1 - poisson) / 2) * c[i] * c[j];
          stiff.add(
            4 * k + i,
            4 * k + j,
            stretch * plate(along, round, askew) + bend * plate(bendAlong, bendRound, twist),
          );
          heavy.add(
            4 * k + i,
            4 * k + j,
            area *
              (density * p.wall * (p.along[i] * p.along[j] + p.round[i] * p.round[j]) +
                (density * p.wall + carried) * p.square[i] * p.square[j]),
          );
        }
      }
    }
  });
  // The stem holds the lowest knot.
  for (let i = 0; i < 4; i++) {
    stiff.add(i, i, 1e15);
  }
  stiff.factor();
  const wet = filled > 0 ? waterIn(filled * wineGlass.high, n) : undefined,
    inertia = (x: Float64Array) => {
      const y = wet?.(x) ?? new Float64Array(size);
      for (let i = 0; i < size; i++) {
        for (let j = Math.max(0, i - 7); j <= i; j++) {
          const m = heavy.at[i * 8 + i - j];
          y[i] += m * x[j];
          if (i !== j) {
            y[j] += m * x[i];
          }
        }
      }
      return y;
    },
    rim = 4 * rings;
  let x: Float64Array = new Float64Array(size),
    turns = 0;
  knots.forEach(({ z }, k) => {
    x[4 * k] = (z / wineGlass.high) ** 2;
    x[4 * k + 2] = -x[4 * k] / n;
  });
  // What bends most easily against its own inertia is left after a few rounds.
  for (let round = 0; round < 40; round++) {
    const next = stiff.solve(inertia(x)),
      was = turns;
    turns = Math.sqrt(x[rim] / next[rim]);
    x = next.map((v) => v / next[rim]);
    if (Math.abs(turns - was) < 1e-9 * turns) {
      break;
    }
  }
  const mass = inertia(x).reduce((sum, v, i) => sum + v * x[i], 0),
    wave = turns / air.sound,
    /**
     * What a wave from the side gets hold of. The air gives way round the wall: the pressures on its two sides differ by
     * 2 r / lobes of the wave's slope across it.
     */
    caught = [0, 0];
  points.forEach((pair, k) => {
    for (const p of pair) {
      const moves = p.square.reduce((sum, v, i) => sum + v * x[4 * k + i], 0),
        parts = 24;
      for (let s = 0; s < parts; s++) {
        const angle = (2 * Math.PI * s) / parts,
          late = wave * p.r * Math.cos(angle),
          by =
            ((2 * wave * p.r) / n) *
            moves *
            Math.cos(n * angle) *
            p.up *
            Math.cos(angle) *
            ((Math.PI * p.r * p.long) / parts);
        caught[0] += by * Math.cos(late);
        caught[1] += by * Math.sin(late);
      }
    }
  });
  let pull = 0;
  points.forEach((pair, k) => {
    for (const p of pair) {
      const [along, round, , bendAlong, bendRound] = strains(p, n).map((by) =>
        by.reduce((sum, v, i) => sum + v * x[4 * k + i], 0),
      );
      for (const face of [-0.5, 0.5]) {
        pull = Math.max(
          pull,
          (young / (1 - poisson ** 2)) *
            Math.abs(round + poisson * along + face * p.wall * (bendRound + poisson * bendAlong)),
        );
      }
    }
  });
  return {
    lobes,
    hertz: turns / (2 * Math.PI),
    mass,
    q: n === 2 ? quality.oval : quality.more,
    catches: Math.hypot(...caught),
    pull,
    shape: knots.map(({ z, r }, k) => ({
      z,
      r,
      out: x[4 * k],
      up: x[4 * k + 1],
      round: x[4 * k + 2],
      turn: x[4 * k + 3],
    })),
  };
}

/** How far a swing goes, in metres at the rim, in step with the tone that drives it (`re`) and a quarter turn off. */
export type GlassMotion = Readonly<{ re: number; im: number }>;

/** Lets a tone of so many hertz and pascals (its peak) drive a swing for some seconds, or none let it ring out. */
export function swingOn(
  { re, im }: GlassMotion,
  swing: GlassSwing,
  hertz: number,
  pascals: number,
  seconds: number,
): GlassMotion {
  const { lobes, mass, q, catches } = swing,
    turns = 2 * Math.PI * hertz,
    own = swing.hertz + (lobes === 2 ? wineGlass.rises * (re * re + im * im) : 0),
    fades = (Math.PI * own) / q,
    off = 2 * Math.PI * (hertz - own),
    // Where it would settle, and what is left of the way there.
    push = (catches * pascals) / (2 * mass * turns),
    size = fades ** 2 + off ** 2,
    [toRe, toIm] = [(-push * off) / size, (-push * fades) / size],
    left = Math.exp(-fades * seconds),
    [c, s] = [left * Math.cos(off * seconds), -left * Math.sin(off * seconds)],
    [x, y] = [re - toRe, im - toIm];
  return { re: toRe + c * x - s * y, im: toIm + c * y + s * x };
}

/**
 * How much nearer to its break some seconds of a swing bring a glass whose rim holds `bears` pascals for a second; at 1 it breaks. Small flaws grow under pull, ever
 * faster with the 16th power, as measured in damp air, and each is pulled for a part of every turn only.
 */
export const wears = (swing: GlassSwing, metres: number, seconds: number, bears: number) =>
  0.1 * seconds * ((metres * swing.pull) / bears) ** 16;

/** The peak in pascals of a tone so many decibels loud. */
export const loudness = (decibels: number) => Math.SQRT2 * 2e-5 * 10 ** (decibels / 20);
