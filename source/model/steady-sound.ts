/**
 * Sounds that go on: surf, a running tap, sliding sand. Each is a bed of noise that runs round and round, and what
 * happens in the scene only says how loud each bed is. Several beds together change their colour with it.
 */
import { draws, fft, type Draws } from './sound-tools';
import type { Ears } from './surroundings';
import { bubble } from './water-sound';

/** A bed by its name; the same object each time, so that it is worked out once. */
export type SteadyRecipe = Readonly<{ kind: 'steady'; bed: keyof typeof makers }>;
/** How a bed is heard now. */
export type Steady = Readonly<{
  of: SteadyRecipe;
  /** Its strength, and how far to the side, -1 to 1. */
  level: number;
  side: number;
  /** How many times as fast it runs, and so as high. */
  pace?: number;
  /** The tone in hertz of the air over the water in a glass, which rings with what falls in. */
  column?: number;
}>;

/** Samples of a bed, some 11 s. */
const length = 2 ** 18;
/** How strong each bed is by itself. */
const strength = 0.1;

/** A noise as strong at each pitch as `shape` says; made of tones that all fit into its length, it has no seam. */
function noise(rate: number, chance: Draws, shape: (f: number) => number) {
  const re = new Float64Array(length),
    im = new Float64Array(length);
  for (let i = 1; i < length / 2; i++) {
    const f = (i * rate) / length,
      // As much in every octave.
      gain = shape(f) / Math.sqrt(f);
    re[i] = gain * chance.bell();
    im[i] = gain * chance.bell();
  }
  fft(re, im, 1);
  return re;
}
/** Strongest between two pitches, and falling below and above by so many decibels an octave. */
const band = (low: number, high: number, below: number, above: number) => (f: number) =>
  10 ** (-(f < low ? below * Math.log2(low / f) : f > high ? above * Math.log2(f / high) : 0) / 20);

/** Many single sounds strewn over a bed, `each` a second; one that reaches over the end goes on at the start. */
function strewn(rate: number, chance: Draws, each: number, make: () => Float64Array) {
  const out = new Float64Array(length);
  for (let k = Math.round((each * length) / rate); k > 0; k--) {
    const from = Math.floor(chance.even() * length);
    make().forEach((v, i) => (out[(from + i) % length] += v));
  }
  return out;
}
/** Two grains that meet: a tick of a millisecond or two. */
function tick(rate: number, chance: Draws, soft: number) {
  const f = chance.log(2300, 8000),
    fade = chance.log(1.2, 4) / f,
    turn = 2 * Math.PI * chance.even(),
    // Few are strong.
    gain = soft * Math.exp(0.9 * chance.bell());
  return Float64Array.from(
    { length: Math.ceil(7 * fade * rate) },
    (_, i) =>
      gain *
      Math.sin((2 * Math.PI * f * i) / rate + turn) *
      (1 - Math.exp((-i * f) / rate)) *
      Math.exp(-i / (fade * rate)),
  );
}

/** What each ear hears of a bed; both hear other chances of the same. */
const makers = {
  /** Ground that shakes. */
  rumble: (rate, chance) => noise(rate, chance, band(45, 130, 12, 8)),
  /** The weight of a train on its rails, close by: one thing, the same at both ears. */
  tread: (rate, chance) => noise(rate, chance, band(55, 140, 12, 8)),
  /** The body of a breaking wave. */
  roar: (rate, chance) => noise(rate, chance, band(280, 750, 9, 8)),
  /** Its bubbles, too many to hear apart. */
  rush: (rate, chance) => noise(rate, chance, band(450, 1300, 7, 5.5)),
  /** Foam that bursts. */
  foam: (rate, chance) => noise(rate, chance, band(1800, 5000, 9, 5)),
  /** Water that falls into water: bubbles one by one. */
  bubbles: (rate, chance) =>
    strewn(rate, chance, 55, () => {
      const gain = Math.exp(0.7 * chance.bell());
      return bubble(chance.log(1.1, 6), rate).map((v) => gain * v);
    }),
  /** Grains one by one, and so many that they hiss. */
  grains: (rate, chance) => strewn(rate, chance, 90, () => tick(rate, chance, 1)),
  sand: (rate, chance) => noise(rate, chance, band(2700, 6500, 8, 6)),
  /** The low roar of flames. */
  fire: (rate, chance) => noise(rate, chance, band(60, 180, 9, 6.5)),
  /** Air that rushes past something or out of a fan: soft, with little hiss. */
  wind: (rate, chance) => noise(rate, chance, band(110, 420, 8, 8)),
  /** Water that boils off in a pan: many small bursts. */
  sizzle: (rate, chance) => {
    const hiss = noise(rate, chance, band(900, 3200, 9, 8)),
      loud = Math.sqrt(hiss.reduce((sum, v) => sum + v * v, 0) / length);
    return strewn(rate, chance, 120, () => tick(rate, chance, 0.4)).map(
      (v, i) => v + (0.25 * hiss[i]) / loud,
    );
  },
} satisfies Record<string, (rate: number, chance: Draws) => Float64Array>;

export const steadyBeds = Object.fromEntries(
  Object.keys(makers).map((bed) => [bed, { kind: 'steady', bed }]),
) as Readonly<Record<SteadyRecipe['bed'], SteadyRecipe>>;

export function steadySound({ bed }: SteadyRecipe, rate: number): Ears {
  const chance = draws(21),
    ear = () => {
      const wave = makers[bed](rate, chance),
        loud = Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / length);
      return Float32Array.from(wave, (v) => (strength * v) / loud);
    };
  const left = ear();
  // A copy: each ear's wave is handed from the worker on its own.
  return [left, bed === 'tread' ? left.slice() : ear()];
}

/** What breaks of a sea on its left and right, in world units⁴ a second, and the foam that is left of it. */
export type Surf = Readonly<{ breaking: readonly number[]; foam: readonly number[] }>;
/** A wave of a usual swell where it breaks. */
const usualSurf = 1e-6;
/** The surf as someone on the shore hears it: a larger wave is deeper too, and its foam hisses on after it. */
export const surfSounds = ({ breaking, foam }: Surf): readonly Steady[] =>
  breaking.flatMap((much, k) => {
    const power = much / usualSurf,
      side = k ? 0.6 : -0.6;
    return [
      { of: steadyBeds.roar, level: 0.35 * power ** 0.5, side },
      { of: steadyBeds.rush, level: 0.45 * power ** 0.4, side },
      { of: steadyBeds.foam, level: 0.17 * (foam[k] / usualSurf) ** 0.4, side },
    ];
  });

/** Metres that a world unit of the kitchen stands for, with a glass 12 cm high, and half the glass's width. */
const kitchenMetres = 0.36;
const glassRadius = 0.11 * kitchenMetres;
/**
 * A tap that runs. `broke` is what breaks up a second, and `air` the height in world units of the air over the water in
 * the glass it runs into: a pipe with one end shut, which rings higher the fuller the glass is.
 */
export function tapSounds(broke: number, air: number | undefined): readonly Steady[] {
  const power = broke / 0.02,
    column = air === undefined ? undefined : 343 / (4 * (air * kitchenMetres + 0.6 * glassRadius));
  return [
    { of: steadyBeds.bubbles, level: 0.5 * power ** 0.4, side: 0, column },
    { of: steadyBeds.rush, level: 0.1 * power ** 0.6, side: 0, column, pace: 1.6 },
  ];
}

/** What rubs and knocks a second in a half of the picture (runtime/sand-grid.ts) in which sand slides well, and what is too little to hear. */
const usualSand = 600;
const quietSand = 1;
/** The mean grain at which the beds sound as they are: a larger one rings deeper. */
const usualGrain = 0.3;
/** Sand that moves. Few grains tick one by one, many hiss. */
export const sandSounds = (stirred: readonly number[], grain: number): readonly Steady[] =>
  stirred.flatMap((much, k) => {
    const power = Math.max(0, much - quietSand) / usualSand,
      at = { side: k ? 0.5 : -0.5, pace: (usualGrain / grain) ** 0.7 };
    return [
      { of: steadyBeds.grains, level: 0.4 * power ** 0.35, ...at },
      { of: steadyBeds.sand, level: 0.42 * power ** 0.5, ...at },
    ];
  });
