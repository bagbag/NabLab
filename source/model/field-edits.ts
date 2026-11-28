import { sourceColorHex } from '../colors.ts';
import {
  resolveCompositionMotion,
  sameCompositionValue,
  withMotionRelease,
  withMotionSettings,
  motionOverrideKeys,
  type MotionOverrides,
  type CompositionMotion,
  type ResolvedCompositionMotion,
} from '../composition.ts';
import {
  defaultMotionSettings,
  isMotionRelease,
  sourceFormulas,
  validateResolvedPairMotion,
} from '../field.ts';
import type { CombineMethod, MotionRelease } from '../field.ts';
import type { Blend } from '../fields/shape-field.ts';
import type { VectorVelocityDefinition } from '../fields/vector-field.ts';
import { analyticSetupOverview, orbitalAngleEdits } from './analytic-setup-preset.ts';
import {
  copyEmitterProducer,
  validateComplexProducer,
  type Axes3,
  type ComplexProducer,
  type Vec3,
} from './complex-field.ts';
import type {
  FieldAggregate,
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from './field-document.ts';
import {
  defaultSliceRate,
  fieldMotionStrength,
  fieldOutputUnits,
  gridBindingRule,
  isVelocitySumMember,
  nativeSelection,
  validateFieldDocument,
  validateGridBindings,
  validateGroupAggregate,
  validateSetupPresetId,
  validateSetupBoundTarget,
  usesBlend,
  validateScalarReduction,
  validateSliceRate,
} from './field-document.ts';
import type { FieldSelection } from './field-output.ts';
import { validateFlowDefinition } from './flow-field.ts';
import { gravityBody, gravityOrbitPlan, type GravityOrbitSpeed } from './gravity-orbit.ts';
import {
  copyGridDefinition,
  gridSolverRows,
  sameGridDefinition,
  validateGridDefinition,
  type GridDefinition,
} from './grid-field.ts';
import { gridPresetDials, gridSetupChoices } from './grid-setup-preset.ts';
import { kindOf } from './quantity';
import { quantumSetupOverview } from './quantum-setup-preset.ts';
import {
  livingLimits,
  validateScalarAggregate,
  validateScalarProducer,
  type ScalarProducer,
} from './scalar-document.ts';
import {
  calloutObject,
  copyDecorProp,
  copySceneCallout,
  validateDecorProp,
  validateObjectAppearance,
  validateSceneCallouts,
  type DecorProp,
  type ObjectAppearance,
  type SceneCallout,
} from './scene-presentation';
import {
  validateCompositionMotion,
  validateSpatialObjectBase,
  type SpatialTransformPatch,
} from './spatial-document.ts';
import { sameSymmetry, validateFieldSymmetry, type FieldSymmetry } from './symmetry.ts';
import { glassAppearance, waveGlassMaterial } from './wave-glass.ts';
import { waveSetupOverview } from './wave-setup-preset.ts';

export type PaintAddress = Readonly<{ column: number; row: number }>;
export type PaintValuePatch = Readonly<{ address: PaintAddress; before: number; after: number }>;

type EditTargets = Readonly<{ targets: readonly string[] }>;
export type FieldEditOperation =
  | Readonly<{
      kind: 'insert-object';
      parent: string;
      index?: number;
      object: FieldObjectDefinition;
      childOutput?: FieldSelection;
    }>
  | Readonly<{ kind: 'remove-object'; target: string }>
  | (EditTargets & Readonly<{ kind: 'set-enabled'; enabled: boolean }>)
  | Readonly<{ kind: 'rename-object'; target: string; name: string }>
  | Readonly<{ kind: 'set-object-appearance'; target: string; appearance: ObjectAppearance | null }>
  | Readonly<{ kind: 'set-setup-preset'; target: string; preset: string | null; boundTarget?: string }>
  /** A prop ID lives outside the field tree. The ordinal is supplied when undoing removal. */
  | Readonly<{ kind: 'put-decor-prop'; prop: DecorProp; index?: number }>
  | Readonly<{
      kind: 'patch-decor-prop';
      propId: string;
      patch: Readonly<{ name?: string; frame?: Partial<DecorProp['frame']> }>;
    }>
  | Readonly<{ kind: 'remove-decor-prop'; propId: string }>
  | Readonly<{ kind: 'replace-scene-callouts'; callouts: readonly SceneCallout[] }>
  | (EditTargets &
      Readonly<{
        kind: 'patch-scalar-values';
        patch: Readonly<{ gain?: number; offset?: number; color?: string | null }>;
      }>)
  | (EditTargets &
      Readonly<{
        kind: 'patch-scalar-influence';
        patch: Readonly<{ formula?: string; softness?: number; customCode?: string }>;
      }>)
  | Readonly<{ kind: 'patch-spatial-transform'; target: string; patch: SpatialTransformPatch }>
  | Readonly<{ kind: 'set-gravity-orbit-speed'; target: string; speed: GravityOrbitSpeed }>
  | Readonly<{ kind: 'set-gravity-release'; target: string; release: MotionRelease }>
  /** `memberMotion` applies to groups only. Objects whose resolved motion changes keep their pose and run on under the new settings. */
  | (EditTargets &
      Readonly<{
        kind: 'patch-motion';
        patch: Readonly<{
          motion?: CompositionMotion;
          memberMotion?: CompositionMotion;
          memberSettings?: Omit<MotionOverrides, 'release'>;
        }>;
      }>)
  | Readonly<{ kind: 'replace-scalar-producer'; target: string; producer: ScalarProducer }>
  | Readonly<{ kind: 'patch-scalar-aggregate'; target: string; patch: ScalarAggregatePatch }>
  | Readonly<{ kind: 'replace-vector-producer'; target: string; producer: VectorVelocityDefinition }>
  | Readonly<{ kind: 'replace-complex-producer'; target: string; producer: ComplexProducer }>
  /**
   * A group's whole aggregate within its family (scalar or amplitude), `childOutputs` included. Operands are checked
   * once at the batch's end, since a group and its parent's read of it are consistent only together.
   */
  | Readonly<{ kind: 'replace-aggregate'; target: string; aggregate: FieldAggregate }>
  | Readonly<{ kind: 'replace-grid'; target: string; grid: GridDefinition; restart?: true }>
  | Readonly<{
      kind: 'patch-grid-parameter';
      target: string;
      parameter: string;
      value: number;
      restart?: true;
    }>
  | Readonly<{ kind: 'patch-grid-preset-dial'; target: string; role: string; value: number }>
  | Readonly<{
      kind: 'apply-wave-setup';
      targets: readonly [string] | readonly [string, string];
      preset: string;
    }>
  | Readonly<{ kind: 'apply-analytic-setup'; targets: readonly string[]; subject: string; preset: string }>
  | Readonly<{ kind: 'set-orbital-angle'; target: string; angle: 'tilt' | 'turn'; degrees: number }>
  | Readonly<{
      kind: 'apply-quantum-setup';
      targets: readonly [string] | readonly [string, string];
      preset: string;
    }>
  | Readonly<{ kind: 'patch-emitter-frequency'; target: string; frequency: number }>
  | Readonly<{ kind: 'apply-grid-setup'; target: string; preset: string }>
  | Readonly<{ kind: 'apply-wave-glass'; targets: readonly [string, string] }>
  | Readonly<{ kind: 'set-wave-material'; target: string; material: 'glass' | null }>
  | Readonly<{ kind: 'patch-painted-values'; target: string; patches: readonly PaintValuePatch[] }>
  /** The first operation with no target: it sets the document's mirror lines, null removes them. */
  | Readonly<{ kind: 'set-symmetry'; symmetry: FieldSymmetry | null }>
  /** Also targetless: the scene's motion slice rate, a whole number in `sliceRateRange`. */
  | Readonly<{ kind: 'set-slice-rate'; rate: number }>;

export type AcceptedPaintChange = Readonly<{
  id: string;
  address: PaintAddress;
  before: number;
  after: number;
}>;
export type FieldEditResult = Readonly<{
  document: FieldDocument;
  inverse: readonly FieldEditOperation[];
  addedIds: readonly string[];
  removedIds: readonly string[];
  recompileIds: readonly string[];
  revalidateAggregateIds: readonly string[];
  customCodeStagedIds: readonly string[];
  paintChanges: readonly AcceptedPaintChange[];
  spatialTargets: readonly string[];
  gridRestartIds: readonly string[];
}>;

/**
 * Switches an amplitude group between summing amplitudes (interference) and summing densities, with its scalar
 * parent's read of it: a density group exposes only its density, which already has the parent's units.
 * Returns no operation when the group already combines that way.
 */
export function combineAmplitudeGroupOperations(
  document: FieldDocument,
  groupId: string,
  kind: 'coherent-amplitude' | 'incoherent-density',
): readonly FieldEditOperation[] {
  const { nodes, parents } = indexTree(document.root),
    group = nodes.get(groupId);
  if (
    group?.kind !== 'group' ||
    !group.aggregate ||
    group.aggregate.kind === 'scalar' ||
    group.aggregate.kind === 'velocity-sum'
  ) {
    throw Error(`Object '${groupId}' is not an amplitude group`);
  }
  if (group.aggregate.kind === kind) {
    return [];
  }
  const operations: FieldEditOperation[] = [
    { kind: 'replace-aggregate', target: groupId, aggregate: { ...group.aggregate, kind } },
  ];
  const parentId = parents.get(groupId),
    parent = parentId === undefined ? undefined : nodes.get(parentId);
  if (parent?.kind === 'group' && parent.aggregate?.kind === 'scalar') {
    const { [groupId]: _read, ...others } = parent.aggregate.childOutputs ?? {};
    const childOutputs =
      kind === 'coherent-amplitude'
        ? {
            ...others,
            [groupId]: { output: 'amplitude', derive: [{ op: 'density' }] } as const,
          }
        : others;
    const { childOutputs: _before, ...rest } = parent.aggregate;
    operations.push({
      kind: 'replace-aggregate',
      target: parent.id,
      aggregate: Object.keys(childOutputs).length ? { ...rest, childOutputs } : rest,
    });
  }
  return operations;
}

/**
 * Copies of the objects `ids` (a selection), each inserted right after its original with every setting, fresh ids
 * for it and its descendants, and a top-level frame shifted by `offset` in its parent's frame (a grid stays put:
 * its frame is fixed). An object whose ancestor is also in `ids` is copied with that ancestor. Returns the
 * operations and the copies' ids in document order.
 */
export function duplicateObjectsOperations(
  document: FieldDocument,
  ids: readonly string[],
  allocateId: (kind: 'source' | 'group') => string,
  offset: Readonly<{ x: number; y: number }>,
): Readonly<{ operations: readonly FieldEditOperation[]; copies: readonly string[] }> {
  const { nodes, parents } = indexTree(document.root),
    wanted = new Set(ids);
  for (const id of wanted) {
    if (!nodes.has(id)) {
      throw Error(`Unknown field object '${id}'`);
    }
  }
  const topmost = subtreeNodes(document.root).filter((node) => {
    for (let up = parents.get(node.id); up !== undefined; up = parents.get(up)) {
      if (wanted.has(up)) {
        return false;
      }
    }
    return wanted.has(node.id);
  });
  const copyOf = (node: FieldObjectDefinition): FieldObjectDefinition => {
    const id = allocateId(node.kind === 'group' ? 'group' : 'source');
    if (node.kind !== 'group') {
      return { ...structuredClone(node), id };
    }
    const children = node.children.map(copyOf),
      renamed = new Map(node.children.map((child, index) => [child.id, children[index].id])),
      outputs = node.aggregate?.childOutputs,
      aggregate =
        node.aggregate && outputs
          ? {
              ...structuredClone(node.aggregate),
              childOutputs: Object.fromEntries(
                Object.entries(outputs).map(([child, output]) => [renamed.get(child) ?? child, output]),
              ),
            }
          : node.aggregate;
    return { ...structuredClone(node), id, children, aggregate };
  };
  // Later siblings first, so an earlier original's index is still valid when its copy goes in.
  const operations: FieldEditOperation[] = [],
    copies = new Map<string, string>();
  for (const original of topmost.toReversed()) {
    const parent = nodes.get(parents.get(original.id)!) as FieldGroupDefinition,
      copy = copyOf(original),
      moved =
        original.kind === 'grid'
          ? copy.frame
          : { ...copy.frame, x: copy.frame.x + offset.x, y: copy.frame.y + offset.y },
      output = parent.aggregate?.childOutputs?.[original.id];
    copies.set(original.id, copy.id);
    operations.push({
      kind: 'insert-object',
      parent: parent.id,
      index: parent.children.indexOf(original) + 1,
      object: { ...copy, frame: moved },
      ...(output === undefined ? {} : { childOutput: structuredClone(output) }),
    });
  }
  return { operations, copies: topmost.map(({ id }) => copies.get(id)!) };
}

function copyAggregate(aggregate: FieldAggregate): FieldAggregate {
  return structuredClone(aggregate) as FieldAggregate;
}

/** Why the switch would be refused, in plain words, or undefined when the edit admits it. */
export function combineAmplitudeGroupRefusal(
  document: FieldDocument,
  groupId: string,
  kind: 'coherent-amplitude' | 'incoherent-density',
): string | undefined {
  let operations: readonly FieldEditOperation[] = [];
  try {
    operations = combineAmplitudeGroupOperations(document, groupId, kind);
    applyFieldEdits(document, operations);
    return undefined;
  } catch {
    // A grid input bound to the group is refused by the grid's own rule, evaluated on the group as switched.
    const nodes = new Map(indexTree(document.root).nodes),
      switched = operations[0];
    if (switched?.kind === 'replace-aggregate') {
      nodes.set(groupId, { ...nodes.get(groupId)!, aggregate: switched.aggregate } as FieldNode);
    }
    const rule = gridBindingRule(nodes);
    for (const node of nodes.values()) {
      if (node.kind !== 'grid') {
        continue;
      }
      for (const [role, input] of Object.entries(node.grid.inputs)) {
        if (input!.object === groupId && rule(node, role, groupId)) {
          const label =
            gridSolverRows[node.grid.solver].roles.find((item) => item.key === role)?.label ?? role;
          return `Not available: the grid ‘${node.name}’ reads this group as its ${label} input`;
        }
      }
    }
    return kind === 'incoherent-density'
      ? 'Not available: the group above reads this group’s phase or signed amplitude, which a density sum does not have'
      : 'Not available: the group above cannot read an amplitude sum';
  }
}

export type AddPlacement = Readonly<{ parent: string; childOutput?: FieldSelection }>;
/** The one read that lets a complex object join a scalar group: its density. */
const densityRead: FieldSelection = { output: 'amplitude', derive: [{ op: 'density' }] };

/**
 * The one placement rule for an Add: the group of `designated`'s subtree that takes `object`, with the read it needs.
 * When supplied, `eligibleGroupIds` restricts that subtree to groups with an actual consumer. Selected groups come
 * before the rest in tree order; in each pool a group that takes the object natively comes before one that takes it
 * through its density (an orbital into an `a0^-3` sum). "Takes" is the document's own unit function, so a group that
 * fits here is one the edit admits.
 */
export function addPlacement(
  designated: FieldGroupDefinition,
  selection: readonly string[],
  object: FieldObjectDefinition,
  eligibleGroupIds?: ReadonlySet<string>,
): AddPlacement | undefined {
  const groups = new Map<string, FieldGroupDefinition>();
  for (const node of subtreeNodes(designated)) {
    if (node.kind === 'group' && (!eligibleGroupIds || eligibleGroupIds.has(node.id))) {
      groups.set(node.id, node);
    }
  }
  const alone = new Map<string, FieldNode>([[object.id, object]]);
  const takes = (group: FieldGroupDefinition, read: FieldSelection): boolean => {
    const aggregate = group.aggregate;
    if (aggregate === null) {
      return false;
    }
    if (aggregate.kind === 'velocity-sum') {
      try {
        return kindOf(read) === 'vector' && isVelocitySumMember(object);
      } catch {
        return false;
      }
    }
    if (kindOf(read) !== (aggregate.kind === 'scalar' ? 'scalar' : 'complex')) {
      return false;
    }
    try {
      return fieldOutputUnits(alone, { ...read, object: object.id }) === aggregate.units;
    } catch {
      return false;
    }
  };
  const reads = [nativeSelection(object), ...(object.kind === 'complex-field' ? [densityRead] : [])];
  const selected = selection.flatMap((id) => groups.get(id) ?? []);
  for (const pool of [selected, [...groups.values()]]) {
    for (const [index, read] of reads.entries()) {
      const group = pool.find((candidate) => takes(candidate, read));
      if (group) {
        return { parent: group.id, ...(index === 0 ? {} : { childOutput: read }) };
      }
    }
  }
  return undefined;
}

/**
 * Where an empty group goes and what it is: the first selected group of `designated`'s subtree, else `designated`,
 * that sums values, amplitudes, densities or Flow velocities, and the same kind. Shape groups are not parents here.
 */
export function addGroupPlacement(
  designated: FieldGroupDefinition,
  selection: readonly string[],
): Readonly<{ parent: string; aggregate: FieldAggregate }> | undefined {
  const members = new Map<string, FieldGroupDefinition>();
  for (const node of subtreeNodes(designated)) {
    if (node.kind === 'group') {
      members.set(node.id, node);
    }
  }
  const like = (group: FieldGroupDefinition | undefined) => {
    const aggregate = group?.aggregate;
    if (!group || !aggregate || (aggregate.kind === 'scalar' && aggregate.units === 'world')) {
      return undefined;
    }
    return {
      parent: group.id,
      aggregate: (aggregate.kind === 'scalar'
        ? { kind: 'scalar', method: 'sum', units: aggregate.units, gain: 1, offset: 0 }
        : aggregate.kind === 'velocity-sum'
          ? { kind: 'velocity-sum' }
          : { kind: 'coherent-amplitude', units: aggregate.units }) satisfies FieldAggregate,
    };
  };
  for (const id of selection) {
    const found = like(members.get(id));
    if (found) {
      return found;
    }
  }
  return like(designated);
}

export function fieldEditTargets(operations: readonly FieldEditOperation[]): readonly string[] {
  const targets = new Set<string>();
  for (const operation of operations) {
    if ('targets' in operation) {
      for (const id of operation.targets) {
        targets.add(id);
      }
    } else if ('target' in operation) {
      targets.add(operation.target);
    } else if ('parent' in operation) {
      targets.add(operation.parent);
    }
  }
  return [...targets];
}

export function isPresentationEdit(operation: FieldEditOperation): boolean {
  return (
    operation.kind === 'set-object-appearance' ||
    operation.kind === 'set-setup-preset' ||
    operation.kind === 'put-decor-prop' ||
    operation.kind === 'patch-decor-prop' ||
    operation.kind === 'remove-decor-prop' ||
    operation.kind === 'replace-scene-callouts'
  );
}

/** Targets whose explicit operations can stage or explicitly activate custom scalar code. */
export function fieldEditCustomCodeTargets(operations: readonly FieldEditOperation[]): readonly string[] {
  const targets = new Set<string>();
  for (const operation of operations) {
    if (
      operation.kind === 'patch-scalar-influence' &&
      (operation.patch.formula === 'custom' || operation.patch.customCode !== undefined)
    ) {
      operation.targets.forEach((id) => targets.add(id));
    } else if (
      operation.kind === 'replace-scalar-producer' &&
      operation.producer.kind === 'influence' &&
      operation.producer.formula === 'custom'
    ) {
      targets.add(operation.target);
    } else if (operation.kind === 'insert-object') {
      for (const node of subtreeNodes(operation.object)) {
        if (
          node.kind === 'field' &&
          node.producer.kind === 'influence' &&
          node.producer.formula === 'custom'
        ) {
          targets.add(node.id);
        }
      }
    }
  }
  return [...targets];
}

type FieldNode = FieldObjectDefinition;
type ScalarAggregatePatch = Readonly<{
  method?: CombineMethod;
  gain?: number;
  offset?: number;
  /** Either part alone keeps the other, so a width drag never undoes a profile pick still in flight. */
  blend?: Partial<Blend> | null;
  level?: number;
}>;

function finite(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw Error(`${label} must be finite`);
  }
}

function addUnique(values: string[], value: string): void {
  if (!values.includes(value)) {
    values.push(value);
  }
}

/** Each object's motion as `advanceSpatialState` resolves it: own binding over its parent's member motion. */
function resolvedMotions(root: FieldGroupDefinition): ReadonlyMap<string, ResolvedCompositionMotion> {
  const result = new Map<string, ResolvedCompositionMotion>();
  const visit = (group: FieldGroupDefinition, inherited: ResolvedCompositionMotion): void => {
    const members = resolveCompositionMotion(group.memberMotion, inherited);
    for (const child of group.children) {
      result.set(child.id, resolveCompositionMotion(child.motion, members));
      if (child.kind === 'group') {
        visit(child, members);
      }
    }
  };
  visit(root, { mode: 'still', settings: defaultMotionSettings });
  return result;
}

function assertPatchKeys(patch: object, allowed: readonly string[], label: string): void {
  if (Object.keys(patch).some((key) => !allowed.includes(key))) {
    throw Error(`${label} contains an unsupported property`);
  }
}

function copyComplexProducer(producer: ComplexProducer): ComplexProducer {
  validateComplexProducer(producer);
  if (producer.kind === 'complex-wave') {
    return { ...producer, coefficient: [...producer.coefficient] as [number, number] };
  }
  if (producer.kind === 'emitter') {
    return copyEmitterProducer(producer);
  }
  return {
    ...producer,
    terms: producer.terms.map((term) => ({
      ...term,
      coefficient: [...term.coefficient] as [number, number],
    })),
    slice: {
      ...producer.slice,
      originBohr: [...producer.slice.originBohr] as [number, number, number],
    },
    orientation: producer.orientation.map((axis) => [...axis] as Vec3) as unknown as Axes3,
  };
}

function copyScalarProducer(producer: ScalarProducer): ScalarProducer {
  validateScalarProducer(producer);
  if (producer.kind === 'shape') {
    return producer.shape === 'circle'
      ? { kind: 'shape', shape: 'circle' }
      : { kind: 'shape', shape: producer.shape, aspect: producer.aspect };
  }
  return producer.kind === 'influence'
    ? { kind: producer.kind, formula: producer.formula, code: producer.code, softness: producer.softness }
    : { kind: producer.kind, samples: producer.samples, values: producer.values.slice() };
}

function sameScalarProducer(a: ScalarProducer, b: ScalarProducer): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'influence' && b.kind === 'influence') {
    return a.formula === b.formula && a.code === b.code && Object.is(a.softness, b.softness);
  }
  if (a.kind === 'painted' && b.kind === 'painted') {
    return a.samples === b.samples && sameNumbers(a.values, b.values);
  }
  if (a.kind === 'shape' && b.kind === 'shape') {
    return a.shape === b.shape && Object.is('aspect' in a && a.aspect, 'aspect' in b && b.aspect);
  }
  return false;
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

function sameComplexProducer(a: ComplexProducer, b: ComplexProducer): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'complex-wave' && b.kind === 'complex-wave') {
    return (
      a.geometry === b.geometry &&
      sameNumbers(a.coefficient, b.coefficient) &&
      Object.is(a.wavenumber, b.wavenumber) &&
      Object.is(a.angularFrequency, b.angularFrequency)
    );
  }
  if (a.kind === 'emitter' && b.kind === 'emitter') {
    return JSON.stringify(copyEmitterProducer(a)) === JSON.stringify(copyEmitterProducer(b));
  }
  if (a.kind !== 'orbital' || b.kind !== 'orbital') {
    return false;
  }
  return (
    Object.is(a.modelTimeRate, b.modelTimeRate) &&
    a.terms.length === b.terms.length &&
    a.terms.every(
      (term, index) =>
        term.n === b.terms[index].n &&
        term.l === b.terms[index].l &&
        term.m === b.terms[index].m &&
        sameNumbers(term.coefficient, b.terms[index].coefficient),
    ) &&
    sameNumbers(a.orientation.flat(), b.orientation.flat()) &&
    sameNumbers(a.slice.originBohr, b.slice.originBohr) &&
    Object.is(a.slice.bohrPerLocalUnit, b.slice.bohrPerLocalUnit)
  );
}

function indexTree(root: FieldGroupDefinition): Readonly<{
  nodes: ReadonlyMap<string, FieldNode>;
  parents: ReadonlyMap<string, string | undefined>;
}> {
  const nodes = new Map<string, FieldNode>(),
    parents = new Map<string, string | undefined>();
  const visit = (node: FieldNode, parent?: string): void => {
    if (nodes.has(node.id)) {
      throw Error(`Duplicate field object id '${node.id}'`);
    }
    nodes.set(node.id, node);
    parents.set(node.id, parent);
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, node.id));
    }
  };
  visit(root);
  return { nodes, parents };
}

function rebuildTree(node: FieldNode, replacements: ReadonlyMap<string, FieldNode>): FieldNode {
  const replacement = replacements.get(node.id) ?? node;
  if (replacement.kind !== 'group') {
    return replacement;
  }
  const children = replacement.children.map((child) => rebuildTree(child, replacements));
  return children.some((child, index) => child !== replacement.children[index])
    ? { ...replacement, children }
    : replacement;
}

function subtreeNodes(root: FieldNode): readonly FieldNode[] {
  const result: FieldNode[] = [];
  const visit = (node: FieldNode): void => {
    result.push(node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(root);
  return result;
}

function replaceTreeNode(
  root: FieldGroupDefinition,
  id: string,
  replacement: FieldNode,
): FieldGroupDefinition {
  if (root.id === id) {
    if (replacement.kind !== 'group') {
      throw Error('Field document root must remain a group');
    }
    return replacement;
  }
  const children = root.children.map((child) => {
    if (child.id === id) {
      return replacement;
    }
    return child.kind === 'group' ? replaceTreeNode(child, id, replacement) : child;
  });
  return children.some((child, index) => child !== root.children[index]) ? { ...root, children } : root;
}

function validateAggregateChildren(group: FieldGroupDefinition, index: ReadonlyMap<string, FieldNode>): void {
  const aggregate = group.aggregate;
  if (aggregate === null) {
    return;
  }
  if (aggregate.kind === 'velocity-sum') {
    fieldOutputUnits(index, { object: group.id, output: 'velocity', meaning: 'velocity' });
    return;
  }
  const expectedKind = aggregate.kind === 'scalar' ? 'scalar' : 'complex';
  for (const child of group.children) {
    const selection = aggregate.childOutputs?.[child.id] ?? nativeSelection(child);
    if (kindOf(selection) !== expectedKind) {
      throw Error(`Group '${group.id}' has an incompatible operand '${child.id}'`);
    }
    const units = fieldOutputUnits(index, { ...selection, object: child.id });
    if (units !== aggregate.units) {
      throw Error(`Group '${group.id}' has an incompatible operand '${child.id}'`);
    }
  }
}

/** Grid bindings may name objects outside the subtree; the caller checks them against the whole tree. */
function withoutGridBindings(node: FieldObjectDefinition): FieldObjectDefinition {
  if (node.kind === 'grid') {
    validateGridDefinition(node.grid);
    return { ...node, grid: { ...node.grid, inputs: {} } };
  }
  return node.kind === 'group' ? { ...node, children: node.children.map(withoutGridBindings) } : node;
}

function validateInsertedSubtree(inserted: FieldObjectDefinition): void {
  const node = withoutGridBindings(inserted);
  const ids = new Set(subtreeNodes(node).map(({ id }) => id));
  const freshId = (prefix: string): string => {
    let id = prefix;
    while (ids.has(id)) {
      id += '_';
    }
    ids.add(id);
    return id;
  };
  const paintedId = freshId('__field_edit_validation_painted__'),
    livingId = freshId('__field_edit_validation_living__'),
    rootId = freshId('__field_edit_validation_root__');
  const dummyPaint: FieldObjectDefinition = {
    id: paintedId,
    name: 'Painted',
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const living: FieldGroupDefinition = {
    id: livingId,
    name: 'Living',
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    kind: 'group',
    children: [node],
    aggregate: null,
    memberMotion: { mode: 'still' },
  };
  const root: FieldGroupDefinition = {
    id: rootId,
    name: 'Document',
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    kind: 'group',
    children: [dummyPaint, living],
    aggregate: null,
    memberMotion: { mode: 'still' },
  };
  validateFieldDocument(
    { format: 'nablab', version: 2, root },
    { painted: paintedId, living: livingId, scalarAggregate: null },
  );
}

function validateLivingBudget(living: FieldGroupDefinition): void {
  let paintedValues = 0;
  const visit = (node: FieldNode, depth: number): void => {
    if (depth > livingLimits.depth) {
      throw Error(`Living cannot be nested beyond ${livingLimits.depth} levels`);
    }
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, depth + 1));
    } else {
      if (node.kind === 'field' && node.producer.kind === 'painted') {
        paintedValues += node.producer.values.length;
        if (paintedValues > livingLimits.paintedValues) {
          throw Error('Painted data exceeds the living budget');
        }
      }
    }
  };
  living.children.forEach((child) => visit(child, 0));
}

function livingWrapper(root: FieldGroupDefinition): FieldGroupDefinition {
  const [painted, living] = root.children;
  if (
    root.children.length !== 2 ||
    painted?.kind !== 'field' ||
    painted.producer.kind !== 'painted' ||
    living?.kind !== 'group'
  ) {
    throw Error('Structural edits require the retained Painted and Living branches');
  }
  return living;
}

function withoutSceneParts({
  symmetry: _symmetry,
  sliceRate: _sliceRate,
  props: _props,
  callouts: _callouts,
  ...rest
}: FieldDocument): FieldDocument {
  return rest;
}

/**
 * Apply a small ordered batch to an already admitted document. The document owner
 * validates structural/load candidates; this path validates only changed payloads.
 */
export function applyFieldEdits(
  document: FieldDocument,
  operations: readonly FieldEditOperation[],
): FieldEditResult {
  if (!document || document.version !== 2 || document.root?.kind !== 'group') {
    throw Error('Unsupported field document');
  }
  if (!Array.isArray(operations) || operations.length > 1024) {
    throw Error('Field edit batch exceeds 1024 operations');
  }

  const originalIndex = indexTree(document.root),
    originalIds = new Set(originalIndex.nodes.keys());
  let workingRoot = document.root,
    { nodes, parents } = originalIndex;
  const replacements = new Map<string, FieldNode>();
  const recompileIds: string[] = [],
    revalidateAggregateIds: string[] = [];
  const spatialTargets: string[] = [];
  const gridRestartIds: string[] = [];
  let motionEdited = false,
    symmetry = document.symmetry,
    sliceRate = document.sliceRate,
    props = document.props,
    callouts = document.callouts;
  const customCodeStagedIds: string[] = [],
    paintChanges: AcceptedPaintChange[] = [];
  const clonedPaintValues = new Map<string, number[]>();
  const paintCounts = new Map<string, number>();
  const pending = operations.map((operation: FieldEditOperation) => ({
    operation,
    inverse: [] as FieldEditOperation[],
  }));
  const insertedIds = new Set<string>();

  const current = (id: string): FieldNode => {
    const node = replacements.get(id) ?? nodes.get(id);
    if (!node) {
      throw Error(`Unknown field object '${id}'`);
    }
    return node;
  };
  const livingObject = (id: string): FieldNode | undefined => {
    const living = livingWrapper(workingRoot).id;
    for (let parent = parents.get(id); parent !== undefined; parent = parents.get(parent)) {
      if (parent === living) {
        return current(id);
      }
    }
    return undefined;
  };
  const needsCompile = (id: string): void => {
    addUnique(recompileIds, id);
    let parent = parents.get(id);
    while (parent !== undefined) {
      const ancestor = current(parent);
      if (ancestor.kind === 'group' && ancestor.aggregate !== null) {
        addUnique(recompileIds, parent);
      }
      parent = parents.get(parent);
    }
  };
  const needsAggregateValidation = (id: string): void => {
    let parent: string | undefined = id;
    while (parent !== undefined) {
      const ancestor = current(parent);
      if (ancestor.kind === 'group' && ancestor.aggregate !== null) {
        addUnique(revalidateAggregateIds, parent);
      }
      parent = parents.get(parent);
    }
  };
  const update = (id: string, node: FieldNode, validateAggregates = true): void => {
    replacements.set(id, node);
    if (validateAggregates) {
      needsAggregateValidation(id);
    }
  };
  const targets = (ids: readonly string[]): readonly FieldNode[] => {
    if (!Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length) {
      throw Error('Edit targets must be nonempty unique ids');
    }
    return ids.map(current);
  };

  for (let operationIndex = 0; operationIndex < pending.length; operationIndex++) {
    let { operation } = pending[operationIndex];
    const { inverse } = pending[operationIndex];
    if (operation.kind === 'apply-analytic-setup' || operation.kind === 'set-orbital-angle') {
      const root = rebuildTree(workingRoot, replacements) as FieldGroupDefinition;
      let edits: readonly FieldEditOperation[] | undefined;
      if (operation.kind === 'apply-analytic-setup') {
        const {
          preset,
          subject,
          targets: [anchor],
        } = operation;
        const setup = analyticSetupOverview(root, livingWrapper(root).id, subject);
        const choice = setup?.choices.find(({ id }) => id === preset);
        if (choice && 'reason' in choice) {
          throw Error(choice.reason);
        }
        if (
          setup?.anchor.id !== anchor ||
          !choice ||
          !sameCompositionValue(operation.targets, [
            ...new Set([anchor, ...fieldEditTargets(choice.operations), subject]),
          ])
        ) {
          throw Error('The Setup target or its active members changed.');
        }
        edits = choice.operations;
      } else {
        const { target, angle, degrees } = operation;
        const orbital = livingObject(target);
        if (
          orbital?.kind !== 'complex-field' ||
          orbital.producer.kind !== 'orbital' ||
          (angle !== 'tilt' && angle !== 'turn') ||
          !Number.isFinite(degrees) ||
          degrees < (angle === 'tilt' ? 0 : -180) ||
          degrees > 180
        ) {
          throw Error('Tilt and Turn require an admitted orbital angle.');
        }
        edits = orbitalAngleEdits({ ...orbital, producer: orbital.producer }, angle, degrees);
      }
      pending.splice(operationIndex, 1, ...edits.map((edit) => ({ operation: edit, inverse: [] })));
      operationIndex--;
      continue;
    }
    if (operation.kind === 'apply-quantum-setup') {
      const {
        preset,
        targets: [gridId, barrier],
      } = operation;
      const grid = livingObject(gridId);
      if (grid?.kind !== 'grid' || grid.grid.solver !== 'quantum') {
        throw Error('Quantum Setup needs a Quantum grid in Living.');
      }
      const root = rebuildTree(workingRoot, replacements) as FieldGroupDefinition;
      const choice = quantumSetupOverview({ ...document, root, symmetry }, grid).choices.find(
        ({ id }) => id === preset,
      );
      if (!choice || 'reason' in choice) {
        throw Error(choice?.reason ?? 'This Quantum grid does not offer that Setup.');
      }
      if (choice.target !== barrier || (barrier !== undefined && !livingObject(barrier))) {
        throw Error('The Quantum Setup barrier changed.');
      }
      pending.splice(operationIndex, 1, ...choice.edits.map((edit) => ({ operation: edit, inverse: [] })));
      operationIndex--;
      continue;
    }
    if (operation.kind === 'apply-wave-glass') {
      const [targetId, gridId] = operation.targets;
      const target = livingObject(targetId);
      const root = rebuildTree(workingRoot, replacements) as FieldGroupDefinition;
      const glass =
        target && waveGlassMaterial({ ...document, root, symmetry }, livingWrapper(root).id, target);
      if (!glass || 'reason' in glass || glass.grid.id !== gridId) {
        throw Error(glass && 'reason' in glass ? glass.reason : 'The Wave Index binding changed.');
      }
      const edits: readonly FieldEditOperation[] = [
        { kind: 'set-object-appearance', target: targetId, appearance: glassAppearance },
        { kind: 'set-wave-material', target: targetId, material: 'glass' },
      ];
      pending.splice(operationIndex, 1, ...edits.map((edit) => ({ operation: edit, inverse: [] })));
      operationIndex--;
      continue;
    }
    if (operation.kind === 'set-wave-material') {
      const node = livingObject(operation.target);
      if (!node || (node.kind !== 'field' && !(node.kind === 'group' && node.aggregate?.kind === 'scalar'))) {
        throw Error('Wave material needs a scalar object in Living.');
      }
      if (operation.material !== null && operation.material !== 'glass') {
        throw Error('Unknown Wave material.');
      }
      const { waveMaterial: before, ...rest } = node;
      const material = operation.material ?? undefined;
      if (before !== material) {
        inverse.push({ kind: 'set-wave-material', target: node.id, material: before ?? null });
        update(node.id, { ...rest, ...(material && { waveMaterial: material }) }, false);
      }
      continue;
    }
    if (operation.kind === 'apply-wave-setup') {
      const {
        preset,
        targets: [gridId, emitter],
      } = operation;
      const grid = livingObject(gridId);
      if (grid?.kind !== 'grid' || grid.grid.solver !== 'wave') {
        throw Error('Wave Setup needs a Wave grid in Living.');
      }
      const root = rebuildTree(workingRoot, replacements) as FieldGroupDefinition;
      const choice = waveSetupOverview(root, grid, emitter).choices.find(({ id }) => id === preset);
      if (!choice || 'reason' in choice) {
        throw Error(choice?.reason ?? 'This Wave grid does not offer that Setup.');
      }
      if (choice.emitter !== emitter) {
        throw Error('The Wave Setup emitter changed.');
      }
      pending.splice(operationIndex, 1, ...choice.edits.map((edit) => ({ operation: edit, inverse: [] })));
      operationIndex--;
      continue;
    }
    if (operation.kind === 'patch-emitter-frequency') {
      const node = livingObject(operation.target);
      if (node?.kind !== 'complex-field' || node.producer.kind !== 'emitter') {
        throw Error('Frequency needs an emitter in Living.');
      }
      operation = {
        kind: 'replace-complex-producer',
        target: node.id,
        producer: { ...node.producer, frequency: operation.frequency },
      };
    }
    if (operation.kind === 'set-gravity-orbit-speed') {
      const { target, speed } = operation;
      if (speed !== 'circular' && speed !== 'escape') {
        throw Error('Unknown Gravity orbit speed');
      }
      const root = rebuildTree(workingRoot, replacements) as FieldGroupDefinition;
      const plan = gravityOrbitPlan(root, livingWrapper(root).id, target);
      if ('reason' in plan) {
        throw Error(plan.reason);
      }
      operation = { kind: 'patch-spatial-transform', target, patch: { initialVelocity: plan[speed] } };
    }
    if (operation.kind === 'set-gravity-release') {
      if (!isMotionRelease(operation.release)) {
        throw Error('Invalid Gravity release');
      }
      const root = rebuildTree(workingRoot, replacements) as FieldGroupDefinition;
      const target = gravityBody(root, livingWrapper(root).id, operation.target);
      if (!target) {
        throw Error('Choose an enabled Gravity body in Living.');
      }
      operation = {
        kind: 'patch-motion',
        targets: [target.body.id],
        patch: { motion: withMotionRelease(target.body.motion, operation.release) },
      };
    }
    if (operation.kind === 'set-setup-preset') {
      const node = livingObject(operation.target);
      if (!node) {
        throw Error('Setup presets belong to Living objects');
      }
      const preset = operation.preset ?? undefined;
      if (operation.preset !== null) {
        validateSetupPresetId(operation.preset);
      }
      const boundTarget = operation.boundTarget;
      if (boundTarget !== undefined) {
        validateSetupBoundTarget(node, preset, boundTarget);
      }
      const oldTarget = node.setupBoundTargetId;
      if (node.setupPresetId !== preset || oldTarget !== boundTarget) {
        const { setupPresetId: before, setupBoundTargetId: _boundTarget, ...rest } = node;
        inverse.push({
          kind: 'set-setup-preset',
          target: node.id,
          preset: before ?? null,
          ...(oldTarget !== undefined && { boundTarget: oldTarget }),
        });
        update(
          node.id,
          {
            ...rest,
            ...(boundTarget === undefined ? {} : { setupBoundTargetId: boundTarget }),
            ...(preset === undefined ? {} : { setupPresetId: preset }),
          },
          false,
        );
      }
      continue;
    }
    if (operation.kind === 'set-object-appearance') {
      const node = current(operation.target);
      const appearance = operation.appearance === null ? undefined : operation.appearance;
      if (operation.appearance !== null) {
        validateObjectAppearance(operation.appearance);
      }
      if (node.appearance !== appearance) {
        const { appearance: before, ...rest } = node;
        inverse.push({ kind: 'set-object-appearance', target: node.id, appearance: before ?? null });
        update(node.id, { ...rest, ...(appearance ? { appearance } : {}) }, false);
      }
      continue;
    }
    if (operation.kind === 'put-decor-prop') {
      validateDecorProp(operation.prop);
      const prop = copyDecorProp(operation.prop);
      const next = [...(props ?? [])];
      if (next.some(({ id }) => id === prop.id)) {
        throw Error('Duplicate decorative prop id');
      }
      const index = operation.index ?? next.length;
      if (!Number.isInteger(index) || index < 0 || index > next.length) {
        throw Error('Invalid prop position');
      }
      inverse.push({ kind: 'remove-decor-prop', propId: prop.id });
      next.splice(index, 0, prop);
      props = next;
      continue;
    }
    if (operation.kind === 'patch-decor-prop') {
      const index = props?.findIndex(({ id }) => id === operation.propId) ?? -1;
      if (!props || index < 0) {
        throw Error('Unknown decorative prop');
      }
      const before = props[index];
      const patch = operation.patch;
      const updated = {
        ...before,
        ...(patch.name === undefined ? {} : { name: patch.name }),
        frame: { ...before.frame, ...patch.frame },
      };
      validateDecorProp(updated);
      if (!sameCompositionValue(before, updated)) {
        inverse.push({
          kind: 'patch-decor-prop',
          propId: before.id,
          patch: {
            ...(patch.name === undefined ? {} : { name: before.name }),
            ...(patch.frame === undefined ? {} : { frame: before.frame }),
          },
        });
        props = props.with(index, copyDecorProp(updated));
      }
      continue;
    }
    if (operation.kind === 'remove-decor-prop') {
      const next = [...(props ?? [])];
      const index = next.findIndex(({ id }) => id === operation.propId);
      if (index < 0) {
        throw Error('Unknown decorative prop');
      }
      inverse.push({ kind: 'put-decor-prop', prop: next[index], index });
      next.splice(index, 1);
      props = next.length ? next : undefined;
      continue;
    }
    if (operation.kind === 'replace-scene-callouts') {
      validateSceneCallouts(operation.callouts, livingObject);
      const next: readonly SceneCallout[] | undefined = operation.callouts.length
        ? operation.callouts
        : undefined;
      if (!sameCompositionValue(callouts, next)) {
        inverse.push({ kind: 'replace-scene-callouts', callouts: callouts ?? [] });
        callouts = next?.map((callout) => copySceneCallout(callout));
      }
      continue;
    }
    if (operation.kind === 'set-symmetry') {
      const next = operation.symmetry ?? undefined;
      if (next) {
        validateFieldSymmetry(next);
      }
      if (!sameSymmetry(symmetry, next)) {
        inverse.push({ kind: 'set-symmetry', symmetry: symmetry ? { ...symmetry } : null });
        symmetry = next && { mirrors: next.mirrors, twins: next.twins };
      }
      continue;
    }
    if (operation.kind === 'set-slice-rate') {
      validateSliceRate(operation.rate);
      // The default is stored as absent, one form for one value.
      const next = operation.rate === defaultSliceRate ? undefined : operation.rate;
      if (next !== sliceRate) {
        inverse.push({ kind: 'set-slice-rate', rate: sliceRate ?? defaultSliceRate });
        sliceRate = next;
      }
      continue;
    }
    if (operation.kind === 'insert-object') {
      if (typeof operation.parent !== 'string' || !operation.parent) {
        throw Error('Inserted objects require a Living group parent');
      }
      if (!operation.object || typeof operation.object !== 'object') {
        throw Error('Inserted object must be a field object');
      }
      const materialized = rebuildTree(workingRoot, replacements) as FieldGroupDefinition,
        materializedIndex = indexTree(materialized),
        parent = materializedIndex.nodes.get(operation.parent);
      if (!parent || parent.kind !== 'group') {
        throw Error(`Unknown insertion group '${operation.parent}'`);
      }
      const living = livingWrapper(materialized),
        parentInLiving = (() => {
          let id: string | undefined = parent.id;
          while (id !== undefined) {
            if (id === living.id) {
              return true;
            }
            id = materializedIndex.parents.get(id);
          }
          return false;
        })();
      if (!parentInLiving) {
        throw Error(`Structural inserts must target the Living branch ('${parent.id}')`);
      }
      const index = operation.index === undefined ? parent.children.length : operation.index;
      if (!Number.isSafeInteger(index) || index < 0 || index > parent.children.length) {
        throw Error(`Insert index is outside group '${parent.id}'`);
      }
      if (operation.childOutput !== undefined && parent.aggregate === null) {
        throw Error(`Organization group '${parent.id}' cannot store a child output selection`);
      }
      const object = structuredClone(operation.object),
        inserted = subtreeNodes(object),
        subtreeIdSet = new Set<string>();
      for (const node of inserted) {
        if (subtreeIdSet.has(node.id) || materializedIndex.nodes.has(node.id) || originalIds.has(node.id)) {
          throw Error(`Inserted field object id '${node.id}' is already used`);
        }
        if (insertedIds.has(node.id)) {
          throw Error(`Inserted field object id '${node.id}' is reused in this edit batch`);
        }
        subtreeIdSet.add(node.id);
      }
      validateInsertedSubtree(object);
      let aggregate =
        parent.aggregate === null
          ? null
          : {
              ...parent.aggregate,
              ...(parent.aggregate.childOutputs === undefined
                ? {}
                : { childOutputs: { ...parent.aggregate.childOutputs } }),
            };
      if (aggregate !== null && operation.childOutput !== undefined) {
        aggregate = {
          ...aggregate,
          childOutputs: {
            ...aggregate.childOutputs,
            [object.id]: structuredClone(operation.childOutput),
          },
        };
      }
      const children = [...parent.children];
      children.splice(index, 0, object);
      const nextParent = { ...parent, children, aggregate };
      let nextRoot = replaceTreeNode(materialized, parent.id, nextParent);
      const nextLiving = livingWrapper(nextRoot);
      validateLivingBudget(nextLiving);
      const nextIndex = indexTree(nextRoot);
      validateAggregateChildren(nextParent, nextIndex.nodes);
      workingRoot = nextRoot;
      nodes = nextIndex.nodes;
      parents = nextIndex.parents;
      replacements.clear();
      for (const node of inserted) {
        insertedIds.add(node.id);
        if (
          node.kind === 'field' &&
          node.producer.kind === 'influence' &&
          node.producer.formula === 'custom'
        ) {
          addUnique(customCodeStagedIds, node.id);
        }
      }
      needsCompile(parent.id);
      needsAggregateValidation(parent.id);
      inverse.push({ kind: 'remove-object', target: object.id });
      continue;
    }

    if (operation.kind === 'remove-object') {
      const materialized = rebuildTree(workingRoot, replacements) as FieldGroupDefinition,
        materializedIndex = indexTree(materialized),
        target = materializedIndex.nodes.get(operation.target),
        parentId = materializedIndex.parents.get(operation.target);
      if (!target || parentId === undefined) {
        throw Error(`Unknown or protected field object '${operation.target}'`);
      }
      const living = livingWrapper(materialized),
        targetInLiving = (() => {
          let id: string | undefined = target.id;
          while (id !== undefined) {
            if (id === living.id) {
              return true;
            }
            id = materializedIndex.parents.get(id);
          }
          return false;
        })();
      if (!targetInLiving || target.id === living.id) {
        throw Error(`Structural removes must target an object inside Living ('${target.id}')`);
      }
      const parent = materializedIndex.nodes.get(parentId);
      if (!parent || parent.kind !== 'group') {
        throw Error(`Unknown parent for field object '${target.id}'`);
      }
      const index = parent.children.findIndex((child) => child.id === target.id);
      if (index < 0) {
        throw Error(`Parent '${parent.id}' does not contain '${target.id}'`);
      }
      const removedSelection = parent.aggregate?.childOutputs?.[target.id],
        children = [...parent.children];
      children.splice(index, 1);
      let aggregate = parent.aggregate;
      if (aggregate?.childOutputs !== undefined && Object.hasOwn(aggregate.childOutputs, target.id)) {
        const childOutputs = { ...aggregate.childOutputs };
        delete childOutputs[target.id];
        aggregate = { ...aggregate, childOutputs };
      }
      const nextParent = { ...parent, children, aggregate },
        nextRoot = replaceTreeNode(materialized, parent.id, nextParent),
        nextLiving = livingWrapper(nextRoot);
      validateLivingBudget(nextLiving);
      const nextIndex = indexTree(nextRoot);
      validateAggregateChildren(nextParent, nextIndex.nodes);
      workingRoot = nextRoot;
      nodes = nextIndex.nodes;
      parents = nextIndex.parents;
      replacements.clear();
      needsCompile(parent.id);
      needsAggregateValidation(parent.id);
      inverse.push({
        kind: 'insert-object',
        parent: parent.id,
        index,
        object: structuredClone(target),
        ...(removedSelection === undefined ? {} : { childOutput: structuredClone(removedSelection) }),
      });
      // Removing a bound object unbinds its roles, as a removed child leaves `childOutputs`; the restore follows the
      // insert in the inverse, so Undo rebinds an object that exists again.
      const removed = new Set(subtreeNodes(target).map(({ id }) => id));
      if (callouts) {
        const remaining = callouts.filter((callout) => !removed.has(calloutObject(callout) ?? ''));
        if (remaining.length !== callouts.length) {
          inverse.push({ kind: 'replace-scene-callouts', callouts });
          callouts = remaining.length ? remaining : undefined;
        }
      }
      for (const node of nodes.values()) {
        if (node.kind !== 'grid') {
          continue;
        }
        const inputs = Object.entries(node.grid.inputs).filter(([, input]) => !removed.has(input!.object));
        if (inputs.length !== Object.keys(node.grid.inputs).length) {
          inverse.push({ kind: 'replace-grid', target: node.id, grid: copyGridDefinition(node.grid) });
          update(node.id, { ...node, grid: { ...node.grid, inputs: Object.fromEntries(inputs) } });
          needsCompile(node.id);
        }
      }
      continue;
    }

    if (operation.kind === 'set-enabled') {
      if (typeof operation.enabled !== 'boolean') {
        throw Error('Enabled state must be boolean');
      }
      const prior = new Map<boolean, string[]>();
      for (const node of targets(operation.targets)) {
        if (node.enabled !== operation.enabled) {
          const ids = prior.get(node.enabled) ?? [];
          ids.push(node.id);
          prior.set(node.enabled, ids);
          update(node.id, { ...node, enabled: operation.enabled });
          needsCompile(node.id);
        }
      }
      for (const [enabled, ids] of prior) {
        inverse.push({ kind: 'set-enabled', targets: ids, enabled });
      }
      continue;
    }

    if (operation.kind === 'rename-object') {
      const node = current(operation.target);
      if (typeof operation.name !== 'string') {
        throw Error('Object name must be a string');
      }
      const name = operation.name.trim();
      if (!name) {
        throw Error('Object name cannot be empty');
      }
      const candidate = { ...node, name };
      validateSpatialObjectBase(candidate);
      if (name !== node.name) {
        inverse.push({ kind: 'rename-object', target: node.id, name: node.name });
        update(node.id, candidate, false);
      }
      continue;
    }

    if (operation.kind === 'patch-spatial-transform') {
      const node = current(operation.target);
      if (node.id === document.root.id || parents.get(node.id) === document.root.id) {
        throw Error(`Spatial transform cannot target retained document or experiment wrapper '${node.id}'`);
      }
      const patch = operation.patch;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw Error('Spatial transform patch must be an object');
      }
      assertPatchKeys(
        patch,
        ['frame', 'orbitCenter', 'wanderCenter', 'initialVelocity'],
        'Spatial transform patch',
      );
      if (!Object.keys(patch).length) {
        throw Error('Spatial transform patch is empty');
      }
      addUnique(spatialTargets, node.id);

      let nextFrame = node.frame;
      let frameInverse: Partial<SpatialTransformPatch['frame']> | undefined;
      if (patch.frame !== undefined) {
        const framePatch = patch.frame;
        if (!framePatch || typeof framePatch !== 'object' || Array.isArray(framePatch)) {
          throw Error('Spatial frame patch must be an object');
        }
        assertPatchKeys(framePatch, ['x', 'y', 'size', 'rotation'], 'Spatial frame patch');
        const frameKeys = (['x', 'y', 'size', 'rotation'] as const).filter((key) =>
          Object.hasOwn(framePatch, key),
        );
        if (!frameKeys.length) {
          throw Error('Spatial frame patch is empty');
        }
        for (const key of frameKeys) {
          const value = framePatch[key];
          if (value === undefined) {
            throw Error(`Spatial frame '${key}' must be finite`);
          }
          finite(value, `Spatial frame '${key}'`);
          if (key === 'size' && value <= 0) {
            throw Error('Spatial frame size must be positive');
          }
        }
        const inverseFrame: { x?: number; y?: number; size?: number; rotation?: number } = {};
        const candidate = { ...node.frame, ...framePatch };
        for (const key of frameKeys) {
          if (!Object.is(candidate[key], node.frame[key])) {
            inverseFrame[key] = node.frame[key];
          }
        }
        if (Object.keys(inverseFrame).length) {
          nextFrame = candidate;
          frameInverse = inverseFrame;
        }
      }

      let nextOrbit = node.orbit;
      let orbitInverse: SpatialTransformPatch['orbitCenter'] | undefined;
      if (patch.orbitCenter !== undefined) {
        const center = patch.orbitCenter;
        if (!center || typeof center !== 'object' || Array.isArray(center)) {
          throw Error('Orbit center patch must be an object');
        }
        assertPatchKeys(center, ['cx', 'cy'], 'Orbit center patch');
        if (!Object.hasOwn(center, 'cx') || !Object.hasOwn(center, 'cy')) {
          throw Error('Orbit center patch requires cx and cy');
        }
        finite(center.cx, 'Orbit center x');
        finite(center.cy, 'Orbit center y');
        if (!node.orbit) {
          throw Error(`Object '${node.id}' has no authored Orbit path`);
        }
        if (!Object.is(center.cx, node.orbit.cx) || !Object.is(center.cy, node.orbit.cy)) {
          orbitInverse = { cx: node.orbit.cx, cy: node.orbit.cy };
          nextOrbit = { ...node.orbit, cx: center.cx, cy: center.cy };
        }
      }

      let nextWander = node.wander;
      let wanderInverse: SpatialTransformPatch['wanderCenter'] | undefined;
      if (patch.wanderCenter !== undefined) {
        const center = patch.wanderCenter;
        if (!center || typeof center !== 'object' || Array.isArray(center)) {
          throw Error('Wander center patch must be an object');
        }
        assertPatchKeys(center, ['cx', 'cy'], 'Wander center patch');
        if (!Object.hasOwn(center, 'cx') || !Object.hasOwn(center, 'cy')) {
          throw Error('Wander center patch requires cx and cy');
        }
        finite(center.cx, 'Wander center x');
        finite(center.cy, 'Wander center y');
        if (!node.wander) {
          throw Error(`Object '${node.id}' has no authored Wander region`);
        }
        if (!Object.is(center.cx, node.wander.cx) || !Object.is(center.cy, node.wander.cy)) {
          wanderInverse = { cx: node.wander.cx, cy: node.wander.cy };
          nextWander = { ...node.wander, cx: center.cx, cy: center.cy };
        }
      }

      let nextVelocity = node.initialVelocity;
      if (patch.initialVelocity !== undefined) {
        const velocity = patch.initialVelocity;
        if (!velocity || typeof velocity !== 'object' || Array.isArray(velocity)) {
          throw Error('Initial velocity patch must be an object');
        }
        assertPatchKeys(velocity, ['x', 'y'], 'Initial velocity patch');
        finite(velocity.x, 'Initial x velocity');
        finite(velocity.y, 'Initial y velocity');
        if (
          !Object.is(velocity.x, node.initialVelocity.x) ||
          !Object.is(velocity.y, node.initialVelocity.y)
        ) {
          nextVelocity = { x: velocity.x, y: velocity.y };
        }
      }

      if (node.kind === 'grid' && (nextFrame.size !== 1 || nextFrame.rotation !== 0)) {
        throw Error(`Grid '${node.id}' only moves: its frame keeps size 1 and rotation 0`);
      }
      if (
        nextFrame !== node.frame ||
        nextOrbit !== node.orbit ||
        nextWander !== node.wander ||
        nextVelocity !== node.initialVelocity
      ) {
        const candidate = {
          ...node,
          frame: nextFrame,
          initialVelocity: nextVelocity,
          ...(nextOrbit === undefined ? {} : { orbit: nextOrbit }),
          ...(nextWander === undefined ? {} : { wander: nextWander }),
        };
        validateSpatialObjectBase(candidate);
        const inversePatch: {
          frame?: { x?: number; y?: number; size?: number; rotation?: number };
          orbitCenter?: SpatialTransformPatch['orbitCenter'];
          wanderCenter?: SpatialTransformPatch['wanderCenter'];
          initialVelocity?: SpatialTransformPatch['initialVelocity'];
        } = {};
        if (nextVelocity !== node.initialVelocity) {
          inversePatch.initialVelocity = { ...node.initialVelocity };
        }
        if (frameInverse) {
          inversePatch.frame = frameInverse;
        }
        if (orbitInverse) {
          inversePatch.orbitCenter = orbitInverse;
        }
        if (wanderInverse) {
          inversePatch.wanderCenter = wanderInverse;
        }
        inverse.push({ kind: 'patch-spatial-transform', target: node.id, patch: inversePatch });
        update(node.id, candidate);
      }
      continue;
    }

    if (operation.kind === 'patch-motion') {
      const patch = operation.patch;
      if (!patch || Object.keys(patch).length === 0) {
        throw Error('Motion patch is empty');
      }
      assertPatchKeys(patch, ['motion', 'memberMotion', 'memberSettings'], 'Motion patch');
      if (patch.memberSettings !== undefined) {
        assertPatchKeys(
          patch.memberSettings,
          motionOverrideKeys.filter((key) => key !== 'release'),
          'Member settings patch',
        );
      }
      for (const node of targets(operation.targets)) {
        if (patch.motion !== undefined) {
          if (node.id === document.root.id || parents.get(node.id) === document.root.id) {
            throw Error(`Motion cannot target retained document or experiment wrapper '${node.id}'`);
          }
          if (node.kind === 'grid' && patch.motion.mode !== 'still') {
            throw Error(`Grid '${node.id}' keeps Still motion`);
          }
          validateCompositionMotion(patch.motion);
        }
        let memberMotion = patch.memberMotion;
        if (memberMotion !== undefined || patch.memberSettings !== undefined) {
          if (node.kind !== 'group') {
            throw Error(`Object '${node.id}' has no members to move`);
          }
          if (patch.memberSettings !== undefined) {
            const binding =
              memberMotion?.settings || memberMotion?.overrides
                ? memberMotion
                : { ...node.memberMotion, mode: memberMotion?.mode ?? node.memberMotion.mode };
            memberMotion = withMotionSettings(binding, patch.memberSettings);
          }
          validateCompositionMotion(memberMotion!);
        }
        const inversePatch: { motion?: CompositionMotion; memberMotion?: CompositionMotion } = {};
        if (patch.motion !== undefined && !sameCompositionValue(patch.motion, node.motion)) {
          inversePatch.motion = node.motion;
        }
        if (
          memberMotion !== undefined &&
          node.kind === 'group' &&
          !sameCompositionValue(memberMotion, node.memberMotion)
        ) {
          inversePatch.memberMotion = node.memberMotion;
        }
        if (Object.keys(inversePatch).length) {
          inverse.push({ kind: 'patch-motion', targets: [node.id], patch: inversePatch });
          update(
            node.id,
            {
              ...node,
              ...(inversePatch.motion ? { motion: structuredClone(patch.motion!) } : {}),
              ...(inversePatch.memberMotion ? { memberMotion: structuredClone(memberMotion!) } : {}),
            },
            false,
          );
          motionEdited = true;
        }
      }
      continue;
    }

    if (operation.kind === 'patch-scalar-values') {
      const patch = operation.patch;
      if (!patch || Object.keys(patch).length === 0) {
        throw Error('Scalar value patch is empty');
      }
      assertPatchKeys(patch, ['gain', 'offset', 'color'], 'Scalar value patch');
      for (const node of targets(operation.targets)) {
        if (node.kind !== 'field') {
          throw Error(`Object '${node.id}' is not a scalar field`);
        }
        if (patch.gain !== undefined) {
          finite(patch.gain, 'Scalar gain');
        }
        if (patch.offset !== undefined) {
          finite(patch.offset, 'Scalar offset');
        }
        if (patch.color !== undefined && patch.color !== null) {
          sourceColorHex({ id: node.id, color: patch.color });
        }
        const color = patch.color === null ? undefined : patch.color;
        const changedNode: ScalarFieldObject = {
          ...node,
          ...(patch.gain === undefined ? {} : { gain: patch.gain }),
          ...(patch.offset === undefined ? {} : { offset: patch.offset }),
          ...(patch.color === undefined ? {} : { color }),
        };
        const valueChanged = changedNode.gain !== node.gain || changedNode.offset !== node.offset;
        if (valueChanged || changedNode.color !== node.color) {
          const inversePatch: { gain?: number; offset?: number; color?: string | null } = {};
          if (patch.gain !== undefined && changedNode.gain !== node.gain) {
            inversePatch.gain = node.gain;
          }
          if (patch.offset !== undefined && changedNode.offset !== node.offset) {
            inversePatch.offset = node.offset;
          }
          if (patch.color !== undefined && changedNode.color !== node.color) {
            inversePatch.color = node.color ?? null;
          }
          inverse.push({ kind: 'patch-scalar-values', targets: [node.id], patch: inversePatch });
          update(node.id, changedNode, valueChanged);
        }
      }
      continue;
    }

    if (operation.kind === 'patch-scalar-influence') {
      const patch = operation.patch;
      if (!patch || Object.keys(patch).length === 0) {
        throw Error('Scalar influence patch is empty');
      }
      assertPatchKeys(patch, ['formula', 'softness', 'customCode'], 'Scalar influence patch');
      if (patch.formula !== undefined && typeof patch.formula !== 'string') {
        throw Error('Formula id must be a string');
      }
      for (const node of targets(operation.targets)) {
        if (node.kind !== 'field' || node.producer.kind !== 'influence') {
          throw Error(`Object '${node.id}' has no scalar influence producer`);
        }
        const formulaId = patch.formula === undefined ? node.producer.formula : patch.formula;
        const native =
          formulaId === 'custom' ? undefined : sourceFormulas.find((formula) => formula.id === formulaId);
        if (formulaId !== 'custom' && !native) {
          throw Error(`Unknown native formula '${formulaId}'`);
        }
        if (patch.softness !== undefined && (!Number.isFinite(patch.softness) || patch.softness <= 0)) {
          throw Error('Softness must be finite and positive');
        }
        const formulaChanged = formulaId !== node.producer.formula;
        let code = node.producer.code;
        if (formulaId === 'custom') {
          if (patch.customCode !== undefined) {
            code = patch.customCode;
          } else if (formulaChanged) {
            throw Error(`Custom formula for '${node.id}' requires staged code`);
          }
          if (typeof code !== 'string') {
            throw Error('Invalid staged custom code');
          }
        } else {
          if (patch.customCode !== undefined) {
            throw Error('Custom code can only be staged for a custom formula');
          }
          if (patch.formula !== undefined) {
            code = native!.expression;
          }
        }
        const producer = {
          ...node.producer,
          formula: formulaId,
          code,
          softness: patch.softness ?? node.producer.softness,
        };
        validateScalarProducer(producer);
        const producerChanged =
          formulaChanged ||
          producer.code !== node.producer.code ||
          producer.softness !== node.producer.softness;
        if (!producerChanged) {
          continue;
        }
        inverse.push({
          kind: 'replace-scalar-producer',
          target: node.id,
          producer: copyScalarProducer(node.producer),
        });
        update(node.id, { ...node, producer });
        if (formulaChanged || producer.code !== node.producer.code) {
          needsCompile(node.id);
          if (formulaId === 'custom') {
            addUnique(customCodeStagedIds, node.id);
          }
        }
      }
      continue;
    }

    if (operation.kind === 'replace-scalar-producer') {
      const node = current(operation.target);
      if (node.kind !== 'field') {
        throw Error(`Object '${node.id}' is not a scalar field`);
      }
      const producer = copyScalarProducer(operation.producer);
      if (sameScalarProducer(node.producer, producer)) {
        continue;
      }
      inverse.push({
        kind: 'replace-scalar-producer',
        target: node.id,
        producer: copyScalarProducer(node.producer),
      });
      update(node.id, { ...node, producer });
      const previous = node.producer,
        familyChanged = previous.kind !== producer.kind,
        producerLayoutChanged =
          previous.kind === 'painted' && producer.kind === 'painted' && previous.samples !== producer.samples,
        formulaChanged =
          previous.kind === 'influence' &&
          producer.kind === 'influence' &&
          previous.formula !== producer.formula,
        customCodeChanged =
          previous.kind === 'influence' &&
          producer.kind === 'influence' &&
          (previous.formula === 'custom' || producer.formula === 'custom') &&
          previous.code !== producer.code,
        shapeChanged =
          previous.kind === 'shape' && producer.kind === 'shape' && previous.shape !== producer.shape;
      if (familyChanged || producerLayoutChanged || formulaChanged || customCodeChanged || shapeChanged) {
        needsCompile(node.id);
      }
      if (
        producer.kind === 'influence' &&
        producer.formula === 'custom' &&
        (previous.kind !== 'influence' || previous.formula !== 'custom' || previous.code !== producer.code)
      ) {
        addUnique(customCodeStagedIds, node.id);
      }
      continue;
    }

    if (operation.kind === 'patch-scalar-aggregate') {
      const patch = operation.patch;
      if (!patch || Object.keys(patch).length === 0) {
        throw Error('Scalar aggregate patch is empty');
      }
      assertPatchKeys(patch, ['method', 'gain', 'offset', 'blend', 'level'], 'Scalar aggregate patch');
      const node = current(operation.target);
      if (node.kind !== 'group' || node.aggregate?.kind !== 'scalar') {
        throw Error(`Object '${node.id}' has no scalar aggregate`);
      }
      if (patch.gain !== undefined) {
        finite(patch.gain, 'Aggregate gain');
      }
      if (patch.offset !== undefined) {
        finite(patch.offset, 'Aggregate offset');
      }
      const before = node.aggregate,
        method = patch.method ?? before.method,
        methodChanged = method !== before.method,
        use = usesBlend(method);
      // A method change drops the parameters the new method does not take and defaults those it requires; `null`
      // removes a Max/Min blend. Either part of a blend alone keeps the other.
      let blend: Blend | undefined =
        patch.blend === null
          ? undefined
          : patch.blend === undefined
            ? before.blend
            : {
                width: patch.blend.width ?? before.blend?.width ?? 0,
                profile: patch.blend.profile ?? before.blend?.profile ?? 'cubic',
              };
      if (methodChanged && use === 'never') {
        blend = undefined;
      } else if (methodChanged && use === 'required') {
        blend ??= { width: 0, profile: 'cubic' };
      }
      let level = patch.level ?? before.level;
      if (methodChanged) {
        level = method === 'saturate' ? (patch.level ?? 1) : undefined;
      }
      const { blend: _blend, level: _level, ...unblended } = before,
        aggregate = {
          ...unblended,
          method,
          ...(patch.gain === undefined ? {} : { gain: patch.gain }),
          ...(patch.offset === undefined ? {} : { offset: patch.offset }),
          ...(blend === undefined ? {} : { blend }),
          ...(level === undefined ? {} : { level }),
        };
      validateScalarAggregate(aggregate);
      validateScalarReduction(aggregate);
      const blendChanged =
        aggregate.blend?.width !== before.blend?.width || aggregate.blend?.profile !== before.blend?.profile;
      if (
        aggregate.method !== before.method ||
        aggregate.gain !== before.gain ||
        aggregate.offset !== before.offset ||
        aggregate.level !== before.level ||
        blendChanged
      ) {
        const inversePatch: {
          method?: CombineMethod;
          gain?: number;
          offset?: number;
          blend?: Blend | null;
          level?: number;
        } = {};
        if (aggregate.method !== before.method) {
          inversePatch.method = before.method;
        }
        if (aggregate.gain !== before.gain) {
          inversePatch.gain = before.gain;
        }
        if (aggregate.offset !== before.offset) {
          inversePatch.offset = before.offset;
        }
        if (blendChanged) {
          inversePatch.blend = before.blend ?? null;
        }
        if (aggregate.level !== before.level && before.level !== undefined) {
          inversePatch.level = before.level;
        }
        inverse.push({ kind: 'patch-scalar-aggregate', target: node.id, patch: inversePatch });
        update(node.id, { ...node, aggregate });
        // Method and profile are generated code; the width is a parameter word.
        if (aggregate.method !== before.method || aggregate.blend?.profile !== before.blend?.profile) {
          needsCompile(node.id);
        }
      }
      continue;
    }

    if (operation.kind === 'replace-vector-producer') {
      const node = current(operation.target);
      if (node.kind !== 'vector-field') {
        throw Error(`Object '${node.id}' is not a vector field`);
      }
      if (
        node.producer.kernel !== operation.producer.kernel ||
        node.producer.strength !== operation.producer.strength ||
        node.producer.scale !== operation.producer.scale ||
        node.producer.seed !== operation.producer.seed
      ) {
        const producer = { ...operation.producer };
        validateFlowDefinition({ producer });
        inverse.push({ kind: 'replace-vector-producer', target: node.id, producer: { ...node.producer } });
        update(node.id, { ...node, producer });
        if (producer.kernel !== node.producer.kernel) {
          needsCompile(node.id);
        }
      }
      continue;
    }

    if (operation.kind === 'replace-complex-producer') {
      const node = current(operation.target);
      if (node.kind !== 'complex-field') {
        throw Error(`Object '${node.id}' is not a complex field`);
      }
      const producer = copyComplexProducer(operation.producer);
      if (!sameComplexProducer(node.producer, producer)) {
        inverse.push({
          kind: 'replace-complex-producer',
          target: node.id,
          producer: copyComplexProducer(node.producer),
        });
      }
      update(node.id, { ...node, producer });
      needsCompile(node.id);
      continue;
    }

    if (operation.kind === 'replace-aggregate') {
      const node = current(operation.target);
      if (node.kind !== 'group' || !node.aggregate) {
        throw Error(`Object '${node.id}' has no aggregate`);
      }
      const aggregate = operation.aggregate && copyAggregate(operation.aggregate);
      const family = (value: FieldAggregate) =>
        value.kind === 'scalar' ? 'scalar' : value.kind === 'velocity-sum' ? 'vector' : 'amplitude';
      if (!aggregate || family(aggregate) !== family(node.aggregate)) {
        throw Error(`Group '${node.id}' keeps its aggregate family`);
      }
      validateGroupAggregate({ ...node, aggregate });
      if (JSON.stringify(aggregate) !== JSON.stringify(node.aggregate)) {
        inverse.push({ kind: 'replace-aggregate', target: node.id, aggregate: node.aggregate });
        update(node.id, { ...node, aggregate });
        needsCompile(node.id);
      }
      continue;
    }

    if (
      operation.kind === 'replace-grid' ||
      operation.kind === 'patch-grid-parameter' ||
      operation.kind === 'patch-grid-preset-dial' ||
      operation.kind === 'apply-grid-setup'
    ) {
      const node = current(operation.target);
      if (node.kind !== 'grid') {
        throw Error(`Object '${node.id}' is not a grid`);
      }
      let next: GridDefinition;
      let restart = operation.kind === 'replace-grid' && operation.restart === true;
      const preset = operation.kind === 'apply-grid-setup' ? operation.preset : node.setupPresetId;
      if (operation.kind === 'apply-grid-setup') {
        if (!livingObject(node.id)) {
          throw Error('Setup presets belong to Living objects');
        }
        const plan = gridSetupChoices(node.grid).find(({ id }) => id === operation.preset);
        if (!plan || !plan.grid) {
          throw Error(plan?.reason ?? 'This solver does not offer that Setup preset.');
        }
        next = plan.grid;
        restart = plan.restart;
      } else if (operation.kind === 'patch-grid-preset-dial') {
        if (!livingObject(node.id)) {
          throw Error('Setup dials belong to Living objects');
        }
        const dial = gridPresetDials(node.grid).find(({ role }) => role === operation.role);
        if (
          !dial ||
          dial.reason !== undefined ||
          !Number.isFinite(operation.value) ||
          operation.value < dial.min ||
          operation.value > dial.max
        ) {
          throw Error(dial?.reason ?? 'This solver cannot apply that Setup dial value.');
        }
        next = dial.apply(operation.value);
        restart = dial.restart && !sameGridDefinition(node.grid, next);
      } else {
        next =
          operation.kind === 'replace-grid'
            ? operation.grid
            : { ...node.grid, params: { ...node.grid.params, [operation.parameter]: operation.value } };
      }
      const grid = copyGridDefinition(next);
      if (grid.solver !== node.grid.solver) {
        throw Error('A grid keeps its solver; a different solver is a different object');
      }
      if (restart) {
        if (!livingObject(node.id)) {
          throw Error('Grid restarts belong to Living objects');
        }
        addUnique(gridRestartIds, node.id);
      }
      const gridChanged = !sameGridDefinition(node.grid, grid);
      if (gridChanged || (restart && operation.kind === 'replace-grid')) {
        inverse.push(
          operation.kind === 'patch-grid-parameter'
            ? { ...operation, value: node.grid.params[operation.parameter]! }
            : {
                kind: 'replace-grid',
                target: node.id,
                grid: copyGridDefinition(node.grid),
                ...(restart ? { restart: true as const } : {}),
              },
        );
        needsCompile(node.id);
      }
      const presetChanged = preset !== node.setupPresetId;
      if (presetChanged) {
        if (restart && !gridChanged) {
          inverse.push({ kind: 'replace-grid', target: node.id, grid: node.grid, restart: true });
        }
        inverse.push({ kind: 'set-setup-preset', target: node.id, preset: node.setupPresetId ?? null });
      }
      if (gridChanged || presetChanged) {
        update(node.id, { ...node, grid, ...(preset && { setupPresetId: preset }) }, gridChanged);
      }
      continue;
    }

    if (operation.kind === 'patch-painted-values') {
      const node = current(operation.target);
      if (node.kind !== 'field' || node.producer.kind !== 'painted') {
        throw Error(`Object '${node.id}' is not a painted scalar field`);
      }
      const { samples, values } = node.producer;
      if (
        !Number.isSafeInteger(samples) ||
        samples < 2 ||
        samples > 1025 ||
        !Array.isArray(values) ||
        values.length !== samples ** 2
      ) {
        throw Error(`Painted field '${node.id}' has an invalid grid`);
      }
      if (!Array.isArray(operation.patches) || operation.patches.length === 0) {
        throw Error('Paint patch batch is empty');
      }
      const count = (paintCounts.get(node.id) ?? 0) + operation.patches.length;
      if (count > samples ** 2) {
        throw Error(`Paint patch batch exceeds '${node.id}' grid budget`);
      }
      paintCounts.set(node.id, count);
      let changedValues = clonedPaintValues.get(node.id);
      const inversePatches: PaintValuePatch[] = [];
      for (const patch of operation.patches) {
        const { column, row } = patch.address;
        if (
          !Number.isSafeInteger(column) ||
          !Number.isSafeInteger(row) ||
          column < 0 ||
          row < 0 ||
          column >= samples ||
          row >= samples
        ) {
          throw Error(`Paint address for '${node.id}' is outside its ${samples}×${samples} grid`);
        }
        finite(patch.before, 'Paint before value');
        finite(patch.after, 'Paint after value');
        const address = row * samples + column;
        const currentValue = changedValues?.[address] ?? values[address];
        if (!Object.is(currentValue, patch.before)) {
          throw Error(`Stale paint value at '${node.id}' (${column}, ${row})`);
        }
        if (Object.is(patch.before, patch.after)) {
          continue;
        }
        if (!changedValues) {
          changedValues = values.slice();
          clonedPaintValues.set(node.id, changedValues);
        }
        changedValues[address] = patch.after;
        inversePatches.push({
          address: { column, row },
          before: patch.after,
          after: patch.before,
        });
        paintChanges.push({
          id: node.id,
          address: { column, row },
          before: patch.before,
          after: patch.after,
        });
      }
      if (changedValues && changedValues !== values) {
        inverse.push({
          kind: 'patch-painted-values',
          target: node.id,
          patches: inversePatches.toReversed(),
        });
        update(node.id, { ...node, producer: { ...node.producer, values: changedValues } });
      }
      continue;
    }
    throw Error(`Unknown field edit operation '${String((operation as { kind?: unknown }).kind)}'`);
  }

  const root = rebuildTree(workingRoot, replacements);
  if (root.kind !== 'group') {
    throw Error('Field document root must remain a group');
  }
  // Once for the batch's end state, so its order (insert a medium after its grid, remove one) never matters.
  const endIndex = indexTree(root).nodes;
  validateGridBindings(endIndex);
  for (const id of revalidateAggregateIds) {
    const group = endIndex.get(id);
    if (group?.kind === 'group') {
      validateAggregateChildren(group, endIndex);
    }
  }
  if (motionEdited) {
    // Settings inherit apart from the mode, and nested groups pass member motion down, so compare resolved
    // motion: inheriting `mode` alone misses explicit-mode members without settings and grandchildren.
    const before = resolvedMotions(document.root);
    for (const [id, motion] of resolvedMotions(root)) {
      const previous = before.get(id);
      if (!previous || !sameCompositionValue(previous, motion)) {
        validateResolvedPairMotion(motion.mode, motion.settings, fieldMotionStrength(endIndex.get(id)!));
        if (previous) {
          addUnique(spatialTargets, id);
        }
      }
    }
  }
  return {
    document:
      root === document.root &&
      symmetry === document.symmetry &&
      sliceRate === document.sliceRate &&
      props === document.props &&
      callouts === document.callouts
        ? document
        : {
            ...withoutSceneParts(document),
            root,
            ...(symmetry ? { symmetry } : {}),
            ...(sliceRate === undefined ? {} : { sliceRate }),
            ...(props === undefined ? {} : { props }),
            ...(callouts === undefined ? {} : { callouts }),
          },
    addedIds: [...nodes.keys()].filter((id) => !originalIds.has(id)),
    removedIds: [...originalIds].filter((id) => !nodes.has(id)),
    gridRestartIds: gridRestartIds.filter((id) => nodes.has(id)),
    recompileIds: recompileIds.filter((id) => nodes.has(id)),
    revalidateAggregateIds: revalidateAggregateIds.filter((id) => nodes.has(id)),
    customCodeStagedIds: customCodeStagedIds.filter((id) => nodes.has(id)),
    paintChanges,
    spatialTargets,
    inverse: pending.toReversed().flatMap(({ inverse }) => inverse),
  };
}
