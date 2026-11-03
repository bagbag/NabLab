import { sourceColorHex } from '../colors';
import type { CompositionMotion } from '../composition';
import type { CombineMethod } from '../field';
import type { VectorVelocityDefinition } from '../fields/vector-field';
import { complexUnits, validateComplexProducer, type ComplexProducer } from './complex-field';
import {
  validateFieldRef,
  type AmplitudeUnit,
  type FieldRef,
  type FieldSelection,
  type ScalarUnit,
} from './field-output';
import { validateFlowDefinition, type FlowTracerDefinition } from './flow-field';
import {
  validateScalarAggregate,
  validateScalarProducer,
  type ScalarFieldDefinition,
} from './scalar-document';
import {
  validateCompositionMotion,
  validateSpatialObjectBase,
  type SpatialObjectBase,
} from './spatial-document';

export type FieldAggregate = (
  | Readonly<{ kind: 'scalar'; method: CombineMethod; units: ScalarUnit; gain: number; offset: number }>
  | Readonly<{ kind: 'coherent-amplitude' | 'incoherent-density'; units: AmplitudeUnit }>
) &
  Readonly<{ childOutputs?: Readonly<Record<string, FieldSelection>> }>;

export type ScalarFieldObject = ScalarFieldDefinition & Readonly<{ color?: string }>;
export type VectorFieldObject = SpatialObjectBase &
  Readonly<{
    kind: 'vector-field';
    producer: VectorVelocityDefinition;
    tracers?: FlowTracerDefinition;
  }>;
export type ComplexFieldObject = SpatialObjectBase &
  Readonly<{
    kind: 'complex-field';
    producer: ComplexProducer;
  }>;
export type FieldGroupDefinition = SpatialObjectBase &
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
  | FieldGroupDefinition;
export type FieldDocument = Readonly<{
  format: 'field-explorer';
  version: 2;
  root: FieldGroupDefinition;
}>;

/** References into the one tree, not a second membership structure. */
export type ExperimentReferences = Readonly<{
  painted: string;
  living: string;
  scalarAggregate: string | null;
}>;

const scalarUnits: readonly ScalarUnit[] = [
  'legacy-value',
  'dimensionless',
  'a0^-3/2',
  'a0^-3',
  'radian',
  'world/scene-second',
];
const amplitudeUnits: readonly AmplitudeUnit[] = ['dimensionless', 'a0^-3/2'];
const identity = (node: SpatialObjectBase) =>
  node.frame.x === 0.5 &&
  node.frame.y === 0.5 &&
  node.frame.size === 1 &&
  node.frame.rotation === 0 &&
  node.motion.mode === 'still';

function nativeSelection(node: FieldObjectDefinition): FieldSelection {
  if (node.kind === 'field') {
    return { kind: 'scalar', output: 'value' };
  }
  if (node.kind === 'vector-field') {
    return { kind: 'vector', output: 'velocity', meaning: 'velocity' };
  }
  if (node.kind === 'complex-field') {
    return { kind: 'complex', output: 'amplitude' };
  }
  if (node.aggregate?.kind === 'scalar') {
    return { kind: 'scalar', output: 'value' };
  }
  if (node.aggregate?.kind === 'coherent-amplitude') {
    return { kind: 'complex', output: 'amplitude' };
  }
  if (node.aggregate?.kind === 'incoherent-density') {
    return { kind: 'scalar', output: 'density' };
  }
  throw Error(`Organization group '${node.id}' has no arithmetic output`);
}

function projectionUnit(ref: FieldRef, amplitude: AmplitudeUnit): ScalarUnit | AmplitudeUnit {
  if (ref.kind === 'complex' && ref.output === 'amplitude') {
    return amplitude;
  }
  if (ref.kind === 'scalar' && ref.output === 'amplitude') {
    if (ref.projection.kind === 'density') {
      return amplitude === 'a0^-3/2' ? 'a0^-3' : 'dimensionless';
    }
    if (ref.projection.kind === 'phase') {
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
    if (
      (ref.kind === 'vector' && ref.output === 'velocity') ||
      (ref.kind === 'scalar' && ref.output === 'velocity')
    ) {
      return 'world/scene-second';
    }
    throw Error(`Object '${node.id}' exposes velocity, not '${ref.output}'`);
  }
  if (node.kind === 'field') {
    if (ref.kind === 'scalar' && ref.output === 'value') {
      return 'legacy-value';
    }
    throw Error(`Object '${node.id}' exposes scalar value, not '${ref.output}'`);
  }
  const aggregate = node.aggregate;
  if (!aggregate) {
    throw Error(`Organization group '${node.id}' has no arithmetic output`);
  }
  if (!verified.has(node.id)) {
    for (const child of node.children) {
      const selection = aggregate.childOutputs?.[child.id] ?? nativeSelection(child);
      const selected: FieldRef = { ...selection, object: child.id };
      const unit = outputUnits(index, selected, verified);
      const kind = aggregate.kind === 'scalar' ? 'scalar' : 'complex';
      if (selection.kind !== kind || unit !== aggregate.units) {
        throw Error(`Group '${node.id}' has an incompatible operand '${child.id}'`);
      }
    }
    verified.add(node.id);
  }
  if (aggregate.kind === 'coherent-amplitude') {
    return projectionUnit(ref, aggregate.units);
  }
  const output = aggregate.kind === 'scalar' ? 'value' : 'density';
  if (ref.kind !== 'scalar' || ref.output !== output) {
    throw Error(`Group '${node.id}' exposes '${output}', not '${ref.output}'`);
  }
  return aggregate.kind === 'scalar'
    ? aggregate.units
    : aggregate.units === 'a0^-3/2'
      ? 'a0^-3'
      : 'dimensionless';
}

/** Whole-definition admission for load/structural edits; ordinary edits validate only changed payloads. */
export function validateFieldDocument(
  document: FieldDocument,
  experiments: ExperimentReferences,
): ReadonlyMap<string, FieldObjectDefinition> {
  if (
    !document ||
    document.format !== 'field-explorer' ||
    document.version !== 2 ||
    document.root?.kind !== 'group'
  ) {
    throw Error('Unsupported field document');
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
  let content = 0,
    leaves = 0;
  const paintCounts = { painted: 0, living: 0 };
  const visit = (
    node: FieldObjectDefinition,
    scope: 'painted' | 'living',
    depth: number,
    counted: boolean,
  ): void => {
    if (!node || typeof node !== 'object' || seen.has(node)) {
      throw Error('Field objects require a single-parent acyclic tree');
    }
    seen.add(node);
    if (scope === 'living' && counted && (++content > 128 || depth > 32)) {
      throw Error('Living exceeds its object/depth budget');
    }
    validateSpatialObjectBase(node);
    if (index.has(node.id)) {
      throw Error(`Duplicate object id '${node.id}'`);
    }
    index.set(node.id, node);
    if (node.kind === 'group') {
      validateCompositionMotion(node.memberMotion);
      if (!Array.isArray(node.children)) {
        throw Error('Group requires ordered children');
      }
      const aggregate = node.aggregate;
      if (aggregate !== null) {
        if (!aggregate || !['scalar', 'coherent-amplitude', 'incoherent-density'].includes(aggregate.kind)) {
          throw Error('Invalid group aggregate');
        }
        if (aggregate.kind === 'scalar') {
          validateScalarAggregate(aggregate);
          if (
            !scalarUnits.includes(aggregate.units) ||
            (aggregate.method === 'product' && !['legacy-value', 'dimensionless'].includes(aggregate.units))
          ) {
            throw Error('Unsupported scalar reduction units');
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
      node.children.forEach((child) => visit(child, scope, counted ? depth + 1 : 0, true));
    } else {
      if (scope === 'living' && ++leaves > 32) {
        throw Error('Living exceeds 32 field objects');
      }
      if (node.kind === 'field') {
        if (!Number.isFinite(node.gain) || !Number.isFinite(node.offset)) {
          throw Error('Scalar modifiers must be finite');
        }
        sourceColorHex(node);
        if (node.producer?.kind === 'painted' && Array.isArray(node.producer.values)) {
          paintCounts[scope] += node.producer.values.length;
          if (paintCounts[scope] > 1024 ** 2) {
            throw Error(`Painted data exceeds the ${scope} budget`);
          }
        }
        validateScalarProducer(node.producer);
      } else if (node.kind === 'vector-field') {
        validateFlowDefinition(node);
      } else if (node.kind === 'complex-field') {
        validateComplexProducer(node.producer);
      } else {
        throw Error('Unknown field object kind');
      }
    }
  };
  validateSpatialObjectBase(root);
  validateCompositionMotion(root.memberMotion);
  seen.add(root);
  index.set(root.id, root);
  visit(painted, 'painted', 0, false);
  visit(living, 'living', 0, false);
  const verified = new Set<string>();
  for (const node of index.values()) {
    if (node.kind === 'group' && node.aggregate) {
      outputUnits(index, { ...nativeSelection(node), object: node.id }, verified);
    }
  }
  return index;
}

/** Availability/units for a structurally admitted document; no lattice or runtime evaluation. */
export function fieldOutputUnits(
  index: ReadonlyMap<string, FieldObjectDefinition>,
  ref: FieldRef,
): ScalarUnit | AmplitudeUnit {
  return outputUnits(index, ref, new Set());
}
