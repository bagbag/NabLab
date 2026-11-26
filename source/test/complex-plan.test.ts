import { expect, test } from 'vite-plus/test';

import { composeCompositionFrames, compositionTransformPoint } from '../composition';
import adapterWgsl from '../fields/complex-field.wgsl?raw';
import emitterWgsl from '../fields/emitter.wgsl?raw';
import orbitalWgsl from '../fields/orbital.wgsl?raw';
import {
  defaultOrbitalModelTimeRate,
  identityOrbitalOrientation,
  orientationAngles,
  orientationFromAngles,
  projectComplexObservation,
  retiltOrbital,
  defaultOrbitalSlice,
  type Complex,
  type ComplexProducer,
  type OrbitalProducer,
  type Vec3,
  type WaveProducer,
} from '../model/complex-field';
import {
  COMPLEX_COMPUTE_ABI,
  complexComputeWgsl,
  prepareComplexCompute,
  type ComplexComputePreparation,
} from '../runtime/complex-compute';
import { complexTermBytes, packComplexProducer, type ComplexPlan } from '../runtime/complex-plan';
import { orbitalReference, orbitalStates } from './fixtures/orbital-reference';
import { sparseArray } from './fixtures/sparse-array';

const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
const orbital = (
  terms: OrbitalProducer['terms'] = [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
): OrbitalProducer => ({
  kind: 'orbital',
  terms,
  orientation: identityOrbitalOrientation,
  slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 2 },
  modelTimeRate: defaultOrbitalModelTimeRate,
});
const wave = (geometry: WaveProducer['geometry'] = 'plane'): WaveProducer => ({
  kind: 'complex-wave',
  geometry,
  coefficient: [0.8, -0.35],
  wavenumber: 2.2,
  angularFrequency: 0.7,
});
const multiply = ([a, b]: Complex, [c, d]: Complex): Complex => [a * c - b * d, a * d + b * c];
const density = (value: Complex): number => projectComplexObservation(value, { kind: 'density' }).value;
const bytes = (plan: ComplexPlan): Uint8Array => new Uint8Array(plan.records);

function pointOf(plan: ComplexPlan, world: readonly [number, number], index = 0): Vec3 {
  const view = new DataView(plan.records),
    offset = index * complexTermBytes;
  const axis = (i: number): number =>
    view.getFloat32(offset + 32 + 4 * i, true) +
    world[0] * view.getFloat32(offset + 48 + 4 * i, true) +
    world[1] * view.getFloat32(offset + 64 + 4 * i, true);
  return [axis(0), axis(1), axis(2)];
}

// Test-only packed-record reference. It uses the independent spherical oracle,
// never the Cartesian WGSL, and makes no device-execution claim.
function sample(plan: ComplexComputePreparation, world: readonly [number, number]): Complex {
  const view = new DataView(plan.records);
  let re = 0,
    im = 0;
  for (let i = 0; i < plan.count; i++) {
    const offset = i * complexTermBytes,
      kind = view.getUint32(offset, true),
      p = pointOf(plan, world, i);
    let value: Complex, phase: number;
    if (kind === 0) {
      const n = view.getInt32(offset + 4, true),
        l = view.getInt32(offset + 8, true),
        m = view.getInt32(offset + 12, true);
      value = orbitalReference(p, [n, l, m]);
      phase = 0; // the host folded e^(-iEt) into the record's coefficient
    } else {
      value = [1, 0];
      phase =
        view.getFloat32(offset + 28, true) * (kind === 1 ? p[0] : Math.hypot(p[0], p[1])) -
        view.getFloat32(offset + 24, true) * plan.params[COMPLEX_COMPUTE_ABI.sceneSeconds];
    }
    const contribution = multiply(
      [view.getFloat32(offset + 16, true), view.getFloat32(offset + 20, true)],
      multiply(value, [Math.cos(phase), Math.sin(phase)]),
    );
    re += contribution[0];
    im += contribution[1];
  }
  return [re, im];
}

test('80-byte term ABI exactly matches the accepted single-record fixture, including signed m and padding', () => {
  const plan = packComplexProducer(orbital([{ n: 4, l: 3, m: -2, coefficient: [0, 1] }]), frame, 0);
  // Captured from the accepted planner; the promotion evidence compares all 48 retained records.
  const acceptedHex =
    '000000000400000003000000feffffff000000000000803f0000000000000000000080bf0000803f00000000000000000000004000000000000000000000000000000000000000c00000000000000000';
  // Lanes 24/28 held zero before the host packed an orbital's prefactor and scale there (checked below).
  const hex = Array.from(bytes(plan), (byte) => byte.toString(16).padStart(2, '0')).join('');
  expect(hex.slice(0, 48) + hex.slice(64)).toBe(acceptedHex.slice(0, 48) + acceptedHex.slice(64));
  expect(complexTermBytes).toBe(80);
  expect(plan).toMatchObject({ count: 1, units: 'a0^-3/2' });
  const view = new DataView(plan.records);
  for (const offset of [44, 60, 76]) {
    expect(view.getUint32(offset, true)).toBe(0);
  }
});

test('orbital records carry coefficient*e^(-iEt), normalization*scale^l and scale; no time throws', () => {
  const terms = [
    { n: 2, l: 1, m: 0, coefficient: [0.5, -0.25] as const },
    { n: 3, l: 2, m: 1, coefficient: [1, 0] as const },
  ];
  const t = 37.5,
    view = new DataView(packComplexProducer(orbital(terms), frame, t).records);
  const fact = (k: number): number => (k <= 1 ? 1 : k * fact(k - 1));
  terms.forEach(({ n, l, coefficient: [re, im] }, i) => {
    const angle = (0.5 / (n * n)) * t,
      scale = 2 / n;
    const read = (lane: number): number => view.getFloat32(i * 80 + lane, true);
    expect(read(16)).toBeCloseTo(re * Math.cos(angle) - im * Math.sin(angle), 6);
    expect(read(20)).toBeCloseTo(re * Math.sin(angle) + im * Math.cos(angle), 6);
    expect(read(24)).toBeCloseTo(
      Math.sqrt((scale ** 3 * fact(n - l - 1)) / (2 * n * fact(n + l))) * scale ** l,
      6,
    );
    expect(read(28)).toBeCloseTo(scale, 6);
  });
  expect(() => packComplexProducer(orbital(), frame)).toThrow(/atomic time/);
  expect(() => packComplexProducer(orbital(), frame, Number.NaN)).toThrow(/atomic time/);
});

test('all 30 hydrogen states fit the accepted term budget with their exact headers and independent coordinates', () => {
  const producer = orbital(orbitalStates.map(([n, l, m]) => ({ n, l, m, coefficient: [0.5, -0.25] })));
  const plan = packComplexProducer(producer, frame, 0),
    view = new DataView(plan.records);
  expect(plan.count).toBe(30);
  expect(plan.records.byteLength).toBe(30 * 80);
  for (let i = 0; i < 30; i++) {
    expect([4, 8, 12].map((offset) => view.getInt32(i * 80 + offset, true))).toEqual(
      orbitalStates[i].map((value) => (value === 0 ? 0 : value)),
    );
    expect(pointOf(plan, [1, 0], i)).toEqual([1, 1, 0]);
  }
});

test('zero, nonunit and duplicate coefficients pack unchanged and terms sum before projection', () => {
  const zero = prepareComplexCompute(orbital([{ n: 1, l: 0, m: 0, coefficient: [0, 0] }]), frame, 3);
  expect(sample(zero, [0.5, 0.5])).toEqual([0, 0]);
  expect(projectComplexObservation(sample(zero, [0.5, 0.5]), { kind: 'phase' })).toEqual({
    value: 0,
    valid: false,
  });
  const terms = [
    { n: 1, l: 0, m: 0, coefficient: [2, -1] as const },
    { n: 1, l: 0, m: 0, coefficient: [-2, 1] as const },
  ];
  const duplicate = prepareComplexCompute(orbital(terms), frame, 7);
  expect(sample(duplicate, [0.6, 0.4])).toEqual([0, 0]);
  const nonunit = prepareComplexCompute(orbital([terms[0]]), frame, 0);
  expect(density(sample(nonunit, [0.5, 0.5]))).toBeCloseTo(5 / Math.PI, 12);
  expect(new DataView(nonunit.records).getFloat32(16, true)).toBe(2);
  expect(new DataView(nonunit.records).getFloat32(20, true)).toBe(-1);
});

test('slice scale samples a 3D volume density with one screen-y flip and no 2D normalization', () => {
  const small = prepareComplexCompute(orbital(), frame, 0);
  const large = prepareComplexCompute(
    { ...orbital(), slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 12 } },
    frame,
    0,
  );
  expect(pointOf(small, [0.5, 0.5])).toEqual([0, 0, 0]);
  expect(pointOf(small, [1, 0])).toEqual([1, 1, 0]);
  expect(pointOf(large, [1, 0])).toEqual([6, 6, 0]);
  expect(density(sample(small, [0.5, 0.5]))).toBeCloseTo(1 / Math.PI, 12);
  expect(density(sample(large, [0.5, 0.5]))).toBeCloseTo(1 / Math.PI, 12);
});

test('resolved parent/child pose, oblique slice and inverse proper orientation retain the accepted pullback', () => {
  const resolved = composeCompositionFrames(
    { x: 0.3, y: 0.6, size: 0.75, rotation: 0.4 },
    { x: 0.7, y: 0.2, size: 0.6, rotation: -0.9 },
  );
  const q = { x: 0.2, y: -0.1 },
    world = compositionTransformPoint(resolved, q.x + 0.5, q.y + 0.5);
  const c = Math.cos(0.6),
    s = Math.sin(0.6);
  const producer: OrbitalProducer = {
    ...orbital(),
    orientation: [
      [c, s, 0],
      [-s, c, 0],
      [0, 0, 1],
    ],
    slice: { originBohr: [1, 2, 3], bohrPerLocalUnit: 3 },
  };
  const p = pointOf(packComplexProducer(producer, resolved, 0), [world.x, world.y]);
  const chart = [1 + 3 * q.x, 2 - 3 * q.y, 3];
  const expected = [c * chart[0] + s * chart[1], -s * chart[0] + c * chart[1], chart[2]];
  p.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
});

test('packed orbital reference retains radial/angular nodes and the positive atomic phase convention', () => {
  const radial = prepareComplexCompute(orbital([{ n: 2, l: 0, m: 0, coefficient: [1, 0] }]), frame, 0);
  expect(sample(radial, [1.5, 0.5])[0]).toBeCloseTo(0, 15);
  expect(sample(radial, [0.5, 0.5])[0]).toBeGreaterThan(0);
  expect(sample(radial, [2, 0.5])[0]).toBeLessThan(0);
  const angular = prepareComplexCompute(
    {
      ...orbital([{ n: 2, l: 1, m: 0, coefficient: [1, 0] }]),
      // Side on: the atom's z axis lies along the screen's y axis.
      orientation: [
        [1, 0, 0],
        [0, 0, -1],
        [0, 1, 0],
      ] as const,
    },
    frame,
    0,
  );
  expect(density(sample(angular, [1, 0.5]))).toBeCloseTo(0, 15);
  expect(sample(angular, [0.5, 0])[0]).toBeGreaterThan(0);
  expect(sample(angular, [0.5, 1])[0]).toBeLessThan(0);
  const evolved = sample(prepareComplexCompute(orbital(), frame, Math.PI), [0.5, 0.5]);
  expect(evolved[0]).toBeCloseTo(0, 6);
  expect(evolved[1]).toBeGreaterThan(0);
});

test('each orbital maps its saved rate to scene time and eigenstate density stays stationary', () => {
  expect(defaultOrbitalModelTimeRate).toBe(1);
  for (const rate of [0, 0.25, 1, 3.5]) {
    const prepared = prepareComplexCompute({ ...orbital(), modelTimeRate: rate }, frame, 4);
    expect(Array.from(prepared.params)).toEqual([rate * 4, 4]);
    expect(density(sample(prepared, [0.6, 0.4]))).toBeCloseTo(
      density(sample(prepareComplexCompute(orbital(), frame, 0), [0.6, 0.4])),
      7, // the phased coefficient is rounded to f32 in the record
    );
  }
  const superposition = orbital([
    { n: 1, l: 0, m: 0, coefficient: [Math.SQRT1_2, 0] },
    { n: 2, l: 0, m: 0, coefficient: [Math.SQRT1_2, 0] },
  ]);
  const initial = density(sample(prepareComplexCompute(superposition, frame, 0), [0.6, 0.4]));
  const frozen = density(
    sample(prepareComplexCompute({ ...superposition, modelTimeRate: 0 }, frame, 8), [0.6, 0.4]),
  );
  const evolved = density(sample(prepareComplexCompute(superposition, frame, 8), [0.6, 0.4]));
  expect(frozen).toBe(initial);
  expect(Math.abs(evolved - initial)).toBeGreaterThan(0.01);
});

test('plane/radial waves use scene seconds independently of orbital atomic time and retain dimensionless amplitude', () => {
  for (const geometry of ['plane', 'radial'] as const) {
    const producer = wave(geometry),
      prepared = prepareComplexCompute(producer, frame, 0.7);
    expect(prepared.units).toBe('dimensionless');
    expect(Array.from(prepared.params)).toEqual([0, Math.fround(0.7)]);
    const view = new DataView(prepared.records);
    expect(view.getUint32(0, true)).toBe(geometry === 'plane' ? 1 : 2);
    const point: readonly [number, number] = [0.8, 0.1];
    const p = pointOf(prepared, point);
    const phase =
      Math.fround(producer.wavenumber) * (geometry === 'plane' ? p[0] : Math.hypot(p[0], p[1])) -
      Math.fround(producer.angularFrequency) * Math.fround(0.7);
    const expected = multiply(
      [Math.fround(producer.coefficient[0]), Math.fround(producer.coefficient[1])],
      [Math.cos(phase), Math.sin(phase)],
    );
    sample(prepared, point).forEach((value, i) => expect(value).toBeCloseTo(expected[i], 12));
    expect(density(sample(prepared, point))).toBeCloseTo(0.8 ** 2 + 0.35 ** 2, 6);
  }
});

test('long-running scene time keeps wave and orbital phases within f32 tolerance of an f64 reference', () => {
  const time = 1234567.891,
    point: readonly [number, number] = [0.8, 0.1];
  for (const geometry of ['plane', 'radial'] as const) {
    const producer = wave(geometry),
      prepared = prepareComplexCompute(producer, frame, time),
      p = pointOf(prepared, point),
      omega = Math.fround(producer.angularFrequency),
      phase =
        Math.fround(producer.wavenumber) * (geometry === 'plane' ? p[0] : Math.hypot(p[0], p[1])) -
        omega * time;
    const expected = multiply(producer.coefficient, [Math.cos(phase), Math.sin(phase)]);
    sample(prepared, point).forEach((value, i) => expect(value).toBeCloseTo(expected[i], 4));
  }
  const terms: OrbitalProducer['terms'] = [
    { n: 1, l: 0, m: 0, coefficient: [1, 0] },
    { n: 3, l: 1, m: 0, coefficient: [0, 1] },
  ];
  const prepared = prepareComplexCompute(orbital(terms), frame, time),
    view = new DataView(prepared.records);
  const expected = terms.reduce<Complex>(
    (sum, { n, l, m, coefficient }, i) => {
      const phase = (0.5 / (n * n)) * time,
        value = multiply(
          coefficient,
          multiply(orbitalReference(pointOf(prepared, point, i), [n, l, m]), [
            Math.cos(phase),
            Math.sin(phase),
          ]),
        );
      expect(view.getInt32(i * complexTermBytes + 4, true)).toBe(n);
      return [sum[0] + value[0], sum[1] + value[1]];
    },
    [0, 0],
  );
  sample(prepared, point).forEach((value, i) => expect(value).toBeCloseTo(expected[i], 4));
});

test('pose, time, coefficients, quantum numbers and term count remain numeric inputs with identical shader code', () => {
  const first = prepareComplexCompute(orbital(), frame, 1);
  const changed: OrbitalProducer = {
    ...orbital([
      { n: 4, l: 3, m: -2, coefficient: [-0.7, 2] },
      { n: 2, l: 0, m: 0, coefficient: [0, 0] },
    ]),
    modelTimeRate: 2.3,
    orientation: [
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ],
    slice: { ...defaultOrbitalSlice, originBohr: [1, 2, 3] },
  };
  const next = prepareComplexCompute(changed, { x: 0.3, y: 0.7, size: 0.4, rotation: 0.2 }, 5);
  expect(next.code).toBe(first.code);
  expect(next.params).not.toEqual(first.params);
  expect(bytes(next)).not.toEqual(bytes(first));
  expect(prepareComplexCompute(wave('radial'), frame, 2).code).toBe(first.code);
});

test('preparation is pure and buffers are detached from authored data and earlier preparations', () => {
  const producer = orbital(),
    savedProducer = structuredClone(producer),
    savedFrame = { ...frame };
  const first = prepareComplexCompute(producer, frame, 2),
    snapshot = bytes(first).slice();
  const next = prepareComplexCompute(producer, frame, 2);
  expect(bytes(next)).toEqual(snapshot);
  expect(next.records).not.toBe(first.records);
  expect(next.params).not.toBe(first.params);
  bytes(next).fill(0);
  next.params.fill(0);
  expect(bytes(first)).toEqual(snapshot);
  expect(Array.from(first.params)).toEqual([2, 2]);
  expect(producer).toEqual(savedProducer);
  expect(frame).toEqual(savedFrame);
});

test('invalid frames, quantum inputs, clocks and unrepresentable Float32 parameters reject without touching accepted bytes', () => {
  const accepted = prepareComplexCompute(orbital(), frame, 2),
    snapshot = bytes(accepted).slice();
  for (const invalidFrame of [
    { ...frame, size: 0 },
    { ...frame, x: NaN },
    { ...frame, rotation: Infinity },
    { ...frame, size: 1e-100 },
  ]) {
    expect(() => packComplexProducer(orbital(), invalidFrame, 0)).toThrow();
  }
  for (const coefficient of [
    [1e39, 0],
    [1e-60, 0],
    [NaN, 0],
  ] as const) {
    expect(() => packComplexProducer({ ...wave(), coefficient }, frame)).toThrow();
  }
  expect(() => packComplexProducer(orbital([{ n: 5, l: 0, m: 0, coefficient: [1, 0] }]), frame, 0)).toThrow(
    /Hydrogen/,
  );
  expect(() =>
    packComplexProducer(
      {
        ...orbital(),
        orientation: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, -1],
        ],
      },
      frame,
    ),
  ).toThrow(/proper/);
  for (const time of [-1, NaN, Infinity, 1e39, 1e-100]) {
    expect(() => prepareComplexCompute(orbital(), frame, time)).toThrow();
  }
  expect(() => prepareComplexCompute({ ...orbital(), modelTimeRate: 1e308 }, frame, 1e10)).toThrow(/Float32/);
  expect(() => prepareComplexCompute({ ...orbital(), modelTimeRate: -1 }, frame, 2)).toThrow();
  expect(() =>
    packComplexProducer({ ...orbital(), terms: sparseArray(2) } as ComplexProducer, frame, 0),
  ).toThrow();
  expect(bytes(accepted)).toEqual(snapshot);
});

test('composed production WGSL preserves both accepted byte pins and exposes binding-free adapter functions', async () => {
  const hash = async (text: string): Promise<string> =>
    Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
      (byte) => byte.toString(16).padStart(2, '0'),
    ).join('');
  expect(await hash(orbitalWgsl)).toBe('a1fce0cce8cc6405f0e02c92f9d54ef5224ee9130b8920627af09ada9ad150ab');
  expect(await hash(adapterWgsl)).toBe('65e6b11bed19a3252665d1d8defe963a6b7dc5c21c30f7efa3fda75a0e676544');
  expect(complexComputeWgsl).toBe(`${orbitalWgsl}\n${emitterWgsl}\n${adapterWgsl}`);
  expect(complexComputeWgsl).not.toMatch(/@group|@binding|@compute|fn ni_/);
  expect(adapterWgsl).toContain(
    'cx_orbitalAmplitude(p, term.n, term.l, term.m, term.angularFrequency, term.wavenumber)',
  );
  expect(adapterWgsl).not.toContain('ho_energy');
  expect(adapterWgsl).toContain('term.angularFrequency*sceneSeconds');
  expect(orbitalWgsl).toContain('radians - 6.283185307179586 * round(');
  expect(adapterWgsl).toContain('all(psi == vec2<f32>(0.0))');
  expect(adapterWgsl).toContain('acc.density + ho_density(producerAmplitude)');
  expect(COMPLEX_COMPUTE_ABI).toEqual({
    termStrideBytes: 80,
    clockFloats: 2,
    atomicTime: 0,
    sceneSeconds: 1,
  });
});

test('retilting an orbital with an in-plane spin moves the spin into the canvas rotation and keeps the picture', () => {
  const spun: OrbitalProducer = {
    ...orbital(),
    orientation: orientationFromAngles({ tilt: 0.9, turn: -0.4, spin: 1.3 }),
    slice: { originBohr: [1, -2, 0.5], bohrPerLocalUnit: 3 },
  };
  const world = { x: 0.35, y: 0.7, size: 0.8, rotation: 0.3 };
  const records = (producer: OrbitalProducer, rotation: number) =>
    new Float32Array(packComplexProducer(producer, { ...world, rotation }, 0).records, 32, 12);
  const close = (a: Float32Array, b: Float32Array) =>
    a.forEach((value, i) => expect(value).toBeCloseTo(b[i], 5));
  // No edit: the same picture with the spin on the canvas.
  const same = retiltOrbital(spun, world.rotation, {});
  expect(same.rotation).toBeCloseTo(world.rotation + 1.3, 12);
  expect(orientationAngles(same.producer.orientation).spin).toBe(0);
  close(records(same.producer, same.rotation), records(spun, world.rotation));
  // Editing Tilt changes only the tilt: the result is the spun orbital with that tilt and the same spin.
  const tilted = retiltOrbital(spun, world.rotation, { tilt: 1.7 });
  close(
    records(tilted.producer, tilted.rotation),
    records(
      { ...spun, orientation: orientationFromAngles({ tilt: 1.7, turn: -0.4, spin: 1.3 }) },
      world.rotation,
    ),
  );
  // Without spin the edit leaves the canvas rotation and the offset alone.
  const plain = retiltOrbital(same.producer, same.rotation, { turn: 0.2 });
  expect(plain.rotation).toBe(same.rotation);
  expect(plain.producer.slice).toBe(same.producer.slice);
});
