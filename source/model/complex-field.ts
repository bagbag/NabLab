import type { FieldObjectDefinition } from './field-document';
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
export type EmitterWaveform =
  | Readonly<{ kind: 'steady' }>
  /** Ricker wavelet peaking at the emitter's frequency. */
  | Readonly<{ kind: 'pulse' }>
  | Readonly<{ kind: 'burst'; cycles: number }>
  /** Linear sweep from the emitter's frequency to endFrequency over duration scene seconds. */
  | Readonly<{ kind: 'chirp'; endFrequency: number; duration: number }>;
/** A point source in open space; its signal and exact field live in model/emitter.ts and fields/emitter.wgsl. */
export type EmitterProducer = Readonly<{
  kind: 'emitter';
  waveform: EmitterWaveform;
  /** Cycles per scene second: the steady and burst carrier, the pulse's peak, the chirp's start. */
  frequency: number;
  /** Source strength; the exact steady field is (i/4c0²)·H0(kr)·amplitude·e^(−iωt). */
  amplitude: Complex;
  /** Radians per scene second added to the signal's phase (beam steering), so the carrier is 2π·frequency − phaseRate. */
  phaseRate: number;
  /** Scene second at which the signal starts. */
  start: number;
  /** Exact-view samples per shortest emitted wavelength and period, 1–32; below 8 it reads as approximate. */
  detail: number;
}>;
export type ComplexProducer = OrbitalProducer | WaveProducer | EmitterProducer;
export type ComplexUnits = AmplitudeUnit;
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

/** The longest burst or chirp in carrier cycles; it bounds the exact view's time samples per point. */
export const maxEmitterCycles = 32;
export const maxEmitterDetail = 32;
/** Detail below this reads as approximate (fx-raoqd). */
export const approximateEmitterDetail = 8;

export function validateEmitterProducer(producer: EmitterProducer): void {
  const { waveform } = producer;
  tuple(producer.amplitude, 2);
  finite(producer.frequency, 'Emitter frequency');
  finite(producer.phaseRate, 'Emitter phase rate');
  finite(producer.start, 'Emitter start');
  if (!Number.isInteger(producer.detail) || producer.detail < 1 || producer.detail > maxEmitterDetail) {
    throw new Error(`Emitter detail must be an integer in 1–${maxEmitterDetail}`);
  }
  if (producer.frequency <= 0) {
    throw new Error('Emitter frequency must be positive');
  }
  const carrier = (frequency: number) => 2 * Math.PI * frequency - producer.phaseRate;
  if (waveform?.kind === 'steady') {
    // Unbounded in time; its lattice samples the steady formula.
  } else if (waveform?.kind === 'pulse') {
    // No carrier to reverse; the phase rate turns the pulse, at most 32 times over its 3 periods.
    if ((3 * Math.abs(producer.phaseRate)) / (2 * Math.PI * producer.frequency) > maxEmitterCycles) {
      throw new Error(`Pulse phase rate must turn it at most ${maxEmitterCycles} times`);
    }
  } else if (waveform?.kind === 'burst') {
    finite(waveform.cycles, 'Burst cycles');
    if (waveform.cycles < 1 || waveform.cycles > maxEmitterCycles) {
      throw new Error(`Burst cycles must lie in 1–${maxEmitterCycles}`);
    }
  } else if (waveform?.kind === 'chirp') {
    finite(waveform.endFrequency, 'Chirp end frequency');
    finite(waveform.duration, 'Chirp duration');
    if (waveform.endFrequency <= 0 || carrier(waveform.endFrequency) <= 0 || waveform.duration <= 0) {
      throw new Error('Chirp needs a positive end carrier and duration');
    }
    if (
      (waveform.duration * Math.max(carrier(producer.frequency), carrier(waveform.endFrequency))) /
        (2 * Math.PI) >
      maxEmitterCycles
    ) {
      throw new Error(`Chirp must last at most ${maxEmitterCycles} periods of its top carrier`);
    }
  } else {
    throw new Error('Unknown emitter waveform');
  }
  // A carrier at or below zero would turn the outgoing wave around; the steady formula has no such branch.
  if (waveform.kind !== 'pulse' && carrier(producer.frequency) <= 0) {
    throw new Error('Emitter phase rate must stay below 2π·frequency');
  }
}

/** A fresh emitter with its keys in one order, so copies compare by their JSON. */
export function copyEmitterProducer(producer: EmitterProducer): EmitterProducer {
  const w = producer.waveform;
  return {
    kind: 'emitter',
    waveform:
      w.kind === 'burst'
        ? { kind: 'burst', cycles: w.cycles }
        : w.kind === 'chirp'
          ? { kind: 'chirp', endFrequency: w.endFrequency, duration: w.duration }
          : { kind: w.kind },
    frequency: producer.frequency,
    amplitude: [producer.amplitude[0], producer.amplitude[1]],
    phaseRate: producer.phaseRate,
    start: producer.start,
    detail: producer.detail,
  };
}

/** Structural and finite-input validation; coefficient norm is deliberately not an admission gate. */
export function validateComplexProducer(producer: ComplexProducer): void {
  if (!producer || typeof producer !== 'object') {
    throw new Error('Missing complex producer');
  }
  if (producer.kind === 'emitter') {
    validateEmitterProducer(producer);
    return;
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

/** The plane a slice cuts: unit normal with its first nonzero component positive, and the origin's depth along it. */
function slicePlane(slice: OrbitalSlice): Readonly<{ normal: Vec3; depth: number }> {
  const [r, u] = [slice.right, slice.up];
  const cross = [r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]],
    length = Math.hypot(...cross),
    sign = Math.sign(cross.find((c) => Math.abs(c) > 1e-9 * length) ?? 1),
    normal = cross.map((c) => (sign * c) / length) as unknown as Vec3;
  return { normal, depth: normal.reduce((sum, c, i) => sum + c * slice.originBohr[i], 0) };
}
/**
 * What the picture of these orbitals is: "xy slice, z = 0 a0" for an axis-aligned plane, "oblique slice",
 * "slices differ" when they cut different planes, undefined without orbitals. Slices, not projections, so the
 * caption says so (docs/architecture.md "Typed composition").
 */
export function sliceCaption(slices: readonly OrbitalSlice[]): string | undefined {
  if (!slices.length) {
    return undefined;
  }
  const planes = slices.map(slicePlane),
    [{ normal, depth }] = planes,
    near = (a: number, b: number) => Math.abs(a - b) <= 1e-9;
  if (
    planes.some((plane) => !plane.normal.every((c, i) => near(c, normal[i])) || !near(plane.depth, depth))
  ) {
    return 'slices differ';
  }
  const axis = normal.findIndex((c) => near(Math.abs(c), 1));
  if (axis < 0) {
    return 'oblique slice';
  }
  const names = ['x', 'y', 'z'];
  return `${names.filter((_, i) => i !== axis).join('')} slice, ${names[axis]} = ${Number(depth.toPrecision(3))} a0`;
}
/** The slice caption of the orbitals an output reads: the referenced object and everything under it. */
export function outputSliceCaption(root: FieldObjectDefinition, object: string): string | undefined {
  const find = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
    node.id === object ? node : node.kind === 'group' ? node.children.map(find).find(Boolean) : undefined;
  const slices = (node: FieldObjectDefinition): OrbitalSlice[] =>
    node.kind === 'group'
      ? node.children.flatMap(slices)
      : node.kind === 'complex-field' && node.producer.kind === 'orbital'
        ? [node.producer.slice]
        : [];
  const node = find(root);
  return node && sliceCaption(slices(node));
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
