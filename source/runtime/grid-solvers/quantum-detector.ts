/** Seconds of grid time between readings of the arrival column, and the growth under which a packet counts as arrived. */
export const detectorWindow = 0.5,
  detectorSettled = 0.01;

/** mulberry32: a seeded uniform stream on [0, 1). */
export function seededStream(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** The sum of a column's arrival, negative ripple of the conserved density left out. */
export function columnTotal(column: Float32Array): number {
  return column.reduce((total, value) => total + Math.max(value, 0), 0);
}

/** The index drawn from `column` by inverse cumulative sampling at `u` in [0, 1): the first whose running sum passes u·total. */
export function sampleColumn(column: Float32Array, u: number): number {
  const target = u * columnTotal(column);
  let sum = 0,
    last = 0;
  for (let k = 0; k < column.length; k++) {
    const value = Math.max(column[k], 0);
    if (value > 0) {
      last = k;
    }
    sum += value;
    if (sum > target && value > 0) {
      return k;
    }
  }
  return last;
}

/**
 * The detector screen's watch over the arrival column (fx-htpl1): armed by a launch, it reads the column every
 * `detectorWindow` of grid time and calls the packet arrived once the column's total grew by less than
 * `detectorSettled` of itself over the last window. It then draws one row and disarms, so one launch makes one hit.
 */
export type ScreenWatch = Readonly<{
  arm(): void;
  /** Whether a reading is due at grid `time`. */
  due(time: number): boolean;
  /** The row to hit once the reading at `time` shows the packet arrived. */
  observe(column: Float32Array, time: number): number | undefined;
}>;

export function createScreenWatch(seed: number): ScreenWatch {
  let next = seededStream(seed),
    armed: { time: number; total: number } | undefined;
  return {
    arm() {
      armed = { time: Number.NaN, total: 0 };
    },
    due: (time) => armed !== undefined && (Number.isNaN(armed.time) || time - armed.time >= detectorWindow),
    observe(column, time) {
      if (!armed) {
        return undefined;
      }
      const total = columnTotal(column),
        settled = !Number.isNaN(armed.time) && total > 0 && total - armed.total < detectorSettled * total;
      armed = { time, total };
      if (!settled) {
        return undefined;
      }
      armed = undefined;
      return sampleColumn(column, next());
    },
  };
}
