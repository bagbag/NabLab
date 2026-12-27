/**
 * One bang of a sonic boom as two ears hear it: the pressure jumps and falls back evenly, half of an N wave (Whitham 1952),
 * and the houses around and the country far off throw it on.
 */
import { distantEchoes } from './outdoors';
import { airLoss, draws, fft, markNear, type Draws } from './sound-tools';

/** What the scene knows of a bang: how far to the side it comes from over how far from above, and its strength, 1 for a usual one. */
export type Boom = Readonly<{ across: number; loud: number }>;
/** Metres, the listener at 0: x to the right, y up, z ahead. */
type Point = readonly [x: number, y: number, z: number];
type Surroundings = Readonly<{
  /** Things that throw sound on; `hard` is the share of energy they send back. */
  obstacles: readonly Readonly<{ at: Point; wide: number; tall: number; hard: number }>[];
  /** Large flat ones mirror: a point of each and the way it faces. */
  walls: readonly Readonly<{ at: Point; face: Point; hard: number }>[];
  /** What stands far off, 0 for flat open land, 1 for hills all around. */
  hilly: number;
}>;

/**
 * Metres up. The picture has room for a jet as low as 48 m, whose real bang would hurt; those that fly this fast are
 * kilometres up.
 */
const height = 7000;
/** Milliseconds in which a front rises. */
const rise = 0.2;
/** Seconds in which the pressure falls back, about what a jet of 17 m takes to pass. */
const falls = 0.1;
const boomSeconds = 6;
/** Pressure to loudspeaker: beside a thunder near by. The page's limit rounds the bangs, as recordings have them rounded. */
const loudness = 4;

/** The town under the jet, imitated: houses by chance and three walls near the listener. */
function town(): Surroundings {
  const chance = draws(12),
    wall = (x: number, z: number, turn: number) =>
      ({ at: [x, 0, z], face: [Math.sin(turn), 0, Math.cos(turn)], hard: 0.8 }) as const;
  return {
    obstacles: Array.from({ length: 3400 }, () => {
      const near = chance.even(),
        away = 12 + 1000 * Math.sqrt(near),
        turn = 2 * Math.PI * chance.even();
      return {
        at: [away * Math.sin(turn), 0, away * Math.cos(turn)],
        wide: chance.log(9, 24),
        tall: chance.log(5, 14) * (1.02 - near),
        hard: 0.9,
      };
    }),
    walls: [wall(-16, 10, 1.5), wall(24, 25, -1.8), wall(0, -30, 0.1)],
    hilly: 0.8,
  };
}

const soundSpeed = 343;
const headRadius = 0.0875;
const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const ears: Point = [0, 1.7, 0];
/** Metres of way for which the passage through the air is worked out, beside the straight one. */
const reaches = [130, 250, 490, 980, 1900, 3600];
/** Samples before the first sound, for what the filters put ahead of it. */
const lead = 64;

/**
 * What a steep front from a place sounds like at both ears, over its strength on arrival, `lead` samples late: left real,
 * right imaginary.
 */
function answer(
  { obstacles, walls, hilly }: Surroundings,
  from: Point,
  rate: number,
  size: number,
  chance: Draws,
) {
  const direct = far(from, ears),
    // The front stays steep by itself: only the way after its first arrival dulls it.
    first = 80,
    // The straight way has its own.
    ways = [first, ...reaches],
    which = draws(11),
    tracks = ways.map(() => [new Float64Array(size), new Float64Array(size)] as const);
  const arrive = (metres: number, side: number, strength: number) => {
    const middle = ((metres - direct) / soundSpeed) * rate + lead;
    tracks[markNear(ways, metres - direct + first, which)].forEach((ear, k) => {
      const sign = k ? -1 : 1,
        at = middle + (sign * side * headRadius * rate) / soundSpeed,
        i = Math.floor(at),
        gain = strength * (1 - 0.3 * sign * side);
      if (i >= 0 && i + 1 < size) {
        ear[i] += gain * (i + 1 - at);
        ear[i + 1] += gain * (at - i);
      }
    });
  };
  const sideOf = (p: Point) => p[0] / Math.max(1, Math.hypot(p[0], p[2]));
  arrive(direct, sideOf(from), 1 / direct);
  // Its echo from the ground belongs to the straight way only: what houses send back comes level.
  groundEcho(from, chance).forEach(([t, strength]) =>
    arrive(direct + t * soundSpeed, sideOf(from), strength / direct),
  );
  for (const { at, face, hard } of walls) {
    const off = 2 * from.reduce((sum, v, k) => sum + (v - at[k]) * face[k], 0),
      image: Point = [from[0] - off * face[0], from[1] - off * face[1], from[2] - off * face[2]],
      way = far(image, ears);
    // A wall of windows, ledges and joints: what it throws back is spread over some milliseconds.
    for (let k = 0; k < 24; k++) {
      arrive(
        way + (k ? chance.log(0.1, 9) : 0),
        sideOf(image),
        ((k ? 0.16 * chance.bell() : 0.3) * hard) / way,
      );
    }
  }
  // Everything else around throws a little of it back, each thing over the depth it has. None may stand out: a few
  // strong echoes close together sound as if in a tin.
  const parts = 6,
    returned = obstacles.map(
      ({ at, wide, tall, hard }) => (wide * tall * hard) / (far(at, from) * far(at, ears)) ** 2,
    ),
    most = 0.02 * returned.reduce((sum, energy) => sum + energy, 0);
  for (const [k, { at, wide, tall, hard }] of obstacles.entries()) {
    const area =
      Math.sqrt((wide * tall * hard) / (2 * Math.PI) / parts) * Math.sqrt(Math.min(1, most / returned[k]));
    for (let part = 0; part < parts; part++) {
      const p: Point = [
          at[0] + chance.between(-0.5, 0.5) * wide,
          at[1] + chance.even() * tall,
          at[2] + chance.between(-0.5, 0.5) * wide,
        ],
        a = Math.max(3, far(from, p)),
        b = Math.max(3, far(p, ears));
      arrive(a + b, sideOf(p), (chance.bell() * area) / (a * b));
      // Or on to a second thing: one of them by chance stands for all.
      const next = obstacles[Math.floor(obstacles.length * chance.even())],
        between = Math.max(15, far(p, next.at)),
        last = Math.max(3, far(next.at, ears)),
        way = a + between + last,
        passed = Math.sqrt((obstacles.length * next.wide * next.tall * next.hard) / (2 * Math.PI));
      arrive(way, sideOf(next.at), (chance.bell() * area * passed) / (a * between * last));
    }
  }
  const re = new Float64Array(size),
    im = new Float64Array(size);
  tracks.forEach(([left, right], reach) => {
    const metres = ways[reach],
      longer = metres - first;
    fft(left, right, -1);
    // Eddies in the air scatter high tones over some milliseconds: each narrow band is late by its own chance. That takes
    // nothing away, as noise for a trail would: every arrival shares it, and gaps in it would whistle.
    const trail = 0.0008 + 6e-6 * metres,
      mixed = 2500 / Math.sqrt(metres / 100),
      wide = Math.max(150, 0.5 / trail),
      late = Array.from({ length: Math.ceil(rate / 2 / wide) + 2 }, () => 2 * trail * chance.even());
    let turn = 0;
    re[0] += left[0];
    im[0] += right[0];
    for (let i = 1; i < size / 2; i++) {
      const f = (i * rate) / size,
        // Sound along the ground loses to all it grazes, deep tones the least: far echoes only rumble.
        air =
          10 ** (-(airLoss(f) * metres) / 20) * Math.exp((-longer / 1100) * Math.min(3, Math.sqrt(f / 250))),
        knot = Math.floor(f / wide),
        part = f / wide - knot,
        ease = part * part * (3 - 2 * part);
      turn +=
        ((2 * Math.PI * rate) / size) *
        (1 - Math.exp(-((f / mixed) ** 2))) *
        (late[knot] + ease * (late[knot + 1] - late[knot]));
      const a = air * Math.cos(turn),
        b = -air * Math.sin(turn),
        m = size - i;
      re[i] += left[i] * a - right[i] * b;
      im[i] += left[i] * b + right[i] * a;
      re[m] += left[m] * a + right[m] * b;
      im[m] += right[m] * a - left[m] * b;
    }
  });
  const [left, right] = distantEchoes(
    { metres: direct, hilly, place: 5, seed: Math.floor(1e9 * chance.even()) },
    size,
    rate,
  );
  // As the rest: the left ear is the real part, and all of it `lead` samples late.
  fft(left, right, -1);
  for (let i = 0; i < size; i++) {
    const turn = (-2 * Math.PI * i * lead) / size,
      c = Math.cos(turn) / direct,
      d = Math.sin(turn) / direct;
    re[i] += left[i] * c - right[i] * d;
    im[i] += left[i] * d + right[i] * c;
  }
  return { re: re.map((v) => v * direct), im: im.map((v) => v * direct) };
}

/**
 * The ground's echo just before the listener, seconds after the straight way and strength, spread by its roughness.
 */
function groundEcho([x, y, z]: Point, chance: Draws) {
  const direct = far([x, y, z], ears),
    late = Math.hypot(x, y + ears[1], z) - direct;
  return Array.from({ length: 6 }, (_, k) => [
    (late + (k ? chance.log(0.05, 1.5) : 0)) / soundSpeed,
    k ? 0.2 * chance.bell() : 0.6,
  ]);
}

/** The bang and what follows it at both ears, `rate` samples a second. */
export function boomSound(
  { across, loud }: Boom,
  rate: number,
): readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const chance = draws(1),
    total = boomSeconds * rate,
    size = 2 ** Math.ceil(Math.log2(total + 1.5 * rate)),
    way = answer(town(), [height * across, height, height], rate, size, chance),
    re = new Float64Array(size),
    im = new Float64Array(size);
  for (let i = 0; i < falls * rate; i++) {
    const t = i / rate;
    re[i] = loud * loudness * (1 - Math.exp((-2200 * t) / rise)) * (1 - t / falls);
  }
  fft(re, im, -1);
  for (let i = 0; i < size; i++) {
    [re[i], im[i]] = [re[i] * way.re[i] - im[i] * way.im[i], re[i] * way.im[i] + im[i] * way.re[i]];
  }
  fft(re, im, 1);
  // The last second fades out.
  const ear = (heard: Float64Array) =>
    Float32Array.from(
      { length: total },
      (_, i) => (heard[i + lead] / size) * Math.min(1, (total - i) / rate),
    );
  return [ear(re), ear(im)];
}
