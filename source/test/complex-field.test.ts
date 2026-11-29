import { expect, test } from 'vite-plus/test';

import {
  complexUnits,
  defaultOrbitalModelTimeRate,
  identityOrbitalOrientation,
  newOrbitalScale,
  normalizeOrbitalProducer,
  orbitalPresets,
  orbitalNormalizationStatus,
  orientationAngles,
  orientationFromAngles,
  outputSliceCaption,
  projectComplexObservation,
  sliceCaption,
  validateOrbitalQuantumNumbers,
  validateComplexProducer,
  defaultOrbitalSlice,
  type ComplexProducer,
  type OrbitalProducer,
  type Axes3,
  type Vec3,
} from '../model/complex-field';

const orbital = (
  terms: OrbitalProducer['terms'] = [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
): OrbitalProducer => ({
  kind: 'orbital',
  terms,
  slice: defaultOrbitalSlice,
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
    { ...orbital(), slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 0 } },
    { ...orbital(), slice: { ...defaultOrbitalSlice, originBohr: [0, NaN, 0] } },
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
  expect(projectComplexObservation([3, 4], { kind: 'density-influence' })).toEqual({
    value: 25,
    valid: true,
  });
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

test('the slice caption names the atom plane the screen cuts and its depth, else oblique, and mixed slices differ', () => {
  const cut = (orientation: Axes3, originBohr: Vec3 = [0, 0, 0]) => ({
    slice: { ...defaultOrbitalSlice, originBohr },
    orientation,
  });
  const at = (tiltDegrees: number, turnDegrees = 0) =>
    orientationFromAngles({
      tilt: (tiltDegrees * Math.PI) / 180,
      turn: (turnDegrees * Math.PI) / 180,
      spin: 0,
    });
  expect(sliceCaption([cut(identityOrbitalOrientation)])).toBe('xy slice, z = 0 a0');
  expect(sliceCaption([cut(at(90), [2, 1.5, 9])])).toBe('xz slice, y = -9 a0');
  // The turn is spin about the atom's own axis, so it leaves the plane alone; the depth is behind the screen.
  expect(sliceCaption([cut(at(0, 40), [0, 0, -2])])).toBe('xy slice, z = -2 a0');
  expect(sliceCaption([cut(at(90, 90))])).toBe('yz slice, x = 0 a0');
  expect(sliceCaption([cut(at(45))])).toBe('oblique slice');
  expect(sliceCaption([cut(identityOrbitalOrientation), cut(at(0, 90))])).toBe('xy slice, z = 0 a0');
  expect(sliceCaption([cut(identityOrbitalOrientation), cut(identityOrbitalOrientation, [0, 0, 1])])).toBe(
    'slices differ',
  );
  expect(sliceCaption([cut(identityOrbitalOrientation), cut(at(45))])).toBe('slices differ');
  expect(sliceCaption([])).toBeUndefined();
});

test('Tilt, Turn and spin give a proper rotation and come back from the axes away from tilt 0 and 180', () => {
  for (const tilt of [0.2, 1, Math.PI / 2, 2.5, 3]) {
    for (const turn of [-3, -1.2, 0, 0.7, 3.1]) {
      for (const spin of [-2.8, -0.4, 0, 1.1, 3]) {
        const axes = orientationFromAngles({ tilt, turn, spin });
        expect(() => validateComplexProducer({ ...orbital(), orientation: axes })).not.toThrow();
        const back = orientationAngles(axes);
        expect(back.tilt).toBeCloseTo(tilt, 9);
        expect(Math.cos(back.turn - turn)).toBeCloseTo(1, 9);
        expect(Math.cos(back.spin - spin)).toBeCloseTo(1, 9);
      }
    }
  }
  // At tilt 0 and 180 Turn and spin are one angle, which Turn takes; the axes survive either way.
  for (const tilt of [0, Math.PI]) {
    const axes = orientationFromAngles({ tilt, turn: 0.5, spin: 0.25 }),
      back = orientationAngles(axes);
    expect(back.spin).toBe(0);
    expect(
      orientationFromAngles(back)
        .flat()
        .map((v) => +v.toFixed(9)),
    ).toEqual(axes.flat().map((v) => +v.toFixed(9)));
  }
  // The atom's xy, xz and yz planes are tilt and turn 0/0, 90/0 and 90/90 exactly in the old slice-plane picks.
  expect(
    orientationFromAngles({ tilt: Math.PI / 2, turn: 0, spin: 0 })
      .flat()
      .map((v) => Math.round(v) + 0),
  ).toEqual([1, 0, 0, 0, 0, -1, 0, 1, 0]);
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

test('a new orbital alone takes the scale that shows its state whole; beside orbitals it takes theirs', () => {
  const group = (children: unknown[]) => ({ id: 'g', kind: 'group', children }) as never;
  const leaf = (bohrPerLocalUnit: number, size: number) =>
    ({
      id: 'a',
      kind: 'complex-field',
      frame: { x: 0.5, y: 0.5, size, rotation: 0 },
      producer: { ...orbital(), slice: { ...defaultOrbitalSlice, bohrPerLocalUnit } },
    }) as never;
  expect(newOrbitalScale(orbitalPresets['orbital-1s'].terms, group([]))).toEqual({
    bohrPerLocalUnit: 6,
    size: 1,
  });
  expect(newOrbitalScale(orbitalPresets['orbital-2p'].terms, group([]))).toEqual({
    bohrPerLocalUnit: 24,
    size: 1,
  });
  expect(newOrbitalScale(orbitalPresets['orbital-2p'].terms, group([leaf(5, 0.8)]))).toEqual({
    bohrPerLocalUnit: 5,
    size: 0.8,
  });
  // Other kinds of children do not count as neighbours.
  expect(newOrbitalScale(orbitalPresets['orbital-1s'].terms, group([wave]))).toEqual({
    bohrPerLocalUnit: 6,
    size: 1,
  });
});

test('every first picture is a valid normalized orbital', () => {
  for (const preset of Object.values(orbitalPresets)) {
    const producer = { ...orbital(preset.terms), orientation: preset.orientation };
    expect(orbitalNormalizationStatus(producer)).toBe('normalized');
  }
});
