export const vectorReadings = ['magnitude', 'divergence', 'curl'] as const;
export type VectorReading = (typeof vectorReadings)[number];
/** Pointwise angle of a native vector; unlike its scalar readings, it remains an angle quantity. */
export type DirectionStep = Readonly<{ op: 'direction' }>;
export type VectorProjection = VectorReading | DirectionStep['op'];
export type VectorSelectionStep = VelocityStep | DirectionStep;

/** A typed unary operator in a derive chain (docs/layered-view.md Model); `signed-amplitude` carries its phase. */
export type VelocityStep = Readonly<{ op: VectorReading }>;
export type ComplexStep =
  | Readonly<{ op: 'density' | 'density-influence' | 'phase' }>
  | Readonly<{ op: 'signed-amplitude'; referencePhase: number }>;
export type Step = VectorSelectionStep | ComplexStep | Readonly<{ op: 'shape-influence' }>;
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
  'density-influence': { from: 'complex', to: 'scalar' },
  'shape-influence': { from: 'scalar', to: 'scalar' },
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
    (!drawSteps.includes(step.op) || step.op === 'direction') &&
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
  if (ref.output === 'named' && ref.kind !== 'vector' && ref.derive?.length) {
    return undefined;
  }
  return typeAfter(
    ref.output === 'velocity' || (ref.output === 'named' && ref.kind === 'vector')
      ? 'vector'
      : ref.output === 'amplitude'
        ? 'complex'
        : ref.output === 'named'
          ? ref.kind
          : 'scalar',
    ref.derive ?? [],
  );
}

/** What a Field layer paints; the Look panel's Shading choices. */
export const fieldDraws = [
  'palette',
  'smoke',
  'fire',
  'schlieren',
  'water',
  'sea',
  'threshold-fill',
  'source-colors',
  'wave-phase',
  'cyclic',
] as const;
export type FieldDraw = (typeof fieldDraws)[number];
/** What a layer draws, for the drawings-by-type table (docs/layered-view.md, Types and validity). */
export type Drawing =
  | FieldDraw
  | 'relief'
  | 'contours'
  | 'arrows'
  | 'ribbons'
  | 'caustics'
  | 'analysis'
  | 'phase-singularities';
const accepted: Readonly<Record<Drawing, readonly QuantityType[]>> = {
  palette: ['scalar'],
  smoke: ['scalar'],
  fire: ['scalar'],
  schlieren: ['scalar'],
  water: ['scalar'],
  sea: ['scalar'],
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
  scalar: 'a value at each point',
  angle: 'an angle',
  vector: 'a Flow',
  complex: 'a complex field',
};
/** Each drawing's name in the panel and in reasons. */
export const drawingNames: Readonly<Record<Drawing, string>> = {
  palette: 'Color heatmap',
  smoke: 'Smoke',
  fire: 'Fire',
  schlieren: 'Schlieren',
  water: 'Water',
  sea: 'Real water',
  cyclic: 'Cyclic shading',
  'threshold-fill': 'Threshold fill',
  'source-colors': 'Source colors',
  'wave-phase': 'Wave phase',
  relief: 'Relief',
  contours: 'Contours',
  arrows: 'Arrows',
  ribbons: 'Ribbons',
  caustics: 'Caustics',
  analysis: 'Analysis',
  'phase-singularities': 'Phase singularities',
};
/** The readings a drawing that needs a value takes of a Flow or a complex field: its speed, its density. */
const valueReadings: Readonly<Partial<Record<QuantityType, readonly QuantityStep[]>>> = {
  vector: [{ op: 'magnitude' }],
  complex: [{ op: 'density' }],
};
/** The readings the cyclic drawing colours: a slope's direction, a Flow's direction, a complex phase. */
const cyclicReadings: Readonly<Partial<Record<QuantityType, readonly QuantityStep[]>>> = {
  scalar: [{ op: 'gradient' }, { op: 'direction' }],
  vector: [{ op: 'direction' }],
  complex: [{ op: 'phase' }],
  angle: [],
};
/** Drawings that read the subject's own sources or wave formulas: no step makes another quantity drawable. */
const subjectOnly: readonly Drawing[] = ['source-colors', 'wave-phase'];
/**
 * The steps that make `drawing` draw a subject of `type` (docs/layered-view.md, Q4: stored on apply), or undefined
 * where no step bridges, the one case a layer stays undrawn with its reason (fx-kld5j). Empty: the subject itself.
 */
export function defaultReading(
  drawing: Drawing,
  type: QuantityType | undefined,
): readonly QuantityStep[] | undefined {
  if (type === undefined) {
    return undefined;
  }
  if (drawing === 'cyclic') {
    return cyclicReadings[type];
  }
  if (accepts(drawing, type)) {
    return [];
  }
  if (drawing === 'arrows') {
    return type === 'scalar' ? [{ op: 'gradient' }] : undefined;
  }
  return accepted[drawing].includes('scalar') && !subjectOnly.includes(drawing) && drawing !== 'ribbons'
    ? valueReadings[type]
    : undefined;
}
/** Readings of a quantity of `type` a person can pick on a chip: each scalar reading the renderer evaluates. */
export function scalarReadings(type: QuantityType | undefined): readonly (readonly Step[])[] {
  return type === 'scalar'
    ? [[]]
    : type === 'vector'
      ? [[{ op: 'magnitude' }], [{ op: 'divergence' }], [{ op: 'curl' }]]
      : type === 'complex'
        ? [[{ op: 'density' }]]
        : [];
}
/** Whether `drawing` can draw a quantity of `type`; an untyped quantity (a refused step) draws nothing. */
export function accepts(drawing: Drawing, type: QuantityType | undefined): boolean {
  return type !== undefined && accepted[drawing].includes(type);
}
/**
 * Why `drawing` does not draw a quantity of `type` on a subject of `subject` type, in plain words, or undefined when
 * it does. Default readings make every other drawing draw, so this names only what no step bridges.
 */
export function reason(
  drawing: Drawing,
  type: QuantityType | undefined,
  subject: QuantityType | undefined,
  /** Whether the subject's output takes its scalar readings (Poisson's named vectors do not yet, fx-uzmuc). */
  readable = true,
): string | undefined {
  if (accepts(drawing, type)) {
    return undefined;
  }
  const name = drawingNames[drawing],
    shown = subject === undefined ? 'this output' : typeNames[subject];
  const needs = subjectOnly.includes(drawing)
    ? 'the sources of a value field'
    : accepted[drawing].map((each) => typeNames[each]).join(' or ');
  const fix = subject ? fixes[subject] : undefined,
    field = drawing === 'relief' || (fieldDraws as readonly string[]).includes(drawing),
    wantsReading =
      fix?.reading !== undefined && accepted[drawing].includes('scalar') && !subjectOnly.includes(drawing),
    reading = wantsReading && readable ? `${fix.reading} on the layer's quantity chip` : undefined,
    shading = fix?.shading && field ? `${fix.shading} in Shading` : undefined;
  return [
    type === undefined && !subjectOnly.includes(drawing)
      ? `${name} cannot draw ${shown}.`
      : `${name} needs ${needs}; this output is ${shown}.`,
    (reading || shading) && `Pick ${[reading, shading].filter(Boolean).join(', or ')}.`,
    wantsReading && !readable && `This output has no ${fix.reading!.replace(/^its /, '')} reading yet.`,
  ]
    .filter(Boolean)
    .join(' ');
}
/** The picks that make a subject drawable: a scalar reading of it on the chip, or a Field shading that suits it. */
const fixes: Readonly<Record<QuantityType, Readonly<{ reading?: string; shading?: string }>>> = {
  vector: { reading: 'its speed, divergence or curl', shading: 'Flow direction' },
  complex: { reading: 'its density', shading: 'Phase × density' },
  angle: {},
  scalar: { shading: 'Color heatmap' },
};

/** The legend a colour scale over a quantity of `type` draws (the table's last row): a range, or a closed cycle. */
export function scaleKind(type: QuantityType | undefined): 'range' | 'cyclic' | undefined {
  return type === 'scalar' ? 'range' : type === 'angle' ? 'cyclic' : undefined;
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
