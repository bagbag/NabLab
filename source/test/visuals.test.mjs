import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { createContext, runInContext } from 'node:vm';

import { test } from 'vite-plus/test';

import { formatSampleValue, gridCoordinates } from '../visuals.ts';
import { readLegacySource } from './legacy-source.mjs';

test('grid coordinates preserve exact lattice positions, visible bounds and empty off-field ranges', () => {
  assert.deepEqual(gridCoordinates(5), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(gridCoordinates(5, 1, 3), [0.25, 0.5, 0.75]);
  assert.deepEqual(gridCoordinates(5, -2, 1), [0, 0.25]);
  for (const [first, last] of [
    [4, 2],
    [5, 8],
    [-4, -1],
  ]) {
    assert.deepEqual(gridCoordinates(5, first, last), []);
  }
  for (const n of [2, 17, 64, 1024]) {
    const positions = gridCoordinates(n);
    assert.equal(positions.length, n);
    assert.equal(positions[0], 0);
    assert.equal(positions.at(-1), 1);
    assert.ok(positions.every((value, index) => index === 0 || value > positions[index - 1]));
  }
  for (const args of [[1], [2.5], [NaN], [5, 0.5, 4], [5, 0, Infinity]]) {
    assert.throws(() => gridCoordinates(...args));
  }
});

test('sample readouts use two decimals and normalize signed display zero without changing values', () => {
  for (const [value, text] of [
    [0, '0.00'],
    [-0, '0.00'],
    [-0.000001, '0.00'],
    [0.0049, '0.00'],
    [-0.0049, '0.00'],
    [0.005, '0.01'],
    [-0.005, '-0.01'],
    [1.234, '1.23'],
    [-1.234, '-1.23'],
  ]) {
    assert.equal(formatSampleValue(value), text);
  }
});

const context = createContext({});
runInContext(
  stripTypeScriptTypes(readLegacySource(new URL('../visuals.ts', import.meta.url), 'utf8')),
  context,
);
const { contourCell, extractLevelContours, gradientAt } = runInContext(
  '({contourCell,extractLevelContours,gradientAt})',
  context,
);
const evaluate = (source) => runInContext(source, context);
const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} ≈ ${expected}`);
const fromCorners = ([a, b, c, d]) => [
  [a, b],
  [d, c],
];

// Independent threshold reference: explicit edge coordinates and saddle cases.
function reference(field, x, y, level, ambiguity) {
  const values = [field[y][x], field[y][x + 1], field[y + 1][x + 1], field[y + 1][x]];
  const high = values.map((v) => v >= level);
  const code = high.reduce((sum, value, i) => sum + (value ? 2 ** i : 0), 0);
  const edges = [
    high[0] !== high[1] ? { x: x + (level - values[0]) / (values[1] - values[0]), y } : null,
    high[1] !== high[2] ? { x: x + 1, y: y + (level - values[1]) / (values[2] - values[1]) } : null,
    high[2] !== high[3] ? { x: x + 1 - (level - values[2]) / (values[3] - values[2]), y: y + 1 } : null,
    high[3] !== high[0] ? { x, y: y + 1 - (level - values[3]) / (values[0] - values[3]) } : null,
  ];
  if (code === 5 || code === 10) {
    const centerHigh =
      ambiguity === 'high' || (ambiguity === 'center' && values.reduce((a, b) => a + b, 0) / 4 >= level);
    const pairs =
      (code === 5) === centerHigh
        ? [
            [0, 1],
            [2, 3],
          ]
        : [
            [0, 3],
            [1, 2],
          ];
    return pairs.map(([a, b]) => [edges[a], edges[b]]);
  }
  const crossings = edges.filter(Boolean);
  return crossings.length === 2 ? [crossings] : [];
}

test('all sixteen cases retain corner bits, edge order and threshold geometry', () => {
  for (let code = 0; code < 16; code++) {
    for (const ambiguity of ['center', 'high', 'low']) {
      const values = Array.from({ length: 4 }, (_, i) => (code & (2 ** i) ? 1 : 0));
      const field = fromCorners(values),
        cell = contourCell(field, 0, 0, 0.5, ambiguity);
      assert.equal(cell.code, code);
      assert.deepEqual(plain(cell.values), values);
      assert.deepEqual(
        plain(cell.high),
        values.map((v) => v >= 0.5),
      );
      assert.deepEqual(plain(cell.segments), reference(field, 0, 0, 0.5, ambiguity));
      assert.equal(cell.segments.length, code === 0 || code === 15 ? 0 : code === 5 || code === 10 ? 2 : 1);
    }
  }
});

test('saddles preserve center ties, explicit choices, resolution text and grid offsets', () => {
  for (const values of [
    [1, 0, 1, 0],
    [0, 1, 0, 1],
    [3, 0, 3, 0],
    [1, -2, 1, -2],
  ]) {
    const field = [
      [9, 9, 9],
      [9, values[0], values[1]],
      [9, values[3], values[2]],
    ];
    for (const method of ['center', 'high', 'low']) {
      const cell = contourCell(field, 1, 1, 0.5, method);
      const center = values.reduce((a, b) => a + b, 0) / 4;
      const high = method === 'high' || (method === 'center' && center >= 0.5);
      assert.deepEqual(plain(cell.segments), reference(field, 1, 1, 0.5, method));
      assert.equal(
        cell.resolution,
        `${high ? 'High' : 'Low'} corners connected${method === 'center' ? ` (center ${center.toFixed(2)})` : ''}`,
      );
    }
  }
  assert.equal(
    contourCell(
      [
        [1, 1],
        [1, 1],
      ],
      0,
      0,
      1,
      'center',
    ).code,
    15,
  );
});

test('sorted unique levels match independent threshold extraction, including ties', () => {
  const fields = [
    [
      [0, 1, 2],
      [1, 2, 3],
      [2, 3, 4],
    ],
    [
      [0, 2, 0],
      [2, 0, 2],
      [0, 2, 0],
    ],
    [
      [1, 1, 1],
      [1, 1, 1],
      [1, 1, 1],
    ],
    [
      [-3, 0.2, 1],
      [2, -1, 2],
      [0, 4, -2],
    ],
  ];
  const levels = [2, 0, 1, 2, -4, 0.5, 4, 5],
    original = levels.slice();
  for (const field of fields) {
    for (const method of ['center', 'high', 'low']) {
      const expected = [...new Set(levels)]
        .toSorted((a, b) => a - b)
        .map((level) => {
          const segments = [];
          for (let y = 0; y < field.length - 1; y++) {
            for (let x = 0; x < field[0].length - 1; x++) {
              segments.push(...reference(field, x, y, level, method));
            }
          }
          return { level, segments };
        });
      assert.deepEqual(plain(extractLevelContours(field, levels, method)), expected);
    }
  }
  assert.deepEqual(levels, original);
  assert.deepEqual(plain(extractLevelContours(fields[0], [], 'center')), []);
});

test('multi-level extraction calls contourCell only for eligible cell levels', () => {
  runInContext(
    'globalThis.originalContourCell=contourCell; globalThis.contourCalls=0; contourCell=(...args)=>{contourCalls++;return originalContourCell(...args);}',
    context,
  );
  try {
    extractLevelContours(
      [
        [0, 1, 2],
        [1, 2, 3],
        [2, 3, 4],
      ],
      [-1, 0, 1, 2, 3, 4, 5],
      'center',
    );
    assert.equal(runInContext('contourCalls', context), 8);
  } finally {
    runInContext('contourCell=originalContourCell', context);
  }
});

test('gradients use normalized world units centrally and at every boundary', () => {
  const field = Array.from({ length: 4 }, (_, y) =>
    Array.from({ length: 5 }, (_, x) => (3 * x) / 4 - (2 * y) / 3 + 7),
  );
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 5; x++) {
      const { dx, dy } = gradientAt(field, x, y);
      near(dx, 3);
      near(dy, -2);
    }
  }
  for (const [x, y] of [
    [0, 0],
    [1, 1],
    [2, 2],
  ]) {
    assert.deepEqual(
      plain(
        gradientAt(
          Array.from({ length: 3 }, () => Array(3).fill(-7)),
          x,
          y,
        ),
      ),
      { dx: 0, dy: 0 },
    );
  }
  assert.deepEqual(
    plain(
      gradientAt(
        [
          [0, 2],
          [3, 5],
        ],
        1,
        1,
      ),
    ),
    { dx: 2, dy: 3 },
  );
});

test('invalid fields, coordinates, levels and ambiguity fail without NaN output', () => {
  const good = [
    [0, 1],
    [1, 0],
  ];
  for (const field of [
    [],
    [[1]],
    [[0, 1], [1]],
    [
      [0, NaN],
      [1, 0],
    ],
    [
      [0, 1],
      [Infinity, 0],
    ],
  ]) {
    assert.throws(() => extractLevelContours(field, [0.5], 'center'));
    assert.throws(() => contourCell(field, 0, 0, 0.5, 'center'));
    assert.throws(() => gradientAt(field, 0, 0));
  }
  for (const level of [NaN, Infinity, -Infinity, '1', null]) {
    assert.throws(() => extractLevelContours(good, [level], 'center'));
    assert.throws(() => contourCell(good, 0, 0, level, 'center'));
  }
  assert.throws(() => extractLevelContours(good, Array(2), 'center'));
  for (const [x, y] of [
    [-1, 0],
    [0, 2],
    [0.5, 0],
    [NaN, 0],
  ]) {
    assert.throws(() => contourCell(good, x, y, 0.5, 'center'));
    assert.throws(() => gradientAt(good, x, y));
  }
  for (const method of ['', undefined, 'invalid']) {
    assert.throws(() => extractLevelContours(good, [0.5], method));
    assert.throws(() => contourCell(good, 0, 0, 0.5, method));
  }
  assert.throws(() =>
    extractLevelContours(
      [
        [0, 1],
        [1, 0],
        [0, NaN],
      ],
      [],
      'center',
    ),
  );
  assert.throws(() =>
    gradientAt(
      [
        [-1e308, 1e308],
        [-1e308, 1e308],
      ],
      0,
      0,
    ),
  );
});

test('fitted range pads both sides, includes the threshold and handles flat fields', () => {
  const fit = (...args) => JSON.parse(evaluate(`JSON.stringify(fittedFieldRange(${args.join(',')}))`));
  const positive = fit(0.2, 1.2, 0.5);
  assert.ok(positive.min <= 0.15 + 1e-15 && positive.max >= 1.25 - 1e-15);
  const signed = fit(-2, 3, 0);
  assert.ok(signed.min <= -2.25 && signed.max >= 3.25);
  const outside = fit(0, 0.1, 0.8);
  assert.ok(outside.min < 0 && outside.max > 0.8);
  const tiny = fit(0, 1e-8, 5e-9);
  assert.ok(tiny.min < 0 && tiny.max > 1e-8 && tiny.max - tiny.min < 2e-8);
  const flat = fit(0.5, 0.5, 0.5);
  assert.ok(flat.min < 0.5 && flat.max > 0.5 && flat.max - flat.min >= 0.1);
});

test('gradient direction uses angles and hides flat samples', () => {
  assert.equal(evaluate('fieldDirections([[1,1],[1,1]],2).weights.every(v=>v===0)'), true);
  assert.equal(evaluate('fieldDirections([[0,1],[0,1]],2).angles.every(v=>v===0)'), true);
  assert.ok(Math.abs(evaluate('fieldDirections([[0,0],[1,1]],2).angles[0]') - Math.PI / 2) < 1e-6);
});

test('gradient arrows suppress tiny marks and fade smoothly toward full strength', () => {
  assert.equal(evaluate('gradientArrowStyle(0)'), null);
  assert.equal(evaluate('gradientArrowStyle(.1)'), null);
  const weak = JSON.parse(evaluate('JSON.stringify(gradientArrowStyle(.35))'));
  const medium = JSON.parse(evaluate('JSON.stringify(gradientArrowStyle(.5))'));
  const strong = JSON.parse(evaluate('JSON.stringify(gradientArrowStyle(2))'));
  assert.ok(weak.length > 4);
  assert.ok(weak.opacity > 0 && weak.opacity < medium.opacity && medium.opacity < strong.opacity);
  assert.equal(strong.opacity, 1);
});

test('fitted ranges preserve unrounded padded endpoints', () => {
  const low = 0.12345678901234566,
    high = 0.8765432109876543,
    span = high - low;
  const fitted = JSON.parse(evaluate(`JSON.stringify(fittedFieldRange(${low},${high},.5))`));
  assert.equal(fitted.min, low - span * 0.05);
  assert.equal(fitted.max, high + span * 0.05);
});
