import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

const code = ['field.ts', 'colors.ts'].map(name => readFileSync(new URL('../'+name, import.meta.url), 'utf8')).join('\n');
const { mixSourceColors, sourceColorHex, sourceColorPalette, sampleLivingField, sourcePhaseField, sourceFormulas } = runInNewContext(
  stripTypeScriptTypes(code, { mode: 'strip' }) + '\n({mixSourceColors,sourceColorHex,sourceColorPalette,sampleLivingField,sourcePhaseField,sourceFormulas})',
  { Uint8ClampedArray, Float32Array },
);
const source = (overrides = {}) => ({
  id: 'color-source', name: 'Color source', x: .5, y: .5, vx: 0, vy: 0,
  radius: .5, strength: 1, shape: 'custom', code: '() => 1', evaluate: () => 1,
  color: '#ff0000', ...overrides,
});
const pixel = (sources, mode = 'weighted') => Array.from(mixSourceColors(sources, 2, 0, mode).slice(0, 4));

test('colors validate six-digit hex and fallback by stable source ID independently of order', () => {
  assert.equal(sourceColorHex(source({ color: '#Ab12EF' })), '#ab12ef');
  assert.ok(sourceColorPalette.length > 1);
  assert.ok(sourceColorPalette.every(color => /^#[0-9a-f]{6}$/i.test(color)));
  const a = source({ id: 'source-1', color: undefined }), b = source({ id: 'source-2', color: undefined });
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
  const red = source(), blue = source({ id: 'blue', color: '#0000ff' });
  assert.deepEqual(pixel([red, blue]), [128, 0, 128, 255]);
  assert.deepEqual(pixel([red, blue], 'additive'), [255, 0, 255, 255]);
  assert.deepEqual(pixel([source({ strength: 3 }), blue]), [191, 0, 64, 255]);
  assert.deepEqual(pixel([source({ color: '#808080', strength: 3 }), blue], 'additive'), [255, 255, 255, 255]);
  assert.deepEqual(pixel([red, blue]), pixel([blue, red]));
  assert.deepEqual(pixel([red, blue], 'additive'), pixel([blue, red], 'additive'));
});

test('low tails fade to the background with documented brightness in both modes', () => {
  const low = source({ strength: .5 });
  assert.deepEqual(pixel([low]), [136, 12, 19, 255]);
  assert.deepEqual(pixel([low], 'additive'), [72, 12, 19, 255]);
  assert.deepEqual(pixel([source({ strength: 1e-8 })]), [16, 23, 37, 255]);
  assert.deepEqual(pixel([source({ strength: 2 })]), [255, 0, 0, 255]);
});

test('negative contributions retain their hue by magnitude without changing scalar cancellation', () => {
  const positive = source(), negative = source({ id: 'negative', color: '#0000ff', strength: -1 });
  assert.deepEqual(pixel([positive, negative]), [128, 0, 128, 255]);
  assert.deepEqual(pixel([positive, negative], 'additive'), [255, 0, 255, 255]);
  assert.equal(sampleLivingField([positive, negative], 2, 'sum')[0][0], 0);
});

test('pixels are row-major and custom local coordinates, time and softness are evaluated once per point', () => {
  let calls = 0;
  const s = source({ x: 0, y: 0, radius: 1, softness: .25,
    evaluate(x, y, t, softness) { calls++; assert.equal(t, .25); assert.equal(softness, .25); return (x + 2*y + t + softness)/4; },
  });
  const pixels = mixSourceColors([s], 2, .25, 'weighted');
  assert.equal(calls, 4);
  assert.deepEqual(Array.from(pixels), [46,20,32,255, 106,14,23,255, 165,9,14,255, 225,3,5,255]);
  const stable = source();
  const before = { ...stable };
  mixSourceColors([stable], 2, 0, 'weighted');
  assert.deepEqual(stable, before);
});

test('each custom source is evaluated once per point even at equal contributions and the safety limit', () => {
  for (const mode of ['weighted', 'additive']) {
    const counts = [0, 0];
    const sources = counts.map((_, i) => source({ id: `source-${i}`, strength: 1e6,
      evaluate() { counts[i]++; return 1; },
    }));
    assert.deepEqual(pixel(sources, mode), [255, 0, 0, 255]);
    assert.deepEqual(counts, [4, 4]);
  }
});

test('mix validates mode, grid, time, colors and per-source sample safety with source context', () => {
  assert.throws(() => mixSourceColors([], 2, 0, 'other'), /mode/i);
  for (const n of [0, 1, 2.5, NaN, Infinity]) assert.throws(() => mixSourceColors([], n, 0, 'weighted'), /grid|size/i);
  for (const t of [-1, NaN, Infinity]) assert.throws(() => mixSourceColors([], 2, t, 'weighted'), /time/i);
  for (const overrides of [{ color: 'red' }, { radius: 0 }, { softness: 0 }, { strength: Infinity },
    { evaluate: () => NaN }, { evaluate: () => 1000001 }, { evaluate() { throw new Error('formula failed'); } }]) {
    assert.throws(() => mixSourceColors([source(overrides)], 2, 0, 'weighted'), /color-source/);
  }
});

const nativeWave = (overrides = {}) => {
  const s = source({ x: 0, y: 0, radius: 1, shape: 'wave', ...overrides });
  return { ...s, evaluate: sourceFormulas.find(preset => preset.id === s.shape).evaluate };
};
const nearAngle = (actual, expected) => assert.ok(Math.abs(Math.atan2(Math.sin(actual - expected), Math.cos(actual - expected))) < 1e-6);

test('phase returns row-major plane/radial wave angles with unit coherence and local coordinates/time', () => {
  for (const shape of ['wave', 'radialWave']) {
    const s = nativeWave({ shape, x: .2, y: .3, radius: .5 });
    const phase = sourcePhaseField([s], 3, .75);
    assert.ok(phase.angles instanceof Float32Array);assert.ok(phase.weights instanceof Float32Array);
    assert.equal(phase.angles.length, 9);assert.equal(phase.weights.length, 9);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      const localX = (x/2 - s.x)/s.radius, localY = (y/2 - s.y)/s.radius;
      nearAngle(phase.angles[y*3+x], 6*(shape === 'wave' ? localX : Math.hypot(localX, localY)) - .75);
      assert.equal(phase.weights[y*3+x], 1);
    }
  }
});

test('phase excludes unsupported evaluators and zero strengths without invoking custom JavaScript', () => {
  let calls = 0;
  const unsupported = source({ strength: 1e5, evaluate() { calls++; throw new Error('Must not evaluate'); } });
  const fakeWave = source({ shape: 'wave', evaluate: unsupported.evaluate });
  for (const sources of [[], [unsupported, fakeWave], [nativeWave({ strength: 0 })]]) {
    const phase = sourcePhaseField(sources, 2);
    assert.deepEqual(Array.from(phase.angles), [0,0,0,0]);assert.deepEqual(Array.from(phase.weights), [0,0,0,0]);
  }
  const supported = sourcePhaseField([nativeWave({ strength: .25 }), unsupported], 2);
  assert.deepEqual(Array.from(supported.weights), [1,1,1,1]);assert.equal(calls, 0);
});

test('phase signed phasors cancel opposite waves and opposite strengths, with zero-weight undefined nodes', () => {
  const a = nativeWave(), opposite = nativeWave({ id: 'opposite', x: -Math.PI/6 });
  for (const sources of [[a, opposite], [a, { ...a, id: 'negative', strength: -1 }]]) {
    const phase = sourcePhaseField(sources, 3, .4);
    assert.deepEqual(Array.from(phase.weights), Array(9).fill(0));
    assert.deepEqual(Array.from(phase.angles), Array(9).fill(0));
  }
  const negative = sourcePhaseField([{ ...a, strength: -1 }], 2);
  nearAngle(negative.angles[0], Math.PI);assert.equal(negative.weights[0], 1);
  const constructive = sourcePhaseField([a, { ...opposite, strength: -1 }], 3, .4);
  const reference = sourcePhaseField([a], 3, .4);
  for (let i = 0; i < 9; i++) { nearAngle(constructive.angles[i], reference.angles[i]);assert.equal(constructive.weights[i], 1); }
});

test('phase coherence measures relative supported strength and circular means cross the phase seam', () => {
  const phase = sourcePhaseField([nativeWave({ strength: 3 }), nativeWave({ x: -Math.PI/6 })], 2);
  assert.deepEqual(Array.from(phase.weights), [.5,.5,.5,.5]);nearAngle(phase.angles[0], 0);
  const wrapped = sourcePhaseField([nativeWave({ x: -(Math.PI-.1)/6 }), nativeWave({ x: (Math.PI-.1)/6 })], 2);
  nearAngle(wrapped.angles[0], Math.PI);assert.ok(Math.abs(wrapped.weights[0] - Math.cos(.1)) < 1e-6);
  const large = sourcePhaseField([nativeWave({ strength: 1e308 }), nativeWave({ strength: 1e308 })], 2);
  assert.deepEqual(Array.from(large.weights), [1,1,1,1]);
});

test('phase validates grids/time and geometry without resampling scalar functions', () => {
  for (const n of [1, 2.5, NaN, Infinity]) assert.throws(() => sourcePhaseField([], n), /grid|size/i);
  for (const t of [-1, NaN, Infinity]) assert.throws(() => sourcePhaseField([], 2, t), /time/i);
  for (const overrides of [{ x: NaN }, { radius: 0 }, { radius: Number.MIN_VALUE }, { strength: Infinity }]) {
    assert.throws(() => sourcePhaseField([nativeWave(overrides)], 2), /color-source/);
  }
});
