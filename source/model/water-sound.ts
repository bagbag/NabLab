/**
 * Water that breaks up, as air sees it: each bubble it swallows rings once, deeper the larger it is (Minnaert 1933), and
 * thousands of them add up to a rush. What strikes the surface slaps it first.
 */
import { murmur } from './blast-sound';
import type { SceneSounding } from './scene-hearing';
import { draws, put, type Draws } from './sound-tools';
import type { Ears, Point } from './surroundings';

/** A bubble of so many millimetres rings at this many hertz over its radius: 3.26 m/s in water at the surface. */
const minnaert = 3260;

/** One bubble: it rings for some 15 swings, and higher as it closes up on its way to the surface. */
export function bubble(radius: number, rate: number) {
  const f = minnaert / radius,
    fade = 15 / (Math.PI * f) + 0.002,
    wave = new Float64Array(Math.ceil(5 * fade * rate));
  let turn = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate;
    turn += (2 * Math.PI * f * (1 + (0.12 * t) / fade)) / rate;
    wave[i] = Math.sin(turn) * (1 - Math.exp((-t * f) / 1.5)) * Math.exp(-t / fade);
  }
  return wave;
}

/** The rush of all bubbles too many to hear apart: nearly as strong in every octave from `low` hertz up to some 8 kHz. */
function rush(n: number, rate: number, low: number, chance: Draws) {
  const out = new Float64Array(n);
  for (let f = low, share = 1; f < 9000; f *= 3, share *= 0.8) {
    murmur(n, rate, f, chance).forEach((v, i) => (out[i] += 0.55 * share * v));
  }
  return out;
}

/** Something that falls into water with so many joules: the slap, the hollow that closes, and the spray that falls back. */
export function plunge(joules: number, rate: number, chance: Draws): Float64Array {
  // Large splashes last longer and are deeper.
  const size = Math.min(2, (joules / 2e4) ** 0.2),
    n = Math.round((0.5 + 0.9 * size) * rate),
    slap = rush(n, rate, 90 / size, chance),
    spray = rush(n, rate, 700, chance),
    out = new Float64Array(n);
  let swell = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    swell += (chance.bell() * 9 - swell) * (25 / rate);
    out[i] =
      (slap[i] * (Math.exp(-t / (0.06 * size)) + 0.45 * Math.exp(-t / (0.28 * size))) +
        spray[i] *
          0.5 *
          (1 - Math.exp(-t / 0.12)) *
          Math.exp(-t / (0.42 * size)) *
          Math.max(0.2, 1 + 0.5 * swell)) *
      (1 - Math.exp(-t / 0.002)) *
      Math.min(1, (3 * (n - i)) / rate);
  }
  for (let k = 14; k > 0; k--) {
    const from = Math.floor((0.05 + 0.45 * size * chance.even()) * rate);
    bubble(chance.log(1.5, 9 * size), rate).forEach((v, i) => {
      if (from + i < n) {
        out[from + i] += 0.35 * v * chance.log(0.99, 1);
      }
    });
  }
  return out;
}

/** Where one listens to a tank, in metres: from its middle to the right, up, and before the picture. */
export const tankListener: Point = [0, 0, 4];
/** Metres a world unit of the tank stands for, and the strips it is counted in from its left. */
const tankMetres = 3;
export const waterStrips = 4;
/** What breaks up a second in a strip below which water only laps, without a sound. */
const quiet = 3e-3;
/** What broke up within `seconds` in a tank so many metres wide. */
export type WaterMoment = Readonly<{
  listener: Point;
  wide: number;
  seconds: number;
  /** By strips, 1 a second for the thick of a splash. */
  broke: readonly number[];
  seed: number;
}>;

/** A moment of splashing water at both ears, `rate` samples a second. It swells and dies away over its neighbours. */
export function waterSound(
  { listener: [x, , away], wide, seconds, broke, seed }: WaterMoment,
  rate: number,
): Ears {
  const chance = draws(seed),
    long = Math.ceil(2 * seconds * rate),
    n = long + Math.round(0.12 * rate),
    ears = [new Float64Array(n), new Float64Array(n)] as const,
    send = (wave: Float64Array, side: number, at: number, gain: number) =>
      ears.forEach((ear, k) => put(ear, wave, at, gain * (1 + (k ? 0.45 : -0.45) * side)));
  broke.forEach((much, strip) => {
    const power = Math.max(0, much / seconds - quiet),
      aside = wide * ((strip + 0.5) / waterStrips - 0.5) - x,
      side = aside / Math.hypot(aside, away),
      // Three quarters of every difference in decibels.
      loud = 0.16 * (tankListener[2] / away) * Math.min(1.3, power ** 0.375);
    if (loud < 0.002) {
      return;
    }
    // More water swallows larger bubbles.
    send(
      rush(long, rate, 260 / Math.max(0.6, Math.min(2.2, 1.6 * power ** 0.3)), chance).map(
        (v, i) => v * Math.sin((Math.PI * i) / long),
      ),
      side,
      0,
      loud,
    );
    for (let k = Math.floor(2.5 * Math.min(1, 4 * power) + chance.even()); k > 0; k--) {
      send(
        bubble(chance.log(1.2, 9), rate),
        side,
        chance.even() * long * 0.8,
        1.1 * loud * chance.log(0.3, 1),
      );
    }
  });
  return ears.map((ear) =>
    Float32Array.from(ear, (v, i) => v * Math.min(1, (n - i) / 200)),
  ) as unknown as Ears;
}

/** Scene seconds that are worked out together, and those in which that is done. */
const momentSeconds = 0.12;
const workSeconds = 0.1;

/** What had broken up by a time, in scene seconds since the Restart: the running count of each strip. */
export type WaterBroken = Readonly<{ at: number; broken: readonly number[] }>;

/** What someone before the tank hears, in scene seconds since the Restart. `width` is the tank's in world units, and `across` how many cells of the grid that is. */
export function createWaterListener(listener: Point, width: number, across: number) {
  // The shader counts by cells and in 1/1024.
  const share = (width / across) ** 2 / 1024;
  let sounds: readonly SceneSounding[] = [],
    last: WaterBroken | undefined,
    seed = 0;
  return (since: number, read: WaterBroken | undefined): readonly SceneSounding[] => {
    if (last && (!read || read.at < last.at)) {
      sounds = [];
      last = undefined;
    }
    if (read && !last) {
      last = read;
    } else if (read && last && read.at - last.at >= momentSeconds) {
      const before = last,
        seconds = Math.min(3 * momentSeconds, read.at - before.at),
        broke = read.broken.map((sum, k) => share * ((sum - before.broken[k]) >>> 0));
      last = read;
      sounds = sounds.filter(({ at }) => since - at < 1);
      if (broke.some((much) => much / seconds > quiet)) {
        sounds = [
          ...sounds,
          {
            at: since + workSeconds,
            of: { kind: 'water', of: { listener, wide: tankMetres * width, seconds, broke, seed: ++seed } },
          },
        ];
      }
    }
    return sounds;
  };
}
