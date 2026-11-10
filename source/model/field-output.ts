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
  | Readonly<{ kind: 'scalar'; output: 'amplitude'; projection: ComplexProjection }>
  | Readonly<{ kind: 'scalar'; output: 'velocity'; projection: Readonly<{ kind: VelocityReading }> }>;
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
      projection: ComplexProjection;
    }>
  | Readonly<{
      kind: 'after-reconstruction';
      source: FieldRef<VelocitySelection>;
      projection: Readonly<{ kind: 'magnitude' }>;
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
  return ref.kind === 'scalar' && ref.output === 'amplitude' && ref.projection.kind === 'signed-amplitude'
    ? ref.projection.referencePhase
    : undefined;
}
/** Whether the output is signed about zero (signed amplitude, divergence, curl), so a diverging palette marks it. */
export function pivotsAtZero(ref: FieldRef): boolean {
  return (
    referencePhaseOf(ref) !== undefined ||
    (ref.kind === 'scalar' &&
      ref.output === 'velocity' &&
      (ref.projection.kind === 'divergence' || ref.projection.kind === 'curl'))
  );
}
/** A signed amplitude output projected at `referencePhase`; any other output as is. */
export function atReferencePhase(ref: FieldRef, referencePhase: number): FieldRef {
  return referencePhaseOf(ref) === undefined
    ? ref
    : ({ ...ref, projection: { kind: 'signed-amplitude', referencePhase } } as FieldRef);
}
/** Stable across object-key ordering; projection parameters are part of the output identity. */
export function fieldRefKey(ref: FieldRef): string {
  return JSON.stringify([
    ref.object,
    ref.kind,
    ref.output,
    'projection' in ref ? ref.projection.kind : null,
    'projection' in ref && ref.projection.kind === 'signed-amplitude' ? ref.projection.referencePhase : null,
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
  if (value.kind === 'complex' && value.output === 'amplitude' && value.projection === undefined) {
    return;
  }
  if (
    (value.kind === 'scalar' || value.kind === 'vector') &&
    value.output === 'named' &&
    typeof value.name === 'string' &&
    value.name &&
    value.name.length <= 64 &&
    value.projection === undefined
  ) {
    return;
  }
  if (
    value.kind === 'vector' &&
    value.output === 'velocity' &&
    value.meaning === 'velocity' &&
    value.projection === undefined
  ) {
    return;
  }
  if (value.kind === 'scalar') {
    if ((value.output === 'value' || value.output === 'density') && value.projection === undefined) {
      return;
    }
    const projection = value.projection;
    if (record(projection)) {
      if (value.output === 'velocity' && velocityReadings.some((reading) => reading === projection.kind)) {
        return;
      }
      if (value.output === 'amplitude') {
        if (projection.kind === 'density' || projection.kind === 'phase') {
          return;
        }
        if (
          projection.kind === 'signed-amplitude' &&
          typeof projection.referencePhase === 'number' &&
          Number.isFinite(projection.referencePhase)
        ) {
          return;
        }
      }
    }
  }
  throw Error('Unsupported output kind, port or scalar projection');
}
