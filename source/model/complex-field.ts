import { emitterTiming } from './emitter';
import type { FieldObjectDefinition } from './field-document';
import type { AmplitudeUnit, ComplexProjection } from './field-output';

export type { ComplexProjection } from './field-output';

export type Vec3 = readonly [number, number, number];
export type Complex = readonly [number, number];
export type Axes3 = readonly [Vec3, Vec3, Vec3];
export type OrbitalTerm = Readonly<{ n: number; l: number; m: number; coefficient: Complex }>;
/** Where the screen cuts the atom: the screen is the slice, so `originBohr` is the atom's offset in the screen's chart and its z the depth. */
export type OrbitalSlice = Readonly<{
  originBohr: Vec3;
  bohrPerLocalUnit: number;
}>;
export type OrbitalProducer = Readonly<{
  kind: 'orbital';
  terms: readonly OrbitalTerm[];
  slice: OrbitalSlice;
  /** Proper basis: orbital-local axes expressed in the screen's chart (x right, y up, z toward the viewer), the one 3D turn. */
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
/** Scene seconds between the starts of a non-steady waveform's pulses; absent or 0 sends it once, else at least its length. */
type Repeats = Readonly<{ repeat?: number }>;
export type EmitterWaveform =
  | Readonly<{ kind: 'steady' }>
  /** Ricker wavelet peaking at the emitter's frequency. */
  | Readonly<{ kind: 'pulse' } & Repeats>
  | Readonly<{ kind: 'burst'; cycles: number } & Repeats>
  /** Linear sweep from the emitter's frequency to endFrequency over duration scene seconds. */
  | Readonly<{ kind: 'chirp'; endFrequency: number; duration: number } & Repeats>;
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
export const defaultOrbitalSlice: OrbitalSlice = { originBohr: [0, 0, 0], bohrPerLocalUnit: 16 };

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
  if (waveform.kind !== 'steady' && waveform.repeat !== undefined) {
    finite(waveform.repeat, 'Emitter repeat');
    if (waveform.repeat < 0 || (waveform.repeat > 0 && waveform.repeat < emitterTiming(producer).window)) {
      throw new Error('Emitter repeat must be 0 (once) or at least the signal length');
    }
  }
  // A carrier at or below zero would turn the outgoing wave around; the steady formula has no such branch.
  if (waveform.kind !== 'pulse' && carrier(producer.frequency) <= 0) {
    throw new Error('Emitter phase rate must stay below 2π·frequency');
  }
}

/** The emitter at another frequency; the silence between its pulses keeps its length in periods. */
export function emitterAt(producer: EmitterProducer, frequency: number): EmitterProducer {
  const { waveform } = producer;
  const next = { ...producer, frequency };
  return waveform.kind === 'steady' || !waveform.repeat || !(frequency > 0)
    ? next
    : {
        ...next,
        waveform: {
          ...waveform,
          repeat: Math.max((waveform.repeat * producer.frequency) / frequency, emitterTiming(next).window),
        },
      };
}

/** A fresh emitter with its keys in one order, so copies compare by their JSON. */
export function copyEmitterProducer(producer: EmitterProducer): EmitterProducer {
  const w = producer.waveform,
    repeat = w.kind !== 'steady' && w.repeat ? { repeat: w.repeat } : {};
  return {
    kind: 'emitter',
    waveform:
      w.kind === 'burst'
        ? { kind: 'burst', cycles: w.cycles, ...repeat }
        : w.kind === 'chirp'
          ? { kind: 'chirp', endFrequency: w.endFrequency, duration: w.duration, ...repeat }
          : { kind: w.kind, ...repeat },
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

/** Tilt, Turn and the in-plane remainder, in radians; `orientation` is Rz(turn)·Rx(tilt)·Rz(spin). */
export type OrbitalAngles = Readonly<{ tilt: number; turn: number; spin: number }>;
/** The orientation's rows are the orbital axes in the screen chart: Tilt tips the atom's axis out of the screen, Turn spins the atom about its own axis. */
export function orientationFromAngles({ tilt, turn, spin }: OrbitalAngles): Axes3 {
  const [ct, st, ca, sa, ce, se] = [
    Math.cos(tilt),
    Math.sin(tilt),
    Math.cos(turn),
    Math.sin(turn),
    Math.cos(spin),
    Math.sin(spin),
  ];
  const r0 = [ce, -se, 0],
    r1 = [ct * se, ct * ce, -st];
  // Quarter turns land on exact 0 and ±1, not on trig rounding (6e-17), so a pick is an aligned orientation.
  const exact = (rows: number[][]) => rows.map((row) => row.map((v) => (Math.abs(v) < 1e-15 ? 0 : v)));
  return exact([
    [ca * r0[0] - sa * r1[0], ca * r0[1] - sa * r1[1], -sa * r1[2]],
    [sa * r0[0] + ca * r1[0], sa * r0[1] + ca * r1[1], ca * r1[2]],
    [st * se, st * ce, ct],
  ]) as unknown as Axes3;
}
/** Inverse of `orientationFromAngles`: tilt in [0, π]; at tilt 0 or π Turn and spin are one angle, which Turn takes. */
export function orientationAngles(axes: Axes3): OrbitalAngles {
  const tilt = Math.acos(Math.max(-1, Math.min(1, axes[2][2])));
  if (Math.sin(tilt) < 1e-9) {
    return { tilt, turn: Math.atan2(axes[1][0], axes[0][0]), spin: 0 };
  }
  return { tilt, turn: Math.atan2(axes[0][2], -axes[1][2]), spin: Math.atan2(axes[2][0], axes[2][1]) };
}

/** The first pictures Add offers (fx-fj837): 2p m=0 side on (two lobes and a node line), the 2p m=+1 ring, a 1s blob. */
export const orbitalPresets = {
  'orbital-2p': {
    name: '2p orbital',
    terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] }],
    orientation: [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
  },
  'orbital-ring': {
    name: '2p ring',
    terms: [{ n: 2, l: 1, m: 1, coefficient: [1, 0] }],
    orientation: identityOrbitalOrientation,
  },
  'orbital-1s': {
    name: '1s orbital',
    terms: [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
    orientation: identityOrbitalOrientation,
  },
} as const satisfies Record<
  string,
  Readonly<{ name: string; terms: readonly OrbitalTerm[]; orientation: Axes3 }>
>;

/**
 * Bohr per local unit and frame size for a new orbital: beside other orbitals the first one's, else the scale that
 * shows these terms whole, a view half-width of 3n² Bohr for the highest n (the mean radius is about n²).
 */
export function newOrbitalScale(
  terms: readonly OrbitalTerm[],
  among: FieldObjectDefinition,
): Readonly<{ bohrPerLocalUnit: number; size: number }> {
  const beside = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
    node.kind === 'group'
      ? node.children.map(beside).find(Boolean)
      : node.kind === 'complex-field' && node.producer.kind === 'orbital'
        ? node
        : undefined;
  const found = beside(among);
  if (found?.kind === 'complex-field' && found.producer.kind === 'orbital') {
    return { bohrPerLocalUnit: found.producer.slice.bohrPerLocalUnit, size: found.frame.size };
  }
  return { bohrPerLocalUnit: 6 * Math.max(...terms.map((term) => term.n)) ** 2, size: 1 };
}

/**
 * Sets Tilt and/or Turn and moves any in-plane spin out of the orientation into the canvas rotation, so the picture
 * changes only by the angle edited (fx-0ghf8). Packing reads M·(o + Rz(rotation)·q): a spin σ in M = M0·Rz(σ) is
 * M0·(Rz(σ)·o + Rz(σ + rotation)·q), so the offset turns by σ in the screen plane and the frame rotation gains σ.
 */
export function retiltOrbital(
  producer: OrbitalProducer,
  frameRotation: number,
  next: Partial<Pick<OrbitalAngles, 'tilt' | 'turn'>>,
): Readonly<{ producer: OrbitalProducer; rotation: number }> {
  const angles = { ...orientationAngles(producer.orientation), ...next },
    { spin } = angles,
    [x, y, z] = producer.slice.originBohr,
    [cos, sin] = [Math.cos(spin), Math.sin(spin)];
  return {
    producer: {
      ...producer,
      orientation: orientationFromAngles({ ...angles, spin: 0 }),
      slice:
        spin === 0
          ? producer.slice
          : { ...producer.slice, originBohr: [cos * x - sin * y, sin * x + cos * y, z] },
    },
    rotation: frameRotation + spin,
  };
}

type SlicedOrbital = Pick<OrbitalProducer, 'slice' | 'orientation'>;
/** The plane the screen cuts in the orbital's own axes: unit normal with its first nonzero component positive, and the depth along it. */
function slicePlane({ slice, orientation }: SlicedOrbital): Readonly<{ normal: Vec3; depth: number }> {
  const column = [orientation[0][2], orientation[1][2], orientation[2][2]],
    sign = Math.sign(column.find((c) => Math.abs(c) > 1e-9) ?? 1),
    normal = column.map((c) => sign * c) as unknown as Vec3;
  return { normal, depth: sign * slice.originBohr[2] };
}
/**
 * What the picture of these orbitals is: "xy slice, z = 0 a0" for an axis-aligned cut of the atom, "oblique slice",
 * "slices differ" when they cut different planes, undefined without orbitals. Slices, not projections, so the
 * caption says so (docs/architecture.md "Typed composition").
 */
export function sliceCaption(orbitals: readonly SlicedOrbital[]): string | undefined {
  if (!orbitals.length) {
    return undefined;
  }
  const planes = orbitals.map(slicePlane),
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
  const orbitals = (node: FieldObjectDefinition): SlicedOrbital[] =>
    node.kind === 'group'
      ? node.children.flatMap(orbitals)
      : node.kind === 'complex-field' && node.producer.kind === 'orbital'
        ? [node.producer]
        : [];
  const node = find(root);
  return node && sliceCaption(orbitals(node));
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
  if (projection.kind === 'density' || projection.kind === 'density-influence') {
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
