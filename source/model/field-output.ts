import {
  isStep,
  typeOf,
  vectorReadings,
  type ComplexStep,
  type VectorSelectionStep,
  type VectorProjection,
  type VectorReading,
} from './quantity';

export type ComplexProjection =
  | Readonly<{ kind: 'density' | 'density-influence' | 'phase' }>
  | Readonly<{ kind: 'signed-amplitude'; referencePhase: number }>;
/** Marching squares saddle rules, in the shader's ambiguity order (ms_cell). */
export const ambiguityRules = ['center', 'high', 'low', 'decider'] as const;
export type AmbiguityRule = (typeof ambiguityRules)[number];
/** Central-difference readings of a vector on the analysis lattice; curl is positive counterclockwise (screen y down). */
export const velocityReadings = vectorReadings;
export type VelocityReading = VectorReading;
/**
 * A grid row's own output, picked by `name` (fx-1s5qp): `output` is only the tag. The row declares each name once;
 * every other output keeps its fixed name in `output`, so saves that predate named outputs load unchanged.
 */
export type NamedScalarSelection = Readonly<{
  kind: 'scalar';
  output: 'named';
  name: string;
  derive?: undefined;
}>;
export type NamedVectorSelection = Readonly<{
  kind: 'vector';
  output: 'named';
  name: string;
  derive?: readonly [VectorSelectionStep];
}>;
export type ScalarSelection =
  | Readonly<{ output: 'value' | 'density'; derive?: undefined }>
  | Readonly<{ output: 'value'; derive: readonly [Readonly<{ op: 'shape-influence' }>] }>
  | NamedScalarSelection
  | Readonly<{ output: 'amplitude'; derive: readonly [ComplexStep] }>
  | Readonly<{ output: 'velocity'; derive: readonly [VectorSelectionStep] }>;
export type VelocitySelection = Readonly<{ output: 'velocity'; meaning: 'velocity'; derive?: undefined }>;
export type AmplitudeSelection = Readonly<{ output: 'amplitude'; derive?: undefined }>;
export type FieldSelection = ScalarSelection | VelocitySelection | NamedVectorSelection | AmplitudeSelection;

/** The name a grid row publishes an output under: the declared name of a named output, else its fixed `output`. */
export function outputName(selection: Readonly<{ output: string; name?: string }>): string {
  return selection.output === 'named' ? selection.name! : selection.output;
}
export type FieldRef<S extends FieldSelection = FieldSelection> = S & Readonly<{ object: string }>;
export type AmplitudeUnit = 'dimensionless' | 'a0^-3/2';
/** `world` is a signed depth in world units, positive inside a shape (fx-wnf). */
export type ScalarUnit =
  | 'dimensionless'
  | 'a0^-3/2'
  | 'a0^-3'
  | 'radian'
  | 'world/scene-second'
  | '1/scene-second'
  | '1/world'
  | 'world';

/** Units after a vector reading; spatial derivatives divide by world units. */
export function vectorReadingUnits(units: ScalarUnit, reading: VectorProjection): ScalarUnit {
  if (reading === 'direction') {
    return 'radian';
  }
  if (reading === 'magnitude') {
    return units;
  }
  return units === 'world/scene-second' ? '1/scene-second' : '1/world';
}

/** The density's cell step in world units, and an id that changes only when it does; the grid's range is not published. */
export type FieldLattice = Readonly<{ id: number; h: number }>;
export type FieldReconstruction =
  | Readonly<{ kind: 'component-bilinear'; components: 1 | 2 }>
  | Readonly<{
      kind: 'after-reconstruction';
      source: FieldRef<AmplitudeSelection>;
      derive: readonly [ComplexStep];
    }>
  | Readonly<{
      kind: 'after-reconstruction';
      source: FieldRef<VelocitySelection | NamedVectorSelection>;
      derive: readonly [Readonly<{ op: 'magnitude' | 'direction' }>];
    }>
  | Readonly<{ kind: 'ordered-reduction' }>;
export type FieldOutputDescriptor = Readonly<{
  ref: FieldRef;
  units: ScalarUnit | AmplitudeUnit;
  evaluation: 'analytic' | 'sampled';
  lattice: FieldLattice;
  reconstruction: FieldReconstruction;
  outside: 'unavailable';
  validity: 'finite' | 'nonzero-magnitude' | 'operand-validity';
}>;

/** The reference phase of a signed amplitude output; undefined for any other output. */
export function referencePhaseOf(ref: FieldRef): number | undefined {
  const step = ref.derive?.[0];
  return step?.op === 'signed-amplitude' ? step.referencePhase : undefined;
}
/** Whether the output reads a complex output's phase: the amplitude itself (drawn as phase × density), its phase or its signed amplitude. */
export function readsPhase(ref: FieldRef): boolean {
  const op = ref.derive?.[0].op;
  return ref.output === 'amplitude' && (op === undefined || op === 'phase' || op === 'signed-amplitude');
}
/** Whether the output is signed about zero (signed amplitude, divergence, curl), so a diverging palette marks it. */
export function pivotsAtZero(ref: FieldRef): boolean {
  const op = ref.derive?.[0].op;
  return op === 'signed-amplitude' || op === 'divergence' || op === 'curl';
}
/** A signed amplitude output projected at `referencePhase`; any other output as is. */
export function atReferencePhase(ref: FieldRef, referencePhase: number): FieldRef {
  return referencePhaseOf(ref) === undefined
    ? ref
    : ({ ...ref, derive: [{ op: 'signed-amplitude', referencePhase }] } as FieldRef);
}
/** Stable across object-key ordering; derive parameters are part of the output identity. */
export function fieldRefKey(ref: FieldRef): string {
  const step = ref.derive?.[0];
  return JSON.stringify([
    ref.object,
    ref.output,
    step?.op ?? null,
    step?.op === 'signed-amplitude' ? step.referencePhase : null,
    // The kind is no part of the key: the output fixes it, and a row declares each name once.
    ...(ref.output === 'named' ? [ref.name] : []),
  ]);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Port shape only; the document owner also resolves object identity, availability and units. */
export function validateFieldRef(value: unknown): asserts value is FieldRef {
  if (!record(value) || typeof value.object !== 'string' || !value.object || value.object.length > 128) {
    throw Error('Output reference requires a nonempty object id of at most 128 characters');
  }
  const { kind, output, derive } = value;
  if (value.projection !== undefined) {
    throw Error('Unsupported output kind, port or derive chain');
  }
  // Only a named output stores its kind; every other output fixes it, so a stored one is refused (fx-hrf4y).
  // Named outputs take no steps yet; every other output takes at most one, which gives its result type.
  const steps = derive === undefined ? [] : derive;
  const named =
    output === 'named' &&
    (kind === 'scalar' || kind === 'vector') &&
    typeof value.name === 'string' &&
    value.name &&
    value.name.length <= 64 &&
    (derive === undefined ||
      (kind === 'vector' &&
        Array.isArray(steps) &&
        steps.length === 1 &&
        isStep(steps[0]) &&
        (vectorReadings.includes((steps[0] as { op: VectorReading }).op) ||
          (steps[0] as { op: string }).op === 'direction')));
  const fixed =
    kind === undefined &&
    (output === 'value' || output === 'density' || output === 'velocity' || output === 'amplitude') &&
    Array.isArray(steps) &&
    // A present chain is exactly one step (readers take `derive[0]`); an absent one is the output as is.
    (derive === undefined || steps.length === 1) &&
    steps.every(isStep) &&
    (output !== 'velocity' || derive !== undefined || value.meaning === 'velocity') &&
    typeOf({ output, derive: steps }) !== undefined;
  if (!named && !fixed) {
    throw Error('Unsupported output kind, port or derive chain');
  }
}
