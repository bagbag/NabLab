import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { test } from 'vite-plus/test';

import { readLegacySource } from './legacy-source.mjs';

const code = ['field.ts', 'composition.ts', 'colors.ts']
  .map((name) => readLegacySource(new URL('../' + name, import.meta.url), 'utf8'))
  .join('\n');
import { mixSourceColors, sourceColorHex, sourceColorPalette } from '../colors.ts';
import { sampleLivingField } from '../field.ts';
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
