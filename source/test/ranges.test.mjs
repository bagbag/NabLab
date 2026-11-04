import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { sourceNode, groupNode, createComposition, sampleComposition } from '../composition.ts';
import {
  sourceFormulas,
  createSources,
  compileJavaScript,
  sampleLivingField,
  advanceSources,
  defaultMotionSettings,
} from '../field.ts';
import {
  deriveFieldBounds,
  estimateFieldBounds,
  analyzeThresholdField,
  thresholdStep,
  estimateTypicalFieldBounds,
  deriveCompositionBounds,
  estimateCompositionBounds,
} from '../ranges.ts';
import { createScene } from '../scenes.ts';

const methods = ['sum', 'subtract', 'mean', 'min', 'max', 'product', 'rss'];
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-12, `${a} ≈ ${b}`);
const source = (overrides = {}) => ({ ...createSources()[0], ...overrides });

test('native normalized bounds are readonly metadata and derive three Gaussians regardless of layout', () => {
  for (const preset of sourceFormulas) {
    assert.deepEqual(
      preset.outputBounds,
      preset.id === 'vortex' ? { min: -0.3, max: 1 } : { min: 0, max: 1 },
    );
    assert.ok(Object.isFrozen(preset.outputBounds));
  }
  const sources = createSources();
  assert.deepEqual(deriveFieldBounds(sources, 'sum'), { min: 0, max: 3 });
  sources.forEach((s, i) => {
    s.x = i * 0.1;
    s.y = 1 - i * 0.2;
    s.radius = 0.001 + i;
  });
  assert.deepEqual(deriveFieldBounds(sources, 'sum'), { min: 0, max: 3 });
  assert.deepEqual(
    deriveFieldBounds(
      sources.map(({ shape, strength }) => ({ shape, strength })),
      'sum',
    ),
    { min: 0, max: 3 },
  );
});

test('derived intervals support all methods, signed strengths, zero and empty inputs', () => {
  const sources = [2, -3, 4].map((strength) => ({ shape: 'blob', strength }));
  for (const [method, expected] of Object.entries({
    sum: [-3, 6],
    subtract: [-4, 5],
    mean: [-1, 2],
    min: [-3, 0],
    max: [0, 4],
    product: [-24, 0],
    rss: [0, Math.sqrt(29)],
  })) {
    const bound = deriveFieldBounds(sources, method);
    near(bound.min, expected[0]);
    near(bound.max, expected[1]);
  }
  assert.deepEqual(
    deriveFieldBounds(
      [-2, -3].map((strength) => ({ shape: 'blob', strength })),
      'product',
    ),
    { min: 0, max: 6 },
  );
  assert.deepEqual(
    deriveFieldBounds(
      [-2, -3].map((strength) => ({ shape: 'blob', strength })),
      'max',
    ),
    { min: -2, max: 0 },
  );
  for (const method of methods) {
    assert.deepEqual(deriveFieldBounds([], method), { min: 0, max: 0 });
    assert.deepEqual(deriveFieldBounds([{ shape: 'blob', strength: 0 }], method), { min: 0, max: 0 });
  }
});

test('native derived intervals contain empirical samples for every preset and reducer', () => {
  for (const preset of sourceFormulas) {
    for (const method of methods) {
      const sources = [-0.7, 1.2, -0.2].map((strength, i) =>
        source({
          shape: preset.id,
          evaluate: preset.evaluate,
          strength,
          x: 0.2 + i * 0.2,
          y: 0.3 + i * 0.1,
          radius: 0.2 + i * 0.03,
        }),
      );
      const bounds = deriveFieldBounds(sources, method);
      for (const t of [0, 2.3]) {
        for (const row of sampleLivingField(sources, 13, method, t)) {
          for (const value of row) {
            assert.ok(
              value >= bounds.min - 1e-12 && value <= bounds.max + 1e-12,
              `${preset.id}/${method}: ${value}`,
            );
          }
        }
      }
    }
  }
});

test('custom bounds are unknown, malformed strengths/methods/presets fail without evaluation', () => {
  assert.equal(deriveFieldBounds([{ shape: 'custom', strength: 1 }], 'sum'), null);
  assert.equal(deriveFieldBounds([{ shape: 'custom', strength: 0 }], 'product'), null);
  assert.throws(
    () =>
      deriveFieldBounds(
        [
          { shape: 'custom', strength: 1 },
          { shape: 'unknown', strength: 1 },
        ],
        'sum',
      ),
    /unknown|preset/i,
  );
  assert.throws(() => deriveFieldBounds([], 'other'), /method/i);
  for (const strength of [NaN, Infinity, -Infinity, '1', undefined]) {
    assert.throws(() => deriveFieldBounds([{ shape: 'blob', strength }], 'sum'), /finite|strength/i);
  }
});

test('overflow and zero products stay conservative and bounded by the valid-sample domain', () => {
  const huge = Array.from({ length: 60 }, () => ({ shape: 'blob', strength: Number.MAX_VALUE }));
  for (const method of methods) {
    const b = deriveFieldBounds(huge, method);
    assert.ok(Number.isFinite(b.min) && Number.isFinite(b.max));
    assert.ok(b.min >= -1e6 && b.max <= 1e6);
  }
  assert.deepEqual(deriveFieldBounds(huge, 'product'), { min: 0, max: 1e6 });
  assert.deepEqual(deriveFieldBounds([...huge, { shape: 'blob', strength: 0 }], 'product'), {
    min: 0,
    max: 0,
  });
  assert.deepEqual(deriveFieldBounds([...huge, { shape: 'blob', strength: -1 }], 'product'), {
    min: -1e6,
    max: 0,
  });
  assert.deepEqual(
    deriveFieldBounds(
      [
        { shape: 'blob', strength: Number.MAX_VALUE },
        { shape: 'blob', strength: -Number.MAX_VALUE },
      ],
      'sum',
    ),
    { min: -1e6, max: 1e6 },
  );
  const sources = Array.from({ length: 40 }, (_, i) => source({ x: 0, y: 0, strength: i % 2 ? 1e-6 : 1e6 }));
  const bounds = deriveFieldBounds(sources, 'product');
  const actual = sampleLivingField(sources, 2, 'product')[0][0];
  assert.ok(actual >= bounds.min && actual <= bounds.max);
});

test('estimate visits 100 layouts and 96100 points, finds coincident Gaussian peak, and never mutates input', () => {
  const sources = Object.freeze(createSources().map((s) => Object.freeze({ ...s })));
  const before = sources.map((s) => ({ ...s }));
  const estimate = estimateFieldBounds(sources, 'sum');
  assert.equal(estimate.snapshots, 100);
  assert.equal(estimate.samples, 96100);
  assert.equal(estimate.max, 3);
  assert.ok(estimate.min >= 0);
  assert.deepEqual(sources, before);
  sources.forEach((s, i) => assert.equal(s.evaluate, before[i].evaluate));
  const empty = estimateFieldBounds([], 'rss');
  assert.deepEqual(empty, { min: 0, max: 0, snapshots: 100, samples: 96100 });
});

test('estimate is seeded and retains current layout, source properties, code/evaluator and current time', () => {
  const seen = [];
  const evaluate = function (x, y, t) {
    assert.equal(this.code, 'retained');
    assert.equal(this.strength, 2);
    seen.push([this.x, this.y, t]);
    return x + y + t;
  };
  const sources = [
    source({ shape: 'custom', code: 'retained', evaluate, x: 0.123, y: 0.456, radius: 2, strength: 2 }),
  ];
  const a = estimateFieldBounds(sources, 'sum', 2.5, 7123);
  assert.deepEqual(seen[0], [0.123, 0.456, 2.5]);
  assert.equal(seen.length, 96100);
  assert.ok(seen.every((v) => v[2] === 2.5));
  assert.deepEqual(seen[961], [0.5, 0.5, 2.5]);
  assert.ok(seen.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
  seen.length = 0;
  assert.deepEqual(estimateFieldBounds(sources, 'sum', 2.5, 7123), a);
  assert.notDeepEqual(estimateFieldBounds(sources, 'sum', 2.5, 42), a);
  const zero = estimateFieldBounds(sources, 'sum', 2.5, 0);
  assert.ok(Number.isFinite(zero.min));
  assert.equal(sources[0].x, 0.123);
  assert.equal(sources[0].y, 0.456);
});

test('estimate preserves custom runtime errors and rejects invalid seeds/time before evaluator calls', () => {
  let calls = 0;
  const s = source({
    shape: 'custom',
    evaluate: () => {
      calls++;
      return 1;
    },
  });
  for (const seed of [-1, 1.5, NaN, Infinity, 2 ** 32, '1', null]) {
    assert.throws(() => estimateFieldBounds([s], 'sum', 0, seed), /seed|32/i);
  }
  for (const t of [-1, NaN, Infinity]) {
    assert.throws(() => estimateFieldBounds([s], 'sum', t), /time|finite/i);
  }
  assert.equal(calls, 0);
  s.evaluate = compileJavaScript('(x,y,t)=>{if(t===3)throw new Error("current-time failure");return 1;}');
  assert.throws(() => estimateFieldBounds([s], 'sum', 3), /source-1.*current-time failure/);
  s.evaluate = () => {
    throw new Error('custom failure');
  };
  assert.throws(() => estimateFieldBounds([s], 'sum'), /source-1.*custom failure/);
  s.evaluate = () => NaN;
  assert.throws(() => estimateFieldBounds([s], 'sum'), /source-1.*finite/);
});

test('threshold analysis: Otsu binary plateau chooses an interior midpoint boundary', () => {
  for (const field of [
    [[0, 1]],
    [[0, 0, 0, 1]],
    [
      [0, 1],
      [0, 1],
    ],
  ]) {
    const a = analyzeThresholdField(field);
    assert.deepEqual(a, { min: 0, max: 1, level: 0.5, flat: false });
    const values = field.flat();
    assert.ok(values.some((v) => v < a.level) && values.some((v) => v >= a.level));
  }
  const signed = analyzeThresholdField([
    [-5, -1],
    [-5, -1],
  ]);
  near(signed.level, -3);
  assert.equal(signed.flat, false);
  near(analyzeThresholdField([[-3, 2]]).level, -0.5);
  const separated = analyzeThresholdField([[0, 0.1, 0.9, 1]]);
  assert.ok(separated.level > 0.1 && separated.level < 0.9);
});

test('threshold analysis: separated and coincident native droplets get useful occupancy and scale-aware levels', () => {
  const separated = createSources(),
    aligned = separated.map((s) => ({ ...s, x: 0.5, y: 0.5 }));
  const a = sampleLivingField(separated, 128, 'sum'),
    b = sampleLivingField(aligned, 128, 'sum');
  const x = analyzeThresholdField(a),
    y = analyzeThresholdField(b);
  for (const [field, result] of [
    [a, x],
    [b, y],
  ]) {
    const total = field.length * field[0].length,
      high = field.reduce((sum, row) => sum + row.filter((v) => v >= result.level).length, 0);
    assert.ok(high > 0 && high < total);
    assert.ok(result.level > result.min && result.level < result.max);
  }
  assert.ok(y.level > x.level * 1.5);
  const scaled = analyzeThresholdField(a.map((row) => row.map((v) => v * 4)));
  near(scaled.level, x.level * 4);
});

test('threshold analysis: ring, noise and non-bimodal ramps remain deterministic and finite', () => {
  for (const id of ['ring', 'noise', 'fractal']) {
    const preset = sourceFormulas.find((p) => p.id === id),
      field = sampleLivingField([source({ shape: id, evaluate: preset.evaluate })], 65, 'sum', 1.7);
    const a = analyzeThresholdField(field);
    assert.deepEqual(analyzeThresholdField(field), a);
    assert.ok(Number.isFinite(a.level) && a.level > a.min && a.level <= a.max);
  }
  const ramp = analyzeThresholdField([Array.from({ length: 256 }, (_, i) => i / 255)]);
  assert.ok(ramp.level > 0.4 && ramp.level < 0.6);
});

test('threshold analysis: flat fields, numeric extremes and invalid inputs', () => {
  for (const value of [0, -2, 3, Number.MIN_VALUE, Number.MAX_VALUE]) {
    assert.deepEqual(analyzeThresholdField([[value, value]]), {
      min: value,
      max: value,
      level: value,
      flat: true,
    });
  }
  for (const [min, max] of [
    [-Number.MAX_VALUE, Number.MAX_VALUE],
    [0, Number.MIN_VALUE],
    [1e-300, 2e-300],
    [1e308, 1.000000000000001e308],
  ]) {
    const a = analyzeThresholdField([[min, max]]);
    assert.ok(Number.isFinite(a.level));
    assert.ok(a.level > min && a.level <= max);
    assert.equal(a.flat, false);
  }
  for (const field of [[], [[]], [[1], [1, 2]], [[0, NaN]], [[Infinity, 0]], [[0, '1']], Array(2)]) {
    assert.throws(() => analyzeThresholdField(field), /field|finite|rectangular/i);
  }
  for (const budget of [0, -1, 1.5, NaN, Infinity, '4']) {
    assert.throws(() => analyzeThresholdField([[0, 1]], budget), /sample|budget/i);
  }
  const frozen = Object.freeze([Object.freeze([0, 1]), Object.freeze([0.2, 0.8])]);
  analyzeThresholdField(frozen);
});

test('threshold analysis: 512 grid reads are bounded by the stratified budget plus row shape checks', () => {
  let reads = 0;
  const field = Array.from(
    { length: 512 },
    (_, y) =>
      new Proxy(
        Array.from({ length: 512 }, (_, x) => x + y),
        {
          get(target, key, receiver) {
            if (typeof key === 'string' && /^\d+$/.test(key)) {
              reads++;
            }
            return Reflect.get(target, key, receiver);
          },
        },
      ),
  );
  analyzeThresholdField(field);
  assert.ok(reads <= 4096, `${reads} reads`);
  assert.ok(reads > 0);
  reads = 0;
  analyzeThresholdField(field, 17);
  assert.ok(reads <= 17);
  reads = 0;
  analyzeThresholdField(field, 99999);
  assert.ok(reads <= 4096);
  field[511] = [1];
  assert.throws(() => analyzeThresholdField(field), /rectangular/i);
});

test('threshold step: finite positive nice steps refine tiny spans down to representable subnormals', () => {
  for (const span of [0.5, 1, 100, Number.MAX_VALUE]) {
    assert.equal(thresholdStep(span), 0.01);
  }
  for (const [span, expected] of [
    [0.1, 0.001],
    [0.01, 0.0001],
    [0.001, 0.00001],
    [1e-14, 1e-16],
    [1e-300, 1e-302],
  ]) {
    assert.equal(thresholdStep(span), expected);
  }
  for (const span of [1e-320, Number.MIN_VALUE, Number.MIN_VALUE * 2]) {
    const step = thresholdStep(span);
    assert.ok(Number.isFinite(step) && step > 0 && step <= span);
  }
  for (const span of [0, -1, NaN, Infinity, -Infinity, '1', null]) {
    assert.throws(() => thresholdStep(span), /span|finite|positive/i);
  }
});

test('subtraction derives first-minus-rest conservative intervals, order, empties and saturation', () => {
  const native = (strength) => ({ shape: 'blob', strength });
  assert.deepEqual(deriveFieldBounds([native(2)], 'subtract'), { min: 0, max: 2 });
  assert.deepEqual(deriveFieldBounds([native(2), native(3), native(4)], 'subtract'), { min: -7, max: 2 });
  assert.deepEqual(deriveFieldBounds([native(-2), native(3), native(-4)], 'subtract'), { min: -5, max: 4 });
  assert.deepEqual(deriveFieldBounds([], 'subtract'), { min: 0, max: 0 });
  assert.deepEqual(deriveFieldBounds([native(1e6), native(-1e6), native(-1e6)], 'subtract'), {
    min: 0,
    max: 1e6,
  });
  assert.deepEqual(deriveFieldBounds([native(-1e6), native(1e6), native(1e6)], 'subtract'), {
    min: -1e6,
    max: 0,
  });
});

const typicalOptions = (scene, overrides = {}) => ({
  motion: scene.motion,
  settings: { ...scene.motionSettings },
  speed: scene.speed,
  ...overrides,
});

test('typical Droplets use their actual trajectory and avoid the stress coincidence peak of three', () => {
  const scene = createScene('droplets');
  const options = typicalOptions(scene);
  const before = structuredClone(scene.sources.map(({ evaluate: _evaluate, ...s }) => s));
  const estimate = estimateTypicalFieldBounds(scene.sources, scene.method, 0, options);
  assert.equal(estimate.snapshots, 100);
  assert.equal(estimate.samples, 96100);
  assert.ok(estimate.max > 0.8 && estimate.max < 2.9, `typical peak ${estimate.max}`);
  assert.equal(estimateFieldBounds(scene.sources, scene.method).max, 3);
  assert.deepEqual(estimateTypicalFieldBounds(scene.sources, scene.method, 0, options), estimate);
  assert.deepEqual(
    scene.sources.map(({ evaluate: _evaluate, ...s }) => s),
    before,
  );
  assert.notDeepEqual(
    estimateTypicalFieldBounds(scene.sources, scene.method, 0, { ...options, speed: 0.1 }),
    estimate,
  );
});

test('typical percentiles use 100 per-snapshot extrema and advance function time with speed', () => {
  let calls = 0;
  const s = source({
    shape: 'custom',
    evaluate: (_x, _y, time) => {
      calls++;
      return time;
    },
  });
  const options = { motion: 'still', settings: { ...defaultMotionSettings }, speed: 2 };
  const estimate = estimateTypicalFieldBounds([s], 'sum', 2, options);
  near(estimate.min, 4);
  near(estimate.max, 40);
  assert.equal(calls, 96100);
  assert.deepEqual(estimateTypicalFieldBounds([s], 'sum', 7, { ...options, speed: 0 }), {
    min: 7,
    max: 7,
    snapshots: 100,
    samples: 96100,
  });
  assert.deepEqual(estimateTypicalFieldBounds([], 'sum', 0, options), {
    min: 0,
    max: 0,
    snapshots: 100,
    samples: 96100,
  });
});

test('typical estimates retain orbit/wander metadata and settings without mutating real scenes', () => {
  for (const id of ['solar-system', 'nucleus', 'flow-garden']) {
    const scene = createScene(id),
      options = typicalOptions(scene);
    const before = structuredClone(scene.sources.map(({ evaluate: _evaluate, ...s }) => s));
    for (const s of scene.sources) {
      if (s.orbit) {
        Object.freeze(s.orbit);
      }
      if (s.wander) {
        Object.freeze(s.wander);
      }
      Object.freeze(s);
    }
    Object.freeze(options.settings);
    Object.freeze(options);
    Object.freeze(scene.sources);
    const estimate = estimateTypicalFieldBounds(scene.sources, scene.method, 1, options);
    assert.ok(
      Number.isFinite(estimate.min) && Number.isFinite(estimate.max) && estimate.min <= estimate.max,
      id,
    );
    assert.deepEqual(estimateTypicalFieldBounds(scene.sources, scene.method, 1, options), estimate);
    assert.deepEqual(
      scene.sources.map(({ evaluate: _evaluate, ...s }) => s),
      before,
    );
  }
});

test('typical motion follows native small steps, source metadata, settings and current function time', () => {
  const scene = createScene('nucleus'),
    options = typicalOptions(scene, { speed: 0.7 });
  const layout = scene.sources.map((s) => ({ ...s, ...(s.wander ? { wander: { ...s.wander } } : {}) }));
  const minima = [],
    maxima = [];
  let time = 3;
  for (let snapshot = 0; snapshot < 100; snapshot++) {
    const end = 3 + (20 * options.speed * snapshot) / 99;
    while (end - time > 1e-12) {
      const dt = Math.min(1 / 60, end - time);
      advanceSources(layout, dt, options.motion, undefined, time, options.settings);
      time += dt;
    }
    const values = sampleLivingField(layout, 31, scene.method, end).flat();
    minima.push(Math.min(...values));
    maxima.push(Math.max(...values));
  }
  const percentile = (values, f) => {
    values.sort((a, b) => a - b);
    const i = 99 * f,
      low = Math.floor(i),
      part = i - low;
    return values[low] * (1 - part) + values[Math.ceil(i)] * part;
  };
  const estimate = estimateTypicalFieldBounds(scene.sources, scene.method, 3, options);
  // The oracle uses full 1/60 steps plus remainders; the helper may partition into equal smaller steps.
  assert.ok(Math.abs(estimate.min - percentile(minima, 0.05)) < 0.015);
  assert.ok(Math.abs(estimate.max - percentile(maxima, 0.95)) < 0.015);
});

test('typical validation and source failures preserve caller state and reject unbounded work', () => {
  let calls = 0;
  const s = source({
    shape: 'custom',
    evaluate: () => {
      calls++;
      return 1;
    },
  });
  const options = { motion: 'drift', settings: { ...defaultMotionSettings }, speed: 1 };
  for (const speed of [-1, NaN, Infinity, 1e12]) {
    assert.throws(() => estimateTypicalFieldBounds([s], 'sum', 0, { ...options, speed }), /speed|limit/);
  }
  for (const t of [-1, NaN, Infinity]) {
    assert.throws(() => estimateTypicalFieldBounds([s], 'sum', t, options), /time/);
  }
  assert.throws(() => estimateTypicalFieldBounds([s], 'sum', 0, { ...options, motion: 'bad' }), /motion/);
  assert.throws(
    () => estimateTypicalFieldBounds([s], 'sum', 0, { ...options, settings: undefined }),
    /settings/,
  );
  assert.throws(
    () =>
      estimateTypicalFieldBounds([s], 'sum', 0, {
        ...options,
        settings: { ...options.settings, activity: NaN },
      }),
    /activity/,
  );
  assert.equal(calls, 0);
  const before = { ...s };
  s.evaluate = () => {
    throw new Error('typical failure');
  };
  assert.throws(() => estimateTypicalFieldBounds([s], 'sum', 0, options), /source-1.*typical failure/);
  assert.equal(s.x, before.x);
  assert.equal(s.vx, before.vx);
});

test('offset bounds apply DC before signed strength and preserve omitted/zero compatibility', () => {
  assert.deepEqual(deriveFieldBounds([{ shape: 'blob', strength: 2, offset: -0.5 }], 'sum'), {
    min: -1,
    max: 1,
  });
  assert.deepEqual(deriveFieldBounds([{ shape: 'blob', strength: -2, offset: 0.25 }], 'sum'), {
    min: -2.5,
    max: -0.5,
  });
  const sources = createSources();
  for (const method of methods) {
    const baseline = deriveFieldBounds(sources, method);
    assert.deepEqual(
      deriveFieldBounds(
        sources.map((s) => ({ ...s, offset: 0 })),
        method,
      ),
      baseline,
    );
    assert.deepEqual(
      deriveFieldBounds(
        sources.map((s) => ({ ...s, offset: undefined })),
        method,
      ),
      baseline,
    );
  }
  assert.deepEqual(deriveFieldBounds([{ shape: 'blob', strength: 0, offset: Number.MAX_VALUE }], 'sum'), {
    min: 0,
    max: 0,
  });
});

test('offset intervals contain native sampled fields for every reducer and signed scale', () => {
  for (const preset of sourceFormulas) {
    for (const method of methods) {
      const sources = [
        source({ shape: preset.id, evaluate: preset.evaluate, strength: 2, offset: -0.5 }),
        source({ shape: preset.id, evaluate: preset.evaluate, strength: -1, offset: 0.3, x: 0.2 }),
      ];
      const bounds = deriveFieldBounds(sources, method);
      for (const row of sampleLivingField(sources, 9, method, 0.7)) {
        for (const value of row) {
          assert.ok(
            value >= bounds.min - 1e-12 && value <= bounds.max + 1e-12,
            `${preset.id}/${method}/${value}`,
          );
        }
      }
    }
  }
});

test('bounds validate finite offsets even when custom bounds are unknown', () => {
  for (const shape of ['blob', 'custom']) {
    for (const offset of [NaN, Infinity, -Infinity, '1', null]) {
      assert.throws(
        () => deriveFieldBounds([{ shape, strength: 1, offset }], 'sum'),
        /offset.*finite|finite.*offset/i,
      );
    }
  }
  assert.throws(
    () =>
      deriveFieldBounds(
        [
          { shape: 'custom', strength: 1 },
          { shape: 'blob', strength: 1, offset: NaN },
        ],
        'sum',
      ),
    /offset/i,
  );
  assert.equal(deriveFieldBounds([{ shape: 'custom', strength: 1, offset: -0.5 }], 'sum'), null);
});

test('both estimator APIs retain offsets through layouts and trajectory snapshots', () => {
  const sources = [
    source({ shape: 'custom', code: '() => .25', evaluate: () => 0.25, strength: 2, offset: -0.5 }),
  ];
  const before = { ...sources[0] };
  const expected = { min: -0.5, max: -0.5, snapshots: 100, samples: 96100 };
  assert.deepEqual(estimateFieldBounds(sources, 'sum'), expected);
  assert.deepEqual(
    estimateTypicalFieldBounds(sources, 'sum', 0, {
      motion: 'still',
      settings: { ...defaultMotionSettings },
      speed: 1,
    }),
    expected,
  );
  assert.deepEqual(sources[0], before);
});

test('disabled bounds ignore invalid sources, preserve subtraction base identity and average active intervals', () => {
  const off = { shape: 'custom', strength: NaN, offset: Infinity, enabled: false };
  const a = { shape: 'blob', strength: 2, offset: 0.5 };
  const b = { shape: 'blob', strength: -1, offset: 1 };
  for (const method of methods) {
    assert.deepEqual(deriveFieldBounds([off, { ...off }], method), { min: 0, max: 0 });
  }
  assert.deepEqual(deriveFieldBounds([off, a, b], 'subtract'), { min: -2, max: 1 });
  assert.deepEqual(deriveFieldBounds([a, off, b], 'subtract'), { min: 2, max: 5 });
  assert.deepEqual(deriveFieldBounds([off, a, b], 'mean'), { min: -0.5, max: 1 });
  assert.deepEqual(deriveFieldBounds([a, off], 'product'), { min: 1, max: 3 });
  assert.equal(deriveFieldBounds([off, { shape: 'custom', strength: 1 }], 'sum'), null);
  for (const enabled of [true, undefined]) {
    for (const method of methods) {
      assert.deepEqual(deriveFieldBounds([{ ...a, enabled }], method), deriveFieldBounds([a], method));
    }
  }
});

test('disabled scalar sources stay in place for both estimator modes and preserve first-base subtraction', () => {
  const disabled = source({
    enabled: false,
    shape: 'custom',
    code: 'invalid syntax',
    x: 0.12,
    y: 0.34,
    evaluate() {
      throw new Error('Disabled evaluator must never run');
    },
  });
  const active = source({ shape: 'custom', evaluate: () => 2 });
  const before = { ...disabled };
  const expected = { min: -2, max: -2, snapshots: 100, samples: 96100 };
  assert.deepEqual(estimateFieldBounds([disabled, active], 'subtract'), expected);
  assert.deepEqual(
    estimateTypicalFieldBounds([disabled, active], 'subtract', 1, {
      motion: 'drift',
      settings: { ...defaultMotionSettings },
      speed: 1,
    }),
    expected,
  );
  assert.deepEqual(disabled, before);
  for (const method of methods) {
    assert.deepEqual(estimateFieldBounds([disabled], method), {
      min: 0,
      max: 0,
      snapshots: 100,
      samples: 96100,
    });
  }
});

test('composition bounds reduce nested direct children, gains, offsets and disabled subtraction bases', () => {
  const leaf = (id, strength, offset = 0, enabled) => sourceNode(source({ id, strength, offset, enabled }));
  const empty = groupNode('empty', [], { offset: 4 });
  const child = groupNode('child', [leaf('a', 2), leaf('b', -1)], {
    method: 'subtract',
    strength: -2,
    offset: 0.5,
  });
  const root = groupNode('root', [child, empty], { method: 'mean' });
  assert.deepEqual(deriveCompositionBounds(root), { min: -1.5, max: 1.5 });
  assert.deepEqual(deriveCompositionBounds(root, 'child'), { min: -7, max: -1 });
  child.children[0].enabled = false;
  assert.deepEqual(deriveCompositionBounds(root, 'child'), { min: -3, max: -1 });
  child.enabled = false;
  child.children[0].offset = NaN;
  assert.deepEqual(deriveCompositionBounds(root), { min: 4, max: 4 });
  assert.deepEqual(deriveCompositionBounds(root, 'b'), { min: 0, max: 0 });
  assert.throws(() => deriveCompositionBounds(root, 'missing'), /preview/);
});

test('composition native bounds match flat roots and contain every nested native reducer sample', () => {
  for (const method of methods) {
    const flat = createSources();
    assert.deepEqual(
      deriveCompositionBounds(createComposition(flat, method)),
      deriveFieldBounds(flat, method),
    );
    const root = groupNode(
      'root',
      [
        groupNode(
          'inside',
          flat.map((s) => sourceNode(s)),
          { method, x: 0.4, y: 0.6, rotation: 0.3, size: 0.7, strength: -0.5, offset: 0.1 },
        ),
      ],
      { strength: 2, offset: 0.05 },
    );
    const bounds = deriveCompositionBounds(root);
    for (const row of sampleComposition(root, 9, 0.7)) {
      for (const value of row) {
        assert.ok(value >= bounds.min - 1e-12 && value <= bounds.max + 1e-12, method);
      }
    }
  }
});

test('composition stress remains seeded/coincident and typical uses the exact playback tree trajectory', () => {
  const root = createComposition(createSources(), 'sum', 'drift');
  const stress = estimateCompositionBounds(root);
  assert.equal(stress.max, 3);
  assert.deepEqual(stress, estimateFieldBounds(createSources(), 'sum'));
  const before = root.children.map((s) => ({ ...s }));
  const typical = estimateCompositionBounds(root, 0, 7123, { mode: 'typical', speed: 1 });
  assert.ok(typical.max < stress.max && typical.max > 0.8);
  assert.deepEqual(typical, estimateCompositionBounds(root, 0, 42, { mode: 'typical', speed: 1 }));
  assert.equal(typical.samples, 96100);
  assert.deepEqual(root.children, before);
  const s = sourceNode(source({ id: 'clock', shape: 'custom', evaluate: (_x, _y, t) => t }));
  const clock = groupNode('root', [s]);
  const result = estimateCompositionBounds(clock, 2, 1, { mode: 'typical', speed: 2 });
  near(result.min, 4);
  near(result.max, 40);
});

test('composition Product bounds apply reducing group gain before the scalar boundary', () => {
  const leaves = Array.from({ length: 9 }, (_, i) =>
    sourceNode(source({ id: `product-${i}`, x: 0.5, y: 0.5, strength: 5 })),
  );
  const product = groupNode('product', leaves, { method: 'product', strength: 0.1 });
  const root = groupNode('root', [product]);
  const actual = sampleComposition(root, 3)[1][1];
  assert.equal(actual, 195312.5);
  assert.deepEqual(deriveCompositionBounds(root), { min: 0, max: 195312.5 });
  const bounds = deriveCompositionBounds(root);
  assert.ok(actual >= bounds.min && actual <= bounds.max);
  assert.deepEqual(deriveFieldBounds(leaves, 'product'), { min: 0, max: 1e6 });
  product.strength = -0.1;
  assert.deepEqual(deriveCompositionBounds(root), { min: -195312.5, max: 0 });
  product.strength = 1;
  root.strength = 0.1;
  assert.deepEqual(deriveCompositionBounds(root), { min: 0, max: 100000 });
});

test('composition Sum bounds retain compensating offsets before clamping', () => {
  const leaves = [0, 1].map((i) => sourceNode(source({ id: `sum-${i}`, x: 0.5, y: 0.5, strength: 600000 })));
  const group = groupNode('sum', leaves, { strength: 0.5, offset: -1200000 });
  const root = groupNode('root', [group]);
  assert.equal(sampleComposition(root, 3)[1][1], 0);
  assert.deepEqual(deriveCompositionBounds(root), { min: -600000, max: 0 });
  assert.deepEqual(deriveFieldBounds(leaves, 'sum'), { min: 0, max: 1e6 });
});

test('extended raw Product endpoints compose with zero gain without NaN and retain leaf boundaries', () => {
  const leaves = Array.from({ length: 60 }, (_, i) =>
    sourceNode(source({ id: `extended-${i}`, strength: 1e6, radius: 0.05, x: 0.5, y: 0.5 })),
  );
  const group = groupNode('extended', leaves, { method: 'product', strength: 0, offset: Number.MAX_VALUE });
  const root = groupNode('root', [group]);
  assert.deepEqual(deriveCompositionBounds(root), { min: 0, max: 0 });
  assert.ok(
    sampleComposition(root, 2)
      .flat()
      .every((value) => value === 0),
  );
  group.strength = 0.1;
  group.offset = 0;
  assert.deepEqual(deriveCompositionBounds(root), { min: 0, max: 1e6 });
  assert.deepEqual(deriveFieldBounds(leaves, 'product'), { min: 0, max: 1e6 });
  assert.deepEqual(deriveFieldBounds([{ shape: 'blob', strength: 1, offset: 2e6 }], 'sum'), {
    min: 1e6,
    max: 1e6,
  });
});
