import { sourceColorHex } from '../colors';
import {
  resolveCompositionMotion,
  type CompositionMotion,
  type ResolvedCompositionMotion,
} from '../composition';
import {
  defaultMotionSettings,
  shapeCombineMethods,
  validateResolvedPairMotion,
  type CombineMethod,
} from '../field';
import { blendProfiles, type Blend } from '../fields/shape-field';
import type { VectorVelocityDefinition } from '../fields/vector-field';
import type { EmitterProducer } from './complex-field';
import { complexUnits, validateComplexProducer, type ComplexProducer } from './complex-field';
import {
  outputName,
  vectorReadingUnits,
  validateFieldRef,
  type AmplitudeUnit,
  type FieldRef,
  type FieldSelection,
  type ScalarUnit,
} from './field-output';
import { validateFlowDefinition } from './flow-field';
import {
  gridNativeSelection,
  gridSolverRows,
  validateGridDefinition,
  type GridDefinition,
} from './grid-field';
import { kindOf } from './quantity';
import {
  livingLimits,
  validateScalarAggregate,
  validateScalarProducer,
  type ScalarFieldDefinition,
} from './scalar-document';
import {
  validateDecorProps,
  validateObjectAppearance,
  validateSceneCallouts,
  type DecorProp,
  type ObjectAppearance,
  type SceneCallout,
} from './scene-presentation';
import {
  validateCompositionMotion,
  validateSpatialObjectBase,
  type SpatialObjectBase,
} from './spatial-document';
import { validateFieldSymmetry, type FieldSymmetry } from './symmetry';

export type FieldAggregate = (
  | Readonly<{
      kind: 'scalar';
      method: CombineMethod;
      units: ScalarUnit;
      gain: number;
      offset: number;
      /** Required on the shape methods; optional on Max and Min, where absent is hard (width 0). */
      blend?: Blend;
      /** Present exactly on `saturate`: the bound k of k·tanh(Σ/k). */
      level?: number;
    }>
  | Readonly<{ kind: 'coherent-amplitude' | 'incoherent-density'; units: AmplitudeUnit }>
  | Readonly<{ kind: 'velocity-sum' }>
) &
  Readonly<{ childOutputs?: Readonly<Record<string, FieldSelection>> }>;

type ObjectMetadata = Readonly<{
  appearance?: ObjectAppearance;
  /** Physical material used when this object supplies a Wave Index input. */
  waveMaterial?: 'glass';
  setupPresetId?: string;
  /** The bound object written by a grid's Setup. */
  setupBoundTargetId?: string;
}>;
export type ScalarFieldObject = ScalarFieldDefinition & ObjectMetadata & Readonly<{ color?: string }>;
export type VectorFieldObject = SpatialObjectBase &
  ObjectMetadata &
  Readonly<{
    kind: 'vector-field';
    producer: VectorVelocityDefinition;
  }>;
export type ComplexFieldObject = SpatialObjectBase &
  ObjectMetadata &
  Readonly<{
    kind: 'complex-field';
    producer: ComplexProducer;
  }>;
/** A stepped grid simulation: its frame keeps size 1, rotation 0 and Still motion, so it only moves. */
export type GridFieldObject = SpatialObjectBase &
  ObjectMetadata &
  Readonly<{
    kind: 'grid';
    grid: GridDefinition;
  }>;
export type FieldGroupDefinition = SpatialObjectBase &
  ObjectMetadata &
  Readonly<{
    kind: 'group';
    children: readonly FieldObjectDefinition[];
    aggregate: FieldAggregate | null;
    memberMotion: CompositionMotion;
  }>;
export type FieldObjectDefinition =
  | ScalarFieldObject
  | VectorFieldObject
  | ComplexFieldObject
  | GridFieldObject
  | FieldGroupDefinition;

export function fieldMotionStrength(node: FieldObjectDefinition): number {
  return node.kind === 'field'
    ? node.gain
    : node.kind === 'group' && node.aggregate?.kind === 'scalar'
      ? node.aggregate.gain
      : 0;
}

/** Effective member settings for a group in its authored hierarchy. */
export function fieldGroupMemberMotion(
  root: FieldGroupDefinition,
  id: string,
): ResolvedCompositionMotion | undefined {
  const visit = (
    group: FieldGroupDefinition,
    inherited: ResolvedCompositionMotion,
  ): ResolvedCompositionMotion | undefined => {
    const motion = resolveCompositionMotion(group.memberMotion, inherited);
    if (group.id === id) {
      return motion;
    }
    for (const child of group.children) {
      if (child.kind === 'group') {
        const found = visit(child, motion);
        if (found) {
          return found;
        }
      }
    }
  };
  return visit(root, { mode: 'still', settings: defaultMotionSettings });
}

/** The only objects a native analytic Flow sum may contain directly. */
export function isVelocitySumMember(node: FieldObjectDefinition): boolean {
  return node.kind === 'vector-field' || (node.kind === 'group' && node.aggregate?.kind === 'velocity-sum');
}
export type FieldDocument = Readonly<{
  format: 'nablab';
  version: 2;
  root: FieldGroupDefinition;
  /** Authored field-free props in Living, in draw and inspector order. */
  props?: readonly DecorProp[];
  callouts?: readonly SceneCallout[];
  /** Mirror lines through the scene centre; absent is None (model/symmetry.ts). */
  symmetry?: FieldSymmetry;
  /** Motion slices per scene second, a whole number in `sliceRateRange`; absent is `defaultSliceRate` (Quality). */
  sliceRate?: number;
}>;

/** The enabled emitters beneath this binding, in tree order. */
export function drivingEmitters(root: FieldObjectDefinition, group: string | undefined) {
  const found: (ComplexFieldObject & { producer: EmitterProducer })[] = [];
  const visit = (node: FieldObjectDefinition, inside: boolean) => {
    if (!node.enabled) {
      return;
    }
    const within = inside || node.id === group;
    if (within && node.kind === 'complex-field' && node.producer.kind === 'emitter') {
      found.push(node as (typeof found)[number]);
    } else if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, within));
    }
  };
  if (group !== undefined) {
    visit(root, false);
  }
  return found;
}

/** Every grid in Living, whichever branch is active, and whether it and every ancestor are enabled. */
export function livingGrids(
  document: FieldDocument,
  livingId: string,
): readonly Readonly<{ node: GridFieldObject; running: boolean }>[] {
  const found: { node: GridFieldObject; running: boolean }[] = [];
  const visit = (node: FieldObjectDefinition, enabled: boolean): void => {
    const running = enabled && node.enabled;
    if (node.kind === 'grid') {
      found.push({ node, running });
    } else if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, running));
    }
  };
  const living = document.root.children.find((child) => child.id === livingId);
  if (living) {
    visit(living, document.root.enabled);
  }
  return found;
}
/** Motion steps in these fixed slices of scene time: a scene part set in Quality (docs/architecture.md#scene-clock). */
export const defaultSliceRate = 240;
export const sliceRateRange = Object.freeze({ min: 1, max: 10_000 });

/** The scene's motion slice rate. */
export function sliceRateOf(document: Pick<FieldDocument, 'sliceRate'>): number {
  return document.sliceRate ?? defaultSliceRate;
}

export function validateSliceRate(rate: unknown): asserts rate is number {
  if (
    !Number.isInteger(rate) ||
    (rate as number) < sliceRateRange.min ||
    (rate as number) > sliceRateRange.max
  ) {
    throw Error(`Slice rate must be a whole number from ${sliceRateRange.min} to ${sliceRateRange.max}`);
  }
}

/** References into the one tree, not a second membership structure. */
export type ExperimentReferences = Readonly<{
  painted: string;
  living: string;
  scalarAggregate: string | null;
}>;

const scalarUnits: readonly ScalarUnit[] = [
  'dimensionless',
  'a0^-3/2',
  'a0^-3',
  'radian',
  'world/scene-second',
  '1/scene-second',
  'world',
];
const amplitudeUnits: readonly AmplitudeUnit[] = ['dimensionless', 'a0^-3/2'];
const identity = (node: SpatialObjectBase) =>
  node.frame.x === 0.5 &&
  node.frame.y === 0.5 &&
  node.frame.size === 1 &&
  node.frame.rotation === 0 &&
  node.motion.mode === 'still';

/** The output groups read from a child without `childOutputs`; organization groups have none. */
export function nativeSelection(node: FieldObjectDefinition): FieldSelection {
  if (node.kind === 'field') {
    return { output: 'value' };
  }
  if (node.kind === 'vector-field') {
    return { output: 'velocity', meaning: 'velocity' };
  }
  if (node.kind === 'complex-field') {
    return { output: 'amplitude' };
  }
  if (node.kind === 'grid') {
    return gridNativeSelection(node.grid);
  }
  if (node.aggregate?.kind === 'scalar') {
    return { output: 'value' };
  }
  if (node.aggregate?.kind === 'coherent-amplitude') {
    return { output: 'amplitude' };
  }
  if (node.aggregate?.kind === 'incoherent-density') {
    return { output: 'density' };
  }
  if (node.aggregate?.kind === 'velocity-sum') {
    return { output: 'velocity', meaning: 'velocity' };
  }
  throw Error(`Organization group '${node.id}' has no arithmetic output`);
}

function projectionUnit(ref: FieldRef, amplitude: AmplitudeUnit): ScalarUnit | AmplitudeUnit {
  if (kindOf(ref) === 'complex' && ref.output === 'amplitude') {
    return amplitude;
  }
  if (ref.output === 'amplitude' && ref.derive) {
    if (ref.derive[0].op === 'density') {
      return amplitude === 'a0^-3/2' ? 'a0^-3' : 'dimensionless';
    }
    if (ref.derive[0].op === 'phase') {
      return 'radian';
    }
    return amplitude;
  }
  throw Error(`Object '${ref.object}' requires an amplitude output or explicit projection`);
}

function outputUnits(
  index: ReadonlyMap<string, FieldObjectDefinition>,
  ref: FieldRef,
  verified: Set<string>,
): ScalarUnit | AmplitudeUnit {
  validateFieldRef(ref);
  const node = index.get(ref.object);
  if (!node) {
    throw Error(`Unknown output object '${ref.object}'`);
  }
  if (node.kind === 'complex-field') {
    return projectionUnit(ref, complexUnits(node.producer));
  }
  if (node.kind === 'vector-field') {
    if (ref.output === 'velocity' && ref.derive) {
      return ref.derive[0].op === 'magnitude' ? 'world/scene-second' : '1/scene-second';
    }
    if (ref.output === 'velocity') {
      return 'world/scene-second';
    }
    throw Error(`Object '${node.id}' exposes velocity, not '${ref.output}'`);
  }
  if (node.kind === 'field') {
    if (kindOf(ref) === 'scalar' && ref.output === 'value') {
      return node.producer.kind === 'shape' ? 'world' : 'dimensionless';
    }
    throw Error(`Object '${node.id}' exposes scalar value, not '${ref.output}'`);
  }
  if (node.kind === 'grid') {
    // The row's outputs replace the one-native-selection rule; a complex output also offers its projections.
    const outputs = gridSolverRows[node.grid.solver].outputs;
    const direct = outputs.find(
      ({ selection }) =>
        kindOf(selection) === kindOf(ref) && outputName(selection) === outputName(ref) && !ref.derive,
    );
    if (direct) {
      return direct.units;
    }
    const namedVector = outputs.find(
      ({ selection }) =>
        kindOf(selection) === 'vector' &&
        selection.output === 'named' &&
        outputName(selection) === outputName(ref),
    );
    if (namedVector && ref.output === 'named' && ref.derive) {
      return vectorReadingUnits(namedVector.units, ref.derive[0].op);
    }
    const flow = outputs.find(
      ({ selection }) => kindOf(selection) === 'vector' && selection.output === 'velocity',
    );
    if (flow && ref.output === 'velocity' && ref.derive) {
      return ref.derive[0].op === 'magnitude' ? flow.units : '1/scene-second';
    }
    const complex = outputs.find(({ selection }) => kindOf(selection) === 'complex');
    if (complex && ref.output === 'amplitude') {
      return projectionUnit(ref, complex.units as AmplitudeUnit);
    }
    throw Error(`Grid '${node.id}' has no '${outputName(ref)}' output`);
  }
  const aggregate = node.aggregate;
  if (!aggregate) {
    throw Error(`Organization group '${node.id}' has no arithmetic output`);
  }
  if (!verified.has(node.id)) {
    if (aggregate.kind === 'velocity-sum') {
      if (aggregate.childOutputs !== undefined) {
        throw Error(`Flow group '${node.id}' does not select alternate child outputs`);
      }
      for (const child of node.children) {
        if (!isVelocitySumMember(child)) {
          throw Error(`Flow group '${node.id}' has an incompatible operand '${child.id}'`);
        }
        const selection = nativeSelection(child);
        const unit = outputUnits(index, { ...selection, object: child.id }, verified);
        if (kindOf(selection) !== 'vector' || unit !== 'world/scene-second') {
          throw Error(`Flow group '${node.id}' has an incompatible operand '${child.id}'`);
        }
      }
      verified.add(node.id);
    }
    if (aggregate.kind !== 'velocity-sum') {
      for (const child of node.children) {
        const selection = aggregate.childOutputs?.[child.id] ?? nativeSelection(child);
        const selected: FieldRef = { ...selection, object: child.id };
        const unit = outputUnits(index, selected, verified);
        const kind = aggregate.kind === 'scalar' ? 'scalar' : 'complex';
        if (kindOf(selection) !== kind || unit !== aggregate.units) {
          throw Error(`Group '${node.id}' has an incompatible operand '${child.id}'`);
        }
      }
      verified.add(node.id);
    }
  }
  if (aggregate.kind === 'velocity-sum') {
    if (ref.output !== 'velocity' || (ref.derive === undefined && ref.meaning !== 'velocity')) {
      throw Error(`Flow group '${node.id}' exposes velocity, not '${ref.output}'`);
    }
    return ref.derive ? vectorReadingUnits('world/scene-second', ref.derive[0].op) : 'world/scene-second';
  }
  if (aggregate.kind === 'coherent-amplitude') {
    return projectionUnit(ref, aggregate.units);
  }
  const output = aggregate.kind === 'scalar' ? 'value' : 'density';
  if (kindOf(ref) !== 'scalar' || ref.output !== output) {
    throw Error(`Group '${node.id}' exposes '${output}', not '${ref.output}'`);
  }
  return aggregate.kind === 'scalar'
    ? aggregate.units
    : aggregate.units === 'a0^-3/2'
      ? 'a0^-3'
      : 'dimensionless';
}

/** The reductions a scalar group of these units offers: distances keep their own menu (fx-uvyuu). */
export function scalarCombineMethods(units: ScalarUnit): readonly CombineMethod[] {
  if (units === 'world') {
    return shapeCombineMethods;
  }
  return units === 'dimensionless'
    ? ['sum', 'mean', 'max', 'min', 'strongest', 'saturate', 'product', 'rss', 'subtract']
    : ['sum', 'mean', 'max', 'min', 'strongest', 'saturate', 'rss', 'subtract'];
}

/** Methods whose group may carry a `blend`: the shape methods (required) and Max and Min (optional, hard without). */
export function usesBlend(method: CombineMethod): 'required' | 'optional' | 'never' {
  return (shapeCombineMethods as readonly CombineMethod[]).includes(method)
    ? 'required'
    : method === 'max' || method === 'min'
      ? 'optional'
      : 'never';
}

/** Method against units, `blend` and `level` exactly where the method uses them; the plan and edits check the same. */
export function validateScalarReduction(
  aggregate: Pick<Extract<FieldAggregate, { kind: 'scalar' }>, 'method' | 'units' | 'blend' | 'level'>,
): void {
  if (
    !scalarUnits.includes(aggregate.units) ||
    !scalarCombineMethods(aggregate.units).includes(aggregate.method)
  ) {
    throw Error(`Combine '${aggregate.method}' is not offered for '${aggregate.units}' groups`);
  }
  const blend = aggregate.blend,
    blendUse = usesBlend(aggregate.method);
  if (blendUse === 'never' ? blend !== undefined : blendUse === 'required' && blend === undefined) {
    throw Error(`Combine '${aggregate.method}' ${blend === undefined ? 'requires' : 'takes no'} blend`);
  }
  if (
    blend !== undefined &&
    (!blend ||
      typeof blend.width !== 'number' ||
      !Number.isFinite(blend.width) ||
      blend.width < 0 ||
      !blendProfiles.includes(blend.profile) ||
      Object.keys(blend).length !== 2)
  ) {
    throw Error('Blend requires a finite width of at least 0 and a known profile');
  }
  const level = aggregate.level;
  if ((level !== undefined) !== (aggregate.method === 'saturate')) {
    throw Error(`Combine '${aggregate.method}' ${level === undefined ? 'requires' : 'takes no'} level`);
  }
  if (level !== undefined && (typeof level !== 'number' || !Number.isFinite(level) || level <= 0)) {
    throw Error('Level must be finite and above 0');
  }
}

/** A group's own aggregate: its kind, units and child output selections; operands are checked against the tree. */
export function validateGroupAggregate(node: FieldGroupDefinition): void {
  const aggregate = node.aggregate;
  if (aggregate === null) {
    return;
  }
  if (
    !aggregate ||
    !['scalar', 'coherent-amplitude', 'incoherent-density', 'velocity-sum'].includes(aggregate.kind)
  ) {
    throw Error('Invalid group aggregate');
  }
  if (aggregate.kind === 'scalar') {
    validateScalarAggregate(aggregate);
    validateScalarReduction(aggregate);
  } else if (aggregate.kind === 'velocity-sum') {
    if (Object.keys(aggregate).length !== 1) {
      throw Error('Flow groups take no units or alternate child output selections');
    }
  } else if (!amplitudeUnits.includes(aggregate.units)) {
    throw Error('Unsupported amplitude units');
  }
  if (aggregate.childOutputs !== undefined) {
    if (
      !aggregate.childOutputs ||
      typeof aggregate.childOutputs !== 'object' ||
      Array.isArray(aggregate.childOutputs)
    ) {
      throw Error('Invalid child output selections');
    }
    for (const [id, selection] of Object.entries(aggregate.childOutputs)) {
      if (!node.children.some((child) => child?.id === id)) {
        throw Error(`Group '${node.id}' selects a non-child '${id}'`);
      }
      validateFieldRef({ ...selection, object: id });
    }
  }
}

/** Whole-definition admission for load/structural edits; ordinary edits validate only changed payloads. */
export function validateFieldDocument(
  document: FieldDocument,
  experiments: ExperimentReferences,
): ReadonlyMap<string, FieldObjectDefinition> {
  if (
    !document ||
    document.format !== 'nablab' ||
    document.version !== 2 ||
    document.root?.kind !== 'group' ||
    document.root.appearance !== undefined ||
    document.root.waveMaterial !== undefined
  ) {
    throw Error('Unsupported field document');
  }
  if (document.symmetry !== undefined) {
    validateFieldSymmetry(document.symmetry);
  }
  if (document.sliceRate !== undefined) {
    validateSliceRate(document.sliceRate);
  }
  if (document.props !== undefined) {
    validateDecorProps(document.props);
  }
  const root = document.root;
  if (!experiments || !Array.isArray(root.children) || root.children.length !== 2) {
    throw Error('Document requires retained Painted and Living branches');
  }
  const painted = root.children.find((node) => node?.id === experiments.painted);
  const living = root.children.find((node) => node?.id === experiments.living);
  const referenceIds = [root.id, experiments.painted, experiments.living];
  if (experiments.scalarAggregate !== null) {
    referenceIds.push(experiments.scalarAggregate);
  }
  if (
    painted?.kind !== 'field' ||
    painted.producer?.kind !== 'painted' ||
    living?.kind !== 'group' ||
    new Set(referenceIds).size !== referenceIds.length
  ) {
    throw Error('Invalid experiment references');
  }
  if (
    root.aggregate !== null ||
    living.aggregate !== null ||
    root.setupPresetId !== undefined ||
    root.setupBoundTargetId !== undefined ||
    !Array.isArray(living.children) ||
    !identity(root) ||
    !identity(living) ||
    !identity(painted)
  ) {
    throw Error('Retained branch wrappers require identity/Still placement and no arithmetic');
  }
  if (experiments.scalarAggregate !== null) {
    const scalar = living.children.find(
      (node: FieldObjectDefinition) => node?.id === experiments.scalarAggregate,
    );
    if (scalar?.kind !== 'group' || scalar.aggregate?.kind !== 'scalar') {
      throw Error('Living requires its designated scalar aggregate');
    }
  }
  const index = new Map<string, FieldObjectDefinition>(),
    seen = new Set<FieldObjectDefinition>();
  const calloutTargets =
    document.callouts === undefined ? undefined : new Map<string, FieldObjectDefinition>();
  const paintCounts = { painted: 0, living: 0 };
  const visit = (
    node: FieldObjectDefinition,
    scope: 'painted' | 'living',
    depth: number,
    counted: boolean,
    inherited: ResolvedCompositionMotion,
  ): void => {
    if (!node || typeof node !== 'object' || seen.has(node)) {
      throw Error('Field objects require a single-parent acyclic tree');
    }
    seen.add(node);
    if (scope === 'living' && counted && depth > livingLimits.depth) {
      throw Error(`Living cannot be nested beyond ${livingLimits.depth} levels`);
    }
    validateSpatialObjectBase(node);
    if (node.setupPresetId !== undefined) {
      if (scope !== 'living' || !counted) {
        throw Error('Setup presets belong to Living objects');
      }
      validateSetupPresetId(node.setupPresetId);
    }
    if (node.setupBoundTargetId !== undefined) {
      validateSetupBoundTarget(node, node.setupPresetId, node.setupBoundTargetId);
    }
    if (node.appearance !== undefined) {
      if (scope !== 'living') {
        throw Error('Object appearance belongs to Living');
      }
      validateObjectAppearance(node.appearance);
    }
    if (
      node.waveMaterial !== undefined &&
      (node.waveMaterial !== 'glass' ||
        scope !== 'living' ||
        !counted ||
        (node.kind !== 'field' && !(node.kind === 'group' && node.aggregate?.kind === 'scalar')))
    ) {
      throw Error('Wave material needs a scalar object in Living and a known material.');
    }
    const motion = resolveCompositionMotion(node.motion, inherited);
    validateResolvedPairMotion(motion.mode, motion.settings, fieldMotionStrength(node));
    if (index.has(node.id)) {
      throw Error(`Duplicate object id '${node.id}'`);
    }
    index.set(node.id, node);
    if (scope === 'living' && counted) {
      calloutTargets?.set(node.id, node);
    }
    if (node.kind === 'group') {
      validateCompositionMotion(node.memberMotion);
      if (!Array.isArray(node.children)) {
        throw Error('Group requires ordered children');
      }
      validateGroupAggregate(node);
      const members = resolveCompositionMotion(node.memberMotion, inherited);
      node.children.forEach((child) => visit(child, scope, counted ? depth + 1 : 0, true, members));
    } else {
      if (node.kind === 'field') {
        if (!Number.isFinite(node.gain) || !Number.isFinite(node.offset)) {
          throw Error('Scalar modifiers must be finite');
        }
        sourceColorHex(node);
        if (node.producer?.kind === 'painted' && Array.isArray(node.producer.values)) {
          paintCounts[scope] += node.producer.values.length;
          if (paintCounts[scope] > livingLimits.paintedValues) {
            throw Error(`Painted data exceeds the ${scope} budget`);
          }
        }
        validateScalarProducer(node.producer);
      } else if (node.kind === 'vector-field') {
        validateFlowDefinition(node);
      } else if (node.kind === 'complex-field') {
        validateComplexProducer(node.producer);
      } else if (node.kind === 'grid') {
        if (node.frame.size !== 1 || node.frame.rotation !== 0 || node.motion.mode !== 'still') {
          throw Error(`Grid '${node.id}' keeps frame size 1, rotation 0 and Still motion`);
        }
        validateGridDefinition(node.grid);
      } else {
        throw Error('Unknown field object kind');
      }
    }
  };
  validateSpatialObjectBase(root);
  validateCompositionMotion(root.memberMotion);
  const initialMotion: ResolvedCompositionMotion = { mode: 'still', settings: defaultMotionSettings };
  const rootMotion = resolveCompositionMotion(root.motion, initialMotion);
  validateResolvedPairMotion(rootMotion.mode, rootMotion.settings, 0);
  const rootMembers = resolveCompositionMotion(root.memberMotion, initialMotion);
  seen.add(root);
  index.set(root.id, root);
  visit(painted, 'painted', 0, false, rootMembers);
  visit(living, 'living', 0, false, rootMembers);
  if (document.callouts !== undefined) {
    validateSceneCallouts(document.callouts, (id) => calloutTargets!.get(id));
  }
  validateGridBindings(index);
  const verified = new Set<string>();
  for (const node of index.values()) {
    if (node.kind === 'group' && node.aggregate) {
      outputUnits(index, { ...nativeSelection(node), object: node.id }, verified);
    }
  }
  return index;
}

/**
 * Every grid input binds an existing object in the grid's own branch (field-experiments.md#grid-foundation, Medium
 * and initial inputs) with a scalar native output that is not itself a grid; the emitters role binds a coherent
 * group. Whether the bound field depends on an enabled grid's output is the compiler's check, since enabling decides
 * it.
 */
export function validateGridBindings(index: ReadonlyMap<string, FieldObjectDefinition>): void {
  const refusal = gridBindingRule(index);
  for (const node of index.values()) {
    if (node.kind === 'grid') {
      for (const [role, input] of Object.entries(node.grid.inputs)) {
        const reason = refusal(node, role, input!.object);
        if (reason) {
          throw Error(reason);
        }
      }
    }
  }
}

/**
 * The binding rule of `validateGridBindings` for one grid, role and target over `index`: why the binding is refused,
 * or undefined when it is allowed. The grid panel's input pickers offer exactly the allowed targets.
 */
export function gridBindingRule(
  index: ReadonlyMap<string, FieldObjectDefinition>,
): (grid: GridFieldObject, role: string, target: string) => string | undefined {
  const parents = new Map<string, string>();
  for (const node of index.values()) {
    if (node.kind === 'group') {
      node.children.forEach((child) => parents.set(child.id, node.id));
    }
  }
  /** The root's child holding `id`: Painted or Living. */
  const branch = (id: string): string => {
    let at = id;
    while (parents.has(parents.get(at)!)) {
      at = parents.get(at)!;
    }
    return at;
  };
  return (grid, role, id) => {
    const target = index.get(id);
    if (!target || target.kind === 'grid' || target.id === grid.id) {
      return `Grid '${grid.id}' ${role} input binds no usable object '${id}'`;
    }
    if (branch(target.id) !== branch(grid.id)) {
      return `Grid '${grid.id}' ${role} input '${target.id}' lies outside the grid's branch`;
    }
    if (target.kind === 'group' && target.aggregate === null) {
      return `Grid '${grid.id}' ${role} input binds organization group '${target.id}'`;
    }
    if (gridSolverRows[grid.grid.solver].roles.find((item) => item.key === role)?.kind === 'emitters') {
      // The coherent group an exact view shows; its emitters drive the grid.
      return target.kind !== 'group' || target.aggregate?.kind !== 'coherent-amplitude'
        ? `Grid '${grid.id}' ${role} input requires a coherent group, not '${target.id}'`
        : undefined;
    }
    return kindOf(nativeSelection(target)) !== 'scalar'
      ? `Grid '${grid.id}' ${role} input requires a scalar field, not '${target.id}'`
      : undefined;
  };
}

/** Availability/units for a structurally admitted document; no lattice or runtime evaluation. */
export function fieldOutputUnits(
  index: ReadonlyMap<string, FieldObjectDefinition>,
  ref: FieldRef,
): ScalarUnit | AmplitudeUnit {
  return outputUnits(index, ref, new Set());
}

/** Portable Look references may resolve to an output the current subject does not publish. */
export function fieldOutputAvailable(
  index: ReadonlyMap<string, FieldObjectDefinition>,
  ref: FieldRef,
): boolean {
  try {
    fieldOutputUnits(index, ref);
    return true;
  } catch {
    return false;
  }
}

export function validateSetupPresetId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length > 128 || !/^[a-z0-9-]+\/[a-z0-9-]+$/.test(value)) {
    throw Error('Invalid setup preset ID');
  }
}

export function validateSetupBoundTarget(
  node: FieldObjectDefinition,
  preset: string | undefined,
  target: unknown,
): void {
  const expectsTarget =
    node.kind === 'grid' &&
    ((node.grid.solver === 'wave' && preset?.startsWith('waves/') && preset !== 'waves/scaled') ||
      (node.grid.solver === 'quantum' && preset === 'quantum/free'));
  if (!expectsTarget || typeof target !== 'string' || !target.length || target.length > 128) {
    throw Error('A grid Setup bound target requires a valid object ID and a matching preset.');
  }
}

/** Wet threshold belongs to the grid's native Depth mask. */
export function hasWetShoreline(index: ReadonlyMap<string, FieldObjectDefinition>, ref: FieldRef): boolean {
  const grid = index.get(ref.object);
  return grid?.kind === 'grid' && gridSolverRows[grid.grid.solver].wet?.output === outputName(ref);
}
