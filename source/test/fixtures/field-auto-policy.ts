import type { AutoThresholdRule } from '../../auto-threshold';
import { instantAutoTimes, stepAuto, type AutoOracleState, type AutoTimes } from './auto-threshold';

const histogram = (pairs: readonly (readonly [number, number])[]) => {
  const result = new Uint32Array(64);
  for (const [bin, count] of pairs) {
    result[bin] = count;
  }
  return result;
};
export const autoFields = [
  { name: 'flat-zero', min: 0, max: 0, bins: histogram([[0, 4096]]) },
  { name: 'flat-positive', min: 2, max: 2, bins: histogram([[0, 128]]) },
  { name: 'flat-negative', min: -0.25, max: -0.25, bins: histogram([[0, 17]]) },
  {
    name: 'signed-endpoints',
    min: -2,
    max: 3,
    bins: histogram([
      [0, 2048],
      [63, 2048],
    ]),
  },
  {
    name: 'two-peaks',
    min: 0,
    max: 1,
    bins: histogram([
      [0, 16],
      [8, 100],
      [9, 200],
      [54, 200],
      [55, 100],
      [63, 16],
    ]),
  },
  {
    name: 'asymmetric',
    min: -1,
    max: 2,
    bins: histogram([
      [0, 1],
      [3, 29],
      [8, 350],
      [15, 89],
      [36, 18],
      [52, 100],
      [63, 2],
    ]),
  },
  { name: 'uniform-signed', min: -0.4, max: 0.6, bins: new Uint32Array(64).fill(64) },
  {
    name: 'symmetric-three-peaks',
    min: -1,
    max: 1,
    bins: histogram([
      [0, 100],
      [31, 150],
      [32, 150],
      [63, 100],
    ]),
  },
  {
    name: 'narrow-signed',
    min: -0.001,
    max: 0.003,
    bins: histogram([
      [0, 800],
      [63, 700],
    ]),
  },
  { name: 'one-occupied-endpoint-bin', min: -1, max: 1, bins: histogram([[17, 4096]]) },
  // A weaker, shifted field: what the same scene looks like when its amplitude drops.
  {
    name: 'weak-asymmetric',
    min: 0.2,
    max: 0.5,
    bins: histogram([
      [0, 20],
      [10, 300],
      [20, 600],
      [35, 120],
      [63, 4],
    ]),
  },
];
export type AutoField = (typeof autoFields)[number];

export type AutoRow = {
  name: string;
  field: AutoField;
  usable: boolean;
  seconds: number;
  rule: AutoThresholdRule;
  fraction: number;
  times: AutoTimes;
  reset: boolean;
  expected: AutoOracleState | null;
  /** Scene time still owed after this row: carried by unusable frames to the next usable one. */
  elapsed: number;
};
type Options = Partial<Pick<AutoRow, 'usable' | 'seconds' | 'rule' | 'fraction' | 'times' | 'reset'>>;

/** Rows in order: the GPU test replays them through one retained state, the oracle gives each expected state. */
export function autoRows(): AutoRow[] {
  const rows: AutoRow[] = [];
  let state: AutoOracleState | null = null,
    owed = 0;
  const add = (name: string, field: AutoField, options: Options = {}) => {
    const row = {
      usable: true,
      seconds: 0,
      rule: 'otsu' as const,
      fraction: 0.35,
      times: instantAutoTimes,
      reset: false,
      ...options,
    };
    if (row.reset) {
      state = null;
      owed = 0;
    }
    owed += row.seconds;
    if (row.usable) {
      state = stepAuto(state, field, owed, row.rule, row.fraction, row.times);
      owed = 0;
    }
    rows.push({ name: `${name}/${rows.length}`, field, ...row, expected: state, elapsed: owed });
  };
  const easing = { attackSeconds: 1, holdSeconds: 0, memorySeconds: 0 };
  const remembering = { attackSeconds: 0.5, holdSeconds: 1, memorySeconds: 5 };
  // Every field and rule, snapped, with and without memory.
  for (const field of autoFields) {
    for (const rule of ['otsu', 'relative', 'zero'] as const) {
      add(`${field.name}/${rule}/instant`, field, { rule, reset: true });
      add(`${field.name}/${rule}/remembering`, field, { rule, reset: true, times: remembering });
    }
  }
  // Moment-by-moment Auto with the attack ease, as Auto was before it remembered.
  add('initial', autoFields[3], { rule: 'relative', reset: true, times: easing });
  for (const rule of ['otsu', 'relative', 'zero'] as const) {
    for (const seconds of [0, 0.016, 1]) {
      add(`ease/${rule}`, autoFields[5], { rule, seconds, times: easing, reset: seconds === 0 });
      add(`ease-from-initial/${rule}`, autoFields[5], { rule, seconds, times: easing });
    }
  }
  add('skipped-time-resumes', autoFields[3], { reset: true, rule: 'otsu', times: easing });
  add('skip', autoFields[5], { usable: false, seconds: 0.1, times: easing });
  add('skip-again', autoFields[5], { usable: false, seconds: 0.1, times: easing });
  add('resume-whole-interval', autoFields[5], { seconds: 0.1, times: easing });
  add('config-change', autoFields[5], { seconds: 0.1, rule: 'relative', fraction: 0.2, times: easing });
  add('attack-change', autoFields[5], {
    seconds: 0.1,
    rule: 'relative',
    fraction: 0.8,
    times: { ...easing, attackSeconds: 3 },
  });
  add('same-time', autoFields[5], { rule: 'relative', fraction: 0.65, times: easing });
  add('flat-after-changing-target', autoFields[0], { seconds: 0.1, times: easing });
  add('uninitialized-skip', autoFields[0], { reset: true, usable: false, seconds: 0.1, times: easing });
  add('first-usable-immediate', autoFields[5], { seconds: 0.1, times: { ...easing, attackSeconds: 3 } });
  add('one-sided', autoFields[1], { reset: true, times: easing });
  add('zero-after-one-sided', autoFields[1], { rule: 'zero', times: easing });
  // Sixty frames at 60 Hz.
  add('chain-start', autoFields[3], { reset: true, times: easing, fraction: 0.5 });
  for (let i = 0; i < 60; i++) {
    add('chain', autoFields[5], { seconds: 1 / 60, times: easing, fraction: 0.5 });
  }
  // A scene that breathes: strong and weak frames alternate, then a pause, a settings change and a snap.
  const breathing = [autoFields[4], autoFields[5], autoFields[10], autoFields[3]];
  for (const rule of ['otsu', 'relative', 'zero'] as const) {
    add(`breathing/${rule}/start`, autoFields[5], { rule, reset: true, times: remembering });
    for (let i = 0; i < 90; i++) {
      add(`breathing/${rule}`, breathing[(i >> 2) % breathing.length], {
        rule,
        seconds: 1 / 30,
        times: remembering,
      });
    }
    add(`breathing/${rule}/paused`, autoFields[10], { rule, seconds: 0, times: remembering });
    add(`breathing/${rule}/memory-off`, autoFields[10], { rule, seconds: 1 / 30, times: instantAutoTimes });
    add(`breathing/${rule}/memory-on`, autoFields[4], { rule, seconds: 1 / 30, times: remembering });
    add(`breathing/${rule}/snap`, autoFields[10], { rule, seconds: 1 / 30, times: remembering, reset: true });
  }
  return rows;
}
