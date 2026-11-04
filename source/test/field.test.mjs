import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { test } from 'vite-plus/test';

import {
  sourceFormulas,
  compileJavaScript,
  createCombiner,
  leafCoordinatesInto,
  createSources,
  sampleLivingField,
  advanceSourceActors,
  sourcePhaseAt,
  defaultMotionSettings,
  orbitalPosition,
  validateWanderRegion,
  scaleSourceValue,
  isSourceEnabled,
  prepareLeafKernel,
  advanceSourceTargets,
} from '../field.ts';
import { readLegacySource } from './legacy-source.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
const combineValues = (values, method) => createCombiner(method)(values);
const leafLocalCoordinates = (s, x, y) => {
  const out = { x: 0, y: 0 };
  leafCoordinatesInto(s, x, y, out);
  return out;
};
const near = (actual, expected, epsilon = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} ≈ ${expected}`);
function source(overrides = {}) {
  return {
    ...createSources()[0],
    id: 'test-source',
    name: 'Test source',
    x: 0.5,
    y: 0.5,
    vx: 0.1,
    vy: 0,
    radius: 0.5,
    strength: 1,
    shape: 'custom',
    code: '(x, y, t) => x + 2*y',
    evaluate: (x, y) => x + 2 * y,
    ...overrides,
  };
}

test('catalog: native presets match their displayed JavaScript and remain bounded', () => {
  const ids = plain(sourceFormulas.map((formula) => formula.id));
  assert.equal(new Set(ids).size, sourceFormulas.length);
  for (const id of [
    'blob',
    'ellipse',
    'ring',
    'square',
    'diamond',
    'ripple',
    'cone',
    'heart',
    'bat',
    'star',
    'flower',
    'noise',
    'fractal',
    'wave',
    'radialWave',
    'reverseWave',
    'verticalWave',
    'sink',
    'vortex',
    'wall',
    'noiseBlob',
  ]) {
    assert.ok(ids.includes(id), id);
  }
  for (const preset of sourceFormulas) {
    assert.ok(preset.name && typeof preset.expression === 'string');
    const custom = compileJavaScript(preset.expression);
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, -1],
      [0.5, -0.25],
      [2, 3],
      [1e308, 1e308],
    ]) {
      const value = preset.evaluate(x, y, 0);
      assert.ok(
        Number.isFinite(value) && value >= preset.outputBounds.min && value <= preset.outputBounds.max,
        preset.id,
      );
      near(custom(x, y, 0), value);
      if (
        ![
          'noise',
          'fractal',
          'wave',
          'radialWave',
          'reverseWave',
          'verticalWave',
          'vortex',
          'noiseBlob',
        ].includes(preset.id)
      ) {
        assert.equal(preset.evaluate(x, y, 1), value, `${preset.id} ignores time`);
      }
    }
  }
  const ring = sourceFormulas.find((preset) => preset.id === 'ring');
  near(ring.evaluate(0, 0, 0), Math.exp(-8));
  near(ring.evaluate(1, 0, 0), 1);
  near(ring.evaluate(0, -1, 0), 1);
  near(ring.evaluate(2, 0, 0), Math.exp(-8));
  const cone = sourceFormulas.find((preset) => preset.id === 'cone');
  near(cone.evaluate(0, 0, 0), 1 / (1 + Math.exp(-0.5 / 0.12)));
  near(cone.evaluate(0.5, 0, 0), 0.5);
  assert.ok(cone.evaluate(2, 0, 0) > 0 && cone.evaluate(2, 0, 0) < 0.001);
});

function silhouette(id) {
  const preset = sourceFormulas.find((preset) => preset.id === id);
  assert.ok(preset, `missing preset ${id}`);
  const custom = compileJavaScript(preset.expression);
  const grid = sampleLivingField(
    [source({ ...preset, shape: id, code: preset.expression, radius: 1 / 3 })],
    121,
    'sum',
  );
  let occupied = 0;
  const cells = new Set();
  for (let row = 0; row < 121; row++) {
    for (let column = 0; column < 121; column++) {
      const value = grid[row][column];
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, `${id} at ${column},${row}`);
      near(custom((column / 120 - 0.5) * 3, (row / 120 - 0.5) * 3, 0), value);
      if (value >= 0.5) {
        occupied++;
        cells.add(row * 121 + column);
      }
    }
  }
  // A disconnected ornament can satisfy landmark probes but fails as a filled silhouette.
  const pending = [60 * 121 + 60];
  assert.ok(cells.delete(pending[0]), `${id} has a filled center`);
  for (let cursor = 0; cursor < pending.length; cursor++) {
    const cell = pending[cursor];
    for (const neighbor of [
      cell - 121,
      cell + 121,
      cell % 121 > 0 ? cell - 1 : -1,
      cell % 121 < 120 ? cell + 1 : -1,
    ]) {
      if (cells.delete(neighbor)) {
        pending.push(neighbor);
      }
    }
  }
  assert.equal(cells.size, 0, `${id} silhouette is connected`);
  return {
    occupied: occupied / (121 * 121),
    inside: (x, y) => grid[Math.round((y / 3 + 0.5) * 120)][Math.round((x / 3 + 0.5) * 120)] >= 0.5,
  };
}

test('heart silhouette: two upper lobes, center notch, narrowing lower point and symmetry', () => {
  const heart = silhouette('heart');
  assert.ok(heart.occupied > 0.2 && heart.occupied < 0.5);
  for (const x of [-0.5, 0.5]) {
    assert.equal(heart.inside(x, -1.1), true, 'upper lobe');
  }
  assert.equal(heart.inside(0, -1.1), false, 'notch between lobes');
  assert.equal(heart.inside(0, 0.9), true, 'lower point');
  for (const x of [-0.4, 0.4]) {
    assert.equal(heart.inside(x, 0.9), false, 'point narrows');
  }
  assert.equal(heart.inside(0, 1.2), false);
  for (const x of [0.25, 0.5, 0.75, 1]) {
    for (const y of [-1, -0.5, 0, 0.5, 1]) {
      assert.equal(heart.inside(x, y), heart.inside(-x, y));
    }
  }
});

test('bat silhouette: broad connected wings, raised ears, wing scallops and central tail', () => {
  const bat = silhouette('bat');
  assert.ok(bat.occupied > 0.08 && bat.occupied < 0.3);
  for (const sign of [-1, 1]) {
    assert.equal(bat.inside(sign * 1.2, -0.3), true, 'outstretched wing');
    assert.equal(bat.inside(sign * 0.15, -0.5), true, 'raised ear');
    assert.equal(bat.inside(sign * 0.6, 0.25), true, 'lower wing scallop tip');
    assert.equal(bat.inside(sign * 0.75, 0.2), false, 'recess between scallops');
    assert.equal(bat.inside(sign * 1.2, 0.3), false, 'outside wing');
  }
  assert.equal(bat.inside(0, -0.5), false, 'notch between ears');
  assert.equal(bat.inside(0, 0.6), true, 'central tail');
  assert.equal(bat.inside(0.4, 0.6), false);
});

test('star silhouette: five tips and five deep valleys', () => {
  const star = silhouette('star');
  assert.ok(star.occupied > 0.15 && star.occupied < 0.3);
  for (let tip = 0; tip < 5; tip++) {
    const angle = -Math.PI / 2 + (tip * 2 * Math.PI) / 5;
    assert.equal(star.inside(1.05 * Math.cos(angle), 1.05 * Math.sin(angle)), true, `tip ${tip}`);
    assert.equal(
      star.inside(0.8 * Math.cos(angle + Math.PI / 5), 0.8 * Math.sin(angle + Math.PI / 5)),
      false,
      `valley ${tip}`,
    );
  }
});

test('flower silhouette: six rounded petals around a filled core', () => {
  const flower = silhouette('flower');
  assert.ok(flower.occupied > 0.25 && flower.occupied < 0.4);
  for (let petal = 0; petal < 6; petal++) {
    const angle = (petal * Math.PI) / 3;
    assert.equal(flower.inside(1.05 * Math.cos(angle), 1.05 * Math.sin(angle)), true, `petal ${petal}`);
    assert.equal(
      flower.inside(Math.cos(angle + Math.PI / 6), Math.sin(angle + Math.PI / 6)),
      false,
      `gap ${petal}`,
    );
    assert.equal(flower.inside(0.5 * Math.cos(angle), 0.5 * Math.sin(angle)), true, 'filled core');
  }
});

test('JavaScript: native precedence, functions, strict mode and compilation only once', () => {
  for (const [code, expected] of [
    ['(x, y, t) => 2+3*4', 14],
    ['(x, y, t) => -(2**2)', -4],
    ['(x, y, t) => 2**3**2', 512],
    ['(x, y, t) => 2**-2', 0.25],
    ['(x, y, t) => 2^3', 1],
    ['(x, y, t) => .5 + 2e-2 + 3E+1', 30.52],
    ['function (x, y, t) { return x*x+y+t; }', 7],
    ['(x, y, t) => Math.sin(Math.PI/2) + Math.log(Math.E)', 2],
  ]) {
    near(compileJavaScript(code)(2, -1, 4), expected);
  }
  assert.throws(() => compileJavaScript('(x,y,t) => -2**2'), /compile/i);
  const counter = compileJavaScript('(() => { let calls = 0; return (x,y,t) => ++calls; })()');
  assert.equal(counter(0, 0, 0), 1);
  assert.equal(counter(0, 0, 0), 2);
  const strict = compileJavaScript('function(x,y,t) { return this === undefined ? 1 : 0; }');
  assert.equal(strict(0, 0, 0), 1);
});

test('JavaScript: syntax errors, nonfunctions, runtime exceptions and invalid output types', () => {
  for (const code of ['', ' ', '(x,y,t) =>', '(x,y,t) => {', '42', 'null', '({})', '"text"']) {
    assert.throws(() => compileJavaScript(code), /compile|function/i, code);
  }
  assert.throws(() => compileJavaScript(null), /function/i);
  assert.throws(
    () => compileJavaScript('(x,y,t) => { throw new Error("custom failure"); }')(0, 0, 0),
    /custom failure/,
  );
  for (const value of [
    'NaN',
    'Infinity',
    '-Infinity',
    '0/0',
    'Math.sqrt(-1)',
    '"1"',
    'null',
    'undefined',
    'true',
    '({})',
    '[]',
    '1n',
    'Promise.resolve(1)',
    '() => 1',
  ]) {
    assert.throws(() => compileJavaScript(`(x,y,t) => (${value})`)(0, 0, 0), /finite number/i, value);
  }
  for (const [x, y, t] of [
    [Infinity, 0, 0],
    [0, NaN, 0],
    [0, 0, NaN],
    [0, 0, -1],
  ]) {
    assert.throws(() => compileJavaScript('(x,y,t) => 1')(x, y, t), /finite|time/i);
  }
});

test('temporal sampling: custom function receives simulation time, default zero and validated time', () => {
  const code = '(x,y,t) => x + 2*y + Math.sin(t * Math.PI/2)';
  const s = source({ code, evaluate: compileJavaScript(code) });
  assert.deepEqual(plain(sampleLivingField([s], 2, 'sum')), [
    [-3, -1],
    [1, 3],
  ]);
  assert.deepEqual(plain(sampleLivingField([s], 2, 'sum', 0)), [
    [-3, -1],
    [1, 3],
  ]);
  assert.deepEqual(plain(sampleLivingField([s], 2, 'sum', 1)), [
    [-2, 0],
    [2, 4],
  ]);
  for (const t of [-1, Infinity, NaN]) {
    assert.throws(() => sampleLivingField([], 2, 'sum', t), /time|finite/i);
  }
});

test('combinations: signed values, empty fields, RSS and invalid results', () => {
  for (const method of ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract']) {
    assert.equal(combineValues([], method), 0);
  }
  const values = [-3, 4, -2];
  for (const [method, expected] of [
    ['sum', -1],
    ['mean', -1 / 3],
    ['max', 4],
    ['min', -3],
    ['product', 24],
    ['rss', Math.sqrt(29)],
    ['subtract', -5],
  ]) {
    near(combineValues(values, method), expected);
  }
  assert.equal(combineValues([-2, -1], 'max'), -1);
  assert.equal(combineValues([-2, 3], 'product'), -6);
  near(combineValues([3e200, 4e200], 'rss') / 5e200, 1);
  assert.equal(combineValues([Number.MAX_VALUE, Number.MAX_VALUE], 'mean'), Number.MAX_VALUE);
  assert.throws(() => combineValues([], 'other'), /method/i);
  assert.throws(() => combineValues([NaN], 'sum'), /finite/i);
  assert.throws(() => combineValues([Number.MAX_VALUE, 2], 'product'), /finite/i);
  assert.deepEqual(values, [-3, 4, -2]);
});

test('default sources: independent editable Gaussian sources', () => {
  const sources = createSources();
  assert.equal(sources.length, 3);
  assert.equal(new Set(sources.map((s) => s.id)).size, 3);
  for (const s of sources) {
    assert.ok(s.name && s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1);
    assert.ok(s.radius >= 0.1 && s.radius <= 0.2);
    assert.ok(Math.hypot(s.vx, s.vy) > 0.05 && Math.hypot(s.vx, s.vy) < 0.2);
    assert.equal(s.shape, 'blob');
    assert.equal(s.code, sourceFormulas.find((preset) => preset.id === 'blob').expression);
    assert.equal(s.evaluate(0, 0, 0), 1);
    assert.ok(s.evaluate(2, 0, 0) < s.evaluate(1, 0, 0));
  }
  sources[0].x = 0;
  assert.notEqual(createSources()[0].x, 0);
});

test('sampling: world endpoints, local coordinates, strength, no mutation and repeatability', () => {
  const s = Object.freeze(source({ strength: -2 }));
  const sources = Object.freeze([s]);
  assert.deepEqual(plain(sampleLivingField(sources, 3, 'sum')), [
    [6, 4, 2],
    [2, 0, -2],
    [-2, -4, -6],
  ]);
  const coarse = sampleLivingField(sources, 3, 'sum');
  const fine = sampleLivingField(sources, 5, 'sum');
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      assert.equal(coarse[y][x], fine[y * 2][x * 2]);
    }
  }
  assert.deepEqual(plain(sampleLivingField(sources, 3, 'sum')), plain(coarse));
  for (const method of ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract']) {
    assert.deepEqual(plain(sampleLivingField([], 2, method)), [
      [0, 0],
      [0, 0],
    ]);
  }
  for (const n of [0, 1, -1, 2.5, NaN, Infinity]) {
    assert.throws(() => sampleLivingField([], n, 'sum'), /grid|n|size/i);
  }
});

test('sampling: source errors, contribution and combined limits; failure is transient and atomic', () => {
  const s = source({ code: '(x,y,t) => 1/x', evaluate: compileJavaScript('(x,y,t) => 1/x') });
  const before = { ...s };
  assert.throws(() => sampleLivingField([s], 3, 'sum'), /test-source.*finite|finite.*test-source/i);
  assert.deepEqual(s, before);
  s.x = 0.25;
  assert.equal(sampleLivingField([s], 3, 'sum').length, 3);
  for (const value of [Infinity, NaN, 1000001, -1000001]) {
    assert.throws(() => sampleLivingField([source({ evaluate: () => value })], 2, 'sum'), /test-source/);
  }
  for (const overrides of [{ radius: 0 }, { radius: -1 }, { x: NaN }, { strength: Infinity }]) {
    assert.throws(() => sampleLivingField([source(overrides)], 2, 'sum'), /test-source/);
  }
  const million = source({ evaluate: () => 1e6 });
  assert.equal(sampleLivingField([million], 2, 'sum')[0][0], 1e6);
  assert.throws(() => sampleLivingField([million, million], 2, 'sum'), /combined.*test-source/i);
  const previous = sampleLivingField([source()], 2, 'sum');
  assert.throws(
    () =>
      sampleLivingField(
        [
          source({
            evaluate: () => {
              throw new Error('domain failure');
            },
          }),
        ],
        2,
        'sum',
      ),
    /test-source.*domain failure/,
  );
  assert.deepEqual(plain(previous), [
    [-3, -1],
    [1, 3],
  ]);
});

test('sampling: supported UI resolution of 256 points preserves endpoints and source positions', () => {
  const sources = createSources();
  const before = sources.map((s) => ({ ...s }));
  const fine = sampleLivingField(sources, 256, 'sum');
  const endpoints = sampleLivingField(sources, 2, 'sum');
  assert.equal(fine.length, 256);
  assert.ok(fine.every((row) => row.length === 256 && row.every(Number.isFinite)));
  for (const y of [0, 1]) {
    for (const x of [0, 1]) {
      assert.equal(fine[y * 255][x * 255], endpoints[y][x]);
    }
  }
  for (let i = 0; i < sources.length; i++) {
    assert.deepEqual({ ...sources[i] }, before[i]);
  }
});

test('motion: drift, bounce, zero time, validation and atomic invalid-state rejection', () => {
  const s = source();
  advanceSourceActors([s], 0.5, 'drift');
  near(s.x, 0.55);
  near(s.y, 0.5);
  const bounce = source({ x: 0.979, y: 0.021, vx: 0.1, vy: -0.1 });
  advanceSourceActors([bounce], 0.1, 'drift');
  near(bounce.x, 0.971);
  near(bounce.y, 0.029);
  assert.ok(bounce.vx < 0 && bounce.vy > 0);
  const zero = source({ vx: 100 });
  const before = { ...zero };
  advanceSourceActors([zero], 0, 'attract');
  assert.deepEqual(zero, before);
  for (const dt of [-1, Infinity, NaN]) {
    assert.throws(() => advanceSourceActors([s], dt, 'drift'), /dt|time/i);
  }
  assert.throws(() => advanceSourceActors([s], Number.MAX_VALUE, 'drift'), /substep|time/i);
  assert.throws(() => advanceSourceActors([s], 0.1, 'other'), /motion/i);
  const valid = source();
  const snapshot = { ...valid };
  assert.throws(() => advanceSourceActors([valid, source({ vx: NaN })], 0.1, 'drift'), /test-source/);
  assert.deepEqual(valid, snapshot);
});

test('motion: attraction, repulsion, overlap stability, speed cap, bounds and determinism', () => {
  for (const mode of ['collapse', 'repel']) {
    const pair = [source({ x: 0.4, vx: 0 }), source({ x: 0.6, vx: 0 })];
    advanceSourceActors(pair, 0.1, mode);
    assert.ok(mode === 'collapse' ? pair[0].x > 0.4 : pair[0].x < 0.4);
    near(pair[0].x + pair[1].x, 1);
    near(pair[0].vx + pair[1].vx, 0);
  }
  for (const mode of ['drift', 'attract', 'collapse', 'repel']) {
    const a = [source({ x: 0, y: 1, vx: 1e300, vy: -1e300 }), source({ x: 0, y: 1 })];
    const b = a.map((s) => ({ ...s }));
    for (let frame = 0; frame < 100; frame++) {
      advanceSourceActors(a, 0.1, mode);
      advanceSourceActors(b, 0.1, mode);
    }
    assert.deepEqual(a, b);
    for (const s of a) {
      assert.ok(s.x >= 0.02 && s.x <= 0.98 && s.y >= 0.02 && s.y <= 0.98);
      assert.ok(Number.isFinite(s.vx) && Number.isFinite(s.vy) && Math.hypot(s.vx, s.vy) <= 0.3 + 1e-12);
    }
    const overlap = [source({ vx: 0 }), source({ vx: 0 })];
    advanceSourceActors(overlap, 1, mode);
    assert.ok(overlap.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y)));
  }
  const large = createSources();
  const small = createSources();
  const settling = { ...defaultMotionSettings, activity: 0 };
  advanceSourceActors(large, 1, 'attract', undefined, 0, settling);
  for (let i = 0; i < 30; i++) {
    advanceSourceActors(small, 1 / 30, 'attract', undefined, 0, settling);
  }
  for (let i = 0; i < large.length; i++) {
    near(large[i].x, small[i].x);
    near(large[i].vy, small[i].vy);
  }
});

// Reference the public formula/combine contracts independently of sampler internals.
function referenceSample(sources, n, method, t = 0) {
  return Array.from({ length: n }, (_, y) =>
    Array.from({ length: n }, (_, x) =>
      combineValues(
        sources.map((s) =>
          scaleSourceValue(
            s,
            s.evaluate((x / (n - 1) - s.x) / s.radius, (y / (n - 1) - s.y) / s.radius, t, s.softness ?? 0.12),
          ),
        ),
        method,
      ),
    ),
  );
}

test('sampling: all reducers match signed native, mixed presets and custom reference fields', () => {
  const native = createSources().map((s, i) => ({ ...s, strength: i === 1 ? -0.75 : 1.25 }));
  const presets = sourceFormulas.map((p, i) =>
    source({ id: p.id, shape: p.id, evaluate: p.evaluate, strength: i % 2 ? -0.1 : 0.1 }),
  );
  const custom = [source({ evaluate: (x, y, t) => Math.sin(x - y + t), strength: -2 }), source()];
  for (const sources of [native, presets, custom, [...native, ...custom]]) {
    for (const method of ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract']) {
      const actual = sampleLivingField(sources, 17, method, 0.7);
      const expected = referenceSample(sources, 17, method, 0.7);
      for (let y = 0; y < 17; y++) {
        for (let x = 0; x < 17; x++) {
          near(actual[y][x], expected[y][x], 2e-14);
        }
      }
    }
  }
});

test('sampling: 512 endpoints, resampling, independent rows and fresh outputs', () => {
  const sources = createSources();
  const fine = sampleLivingField(sources, 512, 'sum');
  const coarse = sampleLivingField(sources, 8, 'sum');
  assert.equal(fine.length, 512);
  assert.equal(new Set(fine).size, 512);
  assert.ok(fine.every((row) => row.length === 512 && row.every(Number.isFinite)));
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      near(fine[y * 73][x * 73], coarse[y][x]);
    }
  }
  fine[0][0] = 99;
  assert.notEqual(sampleLivingField(sources, 2, 'sum')[0][0], 99);
});

test('sampling: blob labels never bypass overridden evaluators or zero-strength calls', () => {
  const calls = [];
  const s = source({
    shape: 'blob',
    strength: 0,
    evaluate(x, y, t) {
      calls.push([x, y, t]);
      return 7;
    },
  });
  sampleLivingField([s], 2, 'sum', 3);
  assert.deepEqual(calls, [
    [-1, -1, 3],
    [1, -1, 3],
    [-1, 1, 3],
    [1, 1, 3],
  ]);
  s.evaluate = () => {
    throw new Error('zero-strength failure');
  };
  assert.throws(
    () => sampleLivingField([s], 2, 'sum'),
    /test-source.*sample \[0, 0\].*zero-strength failure/,
  );
  s.evaluate = () => Infinity;
  assert.throws(() => sampleLivingField([s], 2, 'sum'), /test-source.*Contribution/);
  s.evaluate = () => 7;
  assert.equal(sampleLivingField([s], 2, 'sum')[0][0], 0);
});

test('sampling: Gaussian threshold neighborhoods retain reference accuracy and bounds', () => {
  for (const strength of [1, -1, 1e6, -1e6]) {
    const s = { ...createSources()[0], x: 0, y: 0, radius: 1, strength };
    const actual = sampleLivingField([s], 9, 'sum');
    const expected = referenceSample([s], 9, 'sum');
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 9; x++) {
        near(actual[y][x], expected[y][x], Math.max(1, Math.abs(expected[y][x])) * 8 * Number.EPSILON);
        // Iso thresholds can differ at the last bit; away from that neighborhood classification agrees.
        for (const threshold of [0.25, 0.5, 0.75].map((v) => v * strength)) {
          if (Math.abs(expected[y][x] - threshold) > Math.abs(strength) * 8 * Number.EPSILON) {
            assert.equal(actual[y][x] >= threshold, expected[y][x] >= threshold);
          }
        }
      }
    }
    assert.equal(actual[0][0], strength);
  }
  for (const method of ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract']) {
    const sources = [source({ evaluate: () => 1e6 }), source({ evaluate: () => 1e6 })];
    if (['mean', 'max', 'min'].includes(method)) {
      assert.equal(sampleLivingField(sources, 2, method)[0][0], 1e6);
    } else if (method === 'subtract') {
      assert.equal(sampleLivingField(sources, 2, method)[0][0], 0);
    } else {
      assert.throws(
        () => sampleLivingField(sources, 2, method),
        /Combined sample \[0, 0\].*test-source.*1e6/,
      );
    }
    sources[0].evaluate = () => 0.25;
    sources[1].evaluate = () => -0.5;
    near(sampleLivingField(sources, 2, method)[0][0], combineValues([0.25, -0.5], method));
  }
});

test('sampling: native Gaussian axes use linear exponent work, custom functions still run per point', () => {
  let exponentCalls = 0,
    customCalls = 0;
  const instrumentedMath = Object.create(Math);
  instrumentedMath.exp = (value) => {
    exponentCalls++;
    return Math.exp(value);
  };
  const instrumented = runInNewContext(
    `${stripTypeScriptTypes(readLegacySource(new URL('../field.ts', import.meta.url), 'utf8'))}
    ({ createSources, sampleLivingField })`,
    { Math: instrumentedMath },
  );
  const sources = instrumented.createSources();
  instrumented.sampleLivingField(sources, 64, 'sum');
  assert.equal(exponentCalls, 3 * 2 * 64);
  sources[0].evaluate = () => {
    customCalls++;
    return 0.25;
  };
  sources[0].strength = 0;
  exponentCalls = 0;
  instrumented.sampleLivingField(sources, 64, 'sum');
  assert.equal(exponentCalls, 2 * 2 * 64);
  assert.equal(customCalls, 64 * 64);
});

test('sampling: noncentral Gaussian safety boundary and intermediate product overflow', () => {
  const s = { ...createSources()[0], x: -0.25, y: -0.125, radius: 1 };
  const base = s.evaluate(0.25, 0.125, 0);
  for (const factor of [1 - 4 * Number.EPSILON, 1, 1 + 4 * Number.EPSILON]) {
    s.strength = (1e6 / base) * factor;
    if (s.strength * base > 1e6) {
      assert.throws(() => sampleLivingField([s], 2, 'sum'), /source-1.*sample \[0, 0\].*Contribution/);
    } else {
      assert.equal(sampleLivingField([s], 2, 'sum')[0][0], s.strength * base);
    }
  }
  const huge = Array.from({ length: 52 }, () => source({ evaluate: () => 1e6 }));
  huge.push(source({ evaluate: () => 0 }));
  assert.throws(
    () => sampleLivingField(huge, 2, 'product'),
    /Combined sample \[0, 0\].*result is not finite/,
  );
});

test('sampling: extreme native strengths retain direct evaluation in tiny Gaussian tails', () => {
  const sources = [{ ...createSources()[0], x: -Math.sqrt(700), y: 0, radius: 1, strength: 1e308 }];
  const actual = sampleLivingField(sources, 3, 'sum');
  assert.deepEqual(plain(actual), plain(referenceSample(sources, 3, 'sum')));
});

test('sampling: custom side effects changing a native source take effect at the next sample', () => {
  function scene() {
    const native = { ...createSources()[0], x: 0.25, y: 0, radius: 1 };
    const edit = source({
      strength: 0,
      evaluate() {
        native.x = 0.75;
        return 1;
      },
    });
    return [native, edit];
  }
  assert.deepEqual(plain(sampleLivingField(scene(), 2, 'sum')), plain(referenceSample(scene(), 2, 'sum')));
  function boundaryScene() {
    const native = { ...createSources()[0], x: 0, y: 0, radius: 1, strength: 1e6 };
    const edit = source({
      strength: 0,
      evaluate() {
        native.evaluate = () => {
          throw new Error('changed evaluator');
        };
        return 1;
      },
    });
    return [native, edit];
  }
  assert.throws(
    () => sampleLivingField(boundaryScene(), 2, 'sum'),
    /source-1.*sample \[1, 0\].*changed evaluator/,
  );
});

test('softness: catalog metadata, defaults, validation and fourth custom argument', () => {
  assert.deepEqual(plain(sourceFormulas.filter((p) => p.supportsSoftness).map((p) => p.id)), [
    'cone',
    'heart',
    'bat',
    'star',
    'flower',
  ]);
  assert.ok(createSources().every((s) => s.softness === 0.12));
  const custom = compileJavaScript('(x,y,t,softness) => x + y + t + softness');
  near(custom(0, 0, 2), 2.12);
  near(custom(0, 0, 2, 0.4), 2.4);
  near(compileJavaScript('(x,y,t) => x+y+t')(1, 2, 3, 0.9), 6);
  for (const softness of [0, -1, Infinity, NaN, null, '0.1']) {
    assert.throws(() => custom(0, 0, 0, softness), /softness/i);
    assert.throws(() => sampleLivingField([source({ softness })], 2, 'sum'), /test-source.*softness/i);
  }
  const calls = [];
  const evaluate = (x, y, t, s) => {
    calls.push(s);
    return t + s;
  };
  near(sampleLivingField([source({ evaluate, softness: 0.3 })], 2, 'sum', 2)[0][0], 2.3);
  assert.deepEqual(calls, [0.3, 0.3, 0.3, 0.3]);
  calls.length = 0;
  near(sampleLivingField([source({ evaluate, softness: undefined })], 2, 'sum', 2)[0][0], 2.12);
  assert.deepEqual(calls, [0.12, 0.12, 0.12, 0.12]);
});

test('softness: native expressions copy independently with identical fourth-argument behavior', () => {
  for (const p of sourceFormulas) {
    const copied = compileJavaScript(p.expression);
    for (const softness of [0.03, 0.12, 0.5, 2]) {
      for (const [x, y] of [
        [0, 0],
        [0.7, -0.4],
        [2, 3],
        [1e308, 1e308],
      ]) {
        const value = p.evaluate(x, y, 1.5, softness);
        assert.ok(Number.isFinite(value) && value >= p.outputBounds.min && value <= p.outputBounds.max, p.id);
        near(copied(x, y, 1.5, softness), value);
        if (!p.supportsSoftness) {
          assert.equal(value, p.evaluate(x, y, 1.5, 0.12));
        }
      }
    }
  }
});

test('softness: half-value boundaries survive while inside/outside values vary monotonically', () => {
  const cases = [
    ['cone', [0.5, 0], [0.2, 0], [0.8, 0]],
    ['heart', [1, 0], [0, 0], [1.4, 0]],
    ['bat', [0, 0.72], [0, 0], [0, 0.9]],
    ['star', [0, -1.2], [0, -0.8], [0, -1.5]],
    ['flower', [1.2, 0], [0.5, 0], [1.5, 0]],
  ];
  for (const [id, boundary, inside, outside] of cases) {
    const p = sourceFormulas.find((p) => p.id === id);
    let priorInside = 1,
      priorOutside = 0;
    for (const softness of [0.03, 0.12, 0.4]) {
      near(p.evaluate(...boundary, 0, softness), 0.5, 1e-12);
      const a = p.evaluate(...inside, 0, softness),
        b = p.evaluate(...outside, 0, softness);
      assert.ok(a > 0.5 && a <= priorInside, id + ' inside');
      assert.ok(b > 0 && b < 0.5 && b >= priorOutside, id + ' outside');
      priorInside = a;
      priorOutside = b;
    }
  }
});

test('softness: nonzero native tails merge across gaps outside the former hard bands', () => {
  for (const [id, offset] of [
    ['heart', 1.3],
    ['bat', 1.6],
    ['star', 1.3],
    ['flower', 1.3],
    ['cone', 1.1],
  ]) {
    const p = sourceFormulas.find((p) => p.id === id);
    const sources = [-1, 1].map((sign) =>
      source({ x: 0.5 + sign * offset, y: 0.5, radius: 1, evaluate: p.evaluate, shape: id, softness: 0.6 }),
    );
    const single = sampleLivingField([sources[0]], 3, 'sum')[1][1];
    const combined = sampleLivingField(sources, 3, 'sum')[1][1];
    assert.ok(single > 0 && single < 0.5, id);
    assert.ok(combined > 0.5 && combined > single, id + ' merged gap');
    sources.forEach((s) => {
      s.softness = 0.02;
    });
    assert.ok(sampleLivingField(sources, 3, 'sum')[1][1] < combined, id);
  }
});

test('softness: occupancy stays fixed across widths and heart preserves the implicit sign', () => {
  for (const p of sourceFormulas.filter((p) => p.supportsSoftness)) {
    for (let row = 0; row <= 60; row++) {
      for (let column = 0; column <= 60; column++) {
        const x = column / 20 - 1.5,
          y = row / 20 - 1.5;
        const narrow = p.evaluate(x, y, 0, 0.03);
        const wide = p.evaluate(x, y, 0, 0.6);
        if (Math.abs(narrow - 0.5) > 1e-12) {
          assert.equal(narrow >= 0.5, wide >= 0.5, p.id);
        }
        if (p.id === 'heart') {
          const implicit = (x * x + y * y - 1) ** 3 - x * x * (-y) ** 3;
          if (Math.abs(implicit) > 1e-12) {
            assert.equal(wide >= 0.5, implicit <= 0);
          }
        }
      }
    }
    // No bounding-box cutoff: very wide softness still has tails at distant finite points.
    assert.ok(p.evaluate(1e155, 1e155, 0, 1e308) > 0.49, p.id);
  }
  const bat = sourceFormulas.find((p) => p.id === 'bat');
  bat.evaluate(0, 0, 0);
  const edges = bat.evaluate.edges;
  bat.evaluate(2, 2, 0);
  assert.equal(bat.evaluate.edges, edges);
  assert.equal(edges.length, 28);
});

test('colors: stable source metadata never changes scalar sampling', () => {
  const sources = createSources();
  assert.deepEqual(plain(sources.map((s) => s.color)), ['#ef6a8a', '#5ab7f4', '#f7c65c']);
  const expected = sampleLivingField(sources, 17, 'sum');
  sources.forEach((s) => {
    s.color = '#000000';
  });
  assert.deepEqual(plain(sampleLivingField(sources, 17, 'sum')), plain(expected));
  sources.forEach((s) => {
    delete s.color;
  });
  assert.deepEqual(plain(sampleLivingField(sources, 17, 'sum')), plain(expected));
  assert.deepEqual(plain(createSources().map((s) => s.color)), ['#ef6a8a', '#5ab7f4', '#f7c65c']);
});

test('noise: standalone named presets are bounded, deterministic, spatially and temporally coherent', () => {
  for (const id of ['noise', 'fractal']) {
    const p = sourceFormulas.find((p) => p.id === id);
    assert.ok(p, id);
    assert.match(p.expression, /function\s+\w+\s*\(/);
    const copied = compileJavaScript(p.expression);
    const values = [],
      later = [];
    for (let i = 0; i < 200; i++) {
      const x = -3.8 + i * 0.047,
        y = Math.sin(i * 0.3) * 2,
        t = i * 0.03;
      const value = p.evaluate(x, y, t);
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, id);
      assert.equal(p.evaluate(x, y, t), value);
      near(copied(x, y, t), value);
      near(p.evaluate(x + 1e-6, y, t), value, 1e-5);
      near(p.evaluate(x, y + 1e-6, t), value, 1e-5);
      near(p.evaluate(x, y, t + 1e-6), value, 1e-5);
      values.push(value);
      later.push(p.evaluate(x, y, t + 1));
    }
    assert.ok(Math.max(...values) - Math.min(...values) > 0.1, id + ' spatial variation');
    assert.ok(
      values.some((v, i) => Math.abs(v - later[i]) > 0.01),
      id + ' time variation',
    );
    for (const t of [0, 5, 10]) {
      for (const axis of ['x', 'y', 'time']) {
        const args = [1, -2, t];
        const index = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
        args[index] -= 1e-7;
        const a = p.evaluate(...args);
        args[index] += 2e-7;
        near(p.evaluate(...args), a, 1e-5);
      }
    }
    for (const x of [-1e308, 1e308]) {
      assert.ok(Number.isFinite(p.evaluate(x, x, 1e308)));
    }
    const s = source({ shape: id, evaluate: p.evaluate });
    assert.deepEqual(plain(sampleLivingField([s], 9, 'sum', 3)), plain(sampleLivingField([s], 9, 'sum', 3)));
    assert.notDeepEqual(
      plain(sampleLivingField([s], 9, 'sum', 3)),
      plain(sampleLivingField([s], 9, 'sum', 4)),
    );
  }
});

test('motion: still preserves all state including boundary positions and stored velocity', () => {
  const sources = [source({ x: 0, y: 1, vx: 9, vy: -3 }), source()];
  const before = sources.map((s) => ({ ...s }));
  advanceSourceActors(sources, 1, 'still');
  assert.deepEqual(sources, before);
  const noise = sourceFormulas.find((p) => p.id === 'noise');
  sources[0].evaluate = noise.evaluate;
  assert.notDeepEqual(
    plain(sampleLivingField(sources, 3, 'sum', 0)),
    plain(sampleLivingField(sources, 3, 'sum', 1)),
  );
});

test('motion: orbit rotates analytically, preserves valid radii, and constrains only outside positions', () => {
  const s = source({ x: 0.7, y: 0.5, vx: 0, vy: 0 });
  advanceSourceActors([s], 1, 'orbit');
  near(s.x, 0.5 + 0.2 * Math.cos(0.4));
  near(s.y, 0.5 + 0.2 * Math.sin(0.4));
  near(Math.hypot(s.x - 0.5, s.y - 0.5), 0.2);
  const one = source({ x: 0.85, y: 0.7 }),
    many = { ...one };
  advanceSourceActors([one], 3, 'orbit');
  for (let i = 0; i < 30; i++) {
    advanceSourceActors([many], 0.1, 'orbit');
  }
  near(one.x, many.x);
  near(one.y, many.y);
  const corner = source({ x: 1, y: 1 });
  advanceSourceActors([corner], 0.1, 'orbit');
  for (const v of [corner.x, corner.y]) {
    assert.ok(v >= 0 && v <= 1);
  }
  assert.ok(
    Math.hypot(corner.x - 0.5, corner.y - 0.5) > 0.5,
    'do not project the whole orbit to the inscribed disk',
  );
  const outsideDisk = source({ x: 0.99, y: 0.85 });
  const r = Math.hypot(0.49, 0.35);
  advanceSourceActors([outsideDisk], 0.01, 'orbit');
  near(Math.hypot(outsideDisk.x - 0.5, outsideDisk.y - 0.5), r);
  const center = source({ x: 0.5, y: 0.5 });
  advanceSourceActors([center], 1, 'orbit');
  near(center.x, 0.5);
  near(center.y, 0.5);
  for (let i = 0; i < 100; i++) {
    advanceSourceActors([corner], 0.2, 'orbit');
    assert.ok(corner.x >= 0 && corner.x <= 1 && corner.y >= 0 && corner.y <= 1);
  }
});

test('motion: cursor attracts toward normalized target or center and rejects atomically', () => {
  const a = source({ x: 0.2, y: 0.2, vx: 0, vy: 0 }),
    b = { ...a };
  advanceSourceActors([a], 0.2, 'cursor', { x: 0.8, y: 0.7 });
  assert.ok(a.x > 0.2 && a.y > 0.2);
  advanceSourceActors([b], 0.2, 'cursor');
  assert.ok(b.x > 0.2 && b.y > 0.2);
  const explicit = source({ x: 0.2, y: 0.2, vx: 0, vy: 0 });
  advanceSourceActors([explicit], 0.2, 'cursor', { x: 0.5, y: 0.5 });
  assert.deepEqual(plain(explicit), plain(b));
  const same = source({ x: 0.5, y: 0.5, vx: 0, vy: 0 });
  advanceSourceActors([same], 1, 'cursor', { x: 0.5, y: 0.5 });
  near(same.x, 0.5);
  near(same.y, 0.5);
  const snapshot = { ...a };
  for (const target of [
    { x: NaN, y: 0.5 },
    { x: 0.5, y: Infinity },
    { x: -0.1, y: 0.5 },
    { x: 0.5, y: 1.1 },
    {},
  ]) {
    assert.throws(() => advanceSourceActors([a], 0.1, 'cursor', target), /target/i);
  }
  assert.deepEqual(a, snapshot);
  for (const mode of ['orbit', 'cursor', 'still']) {
    const valid = source(),
      before = { ...valid };
    assert.throws(() => advanceSourceActors([valid, source({ x: NaN })], 0.1, mode), /test-source/);
    assert.deepEqual(valid, before);
  }
});

test('noise: fractal is three normalized octaves and derivatives join across lattice planes', () => {
  const noise = sourceFormulas.find((p) => p.id === 'noise').evaluate;
  const fractal = sourceFormulas.find((p) => p.id === 'fractal').evaluate;
  for (const [x, y, t] of [
    [0.37, -1.24, 2.3],
    [-3.2, 4.1, 9],
    [-0.001, 0.8, 0.2],
  ]) {
    near(
      fractal(x, y, t),
      (noise(x, y, t) + 0.5 * noise(x * 2, y * 2, t * 2) + 0.25 * noise(x * 4, y * 4, t * 4)) / 1.75,
    );
  }
  const h = 1e-5;
  for (const evaluate of [noise, fractal]) {
    for (const axis of [0, 1, 2]) {
      for (const boundary of [-1, 0, 1]) {
        const at = (offset) => {
          const args = [0.37, -0.24, 2.3];
          args[axis] = (axis === 2 ? boundary * 5 : boundary) + offset;
          return evaluate(...args);
        };
        const left = (at(0) - at(-h)) / h,
          right = (at(h) - at(0)) / h;
        near(left, right, 1e-3);
      }
    }
  }
});

test('phase: explicit wave presets share scalar and standalone phase ownership', () => {
  assert.deepEqual(plain(sourceFormulas.filter((p) => p.supportsPhase).map((p) => p.id)), [
    'wave',
    'radialWave',
    'reverseWave',
    'verticalWave',
  ]);
  for (const id of ['wave', 'radialWave', 'reverseWave', 'verticalWave']) {
    const p = sourceFormulas.find((p) => p.id === id);
    const s = source({ shape: id, evaluate: p.evaluate, strength: -3 });
    const copied = compileJavaScript(p.expression);
    for (const [x, y, t] of [
      [0, 0, 0],
      [0.3, -0.7, 1],
      [-2, 3, 4],
      [1e308, 1e308, 1e308],
      [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE],
    ]) {
      const phase = sourcePhaseAt(s, x, y, t);
      assert.ok(Number.isFinite(phase), id);
      assert.equal(sourcePhaseAt(s, x, y, t), phase);
      near(p.evaluate(x, y, t), 0.5 + 0.5 * Math.sin(phase));
      near(copied(x, y, t), p.evaluate(x, y, t));
    }
    const canonical = p.evaluate.phase;
    assert.equal(typeof canonical, 'function');
    sourcePhaseAt(s, 0.2, 0.4, 3);
    assert.equal(p.evaluate.phase, canonical);
    const a = sourcePhaseAt(s, 0.3, 0.4, 2),
      b = sourcePhaseAt(s, 0.3, 0.4, 2.25);
    near(b - a, -0.25);
    assert.notEqual(p.evaluate(0.3, 0.4, 2), p.evaluate(0.3, 0.4, 3));
    for (const [x, y, t] of [
      [NaN, 0, 0],
      [0, Infinity, 0],
      [0, 0, NaN],
      [0, 0, -1],
    ]) {
      assert.throws(() => sourcePhaseAt(s, x, y, t), /finite|time|nonnegative/i);
    }
  }
});

test('phase: plane direction, radial symmetry, initialization, and unsupported evaluators', () => {
  const wave = sourceFormulas.find((p) => p.id === 'wave'),
    radial = sourceFormulas.find((p) => p.id === 'radialWave');
  const a = source({ shape: 'wave', evaluate: wave.evaluate }),
    b = source({ shape: 'radialWave', evaluate: radial.evaluate });
  near(sourcePhaseAt(a, 0.2, 10, 1), sourcePhaseAt(a, 0.2, -5, 1));
  near(sourcePhaseAt(b, 0.3, 0.4, 1), sourcePhaseAt(b, -0.4, 0.3, 1));
  near(sourcePhaseAt(a, 0.3, 0, 1) - sourcePhaseAt(a, 0.2, 0, 1), 0.6);
  // Helper may be the first consumer after the catalog has been constructed.
  const fresh =
    runInNewContext(`${stripTypeScriptTypes(readLegacySource(new URL('../field.ts', import.meta.url), 'utf8'))}
    (()=>{const p=sourceFormulas.find(p=>p.id==='wave');return sourcePhaseAt({...createSources()[0],shape:'wave',evaluate:p.evaluate},.2,.3,1);})()`);
  near(fresh, 0.2);
  let calls = 0;
  for (const unsupported of [
    source(),
    source({
      shape: 'wave',
      evaluate: () => {
        calls++;
        return 0.5;
      },
    }),
    source({ shape: 'custom', evaluate: wave.evaluate }),
    createSources()[0],
  ]) {
    assert.equal(sourcePhaseAt(unsupported, 0.2, 0.3, 1), null);
  }
  assert.equal(calls, 0);
  assert.equal(sourcePhaseAt(source({ shape: 'unknown' }), NaN, Infinity, -1), null);
});

function moveFor(sources, seconds, mode, startTime = 0, settings = defaultMotionSettings) {
  const count = Math.round(seconds * 60);
  for (let i = 0; i < count; i++) {
    advanceSourceActors(sources, 1 / 60, mode, undefined, startTime + i / 60, settings);
  }
  return sources;
}
const separation = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('cluster: cohesion, size-based separation, deterministic overlap escape and sustained spacing', () => {
  const settings = { ...defaultMotionSettings, activity: 0 };
  const pair = (distance, radius) =>
    [-1, 1].map((sign) => source({ x: 0.5 + (sign * distance) / 2, y: 0.5, vx: 0, vy: 0, radius }));
  const far = pair(0.6, 0.1),
    close = pair(0.02, 0.1);
  advanceSourceActors(far, 0.1, 'attract', undefined, 0, settings);
  assert.ok(separation(...far) < 0.6);
  advanceSourceActors(close, 0.1, 'attract', undefined, 0, settings);
  assert.ok(separation(...close) > 0.02);
  const overlap = pair(0, 0.15),
    again = overlap.map((s) => ({ ...s }));
  moveFor(overlap, 0.5, 'attract', 0, settings);
  moveFor(again, 0.5, 'attract', 0, settings);
  assert.deepEqual(overlap, again);
  assert.ok(separation(...overlap) > 0.005);
  near(overlap[0].x + overlap[1].x, 1);
  near(overlap[0].y + overlap[1].y, 1);
  const small = pair(0.3, 0.04),
    large = pair(0.3, 0.25);
  moveFor(small, 20, 'attract', 0, settings);
  moveFor(large, 20, 'attract', 0, settings);
  assert.ok(separation(...large) > separation(...small) * 2);
  const cluster = moveFor(createSources(), 20, 'attract', 0, settings);
  for (let i = 0; i < cluster.length; i++) {
    for (let j = i + 1; j < cluster.length; j++) {
      assert.ok(separation(cluster[i], cluster[j]) > 0.08);
    }
  }
  const settled = cluster.map((s) => ({ ...s }));
  moveFor(cluster, 10, 'attract', 20, settings);
  for (let i = 0; i < cluster.length; i++) {
    assert.ok(separation(cluster[i], settled[i]) < 0.05);
  }
});

test('collapse: retains the classic softened-gravity step without cluster damping', () => {
  const a = source({ x: 0.3, y: 0.5, vx: 0, vy: 0 }),
    b = source({ x: 0.7, y: 0.5, vx: 0, vy: 0 });
  const dt = 1 / 60,
    softened = 0.4 * 0.4 + 0.05 * 0.05,
    acceleration = (0.4 * 0.002) / (softened * Math.sqrt(softened));
  advanceSourceActors([a, b], dt, 'collapse');
  near(a.vx, acceleration * dt);
  near(b.vx, -acceleration * dt);
  near(a.x, 0.3 + acceleration * dt * dt);
  near(b.x, 0.7 - acceleration * dt * dt);
  const overlap = [source({ vx: 0, vy: 0 }), source({ vx: 0, vy: 0 })];
  advanceSourceActors(overlap, 1, 'collapse');
  near(separation(...overlap), 0);
});

test('vortex: bounded continuous trajectories change radius, circulate and escape the center', () => {
  const sources = [source({ x: 0.5, y: 0.5, vx: 0, vy: 0 }), ...createSources()];
  const initial = sources.map((s) => ({ ...s })),
    radii = [];
  let path = 0;
  for (let i = 0; i < 1200; i++) {
    const before = sources.map((s) => ({ ...s }));
    advanceSourceActors(sources, 1 / 60, 'vortex', undefined, i / 60);
    radii.push(Math.hypot(sources[1].x - 0.5, sources[1].y - 0.5));
    for (let j = 0; j < sources.length; j++) {
      const s = sources[j];
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y));
      assert.ok(s.x >= 0.02 && s.x <= 0.98 && s.y >= 0.02 && s.y <= 0.98);
      assert.ok(Math.hypot(s.vx, s.vy) <= 0.3 + 1e-12);
      assert.ok(separation(s, before[j]) <= 0.3 / 60 + 1e-12);
    }
    path += separation(sources[1], before[1]);
  }
  assert.ok(separation(sources[0], initial[0]) > 0.05);
  assert.ok(path > 1);
  assert.ok(Math.max(...radii) - Math.min(...radii) > 0.05);
  assert.ok(Math.abs(sources[1].vx * initial[1].vy - sources[1].vy * initial[1].vx) > 1e-4);
});

test('flow: native coherent motion varies smoothly with time and space and is deterministic', () => {
  const make = () => source({ x: 0.37, y: 0.41, vx: 0, vy: 0 });
  const a = make(),
    b = make(),
    later = make(),
    nearTime = make(),
    nearSpace = make();
  nearSpace.x += 1e-4;
  advanceSourceActors([a], 0.2, 'flow', undefined, 0);
  advanceSourceActors([later], 0.2, 'flow', undefined, 10);
  advanceSourceActors([nearTime], 0.2, 'flow', undefined, 1e-4);
  advanceSourceActors([nearSpace], 0.2, 'flow', undefined, 0);
  assert.ok(Math.hypot(a.vx - later.vx, a.vy - later.vy) > 0.001);
  assert.ok(Math.hypot(a.vx - nearTime.vx, a.vy - nearTime.vy) < 1e-4);
  assert.ok(Math.hypot(a.vx - nearSpace.vx, a.vy - nearSpace.vy) < 1e-3);
  const x = make(),
    y = make();
  moveFor([x], 5, 'flow');
  moveFor([y], 5, 'flow');
  assert.deepEqual(plain(x), plain(y));
  const batch = make();
  advanceSourceActors([batch], 1, 'flow', undefined, 2);
  for (let i = 0; i < 30; i++) {
    advanceSourceActors([b], 1 / 30, 'flow', undefined, 2 + i / 30);
  }
  near(batch.x, b.x);
  near(batch.y, b.y);
  near(batch.vx, b.vx);
  near(batch.vy, b.vy);
});

test('motion: new time and cluster-size validation fail atomically; all force modes stay bounded', () => {
  for (const mode of [
    'drift',
    'attract',
    'collapse',
    'repel',
    'vortex',
    'flow',
    'orbit',
    'cursor',
    'still',
  ]) {
    const valid = source(),
      snapshot = { ...valid };
    for (const time of [-1, NaN, Infinity]) {
      assert.throws(() => advanceSourceActors([valid], 0.1, mode, undefined, time), /time|finite/i);
      assert.throws(() => advanceSourceActors([valid], 0, mode, undefined, time), /time|finite/i);
    }
    assert.deepEqual(valid, snapshot);
  }
  for (const radius of [0, -1, NaN, Infinity]) {
    const valid = source(),
      snapshot = { ...valid };
    assert.throws(
      () => advanceSourceActors([valid, source({ radius })], 0.1, 'attract'),
      /test-source.*radius/i,
    );
    assert.deepEqual(valid, snapshot);
  }
  for (const mode of ['attract', 'collapse', 'vortex', 'flow']) {
    const sources = [source({ x: 0, y: 1, vx: 1e300, vy: -1e300 }), source({ x: 1, y: 0 })];
    moveFor(sources, 5, mode);
    for (const s of sources) {
      assert.ok(
        s.x >= 0.02 && s.x <= 0.98 && s.y >= 0.02 && s.y <= 0.98 && Math.hypot(s.vx, s.vy) <= 0.3 + 1e-12,
      );
    }
  }
});

test('flow: only two native-noise calls per source/substep with advancing simulation time', () => {
  const preset = sourceFormulas.find((p) => p.id === 'noise'),
    native = preset.evaluate,
    calls = [];
  preset.evaluate = (...args) => {
    calls.push(args);
    return native(...args);
  };
  try {
    const sources = createSources();
    advanceSourceActors(sources, 0.1, 'flow', undefined, 5);
    assert.equal(calls.length, 2 * sources.length * 3);
    for (let step = 0; step < 3; step++) {
      for (let i = 0; i < 6; i++) {
        near(calls[step * 6 + i][2], 5 + step / 30);
      }
    }
    const a = createSources(),
      b = createSources();
    advanceSourceActors(a, 0.1, 'flow');
    advanceSourceActors(b, 0.1, 'flow', undefined, 0);
    assert.deepEqual(plain(a), plain(b));
  } finally {
    preset.evaluate = native;
  }
});

test('motion settings: full defaults and inclusive limits, invalid configurations reject atomically', () => {
  assert.deepEqual(plain(defaultMotionSettings), {
    cohesion: 1,
    spacing: 1,
    activity: 0.4,
    swirl: 1,
    vortexRadius: 0.26,
    flowScale: 3,
    flowChange: 1,
    wanderSpeed: 1,
    wanderTurning: 1,
    wanderRadius: 1,
    flowStrength: 1,
    flowInertia: 1,
  });
  const limits = {
    cohesion: [0.1, 3],
    spacing: [0.3, 2],
    activity: [0, 1],
    swirl: [0, 3],
    vortexRadius: [0.05, 0.45],
    flowScale: [0.5, 8],
    flowChange: [0, 3],
    wanderSpeed: [0, 3],
    wanderTurning: [0.25, 4],
    wanderRadius: [0.25, 1.5],
    flowStrength: [0, 3],
    flowInertia: [0, 3],
  };
  for (const [key, [low, high]] of Object.entries(limits)) {
    for (const value of [low, high]) {
      advanceSourceActors(createSources(), 1 / 60, 'attract', undefined, 1, {
        ...defaultMotionSettings,
        [key]: value,
      });
    }
    for (const value of [low - 0.001, high + 0.001, NaN, Infinity, '1', undefined]) {
      const sources = createSources(),
        before = sources.map((s) => ({ ...s }));
      for (const dt of [0, 1 / 60]) {
        assert.throws(
          () =>
            advanceSourceActors(sources, dt, 'attract', undefined, 1, {
              ...defaultMotionSettings,
              [key]: value,
            }),
          /setting|motion/i,
        );
      }
      assert.deepEqual(plain(sources), plain(before));
      sources.forEach((s, i) => assert.equal(s.evaluate, before[i].evaluate));
    }
  }
  for (const settings of [null, {}, [], { cohesion: 1 }]) {
    assert.throws(
      () => advanceSourceActors(createSources(), 0.1, 'flow', undefined, 1, settings),
      /setting|motion/i,
    );
  }
});

test('cluster activity: default remains deterministic and visibly moving after 30 seconds with separated neighbors', () => {
  const a = createSources(),
    b = createSources();
  moveFor(a, 30, 'attract');
  moveFor(b, 30, 'attract');
  assert.deepEqual(a, b);
  const start = a.map((s) => ({ ...s }));
  let path = 0,
    minGap = Infinity;
  for (let i = 0; i < 600; i++) {
    const before = a.map((s) => ({ ...s }));
    advanceSourceActors(a, 1 / 60, 'attract', undefined, 30 + i / 60);
    for (let j = 0; j < a.length; j++) {
      path += separation(a[j], before[j]);
      assert.ok(Math.hypot(a[j].vx, a[j].vy) <= 0.3 + 1e-12);
    }
    for (let j = 0; j < a.length; j++) {
      for (let k = j + 1; k < a.length; k++) {
        minGap = Math.min(minGap, separation(a[j], a[k]));
      }
    }
  }
  assert.ok(path > 0.2);
  assert.ok(a.some((s, i) => separation(s, start[i]) > 0.03));
  assert.ok(minGap > 0.08);
  const quiet = createSources(),
    settings = { ...defaultMotionSettings, activity: 0 };
  moveFor(quiet, 30, 'attract', 0, settings);
  const settled = quiet.map((s) => ({ ...s }));
  moveFor(quiet, 10, 'attract', 30, settings);
  assert.ok(quiet.every((s, i) => separation(s, settled[i]) < 0.005));
});

test('motion knobs: cluster cohesion/spacing, vortex swirl/radius and flow scale/change act independently', () => {
  const config = (overrides) => ({ ...defaultMotionSettings, ...overrides });
  const pair = () => [
    source({ x: 0.2, y: 0.5, radius: 0.1, vx: 0, vy: 0 }),
    source({ x: 0.8, y: 0.5, radius: 0.1, vx: 0, vy: 0 }),
  ];
  const weak = pair(),
    strong = pair();
  advanceSourceActors(weak, 0.1, 'attract', undefined, 0, config({ activity: 0, cohesion: 0.1 }));
  advanceSourceActors(strong, 0.1, 'attract', undefined, 0, config({ activity: 0, cohesion: 3 }));
  assert.ok(Math.abs(strong[0].vx) > Math.abs(weak[0].vx) * 10);
  const narrow = pair(),
    wide = pair();
  moveFor(narrow, 20, 'attract', 0, config({ activity: 0, spacing: 0.5 }));
  moveFor(wide, 20, 'attract', 0, config({ activity: 0, spacing: 2 }));
  assert.ok(separation(...wide) > separation(...narrow) * 2);
  const radial = source({ x: 0.8, y: 0.5, vx: 0, vy: 0 }),
    swirling = { ...radial };
  advanceSourceActors([radial], 0.1, 'vortex', undefined, 0, config({ swirl: 0 }));
  advanceSourceActors([swirling], 0.1, 'vortex', undefined, 0, config({ swirl: 3 }));
  near(radial.vy, 0);
  assert.ok(swirling.vy > 0.01);
  const inner = source({ x: 0.7, y: 0.5, vx: 0, vy: 0 }),
    outer = { ...inner };
  advanceSourceActors([inner], 0.1, 'vortex', undefined, 0, config({ vortexRadius: 0.05, swirl: 0 }));
  advanceSourceActors([outer], 0.1, 'vortex', undefined, 0, config({ vortexRadius: 0.45, swirl: 0 }));
  assert.ok(inner.vx < 0 && outer.vx > 0);
  const flow = () => source({ x: 0.37, y: 0.41, vx: 0, vy: 0 });
  const fine = flow(),
    broad = flow();
  advanceSourceActors([fine], 0.2, 'flow', undefined, 3, config({ flowScale: 8 }));
  advanceSourceActors([broad], 0.2, 'flow', undefined, 3, config({ flowScale: 0.5 }));
  assert.ok(Math.hypot(fine.vx - broad.vx, fine.vy - broad.vy) > 0.001);
  const frozen = flow(),
    later = flow();
  advanceSourceActors([frozen], 0.2, 'flow', undefined, 0, config({ flowChange: 0 }));
  advanceSourceActors([later], 0.2, 'flow', undefined, 100, config({ flowChange: 0 }));
  assert.deepEqual(plain(frozen), plain(later));
  const changing = flow();
  advanceSourceActors([changing], 0.2, 'flow', undefined, 100, config({ flowChange: 3 }));
  assert.ok(Math.hypot(changing.vx - later.vx, changing.vy - later.vy) > 0.001);
});

test('motion settings: unrelated modes ignore valid knobs and settings are never mutated', () => {
  const extreme = Object.freeze({
    ...defaultMotionSettings,
    cohesion: 3,
    spacing: 2,
    activity: 1,
    swirl: 3,
    vortexRadius: 0.45,
    flowScale: 8,
    flowChange: 3,
    wanderSpeed: 3,
    wanderTurning: 4,
    wanderRadius: 1.5,
    flowStrength: 3,
    flowInertia: 3,
  });
  for (const mode of ['drift', 'repel', 'collapse', 'orbit', 'cursor', 'still']) {
    const a = createSources(),
      b = createSources();
    advanceSourceActors(a, 0.1, mode, undefined, 2);
    advanceSourceActors(b, 0.1, mode, undefined, 2, extreme);
    assert.deepEqual(a, b);
  }
  const snapshot = { ...extreme };
  for (const mode of ['attract', 'vortex', 'flow']) {
    advanceSourceActors(createSources(), 0.1, mode, undefined, 2, extreme);
  }
  assert.deepEqual(extreme, snapshot);
  const huge = createSources();
  advanceSourceActors(huge, 0.1, 'flow', undefined, Number.MAX_VALUE, extreme);
  assert.ok(huge.every((s) => [s.x, s.y, s.vx, s.vy].every(Number.isFinite)));
});

const orbitPath = (overrides = {}) => ({
  cx: 0.5,
  cy: 0.5,
  rx: 0.3,
  ry: 0.15,
  angle: 0.4,
  phase: 0.2,
  speed: 0.7,
  ...overrides,
});

test('orbitalPosition: canonical rotated ellipse, whole-path bounds, fixed cores and purity', () => {
  const path = Object.freeze(orbitPath());
  const before = { ...path };
  const position = orbitalPosition(path);
  near(position.x, 0.5 + 0.3 * Math.cos(0.2) * Math.cos(0.4) - 0.15 * Math.sin(0.2) * Math.sin(0.4));
  near(position.y, 0.5 + 0.3 * Math.cos(0.2) * Math.sin(0.4) + 0.15 * Math.sin(0.2) * Math.cos(0.4));
  assert.deepEqual(path, before);
  assert.deepEqual(plain(orbitalPosition(orbitPath({ cx: 0, cy: 1, rx: 0, ry: 0 }))), { x: 0, y: 1 });
  for (const phase of [0, 1, 2, 3, 4, 5, 6]) {
    for (const angle of [0.17, 0.7, 1.13, 4.81]) {
      const point = orbitalPosition(orbitPath({ rx: 0.5, ry: 0.5, angle, phase }));
      assert.ok(point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1);
    }
  }
  for (const bad of [
    { rx: -1 },
    { ry: -1 },
    { cx: NaN },
    { cy: Infinity },
    { angle: NaN },
    { phase: Infinity },
    { speed: NaN },
    { cx: 0 },
    { ry: 1 },
    { rx: 0.6, phase: Math.PI / 2 },
    { rx: 0.500001, ry: 0.500001, angle: 0.17 },
    { cx: 1.1, rx: 0, ry: 0 },
  ]) {
    assert.throws(() => orbitalPosition(orbitPath(bad)), /orbit|ellipse/i);
  }
});

test('orbit paths: exact phase advance, rotated position and analytic velocity with fixed parameters', () => {
  const path = orbitPath(),
    s = source({ ...orbitalPosition(path), orbit: path });
  advanceSourceActors([s], 0.25, 'orbit');
  assert.notEqual(s.orbit, path);
  near(path.phase, 0.2);
  near(s.orbit.phase, 0.2 + 0.7 * 0.25);
  const expected = orbitalPosition(s.orbit);
  near(s.x, expected.x);
  near(s.y, expected.y);
  for (const key of ['cx', 'cy', 'rx', 'ry', 'angle', 'speed']) {
    assert.equal(s.orbit[key], path[key]);
  }
  const phi = s.orbit.phase,
    c = Math.cos(path.angle),
    q = Math.sin(path.angle);
  near(s.vx, (-path.rx * Math.sin(phi) * c - path.ry * Math.cos(phi) * q) * path.speed);
  near(s.vy, (-path.rx * Math.sin(phi) * q + path.ry * Math.cos(phi) * c) * path.speed);
  const localX = (s.x - path.cx) * c + (s.y - path.cy) * q,
    localY = -(s.x - path.cx) * q + (s.y - path.cy) * c;
  near((localX / path.rx) ** 2 + (localY / path.ry) ** 2, 1);
});

test('orbit paths: independent centers, speeds, degenerate axes, stationary particles and fallback circle', () => {
  const paths = [
    orbitPath({ cx: 0.3, cy: 0.3, rx: 0.1, ry: 0.2, speed: 1 }),
    orbitPath({ cx: 0.7, cy: 0.7, rx: 0.2, ry: 0.1, speed: -0.5 }),
    orbitPath({ rx: 0, ry: 0, speed: 9 }),
    orbitPath({ rx: 0, ry: 0.2, speed: 0 }),
  ];
  const sources = paths.map((path) => source({ ...orbitalPosition(path), orbit: path })),
    fallback = source({ x: 0.7, y: 0.5, vx: 0, vy: 0 });
  advanceSourceActors([...sources, fallback], 0.5, 'orbit');
  sources.forEach((s, i) => {
    near(s.orbit.phase, paths[i].phase + paths[i].speed * 0.5);
    const point = orbitalPosition(s.orbit);
    near(s.x, point.x);
    near(s.y, point.y);
  });
  near(sources[2].x, 0.5);
  near(sources[2].y, 0.5);
  assert.equal(sources[2].vx, 0);
  assert.equal(sources[2].vy, 0);
  near(sources[3].x, orbitalPosition(paths[3]).x);
  near(sources[3].y, orbitalPosition(paths[3]).y);
  assert.equal(sources[3].vx, 0);
  assert.equal(sources[3].vy, 0);
  near(fallback.x, 0.5 + 0.2 * Math.cos(0.2));
  near(fallback.y, 0.5 + 0.2 * Math.sin(0.2));
  assert.equal(fallback.orbit, undefined);
});

test('orbit paths: invalid paths fail atomically and tentative shallow copies cannot leak phase', () => {
  for (const bad of [{ rx: -1 }, { cx: 0 }, { phase: NaN }, { angle: Infinity }, { speed: Infinity }, null]) {
    const original = Object.freeze(orbitPath()),
      a = source({ ...orbitalPosition(original), orbit: original }),
      b = source({ orbit: bad === null ? null : orbitPath(bad) });
    const before = [{ ...a }, { ...b }];
    assert.throws(() => advanceSourceActors([a, b], 0.1, 'orbit'), /test-source.*orbit|ellipse/i);
    assert.deepEqual([a, b], before);
    assert.equal(a.orbit, original);
    assert.equal(a.orbit.phase, 0.2);
  }
  const original = source({ orbit: Object.freeze(orbitPath()) }),
    candidate = { ...original };
  advanceSourceActors([candidate], 0.2, 'orbit');
  assert.notEqual(candidate.orbit, original.orbit);
  near(original.orbit.phase, 0.2);
  near(candidate.orbit.phase, 0.34);
  const unchanged = source({ orbit: orbitPath({ phase: NaN }) }),
    path = unchanged.orbit,
    before = { ...unchanged };
  advanceSourceActors([unchanged], 0, 'orbit');
  assert.deepEqual(unchanged, before);
  assert.equal(unchanged.orbit, path);
});

test('orbit paths: phase overflow uses finite equivalent angles and batch stepping preserves normal phase', () => {
  for (const speed of [Number.MAX_VALUE, -Number.MAX_VALUE]) {
    const path = orbitPath({ speed, phase: Number.MAX_VALUE }),
      s = source({ orbit: path });
    advanceSourceActors([s], 10, 'orbit');
    assert.ok([s.x, s.y, s.vx, s.vy, s.orbit.phase].every(Number.isFinite));
    assert.ok(s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1);
    assert.equal(path.phase, Number.MAX_VALUE);
  }
  const a = source({ orbit: orbitPath() }),
    b = { ...a };
  advanceSourceActors([a], 1, 'orbit');
  for (let i = 0; i < 60; i++) {
    advanceSourceActors([b], 1 / 60, 'orbit');
  }
  near(a.orbit.phase, b.orbit.phase);
  near(a.x, b.x);
  near(a.y, b.y);
  assert.notEqual(a.orbit, b.orbit);
});

// Frozen pre-optimization eight-corner reference, independent of the prepared kernel.
function legacyNoise(x, y, t, octaves) {
  const fade = (v) => v * v * v * (10 + v * (6 * v - 15));
  const gradient = (ix, iy, iz, dx, dy, dz) => {
    let h = Math.imul(ix, 0x1f123bb5) ^ Math.imul(iy, 0x5f356495) ^ Math.imul(iz, 0x6c8e9cf5);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h = (h ^ (h >>> 16)) >>> 0;
    const axis = h % 3,
      a = axis === 0 ? dy : dx,
      b = axis === 2 ? dy : dz;
    return (h & 1 ? -a : a) + (h & 2 ? -b : b);
  };
  let px = x % 4294967296,
    py = y % 4294967296,
    pz = (t * 0.2) % 4294967296,
    sum = 0,
    amplitude = 1,
    normalization = 0;
  for (let octave = 0; octave < octaves; octave++) {
    const ix = Math.floor(px),
      iy = Math.floor(py),
      iz = Math.floor(pz),
      fx = px - ix,
      fy = py - iy,
      fz = pz - iz,
      u = fade(fx),
      v = fade(fy),
      w = fade(fz);
    let value = 0;
    for (let z = 0; z < 2; z++) {
      for (let y = 0; y < 2; y++) {
        for (let x = 0; x < 2; x++) {
          value +=
            gradient(ix + x, iy + y, iz + z, fx - x, fy - y, fz - z) *
            (x ? u : 1 - u) *
            (y ? v : 1 - v) *
            (z ? w : 1 - w);
        }
      }
    }
    sum += amplitude * value;
    normalization += amplitude;
    px *= 2;
    py *= 2;
    pz *= 2;
    amplitude *= 0.5;
  }
  return 0.5 + sum / (4 * normalization);
}
import * as nativeField from '../field.ts';
const equivalent = (a, b) => near(a, b, 16 * Number.EPSILON * Math.max(1, Math.abs(b)));

test('noise grid: legacy numerical equivalence over times, resolutions, geometry and lattice thresholds', () => {
  for (const [id, octaves] of [
    ['noise', 1],
    ['fractal', 3],
  ]) {
    const preset = nativeField.sourceFormulas.find((p) => p.id === id);
    for (const [n, t, x, y, radius] of [
      [17, 0, 0.5, 0.5, 0.25],
      [64, 0.7, 0.23, 0.66, 0.27],
      [128, 5, 0.6, 0.1, 0.18],
    ]) {
      const s = {
        ...nativeField.createSources()[0],
        shape: id,
        evaluate: preset.evaluate,
        x,
        y,
        radius,
        strength: -1.7,
      };
      const grid = nativeField.sampleLivingField([s], n, 'sum', t);
      for (let row = 0; row < n; row++) {
        for (let column = 0; column < n; column++) {
          const lx = (column / (n - 1) - x) / radius,
            ly = (row / (n - 1) - y) / radius;
          const expected = s.strength * legacyNoise(lx, ly, t, octaves);
          equivalent(grid[row][column], expected);
          assert.equal(
            grid[row][column],
            s.strength * preset.evaluate(lx, ly, t),
            'prepared and scalar share identical arithmetic',
          );
          if (Math.abs(expected + 0.85) > 1e-13) {
            assert.equal(grid[row][column] >= -0.85, expected >= -0.85);
          }
        }
      }
    }
    for (const x of [-3, 0, 2]) {
      for (const y of [-2, 0, 4]) {
        for (const t of [0, 5, 10]) {
          assert.equal(preset.evaluate(x, y, t), 0.5);
        }
      }
    }
    const copied = nativeField.compileJavaScript(preset.expression);
    equivalent(copied(0.31, -0.7, 2.3), legacyNoise(0.31, -0.7, 2.3, octaves));
  }
});

test('noise grid: all reducers match the legacy reference at 512 with signed native and custom sources', () => {
  const n = 512,
    t = 2.3,
    noise = nativeField.sourceFormulas.find((p) => p.id === 'noise'),
    fractal = nativeField.sourceFormulas.find((p) => p.id === 'fractal');
  const sources = [
    {
      ...nativeField.createSources()[0],
      shape: 'noise',
      evaluate: noise.evaluate,
      strength: -0.8,
      x: 0.31,
      y: 0.57,
      radius: 0.3,
    },
    {
      ...nativeField.createSources()[1],
      shape: 'fractal',
      evaluate: fractal.evaluate,
      strength: 1.2,
      x: 0.68,
      y: 0.21,
      radius: 0.18,
    },
    {
      ...nativeField.createSources()[2],
      shape: 'custom',
      evaluate: (x, y, t) => 0.1 * Math.sin(x + y + t),
      strength: 0.7,
    },
  ];
  const values = [];
  for (const method of ['sum', 'mean', 'min', 'max', 'product', 'rss', 'subtract']) {
    const actual = nativeField.sampleLivingField(sources, n, method, t);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        for (let i = 0; i < sources.length; i++) {
          const s = sources[i],
            lx = (x / (n - 1) - s.x) / s.radius,
            ly = (y / (n - 1) - s.y) / s.radius;
          values[i] = s.strength * (i < 2 ? legacyNoise(lx, ly, t, i === 0 ? 1 : 3) : s.evaluate(lx, ly, t));
        }
        equivalent(actual[y][x], nativeField.createCombiner(method)(values));
      }
    }
  }
});

test('noise grid: exact evaluator identity, zero-strength calls and mutable geometry remain observable', () => {
  for (const id of ['noise', 'fractal']) {
    let calls = 0;
    const preset = nativeField.sourceFormulas.find((p) => p.id === id);
    const s = {
      ...nativeField.createSources()[0],
      shape: id,
      strength: 0,
      evaluate() {
        calls++;
        return 0.3;
      },
    };
    nativeField.sampleLivingField([s], 64, 'sum', 2);
    assert.equal(calls, 64 * 64);
    s.evaluate = () => {
      throw new Error('overridden noise failure');
    };
    assert.throws(
      () => nativeField.sampleLivingField([s], 64, 'sum'),
      /source-1.*sample \[0, 0\].*overridden noise failure/,
    );
    const scene = (reference) => {
      const a = {
        ...nativeField.createSources()[0],
        shape: id,
        evaluate: reference ? (x, y, t) => legacyNoise(x, y, t, id === 'noise' ? 1 : 3) : preset.evaluate,
      };
      let calls = 0;
      const b = {
        ...nativeField.createSources()[1],
        strength: 0,
        evaluate() {
          calls++;
          if (calls === 1) {
            a.x = 0.13;
          }
          if (calls === 17) {
            a.radius = 0.25;
          }
          if (calls === 59) {
            a.y = 0.81;
          }
          return 1;
        },
      };
      return [a, b];
    };
    const actual = nativeField.sampleLivingField(scene(false), 32, 'sum', 1.7),
      expected = nativeField.sampleLivingField(scene(true), 32, 'sum', 1.7);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        equivalent(actual[y][x], expected[y][x]);
      }
    }
  }
});

test('noise grid: unsafe coordinates and strengths fall back; limits and recovery remain contextual', () => {
  for (const [id, octaves] of [
    ['noise', 1],
    ['fractal', 3],
  ]) {
    const p = nativeField.sourceFormulas.find((p) => p.id === id);
    for (const overrides of [
      { x: 1e308, y: -1e308, radius: 1 },
      { radius: 1e-100 },
      { strength: 1e6 },
      { strength: 1e-308 },
    ]) {
      const s = { ...nativeField.createSources()[0], shape: id, evaluate: p.evaluate, ...overrides };
      const grid = nativeField.sampleLivingField([s], 17, 'sum', 1e308);
      for (let y = 0; y < 17; y++) {
        for (let x = 0; x < 17; x++) {
          equivalent(
            grid[y][x],
            s.strength * legacyNoise((x / 16 - s.x) / s.radius, (y / 16 - s.y) / s.radius, 1e308, octaves),
          );
        }
      }
    }
    const excessive = { ...nativeField.createSources()[0], shape: id, evaluate: p.evaluate, strength: 1e308 };
    assert.throws(() => nativeField.sampleLivingField([excessive], 64, 'sum'), /source-1.*Contribution/);
    excessive.strength = 1;
    assert.equal(nativeField.sampleLivingField([excessive], 64, 'sum').length, 64);
    const centered = { ...excessive, x: 0.5, y: 0.5, strength: 1e6 };
    assert.equal(nativeField.sampleLivingField([centered, centered], 17, 'mean')[8][8], 5e5);
    assert.throws(
      () => nativeField.sampleLivingField([centered, centered], 17, 'sum'),
      /Combined sample.*Magnitude exceeds/,
    );
  }
});

test('noise grid: lattice hashing scales with cells rather than grid point count', () => {
  let hashes = 0;
  const math = Object.create(Math);
  math.imul = (a, b) => {
    hashes++;
    return Math.imul(a, b);
  };
  const model = runInNewContext(
    stripTypeScriptTypes(readLegacySource(new URL('../field.ts', import.meta.url), 'utf8')) +
      '\n({sourceFormulas,createSources,sampleLivingField})',
    { Math: math },
  );
  const p = model.sourceFormulas.find((p) => p.id === 'fractal'),
    s = { ...model.createSources()[0], x: 0.5, y: 0.5, radius: 0.18, evaluate: p.evaluate, shape: 'fractal' };
  model.sampleLivingField([s], 64, 'sum', 2.3);
  const small = hashes;
  hashes = 0;
  model.sampleLivingField([s], 512, 'sum', 2.3);
  assert.equal(hashes, small);
  assert.ok(hashes < 50000, `${hashes} hashes`);
});

test('noise grid: threshold-critical lattice halves and signed cancellation stay exact', () => {
  for (const id of ['noise', 'fractal']) {
    const p = nativeField.sourceFormulas.find((p) => p.id === id),
      s = {
        ...nativeField.createSources()[0],
        shape: id,
        evaluate: p.evaluate,
        x: 0.5,
        y: 0.5,
        radius: 0.25,
      };
    const field = nativeField.sampleLivingField([s], 17, 'sum', 0);
    for (const row of [0, 4, 8, 12, 16]) {
      for (const column of [0, 4, 8, 12, 16]) {
        assert.equal(field[row][column], 0.5);
      }
    }
    const opposite = { ...s, strength: -1 };
    const cancelled = nativeField.sampleLivingField([s, opposite], 64, 'sum', 2.3);
    assert.ok(cancelled.every((row) => row.every((value) => value === 0)));
  }
});

test('phase: reverse and vertical waves expose their canonical directions, copied scalar, and native bounds', () => {
  for (const [id, expected] of [
    ['reverseWave', -6 * 0.23 - 1.3],
    ['verticalWave', 6 * -0.37 - 1.3],
  ]) {
    const preset = sourceFormulas.find((p) => p.id === id),
      s = source({ shape: id, evaluate: preset.evaluate });
    assert.equal(preset.supportsPhase, true);
    assert.deepEqual(plain(preset.outputBounds), { min: 0, max: 1 });
    const phase = sourcePhaseAt(s, 0.23, -0.37, 1.3);
    near(phase, expected);
    near(preset.evaluate(0.23, -0.37, 1.3), 0.5 + 0.5 * Math.sin(phase));
    near(compileJavaScript(preset.expression)(0.23, -0.37, 1.3), preset.evaluate(0.23, -0.37, 1.3));
    if (id === 'reverseWave') {
      near(sourcePhaseAt(s, 0.33, -0.37, 1.3) - phase, -0.6);
      near(sourcePhaseAt(s, 0.23, 0.9, 1.3), phase);
    } else {
      near(sourcePhaseAt(s, 0.23, -0.27, 1.3) - phase, 0.6);
      near(sourcePhaseAt(s, 1.9, -0.37, 1.3), phase);
    }
    for (const t of [0, 1, 10]) {
      for (const [x, y] of [
        [0, 0],
        [-3, 2],
        [1e308, 1e308],
      ]) {
        const value = preset.evaluate(x, y, t);
        assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
      }
    }
  }
});

const wanderRegion = (overrides = {}) => ({ cx: 0.5, cy: 0.5, inner: 0, outer: 0.4, rate: 1, ...overrides });

test('wander: validates complete bounded annuli and rejects invalid batches atomically', () => {
  validateWanderRegion(wanderRegion());
  validateWanderRegion(wanderRegion({ inner: 0.18, rate: 0 }));
  for (const bad of [
    null,
    { cx: NaN },
    { cy: Infinity },
    { inner: -1 },
    { outer: 0 },
    { inner: 0.4 },
    { outer: 2 },
    { cx: 0 },
    { rate: -1 },
    { rate: Infinity },
  ]) {
    const region = bad === null ? null : wanderRegion(bad);
    assert.throws(() => validateWanderRegion(region), /wander/i);
    const a = source({ id: 'core', wander: Object.freeze(wanderRegion({ outer: 0.025, rate: 0.4 })) }),
      b = source({ id: 'bad', wander: region });
    const before = [{ ...a }, { ...b }];
    assert.throws(() => advanceSourceActors([a, b], 0.1, 'wander'), /bad.*wander/i);
    assert.deepEqual([a, b], before);
    assert.equal(a.wander, before[0].wander);
  }
  assert.throws(() => validateWanderRegion({}), /wander/i);
});

test('wander: heterogeneous cores and electrons stay in their regions with continuing non-orbital motion', () => {
  const core = Object.freeze(wanderRegion({ outer: 0.025, rate: 0.4 })),
    shell = Object.freeze(wanderRegion({ inner: 0.18, outer: 0.4, rate: 1 }));
  const sources = [
    source({ id: 'proton-1', vx: 0, vy: 0, wander: core }),
    source({ id: 'proton-2', vx: 0, vy: 0, wander: core }),
    source({ id: 'electron-1', x: 0.75, y: 0.5, vx: 0, vy: 0, wander: shell }),
  ];
  const radii = [[], [], []],
    paths = [0, 0, 0];
  for (let i = 0; i < 2400; i++) {
    const before = sources.map((s) => ({ ...s }));
    advanceSourceActors(sources, 1 / 60, 'wander', undefined, i / 60);
    sources.forEach((s, j) => {
      const r = Math.hypot(s.x - s.wander.cx, s.y - s.wander.cy);
      radii[j].push(r);
      assert.ok(r >= s.wander.inner - 1e-12 && r <= s.wander.outer + 1e-12);
      assert.ok(s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1);
      assert.ok(Math.hypot(s.vx, s.vy) <= 0.3 + 1e-12);
      if (i >= 1800) {
        paths[j] += separation(s, before[j]);
      }
    });
  }
  assert.ok(paths[0] > 0.005 && paths[1] > 0.005 && paths[2] > 0.05);
  assert.ok(
    Math.max(...radii[2]) - Math.min(...radii[2]) > 0.025,
    'electron radius changes instead of a fixed orbit',
  );
  assert.ok(separation(sources[0], sources[1]) > 0.001, 'distinct IDs produce heterogeneous core motion');
  assert.equal(sources[0].wander, core);
  assert.equal(sources[2].wander, shell);
  assert.deepEqual(core, wanderRegion({ outer: 0.025, rate: 0.4 }));
});

test('wander: deterministic time and ID steering, rate control, fallback region and stationary rate zero', () => {
  const make = (rate = 1) =>
    source({ id: 'wanderer', x: 0.63, y: 0.5, vx: 0, vy: 0, wander: wanderRegion({ rate }) });
  const a = make(),
    b = make();
  moveFor([a], 3, 'wander', 2);
  moveFor([b], 3, 'wander', 2);
  assert.deepEqual(plain(a), plain(b));
  const later = make();
  moveFor([later], 3, 'wander', 12);
  assert.ok(separation(a, later) > 0.005);
  const slow = make(0.2),
    fast = make(1);
  moveFor([slow], 0.5, 'wander');
  moveFor([fast], 0.5, 'wander');
  assert.ok(separation(fast, make()) > separation(slow, make()) * 2);
  const stopped = make(0),
    snapshot = { ...stopped };
  advanceSourceActors([stopped], 2, 'wander');
  assert.deepEqual(stopped, snapshot);
  const fallback = source({ x: 1, y: 1, vx: 1e300, vy: -1e300 });
  advanceSourceActors([fallback], 0.1, 'wander');
  assert.ok(Math.hypot(fallback.x - 0.5, fallback.y - 0.5) <= 0.4 + 1e-12);
  assert.equal(fallback.wander, undefined);
  const batch = make(),
    split = make();
  advanceSourceActors([batch], 1, 'wander', undefined, 5);
  for (let i = 0; i < 30; i++) {
    advanceSourceActors([split], 1 / 30, 'wander', undefined, 5 + i / 30);
  }
  near(batch.x, split.x);
  near(batch.y, split.y);
});

test('wander: metadata never leaks through tentative copies; zero time and unrelated modes ignore it', () => {
  const region = Object.freeze(wanderRegion({ inner: 0.18, outer: 0.4 })),
    original = source({ x: 0.75, y: 0.5, wander: region }),
    candidate = { ...original },
    before = { ...original };
  advanceSourceActors([candidate], 0.2, 'wander', undefined, 3);
  assert.deepEqual(original, before);
  assert.equal(original.wander, region);
  assert.equal(candidate.wander, region);
  assert.ok(separation(candidate, original) > 0);
  const invalid = source({ wander: wanderRegion({ outer: NaN }) }),
    invalidBefore = { ...invalid };
  advanceSourceActors([invalid], 0, 'wander');
  assert.deepEqual(invalid, invalidBefore);
  for (const mode of [
    'drift',
    'attract',
    'repel',
    'collapse',
    'orbit',
    'cursor',
    'still',
    'vortex',
    'flow',
  ]) {
    const a = source({ wander: wanderRegion({ outer: NaN }) }),
      b = source();
    advanceSourceActors([a], 0.1, mode, undefined, 2);
    advanceSourceActors([b], 0.1, mode, undefined, 2);
    for (const key of ['x', 'y', 'vx', 'vy']) {
      assert.equal(a[key], b[key], mode);
    }
  }
});

test('subtract: first minus the summed remainder, ordered and immutable with existing finite checks', () => {
  for (const [values, expected] of [
    [[], 0],
    [[7], 7],
    [[10, 3, 2], 5],
    [[3, 10, 2], -9],
    [[-3, 4, -2], -5],
    [[2, -3, -4], 9],
    [[1e16, 1e16, 1], 0],
    [[Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_VALUE], Number.MAX_VALUE],
  ]) {
    const frozen = Object.freeze(values.slice());
    assert.equal(combineValues(frozen, 'subtract'), expected);
    assert.deepEqual(values, Array.from(frozen));
  }
  for (const values of [[NaN], [1, Infinity], [1, NaN]]) {
    assert.throws(() => combineValues(values, 'subtract'), /Combined inputs must be finite/);
  }
  assert.throws(
    () => combineValues([0, Number.MAX_VALUE, Number.MAX_VALUE], 'subtract'),
    /Combined result is not finite/,
  );
  assert.throws(
    () => combineValues([Number.MAX_VALUE, -Number.MAX_VALUE], 'subtract'),
    /Combined result is not finite/,
  );
});

test('subtract: sampling keeps source strengths and calls, native kernels and contextual magnitude errors', () => {
  const sources = [
    source({ id: 'first', strength: 2, evaluate: (x, y, t) => x + y + t }),
    source({ id: 'second', strength: -3, evaluate: () => 0.5 }),
    source({ id: 'third', strength: 0.4, evaluate: () => 0.25 }),
  ];
  const before = sources.map((s) => ({ ...s })),
    grid = sampleLivingField(sources, 17, 'subtract', 2);
  for (let y = 0; y < 17; y++) {
    for (let x = 0; x < 17; x++) {
      near(grid[y][x], 2 * ((x / 16 - 0.5) / 0.5 + (y / 16 - 0.5) / 0.5 + 2) + 1.5 - 0.1);
    }
  }
  assert.deepEqual(sources, before);
  const million = source({ evaluate: () => 1e6 });
  assert.equal(sampleLivingField([million, million, million], 2, 'subtract')[0][0], -1e6);
  assert.throws(
    () => sampleLivingField([million, million, million, source({ evaluate: () => 1 })], 2, 'subtract'),
    /Combined sample \[0, 0\].*Magnitude exceeds/,
  );
  let calls = 0;
  const bad = source({
    id: 'bad-rest',
    strength: 0,
    evaluate: () => {
      calls++;
      throw new Error('rest failure');
    },
  });
  assert.throws(
    () => sampleLivingField([source({ evaluate: () => 1 }), bad], 2, 'subtract'),
    /bad-rest.*rest failure/,
  );
  assert.equal(calls, 1);
  const native = createSources(),
    actual = sampleLivingField(native, 64, 'subtract'),
    expected = referenceSample(native, 64, 'subtract');
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      near(actual[y][x], expected[y][x]);
    }
  }
});

test('wander controls: speed, turning and radius affect derived motion without mutating per-source metadata', () => {
  const config = (overrides) => ({ ...defaultMotionSettings, ...overrides });
  const make = () =>
    source({ id: 'controlled', x: 0.62, y: 0.5, vx: 0, vy: 0, wander: Object.freeze(wanderRegion()) });
  const stopped = make(),
    before = { ...stopped };
  advanceSourceActors([stopped], 1, 'wander', undefined, 2, config({ wanderSpeed: 0 }));
  assert.deepEqual(stopped, before);
  const slow = make(),
    fast = make();
  moveFor([slow], 0.5, 'wander', 0, config({ wanderSpeed: 0.3 }));
  moveFor([fast], 0.5, 'wander', 0, config({ wanderSpeed: 2 }));
  assert.ok(separation(fast, make()) > separation(slow, make()) * 2);
  const gentle = make(),
    turning = make();
  moveFor([gentle], 3, 'wander', 2, config({ wanderTurning: 0.25 }));
  moveFor([turning], 3, 'wander', 2, config({ wanderTurning: 4 }));
  assert.ok(separation(gentle, turning) > 0.005);
  const metadata = Object.freeze(wanderRegion({ cx: 0.2, cy: 0.5, inner: 0.06, outer: 0.18, rate: 1 }));
  for (const multiplier of [0.25, 1, 1.5]) {
    const s = source({ x: 0.35, y: 0.5, wander: metadata });
    const outer = Math.min(0.18 * multiplier, 0.2),
      inner = 0.06 * (outer / 0.18);
    for (let i = 0; i < 600; i++) {
      advanceSourceActors([s], 1 / 60, 'wander', undefined, i / 60, config({ wanderRadius: multiplier }));
      const r = Math.hypot(s.x - 0.2, s.y - 0.5);
      assert.ok(r >= inner - 1e-12 && r <= outer + 1e-12);
      assert.ok(s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1);
    }
    assert.equal(s.wander, metadata);
    assert.deepEqual(metadata, wanderRegion({ cx: 0.2, cy: 0.5, inner: 0.06, outer: 0.18, rate: 1 }));
  }
});

test('flow controls: strength scales velocity, zero inertia is instant, and positive inertia smooths both modes', () => {
  const config = (overrides) => ({ ...defaultMotionSettings, flowScale: 1, ...overrides });
  const make = () => source({ x: 0.37, y: 0.41, vx: 0, vy: 0 });
  for (const mode of ['flow', 'turbulent']) {
    const weak = make(),
      strong = make();
    advanceSourceActors([weak], 1 / 60, mode, undefined, 2.3, config({ flowStrength: 0.25, flowInertia: 0 }));
    advanceSourceActors([strong], 1 / 60, mode, undefined, 2.3, config({ flowStrength: 1, flowInertia: 0 }));
    near(strong.vx, weak.vx * 4);
    near(strong.vy, weak.vy * 4);
    const stopped = source({ x: 0.37, y: 0.41, vx: 0.1, vy: -0.1 });
    advanceSourceActors([stopped], 1 / 60, mode, undefined, 2.3, config({ flowStrength: 0, flowInertia: 0 }));
    assert.equal(stopped.vx, 0);
    assert.equal(stopped.vy, 0);
    near(stopped.x, 0.37);
    near(stopped.y, 0.41);
    const smooth = source({ x: 0.37, y: 0.41, vx: 0.1, vy: -0.1 });
    advanceSourceActors([smooth], 1 / 60, mode, undefined, 2.3, config({ flowStrength: 0, flowInertia: 3 }));
    assert.ok(smooth.vx > 0 && smooth.vx < 0.1 && smooth.vy < 0 && smooth.vy > -0.1);
  }
});

test('turbulent: instantaneous velocity is the oriented curl of the native noise potential', () => {
  const p = sourceFormulas.find((p) => p.id === 'noise'),
    config = { ...defaultMotionSettings, flowScale: 1.3, flowChange: 0.7, flowStrength: 0.8, flowInertia: 0 };
  const x = 0.37,
    y = 0.41,
    t = 2.3,
    h = 0.001 / config.flowScale,
    potential = (x, y) => p.evaluate(x * config.flowScale, y * config.flowScale, t * config.flowChange);
  const vx = (0.12 * config.flowStrength * (potential(x, y + h) - potential(x, y - h))) / (2 * h),
    vy = (-0.12 * config.flowStrength * (potential(x + h, y) - potential(x - h, y))) / (2 * h);
  assert.ok(Math.hypot(vx, vy) < 0.3);
  const s = source({ x, y, vx: 0, vy: 0 });
  advanceSourceActors([s], 1 / 60, 'turbulent', undefined, t, config);
  near(s.vx, vx, 1e-9);
  near(s.vy, vy, 1e-9);
  const velocity = (x, y) => {
    const s = source({ x, y, vx: 0, vy: 0 });
    advanceSourceActors([s], 1e-4, 'turbulent', undefined, t, { ...config, flowScale: 2 });
    return s;
  };
  const spins = [];
  for (let y = 0.15; y < 0.9; y += 0.15) {
    for (let x = 0.15; x < 0.9; x += 0.15) {
      const d = 0.001;
      spins.push(
        (velocity(x + d, y).vy - velocity(x - d, y).vy - velocity(x, y + d).vx + velocity(x, y - d).vx) /
          (2 * d),
      );
    }
  }
  assert.ok(
    Math.min(...spins) < -0.01 && Math.max(...spins) > 0.01,
    'the field contains circulation of both orientations',
  );
});

test('turbulent: deterministic evolving trajectories remain bounded and independent of other particles', () => {
  const a = createSources(),
    b = createSources(),
    solo = { ...a[0] },
    initial = a.map((s) => ({ ...s }));
  let path = 0,
    minRadius = Infinity,
    maxRadius = 0;
  for (let i = 0; i < 1200; i++) {
    const before = { ...a[0] };
    advanceSourceActors(a, 1 / 60, 'turbulent', undefined, i / 60);
    advanceSourceActors(b, 1 / 60, 'turbulent', undefined, i / 60);
    advanceSourceActors([solo], 1 / 60, 'turbulent', undefined, i / 60);
    path += separation(a[0], before);
    const radius = Math.hypot(a[0].x - 0.5, a[0].y - 0.5);
    minRadius = Math.min(minRadius, radius);
    maxRadius = Math.max(maxRadius, radius);
    for (const s of a) {
      assert.ok(
        s.x >= 0.02 && s.x <= 0.98 && s.y >= 0.02 && s.y <= 0.98 && Math.hypot(s.vx, s.vy) <= 0.3 + 1e-12,
      );
    }
  }
  assert.deepEqual(plain(a), plain(b));
  assert.deepEqual(plain(a[0]), plain(solo));
  assert.ok(path > 0.3);
  assert.ok(maxRadius - minRadius > 0.03);
  assert.ok(a.some((s, i) => separation(s, initial[i]) > 0.05));
  const early = source({ vx: 0, vy: 0 }),
    late = { ...early };
  advanceSourceActors([early], 0.2, 'turbulent', undefined, 0);
  advanceSourceActors([late], 0.2, 'turbulent', undefined, 10);
  assert.ok(Math.hypot(early.vx - late.vx, early.vy - late.vy) > 0.001);
});

test('new motion settings: extremes stay finite, derived annuli have width, and other modes ignore new knobs', () => {
  const extremes = Object.freeze({
    ...defaultMotionSettings,
    wanderSpeed: 3,
    wanderTurning: 4,
    wanderRadius: 1.5,
    flowStrength: 3,
    flowInertia: 0,
    flowScale: 8,
    flowChange: 3,
  });
  for (const mode of ['wander', 'flow', 'turbulent']) {
    const sources = createSources();
    for (let i = 0; i < 600; i++) {
      advanceSourceActors(sources, 1 / 60, mode, undefined, i / 60, extremes);
    }
    for (const s of sources) {
      assert.ok(
        [s.x, s.y, s.vx, s.vy].every(Number.isFinite) &&
          s.x >= 0 &&
          s.x <= 1 &&
          s.y >= 0 &&
          s.y <= 1 &&
          Math.hypot(s.vx, s.vy) <= 0.3 + 1e-12,
      );
    }
    advanceSourceActors(sources, 0.1, mode, undefined, Number.MAX_VALUE, extremes);
    assert.ok(sources.every((s) => [s.x, s.y, s.vx, s.vy].every(Number.isFinite)));
  }
  const original = Object.freeze(wanderRegion({ inner: Number.MIN_VALUE, outer: Number.MIN_VALUE * 2 })),
    tiny = source({ wander: original });
  advanceSourceActors([tiny], 0.1, 'wander', undefined, 2, { ...defaultMotionSettings, wanderRadius: 0.25 });
  assert.ok([tiny.x, tiny.y, tiny.vx, tiny.vy].every(Number.isFinite));
  assert.equal(tiny.wander, original);
  const newOnly = {
    ...defaultMotionSettings,
    wanderSpeed: 3,
    wanderTurning: 4,
    wanderRadius: 1.5,
    flowStrength: 3,
    flowInertia: 0,
  };
  for (const mode of ['drift', 'attract', 'repel', 'collapse', 'orbit', 'cursor', 'still', 'vortex']) {
    const a = createSources(),
      b = createSources();
    advanceSourceActors(a, 0.1, mode, undefined, 2);
    advanceSourceActors(b, 0.1, mode, undefined, 2, newOnly);
    assert.deepEqual(a, b);
  }
});

test('offset: canonical scaling applies inside strength, validates inputs, and keeps zero strength off', () => {
  assert.equal(scaleSourceValue({ strength: 2 }, 0.75), 1.5);
  assert.equal(scaleSourceValue({ strength: 2, offset: -0.5 }, 0.75), 0.5);
  assert.equal(scaleSourceValue({ strength: -2, offset: -0.5 }, 0.75), -0.5);
  assert.equal(scaleSourceValue({ strength: 0, offset: 1e308 }, 1e308), 0);
  assert.equal(scaleSourceValue(Object.freeze({ strength: 1, offset: -0.5 }), 0.5), 0);
  for (const offset of [NaN, Infinity, -Infinity, null, '0']) {
    assert.throws(() => scaleSourceValue({ strength: 1, offset }, 0.5), /offset/);
  }
  for (const value of [NaN, Infinity, undefined, '1']) {
    assert.throws(() => scaleSourceValue({ strength: 0, offset: 0 }, value), /Contribution/);
  }
  assert.throws(() => scaleSourceValue({ strength: NaN }, 1), /strength/);
  assert.throws(() => scaleSourceValue({ strength: 1, offset: 1e6 }, 1), /Contribution/);
});

test('offset: native caches and all reducers match scalar shifted contributions without extra evaluations', () => {
  for (const id of ['blob', 'noise', 'fractal']) {
    const p = sourceFormulas.find((p) => p.id === id),
      sources = [
        source({ shape: id, evaluate: p.evaluate, offset: -0.5, strength: 1.3, radius: 0.22 }),
        source({ shape: id, evaluate: p.evaluate, offset: 0.25, strength: -0.7, x: 0.3, radius: 0.31 }),
      ];
    for (const method of ['sum', 'mean', 'min', 'max', 'product', 'rss', 'subtract']) {
      const actual = sampleLivingField(sources, 64, method, 2.3),
        expected = referenceSample(sources, 64, method, 2.3);
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          near(actual[y][x], expected[y][x], 2e-14);
        }
      }
    }
  }
  let calls = 0;
  const s = source({
    strength: 0,
    offset: 100,
    evaluate() {
      calls++;
      return 0.5;
    },
  });
  assert.ok(sampleLivingField([s], 17, 'sum').every((row) => row.every((v) => v === 0)));
  assert.equal(calls, 17 * 17);
  s.evaluate = () => {
    throw new Error('offset evaluator error');
  };
  assert.throws(() => sampleLivingField([s], 17, 'sum'), /test-source.*offset evaluator error/);
});

test('offset: contextual validation, snapshot semantics, signed limits and phase DC independence', () => {
  for (const offset of [NaN, Infinity, null]) {
    assert.throws(() => sampleLivingField([source({ offset })], 2, 'sum'), /test-source.*offset/);
  }
  const s = source({
    strength: 1,
    offset: 0,
    evaluate() {
      this.strength = 2;
      this.offset = 0.5;
      return 1;
    },
  });
  assert.deepEqual(plain(sampleLivingField([s], 2, 'sum')), [
    [1, 3],
    [3, 3],
  ]);
  const tooLarge = source({ strength: 2, offset: 1e6, evaluate: () => 1 });
  assert.throws(() => sampleLivingField([tooLarge], 2, 'sum'), /test-source.*sample \[0, 0\].*Contribution/);
  const boundary = source({ offset: -1e6, evaluate: () => 0 });
  assert.equal(sampleLivingField([boundary], 2, 'sum')[0][0], -1e6);
  for (const id of ['wave', 'reverseWave', 'verticalWave', 'radialWave']) {
    const p = sourceFormulas.find((p) => p.id === id),
      a = source({ shape: id, evaluate: p.evaluate }),
      b = { ...a, offset: -0.5 };
    assert.equal(sourcePhaseAt(a, 0.2, 0.3, 1), sourcePhaseAt(b, 0.2, 0.3, 1));
  }
});

test('offset: Gaussian rounding at the contribution limit uses the scalar safety decision', () => {
  const s = { ...createSources()[0], x: -1 / 37, y: -4 / 41, radius: 1, offset: 0.8 };
  const raw = s.evaluate(-s.x, -s.y, 0);
  s.strength = 1e6 / (raw + s.offset);
  assert.ok(s.strength * (Math.exp(-s.x * s.x) * Math.exp(-s.y * s.y) + s.offset) > 1e6);
  assert.equal(sampleLivingField([s], 2, 'sum')[0][0], 1e6);
});

test('catalog families derive from native identity metadata without changing functions or bounds', () => {
  for (const p of sourceFormulas) {
    const expected = ['noise', 'fractal'].includes(p.id) ? 'noise' : p.supportsPhase ? 'waves' : 'shapes';
    assert.equal(p.family, expected);
    assert.deepEqual(plain(p.outputBounds), p.id === 'vortex' ? { min: -0.3, max: 1 } : { min: 0, max: 1 });
    assert.equal(typeof p.evaluate, 'function');
  }
  assert.deepEqual(plain(sourceFormulas.filter((p) => p.family === 'waves').map((p) => p.id)), [
    'wave',
    'radialWave',
    'reverseWave',
    'verticalWave',
  ]);
  assert.deepEqual(plain(sourceFormulas.filter((p) => p.family === 'noise').map((p) => p.id)), [
    'noise',
    'fractal',
  ]);
});

test('enabled: disabled sources skip evaluators, geometry validation and native preparation', () => {
  let calls = 0;
  const disabled = source({
    enabled: false,
    x: NaN,
    radius: 0,
    offset: Infinity,
    evaluate() {
      calls++;
      throw new Error('disabled evaluator');
    },
  });
  const unread = { enabled: false };
  for (const key of ['x', 'y', 'radius', 'strength', 'evaluate']) {
    Object.defineProperty(unread, key, {
      get() {
        throw new Error(`disabled ${key} read`);
      },
    });
  }
  for (const method of ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract']) {
    assert.deepEqual(plain(sampleLivingField([disabled, unread], 3, method)), [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]);
    const active = source({ evaluate: () => 2 }),
      expected = method === 'subtract' ? -2 : 2;
    assert.equal(sampleLivingField([disabled, active], 2, method)[0][0], expected);
  }
  assert.equal(calls, 0);
  for (const shape of ['blob', 'noise', 'fractal']) {
    const native = sourceFormulas.find((p) => p.id === shape);
    assert.equal(
      sampleLivingField(
        [source({ shape, evaluate: native.evaluate, enabled: false, x: NaN })],
        64,
        'sum',
      )[0][0],
      0,
    );
  }
  disabled.enabled = true;
  assert.throws(() => sampleLivingField([disabled], 2, 'sum'), /test-source.*finite/);
});

test('enabled: reducers use only active values and subtract retains the original base identity', () => {
  const sources = [
    source({ evaluate: () => 8 }),
    source({ enabled: false, evaluate: () => 100 }),
    source({ evaluate: () => 2 }),
    source({ evaluate: () => 3 }),
  ];
  const expected = {
    sum: 13,
    mean: 13 / 3,
    min: 2,
    max: 8,
    product: 48,
    rss: Math.hypot(8, 2, 3),
    subtract: 3,
  };
  for (const [method, value] of Object.entries(expected)) {
    near(sampleLivingField(sources, 2, method)[0][0], value);
  }
  sources[0].enabled = false;
  assert.equal(sampleLivingField(sources, 2, 'subtract')[0][0], -5);
  assert.equal(sampleLivingField(sources, 2, 'mean')[0][0], 2.5);
  sources[2].enabled = false;
  assert.equal(sampleLivingField(sources, 2, 'subtract')[0][0], -3);
  sources[0].enabled = true;
  assert.equal(sampleLivingField(sources, 2, 'subtract')[0][0], 5);
  sources[3].enabled = false;
  assert.equal(sampleLivingField(sources, 2, 'subtract')[0][0], 8);
});

test('enabled: every motion freezes disabled state and excludes disabled pair forces', () => {
  const modes = [
    'drift',
    'attract',
    'repel',
    'orbit',
    'cursor',
    'still',
    'collapse',
    'vortex',
    'flow',
    'wander',
    'turbulent',
  ];
  for (const mode of modes) {
    const disabled = Object.freeze(
      source({
        enabled: false,
        x: NaN,
        vx: Infinity,
        radius: 0,
        orbit: Object.freeze({ phase: NaN }),
        wander: Object.freeze({ outer: NaN }),
      }),
    );
    const active = createSources(),
      reference = createSources();
    advanceSourceActors([active[0], disabled, ...active.slice(1)], 0.2, mode, undefined, 2);
    advanceSourceActors(reference, 0.2, mode, undefined, 2);
    assert.deepEqual(active, reference, mode);
    assert.ok(Number.isNaN(disabled.x));
    assert.equal(disabled.vx, Infinity);
    assert.ok(Number.isNaN(disabled.orbit.phase));
    assert.doesNotThrow(() => advanceSourceActors([disabled], 0.2, mode, undefined, 2));
  }
});

test('enabled: helper defaults true and scaling remains independent of activation', () => {
  assert.equal(isSourceEnabled({}), true);
  assert.equal(isSourceEnabled({ enabled: true }), true);
  assert.equal(isSourceEnabled({ enabled: false }), false);
  assert.equal(scaleSourceValue({ enabled: false, strength: 2, offset: -0.5 }, 1), 1);
  const base = source({
      enabled: false,
      evaluate() {
        throw new Error('base disabled');
      },
    }),
    native = { ...createSources()[0], x: 0, y: 0, radius: 1, strength: 1e6 };
  assert.equal(sampleLivingField([base, native], 2, 'subtract')[0][0], -1e6);
});

test('leaf kernel: reusable native grids and direct scalar points retain rotation and contextual safety', () => {
  for (const id of ['blob', 'noise', 'fractal']) {
    const native = sourceFormulas.find((p) => p.id === id),
      s = source({ shape: id, evaluate: native.evaluate, offset: -0.3, strength: -1.2 }),
      kernel = prepareLeafKernel(s, 17, 1.7);
    for (const [x, y] of [
      [0, 0],
      [7, 12],
      [16, 16],
    ]) {
      near(kernel.sample(x, y), kernel.scalar(x, y), 2e-14);
    }
    s.rotation = 0.7;
    for (const [x, y] of [
      [0, 0],
      [7, 12],
      [16, 16],
    ]) {
      near(kernel.sample(x, y), kernel.scalar(x, y), 2e-14);
    }
  }
  const s = source({
    evaluate() {
      throw new Error('kernel error');
    },
  });
  assert.throws(() => prepareLeafKernel(s, 2).sample(0, 0), /test-source.*sample \[0, 0\].*kernel error/);
});

test('leaf geometry: inverse rotation is canonical and zero rotation retains exact legacy coordinates', () => {
  const s = source({ x: 0.2, y: 0.3, radius: 0.4 });
  assert.deepEqual(plain(leafLocalCoordinates(s, 0.7, 0.1)), { x: (0.7 - 0.2) / 0.4, y: (0.1 - 0.3) / 0.4 });
  s.rotation = Math.PI / 2;
  const local = leafLocalCoordinates(s, 0.6, 0.3);
  near(local.x, 0);
  near(local.y, -1);
  for (const rotation of [NaN, Infinity, null]) {
    assert.throws(() => sampleLivingField([source({ rotation })], 2, 'sum'), /rotation/);
  }
});

test('motion targets: neighbor snapshots stay unadvanced and out-of-domain stationary neighbors remain observable', () => {
  const a = source({ x: 0.5, y: 0.5, vx: 0, vy: 0 }),
    b = source({ id: 'neighbor', x: 2, y: 0.5, vx: 9, vy: 0, orbit: { phase: NaN } }),
    before = [{ ...a }, { ...b }];
  const proposed = advanceSourceTargets([a, b], [0], 1 / 30, 'collapse');
  assert.ok(proposed[0].x > 0.5);
  assert.deepEqual(plain(proposed[1]), plain(b));
  assert.equal(proposed[1].evaluate, b.evaluate);
  assert.deepEqual([a, b], before);
  assert.throws(() => advanceSourceTargets([a], [1], 0.1, 'drift'), /index/);
});

test('motion actors: pure data advances without an evaluator and preserves caller metadata', () => {
  const metadata = Object.freeze({ kind: 'painted-owner', label: 'Saddle' });
  const actor = () => ({
    id: 'data-only',
    name: 'Data only',
    x: 0.5,
    y: 0.5,
    vx: 0.1,
    vy: -0.2,
    radius: 0.1,
    metadata,
  });
  for (const advance of [
    (actors) => advanceSourceActors(actors, 0.1, 'drift', undefined, 0, defaultMotionSettings),
    (actors) => advanceSourceActors(actors, 0.1, 'drift'),
  ]) {
    const data = actor();
    advance([data]);
    near(data.x, 0.51);
    near(data.y, 0.48);
    assert.equal(data.vx, 0.1);
    assert.equal(data.vy, -0.2);
    assert.equal(data.metadata, metadata);
    assert.equal('evaluate' in data, false);
  }
  const original = actor(),
    neighbor = { ...actor(), id: 'neighbor', x: 0.8 },
    before = [{ ...original }, { ...neighbor }];
  const proposals = advanceSourceTargets([original, neighbor], [0], 0.1, 'drift');
  near(proposals[0].x, 0.51);
  near(proposals[0].y, 0.48);
  assert.deepEqual(proposals[1], neighbor);
  assert.deepEqual([original, neighbor], before);
  for (let i = 0; i < proposals.length; i++) {
    assert.notEqual(proposals[i], [original, neighbor][i]);
    assert.equal(proposals[i].metadata, metadata);
    assert.equal('evaluate' in proposals[i], false);
  }
  const path = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0.3, phase: 0.4, speed: 0.7 };
  const orbiting = { ...actor(), orbit: path };
  advanceSourceActors([orbiting], 0.2, 'orbit');
  near(orbiting.orbit.phase, 0.54);
  const expected = orbitalPosition({ ...path, phase: 0.54 });
  near(orbiting.x, expected.x);
  near(orbiting.y, expected.y);
  assert.equal(orbiting.metadata, metadata);
  assert.equal(path.phase, 0.4);
  assert.equal('evaluate' in orbiting, false);
});
