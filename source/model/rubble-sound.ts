/**
 * A moment of a street that breaks and falls, as two ears hear it. Many equal knocks would add up to a hiss, so only a few
 * are drawn by chance from how many joints broke and how much energy landed: single heavy hits that stand out, under them
 * the soft roar of all the rest, and some small pieces that trickle.
 */
import { blastWave, heardLead, loudness, murmur, type Blast } from './blast-sound';
import { cityKinds, cityView, type CityKind } from './city-block';
import type { MicrophonePlace } from './microphone';
import { draws, once, put, type Draws } from './sound-tools';
import { openLand, soundPlace, soundSpeed, town, type Ears, type Send } from './surroundings';

/** Metres from the middle of the street to the listener in front of it. */
export const cityListener = 115;
/** The street is counted by quarters of so many metres, as `heard_at` in fields/city.wgsl does. */
export const cityQuarters = 4;
export const quarterOf = (width: number) => Math.ceil(width / cityQuarters);
export const quarterMetres = quarterOf(cityView.width);
/** What happened within `seconds`. */
export type Rubble = Readonly<{
  seconds: number;
  /** By quarters of the street from the left, and in each by `cityKinds`. */
  broken: readonly number[];
  /** Energy over concrete's density and per metre of depth, in the same order. */
  landed: readonly number[];
  /** Metres of the street that the quarters are of, if not `cityView.width`. */
  width?: number;
  /** Another for each moment, so that no two are alike. */
  seed: number;
  /** How loud it is, 1 as in the falling city. */
  loud?: number;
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
/** Metres from a place to what breaks `x` to the right of the middle of the street, at any height. */
export const streetMetres = (from: MicrophonePlace, x: number) =>
  Math.hypot(x - from.x, Math.max(0, from.y - 12), Math.max(6, from.away));
/** Metres to the right of the middle of a street at which a quarter of it begins, or a share of the way through. */
const quarterAt = (k: number, width: number = cityView.width) => quarterOf(width) * k - width / 2;
const amountOf = (amounts: readonly number[], quarter: number) =>
  amounts
    .slice(quarter * cityKinds.length, (quarter + 1) * cityKinds.length)
    .reduce((sum, own) => sum + own, 0);
/** Metres from a place to the nearest quarter of the street in which something happens. */
export const nearestQuarter = (
  from: MicrophonePlace,
  happens: (quarter: number) => boolean,
  width?: number,
) =>
  Math.min(
    ...Array.from({ length: cityQuarters }, (_, k) => {
      return happens(k)
        ? streetMetres(from, Math.max(quarterAt(k, width), Math.min(quarterAt(k + 1, width), from.x)))
        : Infinity;
    }),
  );
/** Metres from a place to what happens in a moment, by how much of it happens where. */
function meanMetres(from: MicrophonePlace, { broken, landed, width }: Rubble) {
  let all = 0,
    sum = 0;
  for (let k = 0; k < cityQuarters; k++) {
    const amount = amountOf(broken, k) + amountOf(landed, k);
    all += amount;
    sum += amount * streetMetres(from, quarterAt(k + 0.5, width));
  }
  return all ? sum / all : from.away;
}
/**
 * How much louder it is from so many metres than from where one listens at first. Farther off, half of the difference in
 * decibels; nearer, a third of it, or all that lands would run into the limit of the loudspeaker.
 */
export const nearer = (metres: number, first: number = cityListener) =>
  (first / metres) ** (metres > first ? 0.5 : 0.3);
/** The metres whose echoes stand for those from so many: places nearly as far off share them. */
export const echoMetres = (metres: number, first: number = cityListener) =>
  first * 2 ** (Math.round(2 * Math.log2(metres / first)) / 2);
/** Units of energy a second that land in the thick of a collapse. */
const thick = 60_000;
/** Pressure to loudspeaker, of what lands in the thick of it. */
const strength = 0.25 * loudness;
/** At most so many heavy hits, small pieces and cracks in a moment, whatever goes on. */
const most = { hits: 3, small: 7, cracks: 5 } as const;
const heardSeconds = 3.5;
/** Seconds after a moment in which its knocks still ring and its shards still fall. */
const ringSeconds = 1;

/** Small sounds of a material, each of the same energy, to draw from. */
type Knocks = Readonly<Record<'land' | 'crack', readonly Float64Array[]>>;

export function knocks(of: Material, rate: number, chance: Draws): Knocks {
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

/** Heavy pieces that come down on others: a deep blow, and the rubble under them gives way for some tenths of a second. */
function blows(rate: number, chance: Draws) {
  return Array.from({ length: 16 }, () => {
    const f = chance.log(60, 120),
      fade = chance.log(0.03, 0.07),
      crush = chance.log(0.05, 0.16),
      wave = murmur(Math.round(0.7 * rate), rate, chance.log(180, 420), chance);
    let sum = 0;
    wave.forEach((noise, i) => {
      const t = i / rate;
      wave[i] =
        (1 - Math.exp(-t / 0.0015)) *
        Math.min(1, (wave.length - i) / 200) *
        (0.7 * Math.sin(2 * Math.PI * f * t * (1 + 0.5 * Math.exp(-t / 0.02))) * Math.exp(-t / fade) +
          noise * Math.exp(-t / crush));
      sum += wave[i] ** 2;
    });
    return wave.map((v) => v / Math.sqrt(sum / rate));
  });
}

/**
 * Makes the sounds of a street, `rate` samples a second, each from when it is first heard: a charge, or a moment of what
 * breaks and lands. `whole` is false for one without echoes: what stands around, houses or open land, takes most of a second
 * to work out, but only once.
 */
export function streetSounds(rate: number) {
  const knocksOf = once((of: Material) => knocks(of, rate, draws(2))),
    blow = once(() => blows(rate, draws(3))),
    // One place for all of the street, whose echoes it shares.
    placeOf = once((key: string) => {
      const [away, around] = key.split(' ');
      return soundPlace(
        around === 'town' ? town : openLand,
        [0, 2, Number(away)],
        heardSeconds,
        ringSeconds + 0.5,
        rate,
      );
    });
  return (
    what: Rubble | Blast,
    inTown: boolean,
    soon: boolean,
    from?: MicrophonePlace,
  ): { ears: Ears; whole: boolean } => {
    const metres = from && ('metres' in what ? from.away : meanMetres(from, what));
    const away = metres ? echoMetres(metres) : cityListener;
    return placeOf(`${away} ${inTown ? 'town' : 'land'}`)((send) => {
      if ('metres' in what) {
        send(blastWave(what, rate, ringSeconds), what.side, what.heard ? heardLead * rate : 0, 1);
      } else {
        fall(what, send, from);
      }
    }, soon);
  };

  function fall(what: Rubble, send: Send, from?: MicrophonePlace) {
    const { seconds, broken, landed, width, seed, loud: share = 1 } = what,
      chance = draws(seed),
      nearest = from && nearestQuarter(from, (k) => amountOf(broken, k) + amountOf(landed, k) > 0, width),
      /** A wave from `x` metres to the right of the middle: from the middle in front all of the street is as far away. */
      sendFrom = (wave: Float64Array, x: number, at: number, gain: number, speed?: number) => {
        const metres = from ? streetMetres(from, x) : cityListener;
        send(
          wave,
          from ? (x - from.x) / metres : x / Math.hypot(x, cityListener),
          from ? at + (Math.max(0, metres - nearest!) / soundSpeed) * rate : at,
          share * (from ? gain * nearer(metres) : gain),
          speed,
        );
      },
      one = <Item>(list: readonly Item[]) => list[Math.floor(list.length * chance.even())],
      count = (mean: number) => Math.floor(mean + chance.even()),
      /** One of the quarters and kinds, the likelier the more happened there. */
      drawn = (amounts: readonly number[], share: 1 | 2) => {
        const parts = amounts.map((amount, k) => amount * voices[cityKinds[k % cityKinds.length]][share]),
          all = parts.reduce((sum, part) => sum + part, 0);
        return {
          all,
          next() {
            let left = all * chance.even();
            const at = Math.max(
                0,
                parts.findIndex((part) => (left -= part) < 0),
              ),
              x = quarterAt(Math.floor(at / cityKinds.length) + chance.even(), width);
            return { of: voices[cityKinds[at % cityKinds.length]][0], x };
          },
        };
      },
      when = () => seconds * chance.even() * rate,
      lands = drawn(landed, 2),
      breaks = drawn(broken, 1),
      power = lands.all / seconds / thick,
      // Blows are heard by their energy, but the ear takes the strongest for less.
      loud = (strength * Math.sqrt(power / (1 + power / 2))) / 10;
    for (let k = count(most.hits * Math.min(1, 6 * power)); k > 0; k--) {
      const { of, x } = lands.next(),
        // Few are very heavy, and those are deeper.
        weight = chance.even() ** 2,
        then = when(),
        gain = loud * (0.12 + weight);
      sendFrom(one(blow(0)), x, then, gain, 1.5 - 0.7 * weight);
      sendFrom(one(knocksOf(of).land), x, then, 0.35 * gain, 0.9 - 0.4 * weight);
    }
    // All else that lands runs together. It swells up and dies away as long as the moment lasts, over its neighbours.
    if (power > 0) {
      // From all sides: each half of the street roars by itself.
      for (const side of [-0.3, 0.3]) {
        const bed = murmur(Math.ceil(2 * seconds * rate), rate, 260, chance);
        send(
          bed.map((value, i) => value * Math.sin((Math.PI * i) / bed.length)),
          side,
          0,
          share * 0.28 * loud * (from ? nearer(meanMetres(from, what)) : 1),
        );
      }
    }
    for (let k = count(most.small * Math.min(1, 40 * power)); k > 0; k--) {
      const { of, x } = lands.next();
      sendFrom(
        one(knocksOf(of).land),
        x,
        when(),
        0.25 * loud ** 0.7 * chance.log(0.05, 0.4),
        chance.log(0.8, 1.6),
      );
    }
    for (let k = count(Math.min(most.cracks, breaks.all / 4)); k > 0; k--) {
      const { of, x } = breaks.next(),
        then = when(),
        gain = 0.02 * strength * Math.min(3, Math.sqrt(1 + breaks.all / 40)) * chance.log(0.1, 1);
      sendFrom(one(knocksOf(of).crack), x, then, gain, chance.log(0.65, 1.5));
      for (let shard = of === 'glass' ? 4 : 0; shard > 0; shard--) {
        sendFrom(
          one(knocksOf(of).land),
          x,
          then + chance.log(0.1, 0.8) * rate,
          0.3 * gain * chance.log(0.1, 1),
          chance.log(0.7, 1.6),
        );
      }
    }
  }
}
