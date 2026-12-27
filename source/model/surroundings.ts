/** What stands around a listener and how it throws a sound back: the ground, walls, houses, trees and the country far off. */
import { distantEchoes } from './outdoors';
import { airLoss, draws, fft, markNear, put, type Draws } from './sound-tools';

export type Ears = readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
/** Metres, the listener at 0: x to the right, y up, z ahead. */
export type Point = readonly [x: number, y: number, z: number];
export type Surroundings = Readonly<{
  /** Things that throw sound on; `hard` is the share of energy they send back. */
  obstacles: readonly Readonly<{ at: Point; wide: number; tall: number; hard: number }>[];
  /** Large flat ones mirror: a point of each and the way it faces. */
  walls: readonly Readonly<{ at: Point; face: Point; hard: number }>[];
  /** What stands far off, 0 for flat open land, 1 for hills all around. */
  hilly: number;
  /** Hertz above which what is thrown back gets weaker: walls swallow it, and it hardly bends over roofs. */
  dull?: number;
}>;

export const soundSpeed = 343;
export const headRadius = 0.0875;
const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const ears: Point = [0, 1.7, 0];
/** Metres of way for which the passage through the air is worked out, beside the straight one. */
const reaches = [60, 130, 250, 490, 980, 1900, 3600];
/** Metres around a sound in which nothing stands that would throw it back. */
const clear = 15;
/** Samples before the first sound, for what the filters put ahead of it. */
const lead = 64;

/**
 * What a sound from a place becomes at both ears, over its strength on arrival, `lead` samples late: left real, right
 * imaginary. A `steep` front from high up stays so by itself: only the way after its first arrival dulls it.
 */
function answer(
  { obstacles, walls, hilly, dull = Infinity }: Surroundings,
  from: Point,
  steep: boolean,
  rate: number,
  size: number,
) {
  const direct = far(from, ears),
    chance = draws(1),
    first = steep ? 80 : direct,
    // The straight way has its own.
    ways = [first, first, ...reaches.filter((metres) => metres > 1.4 * first)],
    which = draws(11),
    eddies = draws(13),
    tracks = ways.map(() => [new Float64Array(size), new Float64Array(size)] as const);
  const arrive = (metres: number, side: number, strength: number, straight = false) => {
    const middle = ((metres - direct) / soundSpeed) * rate + lead;
    tracks[straight ? 0 : 1 + markNear(ways.slice(1), metres - direct + first, which)].forEach((ear, k) => {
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
  arrive(direct, sideOf(from), 1 / direct, true);
  if (steep) {
    // From high up the ground's echo belongs to the straight way only: what houses send back comes level.
    groundEcho(from, chance).forEach(([t, strength]) =>
      arrive(direct + t * soundSpeed, sideOf(from), strength / direct, true),
    );
  }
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
    returned = obstacles.map(({ at, wide, tall, hard }) =>
      far(at, from) > clear ? (wide * tall * hard) / (far(at, from) * far(at, ears)) ** 2 : 0,
    ),
    most = 0.02 * returned.reduce((sum, energy) => sum + energy, 0);
  for (const [k, { at, wide, tall, hard }] of obstacles.entries()) {
    const area =
      Math.sqrt((wide * tall * hard) / (2 * Math.PI) / parts) *
      (returned[k] && Math.sqrt(Math.min(1, most / returned[k])));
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
      late = Array.from({ length: Math.ceil(rate / 2 / wide) + 2 }, () => 2 * trail * eddies.even());
    let turn = 0;
    re[0] += left[0];
    im[0] += right[0];
    for (let i = 1; i < size / 2; i++) {
      const f = (i * rate) / size,
        // Sound along the ground loses to all it grazes, deep tones the least: far echoes only rumble.
        air =
          (reach ? 1 / Math.hypot(1, f / dull) : 1) *
          10 ** (-(airLoss(f) * metres) / 20) *
          Math.exp((-longer / 1100) * Math.min(3, Math.sqrt(f / 250))),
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

/** The ground's echo just before the listener, seconds after the straight way and strength, spread by its roughness. */
export function groundEcho(
  [x, y, z]: Point,
  chance: Draws,
): readonly (readonly [seconds: number, strength: number])[] {
  const direct = far([x, y, z], ears),
    late = Math.hypot(x, y + ears[1], z) - direct;
  return Array.from(
    { length: 6 },
    (_, k) => [(late + (k ? chance.log(0.05, 1.5) : 0)) / soundSpeed, k ? 0.2 * chance.bell() : 0.6] as const,
  );
}

/** Nothing that throws sound back. */
export const openAir: Surroundings = { obstacles: [], walls: [], hilly: 0 };
/** Trees, sheds and rises on open land, imitated. */
export function openLand(): Surroundings {
  const chance = draws(5);
  return {
    obstacles: Array.from({ length: 1800 }, (_, k) => {
      const low = k % 2,
        away = low ? 16 + 800 * chance.even() : 30 + 1400 * Math.sqrt(chance.even()),
        turn = 2 * Math.PI * chance.even();
      return {
        at: [away * Math.sin(turn), 0, away * Math.cos(turn)] as const,
        wide: chance.log(3, 13),
        tall: low ? chance.log(1, 7) : chance.log(2, 9),
        hard: low ? 0.6 : 0.8,
      };
    }),
    walls: [],
    hilly: 0.3,
  };
}

const wall = (x: number, z: number, turn: number) =>
  ({ at: [x, 0, z], face: [Math.sin(turn), 0, Math.cos(turn)], hard: 0.15 }) as const;
/** Streets of houses around a wide open place, lower the farther out. */
export function town(): Surroundings {
  const chance = draws(9);
  return {
    obstacles: Array.from({ length: 3400 }, () => {
      const out = chance.even(),
        away = 40 + 1000 * Math.sqrt(out),
        turn = 2 * Math.PI * chance.even();
      return {
        at: [away * Math.sin(turn), 0, away * Math.cos(turn)] as const,
        wide: chance.log(9, 24),
        tall: chance.log(5, 14) * (1.02 - out),
        // Those behind others are hidden by them.
        hard: 0.7 * Math.exp((40 - away) / 120),
      };
    }),
    walls: [wall(-60, 40, 1.5), wall(75, 70, -1.8)],
    hilly: 0.3,
    dull: 700,
  };
}

/**
 * How waves from a place in its surroundings sound at both ears, from the first arrival on, `seconds` long. What each ear
 * hears of the sender may differ, for many senders side by side.
 */
export function heardFrom(
  around: Surroundings,
  from: Point,
  steep: boolean,
  seconds: number,
  rate: number,
  /** Samples of the longest wave. */
  longest: number,
): (left: Float64Array, right?: Float64Array) => Ears {
  const total = Math.ceil(seconds * rate),
    size = 2 ** Math.ceil(Math.log2(total + longest)),
    way = answer(around, from, steep, rate, size);
  return (left, right = left) => {
    const one = new Float64Array(size),
      other = new Float64Array(size),
      re = new Float64Array(size),
      im = new Float64Array(size);
    one.set(left);
    other.set(right);
    fft(one, other, -1);
    for (let i = 0; i < size; i++) {
      // Two real waves share one transform: what is even in it belongs to the left ear and what is odd to the right.
      const m = (size - i) % size,
        a = (one[i] + one[m]) / 2,
        b = (other[i] - other[m]) / 2,
        c = (other[i] + other[m]) / 2,
        d = (one[m] - one[i]) / 2,
        e = (way.re[i] + way.re[m]) / 2,
        f = (way.im[i] - way.im[m]) / 2,
        g = (way.im[i] + way.im[m]) / 2,
        h = (way.re[m] - way.re[i]) / 2;
      re[i] = a * e - b * f - (c * h + d * g);
      im[i] = a * f + b * e + (c * g - d * h);
    }
    fft(re, im, 1);
    // The last second fades out.
    const ear = (heard: Float64Array) =>
      Float32Array.from(
        { length: total },
        (_, at) => (heard[at + lead] / size) * Math.min(1, (total - at) / rate),
      );
    return [ear(re), ear(im)];
  };
}

/** One wave from a place, as `heardFrom`. */
export const heardAround = (
  wave: Float64Array,
  around: Surroundings,
  from: Point,
  steep: boolean,
  seconds: number,
  rate: number,
): Ears => heardFrom(around, from, steep, seconds, rate, wave.length)(wave);

/** Puts a wave into a sound from so far to the side, -1 to 1, its first sample at `at`: louder and sooner at that ear. */
export type Send = (wave: Float64Array, side: number, at: number, gain: number, speed?: number) => void;

/**
 * A place whose sounds share its echoes. Each is `seconds` long and made of waves that end within `longest` seconds.
 * `whole` is false for one without echoes: what stands around takes most of a second to work out, but only once.
 */
export function soundPlace(
  around: () => Surroundings,
  from: Point,
  seconds: number,
  longest: number,
  rate: number,
): (fill: (send: Send) => void, soon: boolean) => { ears: Ears; whole: boolean } {
  const samples = Math.ceil(longest * rate);
  let way: ReturnType<typeof heardFrom> | undefined;
  return (fill, soon) => {
    const ears = [new Float64Array(samples), new Float64Array(samples)] as const;
    fill((wave, side, at, gain, speed) =>
      ears.forEach((ear, k) => {
        const near = k ? side : -side;
        put(
          ear,
          wave,
          Math.round(at - (near * headRadius * rate) / soundSpeed),
          gain * (1 + 0.3 * near),
          speed,
        );
      }),
    );
    if (way || !soon) {
      way ??= heardFrom(around(), from, false, seconds, rate, samples);
      return { ears: way(...ears), whole: true };
    }
    // The straight way alone, a little dulled by the air.
    const ease = 1 - Math.exp((-2 * Math.PI * 4000) / rate),
      dull = (ear: Float64Array) => {
        let slow = 0;
        return Float32Array.from(ear, (value) => (slow += ease * (value - slow)));
      };
    return { ears: [dull(ears[0]), dull(ears[1])], whole: false };
  };
}
