import type { VelocityReading } from './field-output';

/** A typed unary operator in a derive chain (docs/layered-view.md Model); `signed-amplitude` carries its phase. */
export type VelocityStep = Readonly<{ op: VelocityReading }>;
export type ComplexStep =
  | Readonly<{ op: 'density' | 'phase' }>
  | Readonly<{ op: 'signed-amplitude'; referencePhase: number }>;
export type Step = VelocityStep | ComplexStep;
/** `angle` is a wrapped phase; its native kind is `scalar`. */
export type QuantityType = 'scalar' | 'angle' | 'vector' | 'complex';
export type NativeKind = 'scalar' | 'vector' | 'complex';

/** Input and result type of each step; a step on any other input is refused. */
const stepTypes: Readonly<Record<Step['op'], Readonly<{ from: QuantityType; to: QuantityType }>>> = {
  magnitude: { from: 'vector', to: 'scalar' },
  divergence: { from: 'vector', to: 'scalar' },
  curl: { from: 'vector', to: 'scalar' },
  density: { from: 'complex', to: 'scalar' },
  phase: { from: 'complex', to: 'angle' },
  'signed-amplitude': { from: 'complex', to: 'scalar' },
};

/** Whether `value` is a well-formed step (known op, finite reference phase where it has one). */
export function isStep(value: unknown): value is Step {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const step = value as { op?: unknown; referencePhase?: unknown };
  return (
    typeof step.op === 'string' &&
    Object.hasOwn(stepTypes, step.op) &&
    (step.op !== 'signed-amplitude' ||
      (typeof step.referencePhase === 'number' && Number.isFinite(step.referencePhase)))
  );
}

/**
 * The type of an output after its derive chain; undefined where a step refuses its input. Only `named` outputs
 * take their native type from the stored `kind`; every other output fixes it.
 */
export function typeOf(
  ref: Readonly<{ output: string; kind?: NativeKind; derive?: readonly Step[] }>,
): QuantityType | undefined {
  let type: QuantityType | undefined =
    ref.output === 'velocity'
      ? 'vector'
      : ref.output === 'amplitude'
        ? 'complex'
        : ref.output === 'named'
          ? ref.kind
          : 'scalar';
  if (type === undefined) {
    return undefined;
  }
  for (const step of ref.derive ?? []) {
    const types = stepTypes[step.op];
    if (types.from !== type) {
      return undefined;
    }
    type = types.to;
  }
  return type;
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
