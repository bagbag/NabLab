import { boomSound } from '../model/gas-boom-scene';
import type { AirPicture } from './air-pictures';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What one microphone on the ground has heard: the pressure against the air at rest, scene seconds since it started. */
export type BoomReading = Readonly<{
  heard: readonly Readonly<{ time: number; push: number }>[];
  /** When its bangs came, the first two. */
  bangs: readonly number[];
  /** Whether the jet is slower than sound now. */
  slow: boolean;
  /** Whether a shock on the ground has yet to reach the microphone: under a slow jet they run on ahead over it. */
  coming: boolean;
  /** Scene seconds its chart covers. */
  covers: number;
}>;

/** The world's x at which a microphone comes in, to run past with the town. */
const comesIn = -0.35;
/** Scene seconds a full chart stays before the next microphone comes. */
const stays = 3;
/** Where in the world a microphone listens. */
const listens = { from: -0.1, to: 1.25 } as const;
/** World heights over the ground at which it stands. */
const height = 0.008;
/** The world's length within which a shock on this grid has done its rise. */
export const shockWidth = 0.05;

/**
 * Where a pressure jumps up as in a shock, the first two places: it rises within `width` by a good part of all it does, where
 * a wave slower than sound swells.
 */
export function jumps(points: readonly Readonly<{ at: number; push: number }>[], width: number): number[] {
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
  return found.slice(0, 2).map(({ at }) => at);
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
    pending: Promise<void> | undefined;
  return {
    /** The world's x where the first shock stands on the ground. */
    get front() {
      return front;
    },
    /** The world's x of the microphone. */
    microphone(flown: number) {
      return comesIn + flown - since;
    },
    /** `flown` is how far the jet has come since Restart, at `speed` now. */
    async read(
      now: string,
      time: number,
      { x, y, words, ground, pressure }: AirPicture,
      source: GPUBuffer,
      flown: number,
      speed: number,
      exact: boolean,
    ): Promise<BoomReading> {
      const steady = Math.abs(speed - last) < 1e-6;
      last = speed;
      if (now !== run || time < taken) {
        run = now;
        taken = -Infinity;
        front = undefined;
        since = 0;
        recorded = speed;
        full = undefined;
        heard = [];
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
        const line = Math.round(y[1] * (ground - height) + y[2]);
        pending = readWords(context, source, [{ word: words[1] + line * x[3], count: x[3] }])
          .then((values) => {
            const world = (cell: number) => (cell - x[2]) / x[0],
              row = Array.from(values, (value, cell) => ({ at: world(cell), push: value / pressure })),
              [jump] = jumps(row, shockWidth);
            quiet = !jumps(
              row.filter(({ at }) => at > listens.from - shockWidth && at < listens.to),
              shockWidth,
            ).length;
            // It creeps to a new place, so the town does not jump with it.
            front = jump === undefined || front === undefined ? jump : front + 0.2 * (jump - front);
            const place = comesIn + flown - since;
            coming =
              jumps(
                row.filter(({ at }) => at > place && at < listens.to),
                shockWidth,
              ).length > 0;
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
        covers,
        slow: speed < boomSound,
        coming,
        bangs: jumps(
          heard.map(({ time: at, push }) => ({ at, push })),
          shockWidth / Math.max(speed, 1e-3),
        ),
      };
    },
  };
}
