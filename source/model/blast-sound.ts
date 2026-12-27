/**
 * A blast in open country as two ears hear it: its front jumps up and falls back below the air's own pressure (Friedlander),
 * longer the farther it has run (Landau 1945), the hot cloud roars on, and the land around throws all of it on.
 */
import { draws, type Draws } from './sound-tools';
import { groundEcho, heardAround, type Ears, type Surroundings } from './surroundings';

/** What the scene knows of a blast. */
export type Blast = Readonly<{
  /** Metres from the listener, and how far to the side of them, -1 left to 1 right. */
  metres: number;
  side: number;
  /** Metres from it at which its front is about as strong as the air's own pressure. */
  size: number;
}>;

/** Pressure to loudspeaker: about as loud as a thunder near by. The page's limit rounds the crack. */
const loudness = 2.5;
const blastSeconds = 7;
/** Seconds worked out first: the front, before any echo. */
const soonSeconds = 1;

/** Trees, sheds and rises on open land, imitated. */
function openLand(): Surroundings {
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

/** A noise that is strongest near `peak` hertz and falls off above. */
function murmur(n: number, rate: number, peak: number, chance: Draws) {
  const ease = 1 - Math.exp((-2 * Math.PI * peak) / rate),
    hold = 1 - Math.exp((-0.6 * Math.PI * peak) / rate),
    out = new Float64Array(n);
  let once = 0,
    twice = 0,
    slow = 0,
    sum = 0;
  for (let i = 0; i < n; i++) {
    once += ease * (chance.bell() - once);
    twice += Math.min(1, 2.5 * ease) * (once - twice);
    slow += hold * (twice - slow);
    out[i] = twice - slow;
    sum += out[i] ** 2;
  }
  return out.map((v) => v / Math.sqrt(sum / n));
}

/** The wave of a blast after `metres`, over its strength there. */
function push(size: number, metres: number, rate: number) {
  const chance = draws(1);
  // Seconds over the air's pressure, growing with the root of the logarithm of the way.
  const long = 0.0021 * size * Math.sqrt(1 + Math.log(Math.max(1, metres / size))),
    rise = 2e-5 + 1.2e-7 * metres,
    n = Math.round(rate * 4),
    wave = new Float64Array(Math.ceil(12 * long * rate)),
    out = new Float64Array(n);
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate;
    wave[i] = (1 - Math.exp(-t / rise)) * (1 - t / long) * Math.exp(-t / long);
  }
  out.set(wave);
  groundEcho([0, 2, metres], chance).forEach(([t, strength]) => {
    const late = Math.round(t * rate);
    wave.forEach((value, i) => (out[late + i] += strength * value));
  });
  // The hot cloud roars on while it burns and rises.
  const roar = murmur(n, rate, 170, chance),
    lasts = 0.09 * size ** 0.7;
  let swell = 0,
    under = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    swell += (chance.bell() * 12 - swell) * (20 / rate);
    const hiss = chance.bell();
    under += 0.2 * (hiss - under);
    out[i] +=
      0.09 *
      (roar[i] + 0.4 * under) *
      Math.max(0, 1 + swell) *
      (1 - Math.exp(-t / 0.03)) *
      (0.8 * Math.exp(-t / lasts) + 0.2 * Math.exp(-t / (2.5 * lasts))) *
      Math.min(1, (n - i) / rate);
  }
  return out;
}

/** A blast at both ears, `rate` samples a second, from its front on; `soon` leaves the echoes out. */
export function blastSound({ metres, side, size }: Blast, rate: number, soon: boolean): Ears {
  // Half of every difference in decibels, up to about the loudest one can bear.
  const peak = (100 * size) / metres,
    gain = loudness * Math.sqrt(peak / (peak + 1));
  return heardAround(
    push(size, metres, rate).map((value) => gain * value),
    soon ? { obstacles: [], walls: [], hilly: 0 } : openLand(),
    [side * metres, 2, Math.sqrt(1 - side ** 2) * metres],
    false,
    soon ? soonSeconds : blastSeconds,
    rate,
  );
}
