import { expect, test } from 'vite-plus/test';

import {
  complexUnits,
  defaultOrbitalModelTimeRate,
  identityOrbitalOrientation,
  normalizeOrbitalProducer,
  orbitalNormalizationStatus,
  outputSliceCaption,
  projectComplexObservation,
  sliceCaption,
  validateOrbitalQuantumNumbers,
  validateComplexProducer,
  xyOrbitalSlice,
  type ComplexProducer,
  type OrbitalProducer,
  type OrbitalSlice,
  type Vec3,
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

test('orbital quantum-number admission', () => {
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

test('reference phase pi negates the signed amplitude at a point', () => {
  const psi = [0.3, -0.7] as const,
    at = (referencePhase: number) =>
      projectComplexObservation(psi, { kind: 'signed-amplitude', referencePhase }).value;
  expect(at(0)).toBeCloseTo(0.3, 12);
  expect(at(Math.PI)).toBeCloseTo(-at(0), 12);
  expect(at(Math.PI / 2)).toBeCloseTo(-0.7, 12);
});

test('the slice caption names an aligned plane and its depth, else oblique, and mixed slices differ', () => {
  const slice = (right: Vec3, up: Vec3, originBohr: Vec3 = [0, 0, 0]): OrbitalSlice => ({
    ...xyOrbitalSlice,
    right,
    up,
    originBohr,
  });
  expect(sliceCaption([xyOrbitalSlice])).toBe('xy slice, z = 0 a0');
  expect(sliceCaption([slice([1, 0, 0], [0, 0, 1], [2, 1.5, 9])])).toBe('xz slice, y = 1.5 a0');
  // Swapped or negated axes cut the same plane.
  expect(sliceCaption([slice([0, -1, 0], [1, 0, 0], [0, 0, -2])])).toBe('xy slice, z = -2 a0');
  const tilted = slice([1, 0, 0], [0, Math.SQRT1_2, Math.SQRT1_2]);
  expect(sliceCaption([tilted])).toBe('oblique slice');
  expect(sliceCaption([xyOrbitalSlice, slice([0, 1, 0], [-1, 0, 0])])).toBe('xy slice, z = 0 a0');
  expect(sliceCaption([xyOrbitalSlice, slice([1, 0, 0], [0, 1, 0], [0, 0, 1])])).toBe('slices differ');
  expect(sliceCaption([xyOrbitalSlice, tilted])).toBe('slices differ');
  expect(sliceCaption([])).toBeUndefined();
});

test("an output's slice caption reads the orbitals under the object it references", () => {
  const leaf = (id: string, producer: ComplexProducer) => ({ id, kind: 'complex-field', producer }) as const;
  const root = {
    id: 'root',
    kind: 'group',
    children: [
      leaf('a', orbital()),
      leaf('wave', wave),
      { id: 'g', kind: 'group', children: [leaf('b', orbital())] },
    ],
  } as unknown as Parameters<typeof outputSliceCaption>[0];
  expect(outputSliceCaption(root, 'g')).toBe('xy slice, z = 0 a0');
  expect(outputSliceCaption(root, 'root')).toBe('xy slice, z = 0 a0');
  expect(outputSliceCaption(root, 'wave')).toBeUndefined();
  expect(outputSliceCaption(root, 'missing')).toBeUndefined();
});
