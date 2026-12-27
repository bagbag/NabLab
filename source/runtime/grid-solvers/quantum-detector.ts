import { crowdEvent, particleEvent } from '../../model/grid-field';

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
  /** Whether a packet is on its way. */
  readonly armed: boolean;
  /** Whether a reading is due at grid `time`. */
  due(time: number): boolean;
  /** The row to hit once the reading at `time` shows the packet arrived. */
  observe(column: Float32Array, time: number): number | undefined;
  /** One more row by the same chances. */
  draw(column: Float32Array): number;
}>;

export function createScreenWatch(seed: number): ScreenWatch {
  let next = seededStream(seed),
    armed: { time: number; total: number } | undefined;
  return {
    arm() {
      armed = { time: Number.NaN, total: 0 };
    },
    get armed() {
      return armed !== undefined;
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
    draw: (column) => sampleColumn(column, next()),
  };
}

/** What an electron screen has taken since Restart. */
export type ElectronPicture = Readonly<{
  /** Where each particle hit, from 0 at the top to 1 at the bottom, the last one last. */
  hits: readonly number[];
  /** How much of the last wave has reached each row, top to bottom. */
  arrived?: Float32Array;
  /** That wave has arrived as a whole. */
  settled: boolean;
}>;

/** How many particles one press draws from the wave that arrived last. */
export const crowdSize = 100;

/**
 * The watch of a grid's screen and what the user asks of it: particles fly one at a time, and a crowd is drawn by chance
 * from one wave, since every particle is sent the same way.
 */
export function createElectronScreen(seed: number) {
  const watch = createScreenWatch(seed);
  let hits: readonly number[] = [],
    arrived: Float32Array | undefined,
    settled: Float32Array | undefined,
    // Particles to send, dots to draw once a wave has settled, and rows whose dots the grid does not show yet.
    queued = 0,
    crowd = 0,
    rows: number[] = [],
    launched = -Infinity;
  const hit = (column: Float32Array, more: readonly number[]) => {
    hits = [...hits, ...more.map((row) => (row + 0.5) / column.length)];
    rows.push(...more);
  };
  const drawn = (column: Float32Array, count: number) =>
    Array.from({ length: count }, () => watch.draw(column));
  watch.arm();
  return {
    get picture(): ElectronPicture {
      return { hits, arrived, settled: settled !== undefined };
    },
    arm: () => watch.arm(),
    due: (time: number) => watch.due(time),
    /** What the user sets off; the first packet stands ready until the grid has `begun`. */
    press(event: string, begun: boolean) {
      if (event === crowdEvent) {
        if (settled) {
          hit(settled, drawn(settled, crowdSize));
        } else {
          crowd += crowdSize;
          queued += +(begun && !watch.armed);
        }
      } else if (event === particleEvent && begun) {
        queued++;
      }
    },
    /** Another experiment: no more is drawn from the wave before it. */
    changed() {
      settled = undefined;
    },
    /** What to put on the grid now, at most `room` things: the next packet, and rows to dot. */
    take(
      time: number,
      repeats: boolean,
      room: number,
    ): Readonly<{ launch: boolean; rows: readonly number[] }> {
      const launch = !watch.armed && (repeats || queued > 0);
      if (launch) {
        queued = Math.max(0, queued - 1);
        watch.arm();
        launched = time;
      }
      // A dot clears what has arrived, so it waits while a packet comes near the screen.
      const quiet = !watch.armed || time - launched < detectorWindow;
      return { launch, rows: quiet ? rows.splice(0, Math.max(0, room - +launch)) : [] };
    },
    observe(column: Float32Array, time: number) {
      const row = watch.observe(column, time);
      // While the next packet comes, the last one's picture stays until there is more to see.
      if (row !== undefined || !arrived || columnTotal(column) > columnTotal(arrived)) {
        arrived = column;
      }
      if (row !== undefined) {
        settled = column;
        hit(column, [row, ...drawn(column, crowd)]);
        crowd = 0;
      }
    },
  };
}
export type ElectronScreen = ReturnType<typeof createElectronScreen>;

/** The stripes of one wave, and those of the same experiment without the hidden magnet once they were measured. */
export type Stripes = Readonly<{ now?: Float32Array; without?: Float32Array }>;

/** Remembers what arrived at no flux. `experiment` names everything else that shapes the wave: a change drops it. */
export function createStripes() {
  let known: Readonly<{ experiment: string; column: Float32Array }> | undefined;
  return (experiment: string, flux: number, { arrived, settled }: ElectronPicture): Stripes => {
    if (known?.experiment !== experiment) {
      known = undefined;
    }
    if (flux === 0 && settled && arrived) {
      known = { experiment, column: arrived };
    }
    return { now: arrived, ...(flux !== 0 && known && { without: known.column }) };
  };
}
