/** What stands between a sound and an ear, land or walls alike: the way it takes over the top, and the high tones it loses there. */

type Place = readonly [x: number, y: number];
/** In what the thunder and the picture count: metres a second. */
const soundSpeed = 343;

const between = ([x, y]: Place, [u, v]: Place) => Math.hypot(x - u, y - v);

/** The shortest way over an outline that runs from left to right: a thread pulled tight from its first point to its last. */
export function overOutline(outline: readonly Place[]): readonly Place[] {
  const thread: Place[] = [];
  for (const next of outline) {
    for (let k = thread.length - 1; k > 0; k--) {
      const [x, y] = thread[k - 1],
        [u, v] = thread[k];
      if ((v - y) * (next[0] - x) > (next[1] - y) * (u - x)) {
        break;
      }
      thread.pop();
    }
    thread.push(next);
  }
  return thread;
}

/** How much longer than straight such a way is, or 0 where its ends see each other. */
export const detourOf = (thread: readonly Place[]): number =>
  thread.length > 2
    ? thread.slice(1).reduce((sum, at, k) => sum + between(at, thread[k]), 0) -
      between(thread[0], thread.at(-1)!)
    : 0;

/**
 * Takes from a sound what a crest does that lengthens its way by so many metres: 10 log₁₀(3 + 20 N) dB, with N the extra way
 * in half waves, at most about 30 (FHWA noise barrier handbook after Maekawa). Shelves in steps of a decade follow its slope.
 */
export function dullOver(samples: Float64Array, detour: number, rate: number): void {
  /** Leaves low tones and keeps a share of those far above `corner` hertz. */
  const shelf = (kept: number, corner: number) => {
    const ease = 1 - Math.exp((-2 * Math.PI * corner) / rate);
    let slow = 0;
    for (let i = 0; i < samples.length; i++) {
      slow += ease * (samples[i] - slow);
      samples[i] = kept * samples[i] + (1 - kept) * slow;
    }
  };
  const corner = (3 * soundSpeed) / (40 * detour);
  shelf(0.577 * 0.316, corner);
  shelf(0.316, 10 * corner);
  shelf(0.56, 100 * corner);
}
