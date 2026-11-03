import { expect, test } from 'vite-plus/test';

import { validateOrbitalQuantumNumbers as shaderOrbitalQuantumNumbers } from '../fields/orbital-glsl';
import {
  complexUnits,
  defaultOrbitalModelTimeRate,
  identityOrbitalOrientation,
  normalizeOrbitalProducer,
  orbitalNormalizationStatus,
  projectComplexObservation,
  validateOrbitalQuantumNumbers,
  validateComplexProducer,
  validateComplexReduction,
  xyOrbitalSlice,
  type ComplexProducer,
  type OrbitalProducer,
} from '../model/complex-field';

const orbital = (
  terms: OrbitalProducer['terms'] = [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
): OrbitalProducer => ({
  kind: 'orbital',
  terms,
  slice: xyOrbitalSlice,
  orientation: identityOrbitalOrientation,
  modelTimeRate: defaultOrbitalModelTimeRate,
});

const wave: ComplexProducer = {
  kind: 'complex-wave',
  geometry: 'plane',
  coefficient: [1, 0],
  wavenumber: 2,
  angularFrequency: 0.5,
};

test('orbital quantum-number admission is owned by the pure complex model', () => {
  expect(shaderOrbitalQuantumNumbers).toBe(validateOrbitalQuantumNumbers);
  for (const state of [
    [1, 0, 0],
    [2, 1, -1],
    [3, 2, 2],
    [4, 3, -3],
  ] as const) {
    expect(() => validateOrbitalQuantumNumbers(state[0], state[1], state[2])).not.toThrow();
  }
  for (const state of [
    [0, 0, 0],
    [5, 0, 0],
    [2, 2, 0],
    [2, -1, 0],
    [3, 1, 2],
    [1.5, 0, 0],
    [2, 1, 0.5],
    [NaN, 0, 0],
    [Infinity, 0, 0],
  ]) {
    expect(() => validateOrbitalQuantumNumbers(...(state as [number, number, number]))).toThrow(
      /Hydrogen orbital/,
    );
  }
});

test('orbital coefficients remain live data and normalization status is derived', () => {
  const unit = orbital();
  expect(orbitalNormalizationStatus(unit)).toBe('normalized');

  const free = orbital([
    { n: 1, l: 0, m: 0, coefficient: [2, -1] },
    { n: 2, l: 0, m: 0, coefficient: [0.5, 0] },
  ]);
  expect(validateComplexProducer(free)).toBeUndefined();
  expect(orbitalNormalizationStatus(free)).toBe('unnormalized');
  expect(
    orbitalNormalizationStatus(
      orbital([
        { n: 1, l: 0, m: 0, coefficient: [1, 0] },
        { n: 1, l: 0, m: 0, coefficient: [0, 0] },
      ]),
    ),
  ).toBe('uncertified');
  expect(orbitalNormalizationStatus(orbital([{ n: 1, l: 0, m: 0, coefficient: [0, 0] }]))).toBe('zero');
  expect(validateComplexProducer(orbital([{ n: 1, l: 0, m: 0, coefficient: [0, 0] }]))).toBeUndefined();
});

test('Normalize is pure, returns unit coefficients and preserves slice, orientation and model-time rate', () => {
  const slice = {
    originBohr: [1, 2, 3] as const,
    right: [0, 1, 0] as const,
    up: [0, 0, 1] as const,
    bohrPerLocalUnit: 3.5,
  };
  const orientation = [
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 0],
  ] as const;
  const source = orbital([
    { n: 1, l: 0, m: 0, coefficient: [3, 4] },
    { n: 2, l: 0, m: 0, coefficient: [0, 2] },
  ]);
  const configured = { ...source, slice, orientation, modelTimeRate: 2.25 };
  const snapshot = structuredClone(configured);
  const normalized = normalizeOrbitalProducer(configured);

  expect(configured).toEqual(snapshot);
  expect(normalized).not.toBe(configured);
  expect(normalized.terms).not.toBe(configured.terms);
  expect(normalized.terms[0]).not.toBe(configured.terms[0]);
  expect(normalized.slice).toBe(slice);
  expect(normalized.orientation).toBe(orientation);
  expect(normalized.modelTimeRate).toBe(2.25);
  expect(orbitalNormalizationStatus(normalized)).toBe('normalized');
  expect(normalized.terms[0].coefficient[0]).toBeCloseTo(3 / Math.sqrt(29));
  expect(normalized.terms[0].coefficient[1]).toBeCloseTo(4 / Math.sqrt(29));
  expect(normalized.terms[1].coefficient[1]).toBeCloseTo(2 / Math.sqrt(29));
});

test('Normalize rejects zero, duplicate basis and invalid producers without changing them', () => {
  for (const value of [
    orbital([{ n: 1, l: 0, m: 0, coefficient: [0, 0] }]),
    orbital([
      { n: 1, l: 0, m: 0, coefficient: [1, 0] },
      { n: 1, l: 0, m: 0, coefficient: [0, 1] },
    ]),
  ]) {
    const before = structuredClone(value);
    expect(() => normalizeOrbitalProducer(value)).toThrow();
    expect(value).toEqual(before);
  }
  expect(() => validateComplexProducer({ ...orbital(), modelTimeRate: NaN })).toThrow(/finite/);
});

test('orbital validation enforces quantum numbers, finite tuples, units and proper slice/orientation geometry', () => {
  const invalid: unknown[] = [
    { ...orbital(), modelTimeRate: -1 },
    { ...orbital(), modelTimeRate: Infinity },
    { ...orbital(), slice: { ...xyOrbitalSlice, bohrPerLocalUnit: 0 } },
    { ...orbital(), slice: { ...xyOrbitalSlice, originBohr: [0, NaN, 0] } },
    { ...orbital(), slice: { ...xyOrbitalSlice, right: [1, 1, 0] } },
    {
      ...orbital(),
      orientation: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, -1],
      ],
    },
    orbital([{ n: 5, l: 0, m: 0, coefficient: [1, 0] }]),
    orbital([{ n: 2, l: 2, m: 0, coefficient: [1, 0] }]),
    orbital([{ n: 2, l: 1, m: 2, coefficient: [1, 0] }]),
    orbital([{ n: 1, l: 0, m: 0, coefficient: [1, Infinity] }]),
    orbital(Array.from({ length: 31 }, (_, i) => ({ n: 1, l: 0, m: 0, coefficient: [i, 0] as const }))),
  ];
  for (const value of invalid) {
    expect(() => validateComplexProducer(value as ComplexProducer)).toThrow();
  }
  expect(complexUnits(orbital())).toBe('a0^-3/2');
  expect(complexUnits(wave)).toBe('dimensionless');
});

test('complex projections retain numeric meaning and mark zero-amplitude phase invalid', () => {
  expect(projectComplexObservation([3, 4], { kind: 'density' })).toEqual({ value: 25, valid: true });
  expect(projectComplexObservation([0, 0], { kind: 'phase' })).toEqual({ value: 0, valid: false });
  expect(projectComplexObservation([0, -2], { kind: 'phase' })).toEqual({ value: -Math.PI / 2, valid: true });
  expect(
    projectComplexObservation([1, 1], { kind: 'signed-amplitude', referencePhase: Math.PI / 2 }).value,
  ).toBeCloseTo(1);
  expect(() => projectComplexObservation([1e308, 1e308], { kind: 'density' })).toThrow(/overflow/);
  expect(() =>
    projectComplexObservation([1, 0], { kind: 'signed-amplitude', referencePhase: Infinity }),
  ).toThrow(/finite/);
});

test('complex reductions require matching amplitude units and density-only projection for incoherent output', () => {
  expect(
    validateComplexReduction(['a0^-3/2', 'a0^-3/2'], 'coherent-amplitude', { kind: 'phase' }),
  ).toBeUndefined();
  expect(
    validateComplexReduction(['dimensionless', 'dimensionless'], 'incoherent-density', { kind: 'density' }),
  ).toBeUndefined();
  expect(() =>
    validateComplexReduction(['a0^-3/2', 'dimensionless'], 'coherent-amplitude', { kind: 'density' }),
  ).toThrow(/matching/);
  expect(() => validateComplexReduction(['dimensionless'], 'incoherent-density', { kind: 'phase' })).toThrow(
    /no amplitude or phase/,
  );
  expect(() =>
    validateComplexReduction(['dimensionless'], 'coherent-amplitude', {
      kind: 'signed-amplitude',
      referencePhase: NaN,
    }),
  ).toThrow(/finite/);
});
