import {
  updateAutoThresholdObservation,
  type AutoThresholdState,
  type AutoThresholdRule,
} from '../../auto-threshold';
import { analyzeThresholdHistogram } from '../../ranges';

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
];
type Row = {
  name: string;
  field: (typeof autoFields)[number];
  rule: AutoThresholdRule;
  fraction: number;
  alpha: number;
  previous: AutoThresholdState | null;
  expected: AutoThresholdState;
  chain: boolean;
};
export const autoRows: Row[] = [];
function add(
  field: (typeof autoFields)[number],
  rule: AutoThresholdRule,
  previous: AutoThresholdState | null,
  elapsed: number,
  averagingSeconds: number,
  fraction = 0.35,
  chain = false,
) {
  const now = (previous?.updatedAt ?? 0) + elapsed;
  const alpha =
    averagingSeconds === 0 ? 1 : elapsed === 0 ? 0 : -Math.expm1(-elapsed / (averagingSeconds * 1000));
  const expected = updateAutoThresholdObservation(
    previous,
    analyzeThresholdHistogram(field.min, field.max, field.bins),
    now,
    rule,
    fraction,
    { averagingSeconds },
  );
  autoRows.push({
    name: `${field.name}/${rule}/${autoRows.length}`,
    field,
    rule,
    fraction,
    alpha,
    previous,
    expected,
    chain,
  });
  return expected;
}
for (const field of autoFields) {
  for (const rule of ['otsu', 'relative', 'zero'] as const) {
    add(field, rule, null, 0, 1);
  }
}
const initial = add(autoFields[3], 'relative', null, 0, 1);
for (const rule of ['otsu', 'relative', 'zero'] as const) {
  for (const elapsed of [0, 16, 1000]) {
    add(autoFields[5], rule, initial, elapsed, 1);
  }
  add(autoFields[5], rule, initial, 0, 0);
}
const converging = add(autoFields[5], 'relative', initial, 16, 1);
add(autoFields[0], 'otsu', converging, 100, 1); // Target bounds differ from smoothed bounds.
const oneSided = add(autoFields[1], 'otsu', null, 0, 1);
add(autoFields[1], 'zero', oneSided, 0, 1); // Exact zero and controls enclosure even alpha=0.
let state = add(autoFields[3], 'otsu', null, 0, 1);
for (let i = 0; i < 60; i++) {
  state = add(autoFields[5], 'otsu', state, 1000 / 60, 1, 0.5, true);
}
