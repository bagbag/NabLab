import type { VelocityReading } from './field-output';

/** A typed unary operator in a derive chain (docs/layered-view.md Model); `signed-amplitude` carries its phase. */
export type VelocityStep = Readonly<{ op: VelocityReading }>;
export type ComplexStep =
  | Readonly<{ op: 'density' | 'phase' }>
  | Readonly<{ op: 'signed-amplitude'; referencePhase: number }>;
export type Step = VelocityStep | ComplexStep;
/**
 * Steps only a layer's view-relative quantity takes in stage 2 (docs/layered-view.md): the display shaders derive
 * them from the subject's one evaluation, so no `FieldRef` stores them.
 */
export type DrawStep = Readonly<{ op: 'gradient' | 'direction' }>;
export type QuantityStep = Step | DrawStep;
/** `angle` is a wrapped phase; its native kind is `scalar`. */
export type QuantityType = 'scalar' | 'angle' | 'vector' | 'complex';
export type NativeKind = 'scalar' | 'vector' | 'complex';

/** Input and result type of each step; a step on any other input is refused. */
const stepTypes: Readonly<Record<QuantityStep['op'], Readonly<{ from: QuantityType; to: QuantityType }>>> = {
  magnitude: { from: 'vector', to: 'scalar' },
  divergence: { from: 'vector', to: 'scalar' },
  curl: { from: 'vector', to: 'scalar' },
  density: { from: 'complex', to: 'scalar' },
  phase: { from: 'complex', to: 'angle' },
  'signed-amplitude': { from: 'complex', to: 'scalar' },
  gradient: { from: 'scalar', to: 'vector' },
  direction: { from: 'vector', to: 'angle' },
};
const drawSteps: readonly string[] = ['gradient', 'direction'];

/** Whether `value` is a well-formed step (known op, finite reference phase where it has one). */
export function isStep(value: unknown): value is Step {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const step = value as { op?: unknown; referencePhase?: unknown };
  return (
    typeof step.op === 'string' &&
    Object.hasOwn(stepTypes, step.op) &&
    !drawSteps.includes(step.op) &&
    (step.op !== 'signed-amplitude' ||
      (typeof step.referencePhase === 'number' && Number.isFinite(step.referencePhase)))
  );
}

/** Whether `value` is a well-formed step of a layer's quantity: a `FieldRef` step or a drawing step. */
export function isQuantityStep(value: unknown): value is QuantityStep {
  return (
    isStep(value) ||
    (value !== null &&
      typeof value === 'object' &&
      drawSteps.includes((value as { op?: unknown }).op as string) &&
      Object.keys(value).length === 1)
  );
}

/** `type` after `steps`; undefined where a step refuses its input. */
export function typeAfter(
  type: QuantityType | undefined,
  steps: readonly QuantityStep[],
): QuantityType | undefined {
  for (const step of steps) {
    if (type === undefined || stepTypes[step.op].from !== type) {
      return undefined;
    }
    type = stepTypes[step.op].to;
  }
  return type;
}

/**
 * The type of an output after its derive chain; undefined where a step refuses its input. Only `named` outputs
 * take their native type from the stored `kind`; every other output fixes it.
 */
export function typeOf(
  ref: Readonly<{ output: string; kind?: NativeKind; derive?: readonly Step[] }>,
): QuantityType | undefined {
  return typeAfter(
    ref.output === 'velocity'
      ? 'vector'
      : ref.output === 'amplitude'
        ? 'complex'
        : ref.output === 'named'
          ? ref.kind
          : 'scalar',
    ref.derive ?? [],
  );
}

/**
 * What a layer draws, for the drawings-by-type table (docs/layered-view.md, Types and validity). Stage 2 offers no
 * default readings (Q4), so a drawing the table marks "default" is refused here.
 */
export type Drawing =
  | 'palette'
  | 'cyclic'
  | 'threshold-fill'
  | 'source-colors'
  | 'wave-phase'
  | 'relief'
  | 'contours'
  | 'arrows'
  | 'ribbons'
  | 'caustics'
  | 'analysis'
  | 'phase-singularities';
const accepted: Readonly<Record<Drawing, readonly QuantityType[]>> = {
  palette: ['scalar'],
  cyclic: ['angle'],
  'threshold-fill': ['scalar'],
  'source-colors': ['scalar'],
  'wave-phase': ['scalar'],
  relief: ['scalar'],
  contours: ['scalar'],
  arrows: ['vector'],
  ribbons: ['scalar', 'vector'],
  caustics: ['scalar'],
  analysis: ['scalar'],
  'phase-singularities': ['complex'],
};
const typeNames: Readonly<Record<QuantityType, string>> = {
  scalar: 'a scalar',
  angle: 'an angle',
  vector: 'a Flow',
  complex: 'a complex field',
};
/** Whether `drawing` can draw a quantity of `type`; an untyped quantity (a refused step) draws nothing. */
export function accepts(drawing: Drawing, type: QuantityType | undefined): boolean {
  return type !== undefined && accepted[drawing].includes(type);
}
/** Why `drawing` does not draw a quantity of `type`, or undefined when it does. */
export function reason(drawing: Drawing, type: QuantityType | undefined): string | undefined {
  if (accepts(drawing, type)) {
    return undefined;
  }
  if (type === undefined) {
    return 'This quantity does not apply to the shown output.';
  }
  return type === 'vector' && drawing === 'palette'
    ? 'A Flow is drawn by direction. Pick its speed, divergence or curl to shade it.'
    : `This drawing does not apply to ${typeNames[type]}.`;
}

/**
 * The native kind of a ref's result (an angle is a scalar): the one reader of what a ref was once asked to store.
 * Throws for a ref without a type (a refused step, a `named` ref without `kind`), so an unvalidated ref fails closed.
 */
export function kindOf(
  ref: Readonly<{ output: string; kind?: NativeKind; derive?: readonly Step[] }>,
): NativeKind {
  const type = typeOf(ref);
  if (type === undefined) {
    throw Error('Field reference has no type');
  }
  return type === 'angle' ? 'scalar' : type;
}
