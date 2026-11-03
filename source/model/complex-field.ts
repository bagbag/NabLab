import type { AmplitudeUnit, ComplexProjection } from './field-output';

export type { ComplexProjection } from './field-output';

export type Vec3 = readonly [number, number, number];
export type Complex = readonly [number, number];
export type Axes3 = readonly [Vec3, Vec3, Vec3];
export type OrbitalTerm = Readonly<{ n: number; l: number; m: number; coefficient: Complex }>;
export type OrbitalSlice = Readonly<{
  originBohr: Vec3;
  right: Vec3;
  up: Vec3;
  bohrPerLocalUnit: number;
}>;
export type OrbitalProducer = Readonly<{
  kind: 'orbital';
  terms: readonly OrbitalTerm[];
  slice: OrbitalSlice;
  /** Proper basis: orbital-local axes expressed in the slice's XYZ chart. */
  orientation: Axes3;
  /** Atomic model-time units advanced per scene second. */
  modelTimeRate: number;
}>;
export type WaveProducer = Readonly<{
  kind: 'complex-wave';
  geometry: 'plane' | 'radial';
  coefficient: Complex;
  /** Radians per local coordinate unit and per scene second; analytic, not a PDE. */
  wavenumber: number;
  angularFrequency: number;
}>;
export type ComplexProducer = OrbitalProducer | WaveProducer;
export type ComplexUnits = AmplitudeUnit;
export type ComplexReduction = 'coherent-amplitude' | 'incoherent-density';
export type OrbitalNormalizationStatus = 'zero' | 'normalized' | 'unnormalized' | 'uncertified';

export const defaultOrbitalModelTimeRate = 1;

export function validateOrbitalQuantumNumbers(n: number, l: number, m: number): void {
  if (![n, l, m].every(Number.isInteger) || n < 1 || n > 4 || l < 0 || l >= n || m < -l || m > l) {
    throw Error('Hydrogen orbital requires integer 1<=n<=4, 0<=l<n and -l<=m<=l');
  }
}

export const identityOrbitalOrientation: Axes3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
export const xyOrbitalSlice: OrbitalSlice = {
  originBohr: [0, 0, 0],
  right: [1, 0, 0],
  up: [0, 1, 0],
  bohrPerLocalUnit: 16,
};

function finite(value: unknown, label = 'Complex parameters'): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be finite`);
  }
}

function tuple(value: unknown, length: number): asserts value is readonly number[] {
  if (!Array.isArray(value) || value.length !== length) {
    throw new Error('Invalid complex coordinate tuple');
  }
  for (let i = 0; i < length; i++) {
    finite(value[i]);
  }
}

export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function orthogonalUnit(a: Vec3, b: Vec3): void {
  tuple(a, 3);
  tuple(b, 3);
  if (Math.abs(dot3(a, a) - 1) > 1e-10 || Math.abs(dot3(b, b) - 1) > 1e-10 || Math.abs(dot3(a, b)) > 1e-10) {
    throw new Error('Slice/orientation axes must be orthonormal');
  }
}

function orbitalCoefficientNorm(terms: readonly OrbitalTerm[]): number {
  let norm = 0;
  for (const term of terms) {
    norm += term.coefficient[0] ** 2 + term.coefficient[1] ** 2;
  }
  if (!Number.isFinite(norm)) {
    throw new Error('Coefficient norm overflow');
  }
  return norm;
}

/** Structural and finite-input validation; coefficient norm is deliberately not an admission gate. */
export function validateComplexProducer(producer: ComplexProducer): void {
  if (!producer || typeof producer !== 'object') {
    throw new Error('Missing complex producer');
  }
  if (producer.kind === 'complex-wave') {
    if (!['plane', 'radial'].includes(producer.geometry)) {
      throw new Error('Invalid analytic wave geometry');
    }
    tuple(producer.coefficient, 2);
    finite(producer.wavenumber, 'Wavenumber');
    finite(producer.angularFrequency, 'Angular frequency');
    if (producer.wavenumber < 0) {
      throw new Error('Wavenumber must be nonnegative');
    }
    return;
  }
  if (producer.kind !== 'orbital') {
    throw new Error('Unknown complex producer');
  }
  const slice = producer.slice;
  if (!slice || typeof slice !== 'object') {
    throw new Error('Missing orbital slice');
  }
  tuple(slice.originBohr, 3);
  orthogonalUnit(slice.right, slice.up);
  finite(slice.bohrPerLocalUnit, 'Bohr sampling scale');
  if (slice.bohrPerLocalUnit <= 0) {
    throw new Error('Bohr sampling scale must be positive');
  }
  finite(producer.modelTimeRate, 'Orbital model-time rate');
  if (producer.modelTimeRate < 0) {
    throw new Error('Orbital model-time rate must be nonnegative');
  }
  const axes = producer.orientation;
  if (!Array.isArray(axes) || axes.length !== 3) {
    throw new Error('Missing orbital orientation');
  }
  orthogonalUnit(axes[0], axes[1]);
  orthogonalUnit(axes[1], axes[2]);
  orthogonalUnit(axes[2], axes[0]);
  const [a, b, c] = axes;
  const cross: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  if (Math.abs(dot3(cross, c) - 1) > 1e-10) {
    throw new Error('Orbital orientation must be a proper rotation');
  }
  if (!Array.isArray(producer.terms) || producer.terms.length < 1 || producer.terms.length > 30) {
    throw new Error('Orbital requires 1–30 terms');
  }
  for (const term of producer.terms) {
    if (!term || typeof term !== 'object') {
      throw new Error('Missing orbital term');
    }
    validateOrbitalQuantumNumbers(term.n, term.l, term.m);
    tuple(term.coefficient, 2);
  }
  orbitalCoefficientNorm(producer.terms);
}

/** Reports a probability-norm claim only when the producer basis is distinct. */
export function orbitalNormalizationStatus(producer: OrbitalProducer): OrbitalNormalizationStatus {
  validateComplexProducer(producer);
  const states = new Set<string>();
  let duplicate = false;
  for (const term of producer.terms) {
    const key = `${term.n}/${term.l}/${term.m}`;
    if (states.has(key)) {
      duplicate = true;
    }
    states.add(key);
  }
  if (duplicate) {
    return 'uncertified';
  }
  const norm = orbitalCoefficientNorm(producer.terms);
  if (norm === 0) {
    return 'zero';
  }
  return Math.abs(norm - 1) <= 1e-10 ? 'normalized' : 'unnormalized';
}

/** Returns a new normalized producer; only distinct, nonzero bases can be normalized. */
export function normalizeOrbitalProducer(producer: OrbitalProducer): OrbitalProducer {
  validateComplexProducer(producer);
  const states = new Set<string>();
  for (const term of producer.terms) {
    const key = `${term.n}/${term.l}/${term.m}`;
    if (states.has(key)) {
      throw new Error('Cannot normalize duplicate orbital basis states');
    }
    states.add(key);
  }
  const norm = orbitalCoefficientNorm(producer.terms);
  if (norm === 0) {
    throw new Error('Cannot normalize zero orbital coefficients');
  }
  const scale = 1 / Math.sqrt(norm);
  return {
    ...producer,
    terms: producer.terms.map((term) => ({
      ...term,
      coefficient: [term.coefficient[0] * scale, term.coefficient[1] * scale] as const,
    })),
  };
}

export function complexUnits(producer: ComplexProducer): ComplexUnits {
  return producer.kind === 'orbital' ? 'a0^-3/2' : 'dimensionless';
}

/** Projects one already-reconstructed complex observation; phase is invalid at zero amplitude. */
export function projectComplexObservation(
  value: Complex,
  projection: ComplexProjection,
): Readonly<{ value: number; valid: boolean }> {
  tuple(value, 2);
  if (!projection) {
    throw new Error('Missing complex projection');
  }
  const [re, im] = value;
  if (projection.kind === 'density') {
    const density = re * re + im * im;
    if (!Number.isFinite(density)) {
      throw new Error('Density overflow');
    }
    return { value: density, valid: true };
  }
  if (projection.kind === 'phase') {
    return { value: re === 0 && im === 0 ? 0 : Math.atan2(im, re), valid: re !== 0 || im !== 0 };
  }
  if (projection.kind !== 'signed-amplitude') {
    throw new Error('Unknown complex projection');
  }
  finite(projection.referencePhase, 'Reference phase');
  // Re(psi * exp(-i*referencePhase)); sign is defined by the explicit reference phase.
  const signed = re * Math.cos(projection.referencePhase) + im * Math.sin(projection.referencePhase);
  if (!Number.isFinite(signed)) {
    throw new Error('Signed amplitude overflow');
  }
  return { value: signed, valid: true };
}

/** Validates resolved operands; tree membership and output references belong to the shared document. */
export function validateComplexReduction(
  units: readonly ComplexUnits[],
  reduction: ComplexReduction,
  projection: ComplexProjection,
): void {
  if (!['coherent-amplitude', 'incoherent-density'].includes(reduction)) {
    throw new Error('Unknown complex reduction');
  }
  if (!projection || !['density', 'phase', 'signed-amplitude'].includes(projection.kind)) {
    throw new Error('Invalid projection');
  }
  if (projection.kind === 'signed-amplitude') {
    finite(projection.referencePhase, 'Reference phase');
  }
  if (!Array.isArray(units)) {
    throw new Error('Missing operand units');
  }
  for (let i = 0; i < units.length; i++) {
    if (!['a0^-3/2', 'dimensionless'].includes(units[i]) || units[i] !== units[0]) {
      throw new Error('Complex composition requires matching amplitude units');
    }
  }
  if (reduction === 'incoherent-density' && projection.kind !== 'density') {
    throw new Error('Incoherent density has no amplitude or phase output');
  }
}
