/** Fire and frying: a roar and a hiss that follow the heat, and wood that cracks in it by chance. */
import type { SceneHearing, SceneSounding } from './scene-hearing';
import { draws, once } from './sound-tools';
import { steadyBeds, type Steady } from './steady-sound';
import type { Ears } from './surroundings';

/** Where the microphone of the campfire starts: on the ground before it. */
export const fireMicrophone = { x: 0.5, y: 1.04 } as const;

/** A piece of wood that cracks: how large, 0 to 1, how far to the side, and how much louder than from the usual place. */
export type Crack = Readonly<{ size: number; side: number; seed: number; loud?: number }>;

const crackSeconds = 0.26,
  /** Silence before it: a frame or two may pass before it plays, and it swells up first. */
  lead = 0.06;

export function crackSound({ size, side, seed, loud: louder = 1 }: Crack, rate: number): Ears {
  const chance = draws(seed),
    n = Math.round(crackSeconds * rate),
    wave = new Float64Array(n),
    // One crack is often some, close together.
    clicks = 1 + Math.floor(3.5 * chance.even() ** 2);
  for (let k = 0, at = lead; k < clicks; k++, at += chance.log(0.004, 0.05)) {
    const gain = k ? chance.between(0.15, 0.6) : 1;
    for (let tone = 0; tone < 7; tone++) {
      // The last is the wood itself, larger and duller.
      const body = tone === 6,
        f = body ? chance.log(350, 900) : chance.log(1500, 7500),
        fade = body ? chance.between(0.003, 0.007) : chance.log(0.0004, 0.0025),
        turn = 2 * Math.PI * chance.even(),
        loud = gain * (body ? 0.8 * size : 0.5);
      for (let i = Math.round(at * rate), t = 0; i < n && t < 9 * fade; i++, t += 1 / rate) {
        wave[i] +=
          loud * Math.sin(2 * Math.PI * f * t + turn) * (1 - Math.exp(-t / 0.00012)) * Math.exp(-t / fade);
      }
    }
  }
  const most = wave.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0),
    loud = (louder * (0.02 + 0.3 * size ** 2)) / most,
    ear = (sign: number) => Float32Array.from(wave, (v) => loud * v * (1 + 0.5 * sign * side));
  return [ear(-1), ear(1)];
}

/** Decibels between two places from which the cracks are worked out anew. */
const crackStep = 2;
/** The cracks there are from so many steps: each is worked out once and comes again and again, by chance. Most are small. */
const cracksFrom = once((steps: number) =>
  Array.from({ length: 24 }, (_, k) => {
    const chance = draws(100 + k);
    return {
      kind: 'crack',
      of: {
        size: chance.even() ** 2.5,
        side: (k % 2 ? 1 : -1) * chance.between(0.1, 0.6),
        seed: k + 1,
        loud: 10 ** ((crackStep * steps) / 20),
      },
    } as const;
  }),
);
/** World units over the ground at which the flames' heat is taken: 30 cm. */
export const flameHeight = 0.15;
/** A heat of the campfire's air in °C: 1 is 900 K above an evening of 10 °C. */
export const flameCelsius = (heat: number) => 10 + 900 * heat;
/**
 * The heat to the left and right of the microphone, by how near it is (`heardShare`), all there is, and the hottest at
 * `flameHeight`.
 */
export type FireHeat = Readonly<{ heard: readonly [number, number]; all: number; hottest: number }>;
/** The heat over a campfire as it starts (runtime/fire-ear.ts), and the cracks a second at that. */
const usualFire = 0.037,
  usualCracks = 2.6;
/** Seconds from here to a crack that is on its way: one that is new must be worked out first. */
const ahead = 0.25;

/**
 * A fire by the heat on the left and right of its microphone. The roar is the scene's. The scene burns no wood, so its
 * cracks are chosen: they come by chance, the hotter it is the more often, wherever one listens.
 */
export function createFireListener() {
  let last = 0,
    chance = draws(5),
    sounds: readonly SceneSounding[] = [];
  return (
    since: number,
    { heard, all }: Omit<FireHeat, 'hottest'>,
  ): Pick<SceneHearing, 'sounds' | 'steady'> => {
    if (since < last) {
      last = since;
      chance = draws(5);
      sounds = [];
    }
    const [left, right] = heard,
      due = (Math.min(0.2, since - last) * usualCracks * all) / usualFire,
      fresh = chance.even() < due;
    last = since;
    if (fresh || sounds.some(({ at }) => since > at + crackSeconds)) {
      const cracks = cracksFrom(Math.round((10 * Math.log10((left + right) / all || 1)) / crackStep)),
        one =
          (chance.even() * (left + right) > left ? 1 : 0) +
          2 * Math.floor((chance.even() * cracks.length) / 2);
      sounds = [
        ...sounds.filter(({ at }) => since <= at + crackSeconds),
        ...(fresh ? [{ at: since + ahead, of: cracks[one] }] : []),
      ];
    }
    return {
      sounds,
      steady: heard.map((much, k) => ({
        of: steadyBeds.fire,
        level: 0.25 * ((2 * much) / usualFire) ** 0.7,
        side: k ? 0.35 : -0.35,
      })),
    };
  };
}

/** Pans by the water that boils off in each, 1 as much as from a fresh egg on hot metal. */
export const fryingSounds = (boils: readonly number[]): readonly Steady[] =>
  boils.map((much, k) => ({ of: steadyBeds.sizzle, level: 0.2 * much ** 0.6, side: k ? 0.5 : -0.5 }));
