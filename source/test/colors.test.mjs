import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { test } from 'vite-plus/test';

import { readLegacySource } from './legacy-source.mjs';

const code = ['field.ts', 'composition.ts', 'colors.ts']
  .map((name) => readLegacySource(new URL('../' + name, import.meta.url), 'utf8'))
  .join('\n');
import {
  mixSourceColors,
  sourceColorHex,
  sourceColorPalette,
  sourcePhaseField,
  mixCompositionColors,
  compositionPhaseField,
} from '../colors.ts';
import { sourceNode, groupNode, createComposition, sampleComposition } from '../composition.ts';
import { sampleLivingField, sourceFormulas } from '../field.ts';
const source = (overrides = {}) => ({
  id: 'color-source',
  name: 'Color source',
  x: 0.5,
  y: 0.5,
  vx: 0,
  vy: 0,
  radius: 0.5,
  strength: 1,
  shape: 'custom',
  code: '() => 1',
  evaluate: () => 1,
  color: '#ff0000',
  ...overrides,
});
const pixel = (sources, mode = 'weighted') => Array.from(mixSourceColors(sources, 2, 0, mode).slice(0, 4));

test('colors validate six-digit hex and fallback by stable source ID independently of order', () => {
  assert.equal(sourceColorHex(source({ color: '#Ab12EF' })), '#ab12ef');
  assert.ok(sourceColorPalette.length > 1);
  assert.ok(sourceColorPalette.every((color) => /^#[0-9a-f]{6}$/i.test(color)));
  const a = source({ id: 'source-1', color: undefined }),
    b = source({ id: 'source-2', color: undefined });
  const before = [a, b].map(sourceColorHex);
  assert.deepEqual([b, a].map(sourceColorHex), before.toReversed());
  assert.ok(sourceColorPalette.includes(before[0]));
  assert.notEqual(before[0], before[1]);
  for (const color of ['', 'red', '#123', '#1234567', '#gg0000', '123456', null, 123456]) {
    assert.throws(() => sourceColorHex(source({ color })), /color-source.*color/i);
  }
});

test('empty and zero-contribution images are opaque dark background in both modes', () => {
  for (const mode of ['weighted', 'additive']) {
    for (const sources of [[], [source({ strength: 0 })]]) {
      const pixels = mixSourceColors(sources, 3, 0, mode);
      assert.ok(pixels instanceof Uint8ClampedArray);
      assert.equal(pixels.length, 36);
      assert.deepEqual(Array.from(pixels), Array.from({ length: 9 }, () => [16, 23, 37, 255]).flat());
    }
  }
});

test('weighted hue averages magnitudes while additive overlaps sum and clip channels', () => {
  const red = source(),
    blue = source({ id: 'blue', color: '#0000ff' });
  assert.deepEqual(pixel([red, blue]), [128, 0, 128, 255]);
  assert.deepEqual(pixel([red, blue], 'additive'), [255, 0, 255, 255]);
  assert.deepEqual(pixel([source({ strength: 3 }), blue]), [191, 0, 64, 255]);
  assert.deepEqual(
    pixel([source({ color: '#808080', strength: 3 }), blue], 'additive'),
    [255, 255, 255, 255],
  );
  assert.deepEqual(pixel([red, blue]), pixel([blue, red]));
  assert.deepEqual(pixel([red, blue], 'additive'), pixel([blue, red], 'additive'));
});

test('low tails fade to the background with documented brightness in both modes', () => {
  const low = source({ strength: 0.5 });
  assert.deepEqual(pixel([low]), [136, 12, 19, 255]);
  assert.deepEqual(pixel([low], 'additive'), [72, 12, 19, 255]);
  assert.deepEqual(pixel([source({ strength: 1e-8 })]), [16, 23, 37, 255]);
  assert.deepEqual(pixel([source({ strength: 2 })]), [255, 0, 0, 255]);
});

test('negative contributions retain their hue by magnitude without changing scalar cancellation', () => {
  const positive = source(),
    negative = source({ id: 'negative', color: '#0000ff', strength: -1 });
  assert.deepEqual(pixel([positive, negative]), [128, 0, 128, 255]);
  assert.deepEqual(pixel([positive, negative], 'additive'), [255, 0, 255, 255]);
  assert.equal(sampleLivingField([positive, negative], 2, 'sum')[0][0], 0);
});

test('pixels are row-major and custom local coordinates, time and softness are evaluated once per point', () => {
  let calls = 0;
  const s = source({
    x: 0,
    y: 0,
    radius: 1,
    softness: 0.25,
    evaluate(x, y, t, softness) {
      calls++;
      assert.equal(t, 0.25);
      assert.equal(softness, 0.25);
      return (x + 2 * y + t + softness) / 4;
    },
  });
  const pixels = mixSourceColors([s], 2, 0.25, 'weighted');
  assert.equal(calls, 4);
  assert.deepEqual(Array.from(pixels), [46, 20, 32, 255, 106, 14, 23, 255, 165, 9, 14, 255, 225, 3, 5, 255]);
  const stable = source();
  const before = { ...stable };
  mixSourceColors([stable], 2, 0, 'weighted');
  assert.deepEqual(stable, before);
});

test('each custom source is evaluated once per point even at equal contributions and the safety limit', () => {
  for (const mode of ['weighted', 'additive']) {
    const counts = [0, 0];
    const sources = counts.map((_, i) =>
      source({
        id: `source-${i}`,
        strength: 1e6,
        evaluate() {
          counts[i]++;
          return 1;
        },
      }),
    );
    assert.deepEqual(pixel(sources, mode), [255, 0, 0, 255]);
    assert.deepEqual(counts, [4, 4]);
  }
});

test('mix validates mode, grid, time, colors and per-source sample safety with source context', () => {
  assert.throws(() => mixSourceColors([], 2, 0, 'other'), /mode/i);
  for (const n of [0, 1, 2.5, NaN, Infinity]) {
    assert.throws(() => mixSourceColors([], n, 0, 'weighted'), /grid|size/i);
  }
  for (const t of [-1, NaN, Infinity]) {
    assert.throws(() => mixSourceColors([], 2, t, 'weighted'), /time/i);
  }
  for (const overrides of [
    { color: 'red' },
    { radius: 0 },
    { softness: 0 },
    { strength: Infinity },
    { evaluate: () => NaN },
    { evaluate: () => 1000001 },
    {
      evaluate() {
        throw new Error('formula failed');
      },
    },
  ]) {
    assert.throws(() => mixSourceColors([source(overrides)], 2, 0, 'weighted'), /color-source/);
  }
});

const nativeWave = (overrides = {}) => {
  const s = source({ x: 0, y: 0, radius: 1, shape: 'wave', ...overrides });
  return { ...s, evaluate: sourceFormulas.find((preset) => preset.id === s.shape).evaluate };
};
const nearAngle = (actual, expected) =>
  assert.ok(Math.abs(Math.atan2(Math.sin(actual - expected), Math.cos(actual - expected))) < 1e-6);

test('phase returns row-major plane/radial wave angles with unit coherence and local coordinates/time', () => {
  for (const shape of ['wave', 'radialWave']) {
    const s = nativeWave({ shape, x: 0.2, y: 0.3, radius: 0.5 });
    const phase = sourcePhaseField([s], 3, 0.75);
    assert.ok(phase.angles instanceof Float32Array);
    assert.ok(phase.weights instanceof Float32Array);
    assert.equal(phase.angles.length, 9);
    assert.equal(phase.weights.length, 9);
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const localX = (x / 2 - s.x) / s.radius,
          localY = (y / 2 - s.y) / s.radius;
        nearAngle(
          phase.angles[y * 3 + x],
          6 * (shape === 'wave' ? localX : Math.hypot(localX, localY)) - 0.75,
        );
        assert.equal(phase.weights[y * 3 + x], 1);
      }
    }
  }
});

test('phase excludes unsupported evaluators and zero strengths without invoking custom JavaScript', () => {
  let calls = 0;
  const unsupported = source({
    strength: 1e5,
    evaluate() {
      calls++;
      throw new Error('Must not evaluate');
    },
  });
  const fakeWave = source({ shape: 'wave', evaluate: unsupported.evaluate });
  for (const sources of [[], [unsupported, fakeWave], [nativeWave({ strength: 0 })]]) {
    const phase = sourcePhaseField(sources, 2);
    assert.deepEqual(Array.from(phase.angles), [0, 0, 0, 0]);
    assert.deepEqual(Array.from(phase.weights), [0, 0, 0, 0]);
  }
  const supported = sourcePhaseField([nativeWave({ strength: 0.25 }), unsupported], 2);
  assert.deepEqual(Array.from(supported.weights), [1, 1, 1, 1]);
  assert.equal(calls, 0);
});

test('phase signed phasors cancel opposite waves and opposite strengths, with zero-weight undefined nodes', () => {
  const a = nativeWave(),
    opposite = nativeWave({ id: 'opposite', x: -Math.PI / 6 });
  for (const sources of [
    [a, opposite],
    [a, { ...a, id: 'negative', strength: -1 }],
  ]) {
    const phase = sourcePhaseField(sources, 3, 0.4);
    assert.deepEqual(Array.from(phase.weights), Array(9).fill(0));
    assert.deepEqual(Array.from(phase.angles), Array(9).fill(0));
  }
  const negative = sourcePhaseField([{ ...a, strength: -1 }], 2);
  nearAngle(negative.angles[0], Math.PI);
  assert.equal(negative.weights[0], 1);
  const constructive = sourcePhaseField([a, { ...opposite, strength: -1 }], 3, 0.4);
  const reference = sourcePhaseField([a], 3, 0.4);
  for (let i = 0; i < 9; i++) {
    nearAngle(constructive.angles[i], reference.angles[i]);
    assert.equal(constructive.weights[i], 1);
  }
});

test('phase coherence measures relative supported strength and circular means cross the phase seam', () => {
  const phase = sourcePhaseField([nativeWave({ strength: 3 }), nativeWave({ x: -Math.PI / 6 })], 2);
  assert.deepEqual(Array.from(phase.weights), [0.5, 0.5, 0.5, 0.5]);
  nearAngle(phase.angles[0], 0);
  const wrapped = sourcePhaseField(
    [nativeWave({ x: -(Math.PI - 0.1) / 6 }), nativeWave({ x: (Math.PI - 0.1) / 6 })],
    2,
  );
  nearAngle(wrapped.angles[0], Math.PI);
  assert.ok(Math.abs(wrapped.weights[0] - Math.cos(0.1)) < 1e-6);
  const large = sourcePhaseField([nativeWave({ strength: 1e308 }), nativeWave({ strength: 1e308 })], 2);
  assert.deepEqual(Array.from(large.weights), [1, 1, 1, 1]);
});

test('phase validates grids/time and geometry without resampling scalar functions', () => {
  for (const n of [1, 2.5, NaN, Infinity]) {
    assert.throws(() => sourcePhaseField([], n), /grid|size/i);
  }
  for (const t of [-1, NaN, Infinity]) {
    assert.throws(() => sourcePhaseField([], 2, t), /time/i);
  }
  for (const overrides of [{ x: NaN }, { radius: 0 }, { radius: Number.MIN_VALUE }, { strength: Infinity }]) {
    assert.throws(() => sourcePhaseField([nativeWave(overrides)], 2), /color-source/);
  }
});

test('mix uses offset before strength for signed contributions, cancellation, and background brightness', () => {
  for (const mode of ['weighted', 'additive']) {
    const shifted = source({ evaluate: () => 0, offset: 0.5 });
    assert.deepEqual(pixel([shifted], mode), pixel([source({ strength: 0.5 })], mode));
    assert.deepEqual(pixel([source({ offset: -1 })], mode), [16, 23, 37, 255]);
    assert.deepEqual(pixel([source({ evaluate: () => 0, offset: -0.5 })], mode), pixel([shifted], mode));
    const red = source({ evaluate: () => 0, offset: 0.5 });
    const blue = source({ id: 'blue', color: '#0000ff', evaluate: () => 0, offset: -0.5 });
    assert.deepEqual(pixel([red, blue], mode), [128, 0, 128, 255]);
    assert.equal(sampleLivingField([red, blue], 2, 'sum')[0][0], 0);
    assert.deepEqual(pixel([source({ strength: -2, offset: 0.25 })], mode), [255, 0, 0, 255]);
  }
});

test('offset color mixing retains legacy zero/undefined behavior and evaluates each source once', () => {
  for (const mode of ['weighted', 'additive']) {
    const base = [source({ strength: 0.25 }), source({ id: 'blue', color: '#0000ff', strength: -0.6 })];
    for (const offset of [0, undefined]) {
      assert.deepEqual(
        pixel(
          base.map((s) => ({ ...s, offset })),
          mode,
        ),
        pixel(base, mode),
      );
    }
    let calls = 0;
    const s = source({
      offset: -0.5,
      evaluate() {
        calls++;
        return 0.75;
      },
    });
    const before = { ...s };
    mixSourceColors([s], 3, 0.7, mode);
    assert.equal(calls, 9);
    assert.deepEqual(s, before);
  }
});

test('offset mixes enforce canonical finite contribution guards with source context', () => {
  for (const mode of ['weighted', 'additive']) {
    for (const overrides of [
      { offset: NaN },
      { offset: Infinity },
      { offset: -Infinity },
      { offset: 1e6 },
      { strength: -1e6, offset: 1 },
    ]) {
      assert.throws(() => pixel([source(overrides)], mode), /color-source/);
    }
    assert.deepEqual(
      pixel([source({ evaluate: () => 0, offset: -1, strength: 1e6 })], mode),
      [255, 0, 0, 255],
    );
    assert.deepEqual(pixel([source({ strength: 0, offset: 100 })], mode), [16, 23, 37, 255]);
  }
});

test('native wave phase ignores finite DC offsets without evaluating scalar JavaScript', () => {
  const sources = [nativeWave({ strength: 3 }), nativeWave({ x: -0.2, strength: -1 })];
  const reference = sourcePhaseField(sources, 3, 0.7);
  for (const offset of [0, undefined, -0.5, 100, -1e6]) {
    const phase = sourcePhaseField(
      sources.map((s) => ({ ...s, offset })),
      3,
      0.7,
    );
    assert.deepEqual(phase.angles, reference.angles);
    assert.deepEqual(phase.weights, reference.weights);
  }
  for (const offset of [NaN, Infinity, -Infinity, null]) {
    assert.throws(() => sourcePhaseField([nativeWave({ offset })], 2), /color-source.*offset/i);
  }
});

test('disabled sources contribute no color, validation or evaluator calls in either mixing mode', () => {
  const disabled = source({
    enabled: false,
    color: 'invalid',
    strength: NaN,
    offset: NaN,
    radius: 0,
    evaluate() {
      throw new Error('Disabled evaluator must never run');
    },
  });
  for (const mode of ['weighted', 'additive']) {
    assert.deepEqual(pixel([disabled], mode), [16, 23, 37, 255]);
    const active = source({ strength: -0.5, offset: 0.25 });
    assert.deepEqual(pixel([disabled, active], mode), pixel([active], mode));
    for (const enabled of [true, undefined]) {
      assert.deepEqual(pixel([{ ...active, enabled }], mode), pixel([active], mode));
    }
  }
  assert.equal(disabled.enabled, false);
});

test('disabled phases skip malformed metadata while enabled waves retain complete validation', () => {
  const disabled = nativeWave({ enabled: false, radius: 0, offset: NaN, strength: Infinity });
  const empty = sourcePhaseField([disabled], 3, 0.5);
  assert.deepEqual(Array.from(empty.angles), Array(9).fill(0));
  assert.deepEqual(Array.from(empty.weights), Array(9).fill(0));
  const active = nativeWave({ strength: -2 });
  const reference = sourcePhaseField([active], 3, 0.5),
    phase = sourcePhaseField([disabled, active], 3, 0.5);
  assert.deepEqual(phase.angles, reference.angles);
  assert.deepEqual(phase.weights, reference.weights);
  assert.throws(() => sourcePhaseField([{ ...disabled, enabled: true }], 3, 0.5), /color-source/);
  assert.throws(
    () => mixSourceColors([source(), source({ enabled: true, color: 'invalid' })], 2),
    /color-source/,
  );
});

const allMixModes = ['weighted', 'additive', 'linear', 'oklab', 'screen', 'dominant'];

test('new mix modes match RGB, linear-light, Oklab, screen and dominant reference colors', () => {
  const red = source(),
    blue = source({ id: 'blue', color: '#0000ff' });
  const expected = {
    weighted: [128, 0, 128, 255],
    additive: [255, 0, 255, 255],
    linear: [188, 0, 188, 255],
    oklab: [140, 83, 162, 255],
    screen: [255, 0, 255, 255],
    dominant: [255, 0, 0, 255],
  };
  for (const mode of allMixModes) {
    assert.deepEqual(pixel([red, blue], mode), expected[mode], mode);
  }
  const gray = [source({ color: '#000000' }), source({ id: 'white', color: '#ffffff' })];
  assert.deepEqual(pixel(gray, 'linear'), [188, 188, 188, 255]);
  assert.deepEqual(pixel(gray, 'oklab'), [99, 99, 99, 255]);
});

test('new means round-trip source colors and retain existing dark-background presence', () => {
  for (const mode of ['linear', 'oklab']) {
    for (const color of ['#000000', '#ffffff', '#ff0000', '#0000ff', '#123456', '#80c040']) {
      assert.deepEqual(pixel([source({ color })], mode), pixel([source({ color })], 'weighted'));
      assert.deepEqual(
        pixel([source({ color, strength: 0.5 })], mode),
        pixel([source({ color, strength: 0.5 })], 'weighted'),
      );
    }
  }
  for (const mode of allMixModes) {
    for (const sources of [
      [],
      [source({ strength: 0 })],
      [
        source({
          enabled: false,
          color: 'invalid',
          evaluate() {
            throw new Error('must not evaluate');
          },
        }),
      ],
    ]) {
      assert.deepEqual(pixel(sources, mode), [16, 23, 37, 255]);
    }
  }
});

test('screen clamps each contribution and remains bounded with overlapping large signed weights', () => {
  const red = source({ strength: 0.5 }),
    blue = source({ id: 'blue', color: '#0000ff', strength: -0.5 });
  assert.deepEqual(pixel([red, blue], 'screen'), [128, 0, 128, 255]);
  assert.deepEqual(pixel([red], 'screen'), [72, 12, 19, 255]);
  assert.deepEqual(
    pixel(
      [
        { ...red, strength: 1e6 },
        { ...blue, strength: -1e6 },
      ],
      'screen',
    ),
    [255, 0, 255, 255],
  );
  const gray = source({ color: '#808080', strength: 0.75 });
  const expected = Math.round(255 * (1 - (1 - (0.75 * 128) / 255) ** 3));
  assert.deepEqual(pixel([gray, { ...gray, id: 'g2' }, { ...gray, id: 'g3' }], 'screen'), [
    expected,
    expected,
    expected,
    255,
  ]);
});

test('dominant uses the strongest magnitude for hue and opacity with first-source ties', () => {
  const red = source({ strength: -0.8 }),
    blue = source({ id: 'blue', color: '#0000ff', strength: 0.2 });
  assert.deepEqual(pixel([red, blue], 'dominant'), [207, 5, 7, 255]);
  assert.deepEqual(pixel([source(), { ...blue, strength: -1 }], 'dominant'), [255, 0, 0, 255]);
  assert.deepEqual(pixel([{ ...blue, strength: -1 }, source()], 'dominant'), [0, 0, 255, 255]);
  assert.deepEqual(pixel([source(), { ...blue, strength: -2 }], 'dominant'), [0, 0, 255, 255]);
});

test('all modes use signed canonical offset contributions once per point without changing scalar values', () => {
  for (const mode of allMixModes) {
    let calls = 0;
    const shifted = source({
      strength: -2,
      offset: -0.5,
      evaluate() {
        calls++;
        return 0.75;
      },
    });
    const off = source({
      enabled: false,
      color: 'invalid',
      evaluate() {
        throw new Error('must not run');
      },
    });
    const before = { ...shifted };
    assert.deepEqual(pixel([off, shifted], mode), pixel([source({ strength: 0.5 })], mode));
    assert.equal(calls, 4);
    assert.deepEqual(shifted, before);
    for (const offset of [0, undefined]) {
      assert.deepEqual(pixel([source({ offset })], mode), pixel([source()], mode));
    }
    assert.throws(() => pixel([source({ offset: Infinity })], mode), /color-source/);
  }
});

test('Oklab forward conversion runs once per source rather than once per pixel', () => {
  let roots = 0;
  const instrumentedMath = Object.create(Math);
  instrumentedMath.cbrt = (value) => {
    roots++;
    return Math.cbrt(value);
  };
  const model = runInNewContext(stripTypeScriptTypes(code) + '\n({mixSourceColors})', {
    Math: instrumentedMath,
    Uint8ClampedArray,
  });
  const sources = [source(), source({ color: '#0000ff' })];
  for (const n of [2, 9]) {
    roots = 0;
    model.mixSourceColors(sources, n, 0, 'oklab');
    assert.equal(roots, 6);
  }
});

test('composition diagnostic colors accept cancelling 600k leaves under gain two in all six modes', () => {
  const red = sourceNode(source({ id: 'red', strength: 600000 }));
  const blue = sourceNode(source({ id: 'blue', strength: -600000, color: '#0000ff' }));
  const root = groupNode('root', [red, blue], { strength: 2 });
  assert.ok(
    sampleComposition(root, 3)
      .flat()
      .every((value) => value === 0),
  );
  for (const mode of allMixModes) {
    const expected = pixel([source(), source({ color: '#0000ff', strength: -1 })], mode);
    assert.deepEqual(Array.from(mixCompositionColors(root, 3, 0, mode).slice(0, 4)), expected, mode);
  }
  const huge = groupNode('root', [groupNode('huge', [red, blue], { strength: 1e300 })], { strength: 1e300 });
  assert.ok(
    sampleComposition(huge, 2)
      .flat()
      .every((value) => value === 0),
  );
  for (const mode of allMixModes) {
    assert.ok(Array.from(mixCompositionColors(huge, 2, 0, mode)).every(Number.isFinite));
  }
});

test('composition diagnostics validate leaf caps even under zero gain and respect disabled preview ancestry', () => {
  const invalid = sourceNode(source({ strength: 1e6, offset: 1 }));
  const root = groupNode('root', [invalid], { strength: 0 });
  assert.throws(() => mixCompositionColors(root, 2), /color-source/);
  const off = groupNode(
    'off',
    [
      sourceNode(
        source({
          id: 'bad',
          radius: 0,
          color: 'invalid',
          evaluate() {
            throw new Error('must not run');
          },
        }),
      ),
    ],
    { enabled: false },
  );
  const disabled = groupNode('root', [off]);
  assert.deepEqual(
    Array.from(mixCompositionColors(disabled, 2, 0, 'oklab', 'bad')),
    Array.from({ length: 4 }, () => [16, 23, 37, 255]).flat(),
  );
  assert.deepEqual(Array.from(compositionPhaseField(disabled, 2, 0, 'bad').weights), [0, 0, 0, 0]);
});

test('composition phase uses rotated world geometry and signed ancestor gains, with gain-free leaf preview', () => {
  const s = sourceNode(nativeWave({ id: 'wave', x: 0.3, y: 0.5, radius: 0.4, rotation: 0.2, offset: -0.5 }));
  const group = groupNode('turn', [s], {
    x: 0.6,
    y: 0.4,
    size: 0.7,
    rotation: Math.PI / 2,
    strength: -2,
    offset: 100,
  });
  const root = groupNode('root', [group]);
  const phase = compositionPhaseField(root, 3, 0.7),
    preview = compositionPhaseField(root, 3, 0.7, 'wave');
  const angle = Math.PI / 2 + 0.2;
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      const localX = ((x / 2 - 0.6) * Math.cos(angle) + (y / 2 - 0.26) * Math.sin(angle)) / 0.28;
      nearAngle(preview.angles[y * 3 + x], 6 * localX - 0.7);
      nearAngle(phase.angles[y * 3 + x], 6 * localX - 0.7 + Math.PI);
      assert.equal(phase.weights[y * 3 + x], 1);
    }
  }
});

test('composition phase handles overflowing gain products without inventing group-offset phases', () => {
  const native = nativeWave({ id: 'wave', strength: 2, offset: -0.5 });
  const cancelling = { ...native, id: 'cancel', shape: 'custom', strength: -2 };
  const inner = groupNode('inner', [sourceNode(native), sourceNode(cancelling)], { strength: 1e300 });
  const root = groupNode('root', [inner], { strength: -1e300 });
  assert.ok(
    sampleComposition(root, 3, 0.7)
      .flat()
      .every((value) => value === 0),
  );
  const phase = compositionPhaseField(root, 3, 0.7),
    expected = sourcePhaseField([{ ...native, strength: -2 }], 3, 0.7);
  assert.deepEqual(phase.angles, expected.angles);
  assert.deepEqual(phase.weights, expected.weights);
});

test('legacy phase excludes unsupported custom evaluator accessors without reading them', () => {
  const unsupported = source({ shape: 'custom' });
  Object.defineProperty(unsupported, 'evaluate', {
    get() {
      throw new Error('Unsupported evaluator must not be read');
    },
  });
  const phase = sourcePhaseField([unsupported], 2);
  assert.deepEqual(Array.from(phase.angles), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(phase.weights), [0, 0, 0, 0]);
});
