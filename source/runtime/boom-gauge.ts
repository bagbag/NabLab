import { boomMicrophone, boomSound } from '../model/gas-boom-scene';
import type { SceneSounding, SoundRecipe } from '../model/scene-hearing';
import type { AirPicture } from './air-pictures';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What one microphone on the ground has heard: the pressure against the air at rest, scene seconds since it started. */
export type BoomReading = Readonly<{
  heard: readonly Readonly<{ time: number; push: number }>[];
  /** When its bangs came, over the ground up to four. */
  bangs: readonly number[];
  /** Whether the jet is slower than sound now. */
  slow: boolean;
  /** Whether a shock on the ground has yet to reach the microphone: under a slow jet they run on ahead over it. */
  coming: boolean;
  /** Whether it is over the ground, where echoes from there pass too. */
  raised: boolean;
  /** The world's x where it is. */
  microphone: number;
  /** Scene seconds its chart covers. */
  covers: number;
  /** The bangs that it hears, from a moment before they come. */
  sounds: readonly SceneSounding[];
}>;

/** The world's x at which a microphone comes in, to run past with the land. */
const comesIn = -0.35;
/** Scene seconds a full chart stays before the next microphone comes. */
const stays = 3;
/** Where in the world a microphone listens. */
const listens = { from: -0.1, to: 1.25 } as const;
/** Scene seconds ahead of a bang at which its sound is asked for, enough to work it out. */
const ahead = 2;
/** Scene seconds within which two forecasts mean one bang; its shock may still be on the move. */
const same = 0.4;
/** Scene seconds ahead of a bang from which on its time stands. */
const settled = 0.15;
/** Scene seconds after which a bang's echoes are over. */
const rings = 6;
/** How high the shock from the nose jumps on the ground, over the air's pressure. */
const usual = 0.65;
/** The world's length within which a shock on this grid has done its rise. */
export const shockWidth = 0.05;

/**
 * Where a pressure jumps up as in a shock and by how much, the first `most` places: it rises within `width` by a good part of all it does, where
 * a wave slower than sound swells.
 */
export function jumps(
  points: readonly Readonly<{ at: number; push: number }>[],
  width: number,
  most = 2,
): readonly Readonly<{ at: number; rise: number }>[] {
  const rise = points.map(({ at, push }, k) => {
      let j = k;
      while (j > 0 && at - points[j - 1].at <= width) {
        j--;
      }
      return push - points[j].push;
    }),
    all = points.map(({ push }) => push),
    least = Math.max(0.1, 0.2 * (Math.max(...all) - Math.min(...all))),
    found: { at: number; rise: number }[] = [];
  rise.forEach((here, k) => {
    if (here < least) {
      return;
    }
    const last = found.at(-1),
      at = points[k].at - width / 2;
    if (!last || at - last.at > 2 * width) {
      found.push({ at, rise: here });
    } else if (here > last.rise) {
      found[found.length - 1] = { at, rise: here };
    }
  });
  return found.slice(0, most);
}

/** Follows the pressure along the ground under a jet, without holding up a frame for it. */
export function createBoomGauge(context: WebGpuContext) {
  let run = '',
    // How far the jet had come when the microphone came in, and its speed then and at the last look.
    since = 0,
    recorded = 0,
    last = 0,
    full: number | undefined,
    heard: { time: number; push: number }[] = [],
    covers = 1,
    started = 0,
    front: number | undefined,
    // Whether no shock stands where a microphone listens.
    quiet = false,
    coming = true,
    taken = -Infinity,
    sounds: readonly SceneSounding[] = [],
    pending: Promise<void> | undefined;
  // Bangs alike to the ear are one sound, worked out once.
  const recipes = new Map<string, SoundRecipe>();
  const recipe = (mach: number, rise: number) => {
    const boom = {
        // The jet flies to the left, so what it sent down comes from the right.
        across: Number((1 / Math.sqrt(Math.max(1.05, mach) ** 2 - 1)).toFixed(1)),
        // Half of every difference in decibels.
        loud: Number(Math.min(1.2, Math.sqrt(rise / usual)).toFixed(1)),
      },
      key = JSON.stringify(boom),
      of = recipes.get(key) ?? ({ kind: 'boom', boom } as const);
    recipes.set(key, of);
    return of;
  };
  return {
    /** The world's x where the first shock stands on the ground. */
    get front() {
      return front;
    },
    /** `height` is the world's y of the microphone, `flown` how far the jet has come since Restart, at `speed` now. */
    async read(
      now: string,
      time: number,
      { x, y, words, pressure }: AirPicture,
      height: number,
      source: GPUBuffer,
      flown: number,
      speed: number,
      exact: boolean,
    ): Promise<BoomReading> {
      const steady = Math.abs(speed - last) < 1e-6,
        raised = height < boomMicrophone.y - 1e-6,
        // On the ground the two shocks and their echoes from it are one each; over it all four pass.
        most = raised ? 4 : 2;
      last = speed;
      if (now !== run || time < taken) {
        run = now;
        taken = -Infinity;
        front = undefined;
        since = 0;
        recorded = speed;
        full = undefined;
        heard = [];
        sounds = [];
      } else if (
        // The next one comes after a while, under a slow jet once its last shocks have run off, or for a jet that has another speed now.
        (full !== undefined && time - full > stays && (speed >= boomSound || quiet)) ||
        (steady && Math.abs(speed / recorded - 1) > 0.05)
      ) {
        since = flown;
        recorded = speed;
        full = undefined;
        heard = [];
      }
      if (!heard.length) {
        covers = (listens.to - listens.from) / Math.max(speed, 1e-3);
      }
      if (!pending && time - taken >= 0.012) {
        taken = time;
        const line = Math.round(y[1] * height + y[2]);
        pending = readWords(context, source, [{ word: words[1] + line * x[3], count: x[3] }])
          .then((values) => {
            const world = (cell: number) => (cell - x[2]) / x[0],
              row = Array.from(values, (value, cell) => ({ at: world(cell), push: value / pressure })),
              [jump] = jumps(row, shockWidth);
            quiet = !jumps(
              row.filter(({ at }) => at > listens.from - shockWidth && at < listens.to),
              shockWidth,
            ).length;
            // It creeps to a new place, so the land does not jump with it.
            front = jump && (front === undefined ? jump.at : front + 0.2 * (jump.at - front));
            const place = comesIn + flown - since;
            const shocks = jumps(
              row.filter(({ at }) => at > place && at < listens.to),
              shockWidth,
              most,
            );
            coming = shocks.length > 0;
            // The land runs past at the jet's speed; a slow jet's last shocks leave it at the speed of sound.
            const meets = Math.max(speed, boomSound),
              due = steady ? shocks.map(({ at, rise }) => ({ at: time + (at - place) / meets, rise })) : [],
              known = sounds.flatMap((sound) => {
                // One about to sound stays the same object, or it would start over.
                if (sound.at < time + settled) {
                  return sound.at > time - rings ? [sound] : [];
                }
                // One still to come follows its shock, and goes with it.
                const shock = due.find(({ at }) => Math.abs(at - sound.at) < same);
                return shock ? [{ ...sound, at: shock.at }] : [];
              });
            sounds = [
              ...known,
              ...due
                .filter(
                  ({ at }) => at < time + ahead && !known.some((sound) => Math.abs(at - sound.at) < same),
                )
                .map(({ at, rise }) => ({ at, of: recipe(speed / boomSound, rise) })),
            ];
            if (place > listens.to) {
              full ??= time;
            }
            if (place < listens.from || place > listens.to) {
              return;
            }
            if (!heard.length) {
              started = time;
            }
            const cell = x[0] * place + x[2],
              at = Math.floor(cell),
              push = (values[at] + (cell - at) * (values[at + 1] - values[at])) / pressure;
            if (Number.isFinite(push)) {
              heard = [...heard, { time: time - started, push }];
            }
          })
          .catch(() => {
            // The picture is submitted without its instrument.
          })
          .finally(() => {
            pending = undefined;
          });
      }
      if (exact) {
        await pending;
      }
      return {
        heard,
        raised,
        microphone: comesIn + flown - since,
        covers,
        slow: speed < boomSound,
        coming,
        bangs: jumps(
          heard.map(({ time: at, push }) => ({ at, push })),
          shockWidth / Math.max(speed, 1e-3),
          most,
        ).map(({ at }) => at),
        sounds,
      };
    },
  };
}
