/**
 * A blast in open country as two ears hear it: its front jumps up and falls back below the air's own pressure (Friedlander),
 * longer the farther it has run (Landau 1945), the hot cloud roars on, and the land around throws all of it on.
 */
import { dullOver } from './crest';
import { draws, fft, type Draws } from './sound-tools';
import { groundEcho, heardAround, openAir, openLand, type Ears } from './surroundings';

/** What the scene knows of a blast. */
export type Blast = Readonly<{
  /** Metres from the listener, and how far to the side of them, -1 left to 1 right. */
  metres: number;
  side: number;
  /** Metres from it at which its front is about as strong as the air's own pressure. */
  size: number;
  /** So many times as loud as `metres` says: half of the decibels between two places of one microphone. */
  nearer?: number;
  /** Metres by which something in between lengthens its way, and dulls it. */
  over?: number;
  /** In a building its walls muffle it; from under the ground only a deep thump comes out. */
  within?: 'building' | 'ground';
  /** Where its strength on arrival is known, as it arrives and `heardLead` after the sound begins: that, over the usual, and the hertz above which houses in between keep it out. */
  heard?: Readonly<{ loud: number; below?: number }>;
}>;

/** Seconds of silence ahead of a blast whose start is known only as it comes: none of its crack is lost if it begins late. */
export const heardLead = 0.06;

/** Pressure to loudspeaker: about as loud as a thunder near by. The page's limit rounds the crack. */
export const loudness = 2.5;
const blastSeconds = 7;
/** Seconds worked out first: the front, before any echo. */
const soonSeconds = 1;

/** A noise that is strongest near `peak` hertz and falls off above. */
export function murmur(n: number, rate: number, peak: number, chance: Draws) {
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

/**
 * What rooms send back of a click, as its transform over `size` samples: echoes too many and too uneven for any to ring,
 * over within `long` samples. Plaster, carpets and furniture take the high tones first.
 */
export function manyEchoes(size: number, rate: number, long: number, chance: Draws, strength = 1) {
  const sum = { re: new Float64Array(size), im: new Float64Array(size) };
  // Seconds in which an echo falls to 1/e, by octaves from 31 Hz up.
  [0.08, 0.07, 0.055, 0.04, 0.03, 0.022, 0.017, 0.013, 0.01].forEach((fade, octave) => {
    const middle = 31.25 * 2 ** octave,
      own = new Float64Array(size),
      none = new Float64Array(size);
    let energy = 0;
    for (let i = 0; i < long; i++) {
      const t = i / rate;
      own[i] = chance.bell() * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / fade);
      energy += own[i] ** 2;
    }
    fft(own, none, -1);
    for (let i = 0; i < size; i++) {
      const f = (Math.min(i, size - i) * rate) / size,
        off = Math.log2(Math.max(f, 1) / middle),
        // Neighbours give way to each other; the lowest takes all below it.
        share = octave === 0 && off < 0 ? 1 : Math.abs(off) < 1 ? Math.cos((Math.PI / 2) * off) : 0,
        gain = (share * strength) / Math.sqrt(energy);
      sum.re[i] += gain * own[i];
      sum.im[i] += gain * none[i];
    }
  });
  return sum;
}

/** What of a wave finds its way out of a building: through many rooms of different sizes, broken windows and round corners. */
function building(wave: Float64Array, rate: number, chance: Draws) {
  const size = 2 ** Math.ceil(Math.log2(wave.length + rate)),
    re = new Float64Array(size),
    im = new Float64Array(size),
    sum = manyEchoes(size, rate, rate, chance, 0.45);
  re.set(wave);
  fft(re, im, -1);
  for (let i = 0; i < size; i++) {
    const f = (Math.min(i, size - i) * rate) / size,
      // The straight way leads through walls and round corners.
      straight = 0.8 / (1 + (f / 450) ** 2),
      a = re[i],
      b = im[i],
      c = sum.re[i] + straight,
      d = sum.im[i];
    re[i] = a * c - b * d;
    im[i] = a * d + b * c;
  }
  fft(re, im, 1);
  return re.subarray(0, wave.length).map((v) => v / size);
}

/** The tones of a wave below `hertz`. */
function deep(wave: Float64Array, hertz: number, rate: number) {
  const ease = 1 - Math.exp((-2 * Math.PI * hertz) / rate);
  let once = 0,
    twice = 0;
  return wave.map((value) => {
    once += ease * (value - once);
    twice += ease * (once - twice);
    return twice;
  });
}

/** The wave of a blast after `metres`, over its strength there. */
function push({ size, metres, within }: Blast, rate: number, seconds: number) {
  const chance = draws(1);
  // Seconds over the air's pressure, growing with the root of the logarithm of the way.
  const long = 0.0021 * size * Math.sqrt(1 + Math.log(Math.max(1, metres / size))),
    rise = 2e-5 + 1.2e-7 * metres + (within ? 0.002 : 0),
    n = Math.round(rate * seconds),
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
  return within === 'building' ? building(out, rate, chance) : within ? deep(out, 70, rate) : out;
}

/** What a blast sends to someone, before anything throws it back: `seconds` of it. */
export function blastWave(blast: Blast, rate: number, seconds: number): Float64Array {
  // Half of every difference in decibels, up to about the loudest one can bear.
  const { size, metres, nearer = 1, over, heard } = blast,
    peak = (100 * size) / metres,
    gain = loudness * nearer * (heard?.loud ?? Math.sqrt(peak / (peak + 1))),
    wave = push(blast, rate, seconds);
  if (over) {
    dullOver(wave, over, rate);
  }
  return (heard?.below ? deep(wave, heard.below, rate) : wave).map((value) => gain * value);
}

/** A blast at both ears, `rate` samples a second, from its front on; `soon` leaves the echoes out. */
export function blastSound(blast: Blast, rate: number, soon: boolean): Ears {
  const { metres, side } = blast;
  return heardAround(
    blastWave(blast, rate, 4),
    soon ? openAir : openLand(),
    [side * metres, 2, Math.sqrt(1 - side ** 2) * metres],
    false,
    soon ? soonSeconds : blastSeconds,
    rate,
  );
}
