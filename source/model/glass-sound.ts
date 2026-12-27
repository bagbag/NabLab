/**
 * A small pane of glass on a bench as two ears hear it: the tick of the hammer, the snap of each crack that runs, and the
 * rush of a toughened pane that goes to crumbs all at once.
 */
import { murmur } from './blast-sound';
import { glassPane } from './glass-pane';
import { knocks } from './rubble-sound';
import type { SceneSounding, SoundRecipe } from './scene-hearing';
import { draws, once, put, type Draws } from './sound-tools';
import type { Ears, Point } from './surroundings';

/** Where one listens, in metres from the middle of the pane: to the right, up, and before the picture. */
export const glassListener: Point = [0, 0, 0.5];
/** The pane is counted in so many strips from its left. */
export const glassStrips = 4;
/** What tore within `seconds`. */
export type GlassTears = Readonly<{
  listener: Point;
  seconds: number;
  /** Millimetres of crack in each strip. */
  torn: readonly number[];
  /** Whether the pane bursts now: nothing before it tore nearly as fast. */
  bursts: boolean;
  seed: number;
}>;
/** A blow of a strength, 1 for a usual one, at so many millimetres from the middle, or what tore. */
export type GlassSound = Readonly<{ listener: Point; blow: number; x: number }> | GlassTears;

/** Millimetres of crack a second from which on it is a rush and no longer single cracks. */
const rushes = 2000;
const heardSeconds = 0.9;
/** How far to the side, -1 to 1, something `x` millimetres from the middle is heard: much wider than it is, as the picture is. */
const sideOf = (x: number, [right, , away]: Point) => {
  const aside = 8 * (x / 1000 - right);
  return aside / Math.hypot(aside, away);
};

/** A burst of noise, strongest near `peak` hertz, that rises within `soft` and falls within `fade` seconds. */
const burst = (peak: number, fade: number, soft: number, rate: number, chance: Draws) =>
  murmur(Math.ceil(7 * fade * rate), rate, peak, chance).map(
    (v, i) => v * (1 - Math.exp(-i / (soft * rate))) * Math.exp(-i / (fade * rate)),
  );

/** Makes the sounds of the pane, `rate` samples a second. */
export function glassSounds(rate: number) {
  const n = Math.round(heardSeconds * rate),
    bank = once(() => knocks('glass', rate, draws(4))),
    // Books and curtains of a furnished room: a few soft, dull echoes.
    echoes = once(() => {
      const chance = draws(6);
      return Array.from({ length: 14 }, () => {
        const late = chance.log(0.006, 0.07);
        return {
          late,
          side: chance.between(-0.9, 0.9),
          gain: 0.12 * chance.bell() * Math.exp(-late / 0.035),
        };
      });
    });
  return (what: GlassSound): Ears => {
    const near = [new Float64Array(n), new Float64Array(n)] as const,
      strength = glassListener[2] / what.listener[2],
      send = (wave: Float64Array, side: number, at: number, gain: number, speed = 1) =>
        near.forEach((ear, k) =>
          put(ear, wave, at * rate, strength * gain * (1 + (k ? 0.45 : -0.45) * side), speed),
        );
    if ('blow' in what) {
      const chance = draws(3),
        side = sideOf(what.x, what.listener),
        loud = Math.sqrt(what.blow);
      send(burst(3400, 0.0035, 5e-5, rate, chance), side, 0, 0.34 * loud);
      send(burst(900, 0.007, 3e-4, rate, chance), side, 0, 0.26 * loud);
      send(burst(210, 0.02, 0.001, rate, chance), side, 0, 0.3 * loud);
    } else {
      tears(what, send);
    }
    // What comes back has lost its high tones.
    const dull = near.map((ear) => {
        let slow = 0;
        return ear.map((v) => (slow += 0.35 * (v - slow)));
      }),
      out = near.map((ear) => ear.slice());
    for (const { late, side, gain } of echoes(0)) {
      out.forEach((ear, k) => put(ear, dull[k], late * rate, gain * (1 + (k ? 0.5 : -0.5) * side)));
    }
    const ear = (wave: Float64Array) =>
      Float32Array.from(wave, (v, i) => v * Math.min(1, (n - i) / (0.1 * rate)));
    return [ear(out[0]), ear(out[1])];
  };

  function tears(
    { listener, seconds, torn, bursts, seed }: GlassTears,
    send: (wave: Float64Array, side: number, at: number, gain: number, speed?: number) => void,
  ) {
    const chance = draws(seed),
      { crack, land } = bank(0),
      one = (list: readonly Float64Array[]) => list[Math.floor(list.length * chance.even())],
      all = torn.reduce((sum, length) => sum + length, 0),
      pace = all / seconds,
      // Half of every difference in decibels.
      loud = Math.min(1, (pace / 4e4) ** 0.25),
      side = (strip: number) => sideOf(2 * glassPane.wide * ((strip + 0.5) / glassStrips - 0.5), listener),
      drawn = () => {
        let left = all * chance.even();
        return side(
          Math.max(
            0,
            torn.findIndex((length) => (left -= length) < 0),
          ),
        );
      };
    if (bursts) {
      send(burst(2600, 0.008, 1e-4, rate, chance), drawn(), 0, 0.5);
      send(burst(700, 0.02, 4e-4, rate, chance), drawn(), 0, 0.45);
      send(burst(180, 0.035, 0.002, rate, chance), 0, 0, 0.4);
    }
    // Single cracks snap. Many at once would only rattle, so the rest runs together.
    for (let k = Math.min(2, Math.round(all / 10 + chance.even() / 2)); k > 0; k--) {
      const from = drawn(),
        at = seconds * chance.even();
      send(one(crack), from, at, 0.024 * loud * chance.log(0.4, 1), chance.log(0.7, 1.1));
      for (let shard = 2; shard > 0; shard--) {
        const later = at + chance.log(0.01, 0.2);
        send(one(land), from, later, 0.006 * loud * chance.log(0.2, 1), chance.log(0.6, 1));
      }
    }
    if (pace > rushes) {
      const long = Math.ceil(2 * seconds * rate),
        swell = (i: number) => Math.sin((Math.PI * i) / long);
      torn.forEach((length, k) => {
        const share = Math.sqrt(length / all) * loud,
          grain = murmur(long, rate, 60, chance),
          fine = murmur(long, rate, 4200, chance),
          body = murmur(long, rate, 900, chance);
        send(
          fine.map((v, i) => swell(i) * (0.085 * v * Math.max(0.15, 1 + 0.6 * grain[i]) + 0.04 * body[i])),
          side(k),
          0,
          share,
        );
      });
    }
  }
}

/** Scene seconds of tearing that are worked out together, and those in which that is done. */
const momentSeconds = 0.15;
const workSeconds = 0.15;
/** Millimetres of crack in a moment below which nothing is heard. */
const quiet = 0.7;
/** Scene seconds after which any of these sounds is over. */
const over = 2;

/** What was torn at a time, in scene seconds since the Restart: millimetres of crack in each strip, since the pane was whole. */
export type GlassTorn = Readonly<{ at: number; torn: readonly number[] }>;

/** What someone at the bench hears, in scene seconds since the Restart. Time runs far slower there, but each sound keeps its tone. */
export function createGlassListener(listener: Point) {
  let sounds: readonly SceneSounding[] = [],
    last: GlassTorn | undefined,
    fastest = 0,
    seed = 0;
  const add = (since: number, at: number, of: Extract<SoundRecipe, { kind: 'glass' }>['of']) => {
    sounds = [...sounds.filter((sound) => since - sound.at < over), { at, of: { kind: 'glass', of } }];
  };
  return {
    get sounds() {
      return sounds;
    },
    /** A new pane. */
    begin() {
      sounds = [];
      last = undefined;
      fastest = 0;
    },
    blow(since: number, strength: number, x: number) {
      // So soon that eye and ear take them for one.
      add(since, since + 0.07, { listener, blow: strength, x });
    },
    tear(since: number, torn: GlassTorn) {
      if (last && torn.at - last.at < momentSeconds) {
        return;
      }
      const before = last ?? { at: torn.at - momentSeconds, torn: torn.torn.map(() => 0) },
        seconds = Math.min(3 * momentSeconds, torn.at - before.at),
        more = torn.torn.map((length, k) => length - before.torn[k]),
        all = more.reduce((sum, length) => sum + length, 0),
        pace = all / seconds;
      last = torn;
      if (all > quiet) {
        const bursts = pace > rushes && fastest <= rushes;
        fastest = Math.max(fastest, pace);
        add(since, since + workSeconds, { listener, seconds, torn: more, bursts, seed: ++seed });
      }
    },
  };
}
