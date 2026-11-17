import { isStep, typeOf, type ComplexStep, type VelocityStep } from './quantity';

export type ComplexProjection =
  | Readonly<{ kind: 'density' | 'phase' }>
  | Readonly<{ kind: 'signed-amplitude'; referencePhase: number }>;
/** Marching squares saddle rules, in the shader's ambiguity order (ms_cell). */
export const ambiguityRules = ['center', 'high', 'low', 'decider'] as const;
export type AmbiguityRule = (typeof ambiguityRules)[number];
/**
 * Speed, and the divergence and curl of a Flow: central differences of its velocity at the analysis lattice's half
 * spacing, in the program. Curl is positive counterclockwise as drawn (the screen is y down).
 */
export const velocityReadings = ['magnitude', 'divergence', 'curl'] as const;
export type VelocityReading = (typeof velocityReadings)[number];
/**
 * A grid row's own output, picked by `name` (fx-1s5qp): `output` is only the tag. The row declares each name once;
 * every other output keeps its fixed name in `output`, so saves that predate named outputs load unchanged.
 */
export type NamedScalarSelection = Readonly<{ kind: 'scalar'; output: 'named'; name: string }>;
export type NamedVectorSelection = Readonly<{ kind: 'vector'; output: 'named'; name: string }>;
export type ScalarSelection =
  | Readonly<{ kind: 'scalar'; output: 'value' | 'density' }>
  | NamedScalarSelection
  | Readonly<{ kind: 'scalar'; output: 'amplitude'; derive: readonly [ComplexStep] }>
  | Readonly<{ kind: 'scalar'; output: 'velocity'; derive: readonly [VelocityStep] }>;
export type VelocitySelection = Readonly<{ kind: 'vector'; output: 'velocity'; meaning: 'velocity' }>;
export type AmplitudeSelection = Readonly<{ kind: 'complex'; output: 'amplitude' }>;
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
  | 'world';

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
      source: FieldRef<VelocitySelection>;
      derive: readonly [Readonly<{ op: 'magnitude' }>];
    }>
  | Readonly<{ kind: 'ordered-reduction' }>;
export type FieldOutputDescriptor = Readonly<{
  ref: FieldRef;
  units: ScalarUnit | AmplitudeUnit;
  evaluation: 'analytic' | 'sampled';
  lattice: FieldLattice;
  reconstruction: FieldReconstruction;
  outside: 'unavailable';
  validity: 'finite' | 'phase-nonzero' | 'operand-validity';
}>;

/** The reference phase of a signed amplitude output; undefined for any other output. */
export function referencePhaseOf(ref: FieldRef): number | undefined {
  const step = 'derive' in ref ? ref.derive[0] : undefined;
  return step?.op === 'signed-amplitude' ? step.referencePhase : undefined;
}
/** Whether the output is signed about zero (signed amplitude, divergence, curl), so a diverging palette marks it. */
export function pivotsAtZero(ref: FieldRef): boolean {
  const op = 'derive' in ref ? ref.derive[0].op : undefined;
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
  const step = 'derive' in ref ? ref.derive[0] : undefined;
  return JSON.stringify([
    ref.object,
    ref.kind,
    ref.output,
    step?.op ?? null,
    step?.op === 'signed-amplitude' ? step.referencePhase : null,
    // Only named outputs add an element, so the keys of every other output are unchanged.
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
  if ((kind !== 'scalar' && kind !== 'vector' && kind !== 'complex') || value.projection !== undefined) {
    throw Error('Unsupported output kind, port or derive chain');
  }
  // Named outputs take no steps yet; every other output takes at most one, whose result type is the stored kind.
  const steps = derive === undefined ? [] : derive;
  const named =
    output === 'named' &&
    kind !== 'complex' &&
    typeof value.name === 'string' &&
    value.name &&
    value.name.length <= 64 &&
    derive === undefined;
  const fixed =
    (output === 'value' || output === 'density' || output === 'velocity' || output === 'amplitude') &&
    Array.isArray(steps) &&
    // A present chain is exactly one step (readers take `derive[0]`); an absent one is the output as is.
    (derive === undefined || steps.length === 1) &&
    steps.every(isStep) &&
    (kind !== 'vector' || (output === 'velocity' && value.meaning === 'velocity')) &&
    typeOf({ output, kind, derive: steps }) === (steps.length && steps[0].op === 'phase' ? 'angle' : kind);
  if (!named && !fixed) {
    throw Error('Unsupported output kind, port or derive chain');
  }
}
