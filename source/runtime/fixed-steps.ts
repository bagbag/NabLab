/** Flow tracers, particles and recording step in these fixed slices of simulated time, whatever the display rate. */
export const fixedStepsPerSecond = 60;

/**
 * Whole steps owed, counting one that falls due this close to now: at 60 Hz the clock sits on a step boundary, and
 * Firefox's 16.66, 16.66, 16.68 ms frames otherwise land 0, 2, 1 steps per frame in a steady cycle. The remainder the
 * caller carries may go slightly negative.
 */
export function takeFixedSteps(owed: number): number {
  return Math.floor(owed + 0.05);
}
