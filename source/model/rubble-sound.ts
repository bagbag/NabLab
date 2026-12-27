/**
 * A moment of a street that breaks and falls, as two ears hear it: many small knocks, drawn by chance from how many joints
 * broke and how much energy landed, by material and by quarter of the street.
 */
import { loudness } from './blast-sound';
import { cityKinds, cityView, type CityKind } from './city-block';
import { draws, type Draws } from './sound-tools';
import { heardFrom, openLand, town, type Ears } from './surroundings';

/** Metres from the middle of the street to the listener in front of it. */
export const cityListener = 115;
/** The street is counted by quarters of so many metres, as `heard_at` in fields/city.wgsl does. */
export const cityQuarters = 4;
export const quarterMetres = 20;
/** What falls is heard from the nearer of these, metres to the side of the street's middle. */
const places = [-30, 30];
/** What happened within `seconds`. */
export type Rubble = Readonly<{
  seconds: number;
  /** By quarters of the street from the left, and in each by `cityKinds`. */
  broken: readonly number[];
  /** Energy over concrete's density and per metre of depth, in the same order. */
  landed: readonly number[];
  /** Whether houses stand around, not open land. */
  town: boolean;
  /** Another for each moment, so that no two are alike. */
  seed: number;
}>;

type Material = 'concrete' | 'brick' | 'steel' | 'glass';
/** What each kind sounds like, and how much of its breaking and landing is heard. A pane has many joints. */
const voices: Readonly<Record<CityKind, readonly [of: Material, broken: number, landed: number]>> = {
  concrete: ['concrete', 1, 1],
  steel: ['steel', 1, 1],
  glass: ['glass', 0.125, 1],
  brick: ['brick', 1, 1],
  panel: ['brick', 0.5, 1],
  stone: ['concrete', 1, 1],
  grain: ['concrete', 0, 0.1],
  soil: ['concrete', 0, 0.1],
};
/** Joules heard of a unit that landed: a fit, not a measurement. All of a falling house would drown the rest. */
const joules = 400;
/** Pressure to loudspeaker: below a blast, since it goes on for seconds. */
const strength = 0.35 * loudness;
/** Beyond so many breaks of a kind in a moment none is told from the others: fewer and louder ones stand for them. */
const mostBreaks = 120;
const heardSeconds = 4;
/** Seconds after a moment in which its knocks still ring and its shards still fall. */
const ringSeconds = 1.2;

/** Adds a wave to a track, its first sample at `at`, `speed` times as fast. */
function put(into: Float64Array, wave: Float64Array, at: number, gain: number, speed = 1) {
  const from = Math.floor(at);
  for (let i = Math.max(0, -from); i * speed < wave.length - 1 && from + i < into.length; i++) {
    const p = i * speed,
      k = Math.floor(p);
    into[from + i] += gain * (wave[k] + (p - k) * (wave[k + 1] - wave[k]));
  }
}

/** Small sounds of a material, each of the same energy, to draw from. */
type Knocks = Readonly<{ land: readonly Float64Array[]; crack: readonly Float64Array[] }>;

function knocks(of: Material, rate: number, chance: Draws): Knocks {
  type Ring = Readonly<{
    tones: number;
    hertz: readonly [number, number];
    fade: readonly [number, number];
    tilt: number;
    seconds: number;
  }>;
  const ring = ({ tones, hertz: [low, high], fade, tilt, seconds }: Ring) => {
    const out = new Float64Array(Math.round(seconds * rate));
    for (let k = 0; k < tones; k++) {
      const f = Math.min(0.45 * rate, chance.log(low, high)),
        turn = (2 * Math.PI * f) / rate,
        start = 2 * Math.PI * chance.even(),
        less = Math.exp(-1 / (chance.log(...fade) * (low / f) ** 0.3 * rate));
      let gain = chance.bell() * (low / f) ** tilt;
      for (let i = 0; i < out.length && Math.abs(gain) > 1e-5; i++, gain *= less) {
        out[i] += gain * Math.sin(turn * i + start);
      }
    }
    return out;
  };
  const grit = (into: Float64Array, share: number, seconds: number, dull: number) => {
    const ease = 1 - Math.exp((-2 * Math.PI * dull) / rate);
    let slow = 0;
    into.forEach((_, i) => {
      slow += ease * (chance.bell() - slow);
      into[i] += share * slow * Math.exp(-i / rate / seconds);
    });
  };
  /** Begins as softly as the two give way to each other, and has the energy of all others. */
  const settle = (wave: Float64Array, soft: number) => {
    let sum = 0;
    wave.forEach((v, i) => {
      wave[i] = v * (1 - Math.exp(-i / (soft * rate))) * Math.min(1, (wave.length - i) / 60);
      sum += wave[i] ** 2;
    });
    return wave.map((v) => v / Math.sqrt(sum / rate));
  };
  const bank = (make: () => Float64Array) => Array.from({ length: 28 }, make);
  if (of === 'glass') {
    return {
      crack: bank(() => {
        const wave = ring({ tones: 16, hertz: [1500, 9000], fade: [0.008, 0.045], tilt: 0.3, seconds: 0.2 });
        grit(wave, 1.6, 0.012, 7000);
        return settle(wave, 1e-4);
      }),
      land: bank(() =>
        settle(ring({ tones: 5, hertz: [2600, 11000], fade: [0.012, 0.07], tilt: 0, seconds: 0.3 }), 5e-5),
      ),
    };
  }
  if (of === 'steel') {
    return {
      crack: bank(() =>
        settle(ring({ tones: 14, hertz: [180, 5000], fade: [0.03, 0.25], tilt: 0.4, seconds: 0.6 }), 3e-4),
      ),
      land: bank(() =>
        settle(ring({ tones: 14, hertz: [90, 3000], fade: [0.04, 0.3], tilt: 0.6, seconds: 0.7 }), 1e-3),
      ),
    };
  }
  const bright = of === 'brick' ? 1.6 : 1;
  return {
    // A crack runs in jerks.
    crack: bank(() => {
      const wave = new Float64Array(0.12 * rate);
      for (let k = 3 + 9 * chance.even(); k > 0; k--) {
        const jerk = ring({
          tones: 5,
          hertz: [350 * bright, 5200],
          fade: [0.002, 0.007],
          tilt: 0.5,
          seconds: 0.03,
        });
        grit(jerk, 1.5, 0.002, 5000);
        put(wave, jerk, 0.06 * rate * chance.even() ** 1.5, chance.log(0.2, 1));
      }
      return settle(wave, 1.5e-4);
    }),
    land: bank(() => {
      const wave = ring({
        tones: 9,
        hertz: [110 * bright, 2600 * bright],
        fade: [0.006, 0.03],
        tilt: 0.6,
        seconds: 0.16,
      });
      grit(wave, 1.2, chance.log(0.006, 0.03), 1500 * bright);
      return settle(wave, 8e-4);
    }),
  };
}

/** The ground giving way under something heavy. */
function thuds(rate: number, chance: Draws) {
  return Array.from({ length: 12 }, () => {
    const f = chance.log(28, 75),
      fade = chance.log(0.025, 0.07),
      wave = new Float64Array(0.35 * rate);
    let sum = 0;
    wave.forEach((_, i) => {
      const t = i / rate;
      wave[i] =
        Math.sin(2 * Math.PI * f * t * (1 + 0.6 * Math.exp(-t / 0.02))) *
        (1 - Math.exp(-t / 0.002)) *
        Math.exp(-t / fade);
      sum += wave[i] ** 2;
    });
    return wave.map((v) => v / Math.sqrt(sum / rate));
  });
}

/** How much of the energy of a knock is heard, as a pressure at 1 m for a joule. */
const heard = { concrete: 0.004, brick: 0.0048, steel: 0.007, glass: 0.007 } as const;

/** The root of the joules in the sound of a breaking joint, at least and at most. */
const tears: Readonly<Record<Material, readonly [number, number]>> = {
  concrete: [12, 110],
  brick: [9, 90],
  steel: [6, 60],
  glass: [6, 60],
};

/** Everything a moment does in one quarter to one material. */
function tumble(
  into: () => Float64Array,
  { crack, land }: Knocks,
  thud: readonly Float64Array[],
  of: Material,
  seconds: number,
  broken: number,
  landed: number,
  gain: number,
  rate: number,
  chance: Draws,
) {
  const when = () => seconds * chance.even() * rate,
    one = (list: readonly Float64Array[]) => list[Math.floor(list.length * chance.even())],
    count = (mean: number) => Math.floor(mean + chance.even()),
    many = Math.sqrt(Math.max(1, broken / mostBreaks));
  for (let k = count(Math.min(mostBreaks, broken)); k > 0; k--) {
    const then = when();
    put(into(), one(crack), then, gain * many * heard[of] * chance.log(...tears[of]), chance.log(0.65, 1.5));
    for (let shard = of === 'glass' ? count(7) : 0; shard > 0; shard--) {
      const falls = chance.log(0.1, 0.8) * rate;
      put(
        into(),
        one(land),
        then + falls,
        gain * many * heard.glass * chance.log(0.6, 7),
        chance.log(0.7, 1.6),
      );
    }
  }
  // Half of the differences in decibels stay, as between blasts.
  const loud = gain * heard[of] * Math.max(1, landed / 1e5) ** -0.12 * Math.min(1, landed / 1e5) ** -0.2;
  // Pieces of all sizes: the smaller, the more, and each size with about the same energy in all.
  for (let share = 0.2, n = 3; landed > 0 && share > 5e-4; share /= 5, n *= 2.7) {
    for (let k = count(n * Math.min(1, landed / 300)); k > 0; k--) {
      const energy = (landed * share * chance.log(0.3, 3)) / 5,
        then = when(),
        light = Math.min(1.9, Math.max(0.45, (energy / 3000) ** -0.11));
      put(into(), one(land), then, loud * Math.sqrt(energy), light * chance.log(0.8, 1.25));
      if (energy > 300 && of !== 'glass') {
        const heavy = Math.sqrt(energy * Math.min(1, energy / 3000));
        put(into(), one(thud), then, 2 * loud * heavy, chance.log(0.6, 1.6));
      }
    }
  }
}

/** What every moment shares is worked out once. */
function once<Key, Value>(make: (key: Key) => Value) {
  const known = new Map<Key, Value>();
  return (key: Key) => {
    if (!known.has(key)) {
      known.set(key, make(key));
    }
    return known.get(key)!;
  };
}

/**
 * Makes the sounds of moments, `rate` samples a second, each from when its first knock is heard. `whole` is false for one
 * without echoes: what the street around does to a sound takes most of a second to work out, but only once.
 */
export function rubbleSounds(rate: number) {
  const longest = Math.ceil((ringSeconds + 0.5) * rate),
    knocksOf = once((of: Material) => knocks(of, rate, draws(2))),
    thud = thuds(rate, draws(3)),
    // Two places for all of the street: what lies between them is shared out.
    ways = once((around: 'town' | 'land') =>
      places.map((x) =>
        heardFrom(
          around === 'town' ? town() : openLand(),
          [x, 2, cityListener],
          false,
          heardSeconds,
          rate,
          longest,
        ),
      ),
    );
  /** One of the two tracks at both ears by the straight way alone, a little dulled by the air. */
  const plain = (track: Float64Array, k: number): Ears => {
    const side = places[k] / Math.hypot(places[k], cityListener),
      ease = 1 - Math.exp((-2 * Math.PI * 4000) / rate);
    let slow = 0;
    const dull = track.map((value) => (slow += ease * (value - slow)));
    return [
      Float32Array.from(dull, (v) => (1 - 0.3 * side) * v),
      Float32Array.from(dull, (v) => (1 + 0.3 * side) * v),
    ];
  };
  let ready: string | undefined;
  return (
    { seconds, broken, landed, seed, ...rubble }: Rubble,
    soon: boolean,
  ): { ears: Ears; whole: boolean } => {
    const around = rubble.town ? 'town' : 'land',
      whole = !soon || ready === around,
      chance = draws(seed),
      tracks = places.map(() => new Float64Array(longest));
    for (let quarter = 0; quarter < cityQuarters; quarter++) {
      const x = quarterMetres * (quarter + 0.5) - cityView.width / 2,
        right = (x - places[0]) / (places[1] - places[0]);
      cityKinds.forEach((kind, k) => {
        const at = quarter * cityKinds.length + k,
          [of, breaks, lands] = voices[kind];
        if (broken[at] || landed[at]) {
          tumble(
            // Each knock whole from one of the two: a sound over both ways would cancel itself in places.
            () => tracks[chance.even() < right ? 1 : 0],
            knocksOf(of),
            thud,
            of,
            seconds,
            breaks * broken[at],
            lands * joules * landed[at],
            strength / cityListener,
            rate,
            chance,
          );
        }
      });
    }
    const [one, other] = whole ? ways(around).map((way, k) => way(tracks[k])) : tracks.map(plain);
    if (whole) {
      ready = around;
    }
    return { ears: [one[0].map((v, i) => v + other[0][i]), one[1].map((v, i) => v + other[1][i])], whole };
  };
}
