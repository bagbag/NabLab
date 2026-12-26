import { sameCompositionValue } from '../composition.ts';
import { sliceRateOf, type FieldDocument, type FieldObjectDefinition } from '../model/field-document.ts';
import { applyFieldEdits, fieldEditTargets, type FieldEditOperation } from '../model/field-edits.ts';
import type { ScalarProducer } from '../model/scalar-document.ts';
import type { DecorProp, SceneCallout } from '../model/scene-presentation.ts';
import type { FieldHistoryEntry } from './field-history.ts';

type EditSignature = readonly Readonly<{
  kind: FieldEditOperation['kind'];
  targets: readonly string[];
  properties: readonly string[];
}>[];

function operationTargets(operation: FieldEditOperation): readonly string[] {
  if (operation.kind === 'put-decor-prop') {
    return [operation.prop.id];
  }
  if (operation.kind === 'remove-decor-prop' || operation.kind === 'patch-decor-prop') {
    return [operation.propId];
  }
  return fieldEditTargets([operation]);
}

function patchProperties(patch: object): readonly string[] {
  return Object.keys(patch).toSorted();
}

function findNodes(
  document: FieldDocument,
  ids: readonly string[],
): ReadonlyMap<string, FieldObjectDefinition> | undefined {
  const found = new Map<string, FieldObjectDefinition>(),
    wanted = new Set(ids);
  const visit = (node: FieldObjectDefinition): void => {
    if (wanted.has(node.id)) {
      found.set(node.id, node);
      if (found.size === wanted.size) {
        return;
      }
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        if (found.size === wanted.size) {
          break;
        }
        visit(child);
      }
    }
  };
  visit(document.root);
  return found.size === wanted.size ? found : undefined;
}

function signature(
  operations: readonly FieldEditOperation[],
  beforeNodes: ReadonlyMap<string, FieldObjectDefinition>,
): EditSignature | undefined {
  if (!operations.length) {
    return undefined;
  }
  const result: EditSignature[number][] = [];
  for (const operation of operations) {
    let properties: readonly string[];
    switch (operation.kind) {
      case 'set-enabled':
        properties = ['enabled'];
        break;
      case 'rename-object':
        properties = ['name'];
        break;
      case 'set-object-appearance':
        properties = ['appearance'];
        break;
      case 'apply-wave-glass':
        properties = ['appearance', 'waveMaterial'];
        break;
      case 'set-wave-material':
        properties = ['waveMaterial'];
        break;
      case 'set-setup-preset':
        properties = ['setupPresetId', 'setupBoundTargetId'];
        break;
      case 'set-gravity-release':
        properties = ['motion'];
        break;
      case 'set-gravity-orbit-speed':
        properties = ['initialVelocity'];
        break;
      case 'replace-scene-callouts':
        properties = ['callouts'];
        break;
      case 'put-decor-prop':
      case 'remove-decor-prop':
        properties = ['prop'];
        break;
      case 'patch-decor-prop':
        properties = [
          ...(operation.patch.name === undefined ? [] : ['name']),
          ...patchProperties(operation.patch.frame ?? {}).map((key) => `frame.${key}`),
        ];
        break;
      case 'patch-scalar-values':
      case 'patch-scalar-influence':
      case 'patch-scalar-aggregate':
      case 'patch-motion':
        properties = patchProperties(operation.patch);
        if (!properties.length) {
          return undefined;
        }
        break;
      case 'patch-spatial-transform': {
        const patch = operation.patch;
        properties = [
          ...(patch.frame ? Object.keys(patch.frame).map((key) => `frame.${key}`) : []),
          ...(patch.orbitCenter ? ['orbitCenter'] : []),
          ...(patch.wanderCenter ? ['wanderCenter'] : []),
          ...(patch.initialVelocity ? ['initialVelocity'] : []),
        ].toSorted();
        if (!properties.length) {
          return undefined;
        }
        break;
      }
      case 'replace-scalar-producer': {
        const previous = beforeNodes.get(operation.target);
        const samples = (producer?: ScalarProducer) =>
          producer?.kind === 'painted' ? producer.samples : undefined;
        // A painting may be painted again at its own size, as a fibre bends, but not traded for another source.
        if (
          samples(operation.producer) !== samples(previous?.kind === 'field' ? previous.producer : undefined)
        ) {
          return undefined;
        }
        properties = ['producer'];
        break;
      }
      case 'replace-vector-producer':
      case 'set-orbital-angle':
        properties = ['producer', 'frame.rotation'];
        break;
      case 'patch-emitter-frequency':
      case 'replace-complex-producer':
        properties = ['producer'];
        break;
      case 'replace-grid':
        properties = ['grid'];
        break;
      case 'apply-analytic-setup':
      case 'apply-quantum-setup':
      case 'apply-wave-setup':
      case 'apply-grid-setup':
        properties = ['grid', 'setupPresetId'];
        break;
      case 'patch-grid-preset-dial':
        properties = [operation.role];
        break;
      case 'patch-grid-parameter':
        properties = [`grid.params.${operation.parameter}`];
        break;
      case 'set-slice-rate':
        properties = ['sliceRate'];
        break;
      case 'patch-painted-values':
      case 'insert-object':
      case 'remove-object':
      case 'replace-aggregate':
      case 'set-symmetry':
        return undefined;
      default: {
        const exhaustive: never = operation;
        return exhaustive;
      }
    }
    result.push({ kind: operation.kind, targets: operationTargets(operation), properties });
  }
  return result;
}

type EditTargetSnapshot =
  | FieldObjectDefinition
  | Readonly<{ prop: DecorProp; index: number }>
  | Readonly<{ callouts: readonly SceneCallout[] }>
  | Readonly<{ sliceRate: number }>
  | null;

function snapshotTargets(
  document: FieldDocument,
  operations: readonly FieldEditOperation[],
): readonly EditTargetSnapshot[] | undefined {
  const ids = fieldEditTargets(operations);
  const nodes = findNodes(document, ids);
  if (!nodes) {
    return undefined;
  }
  const propIds = new Set<string>();
  for (const operation of operations) {
    if (
      operation.kind === 'put-decor-prop' ||
      operation.kind === 'remove-decor-prop' ||
      operation.kind === 'patch-decor-prop'
    ) {
      propIds.add(operationTargets(operation)[0]);
    }
  }
  const props = document.props ?? [];
  return [
    ...ids.map((id) => nodes.get(id)!),
    ...(operations.some(({ kind }) => kind === 'replace-scene-callouts')
      ? [{ callouts: document.callouts ?? [] }]
      : []),
    ...(operations.some(({ kind }) => kind === 'set-slice-rate')
      ? [{ sliceRate: sliceRateOf(document) }]
      : []),
    ...[...propIds].map((id) => {
      const index = props.findIndex((prop) => prop.id === id);
      return index < 0 ? null : { prop: props[index], index };
    }),
  ];
}

/** Reject incompatible history ownership before dispatching a field candidate. */
export function canCollectFieldEdit(
  document: FieldDocument,
  operations: readonly FieldEditOperation[],
): boolean {
  const nodes = findNodes(document, fieldEditTargets(operations));
  return !!nodes && signature(operations, nodes) !== undefined;
}

/** Collects one accepted property gesture into a bounded history entry; it owns no journal or approvals. */
export class FieldEditGesture {
  private editSignature: string | undefined;
  private initialDocument: FieldDocument | undefined;
  private latestDocument: FieldDocument | undefined;
  private initialTargets: readonly EditTargetSnapshot[] | undefined;
  private latestTargets: readonly EditTargetSnapshot[] | undefined;
  private firstInverse: readonly FieldEditOperation[] | undefined;
  private latestForward: readonly FieldEditOperation[] | undefined;

  constructor(private readonly label: string) {}

  /** Pass only accepted edit batches. False leaves this gesture untouched for the caller to finish. */
  accept(
    before: FieldDocument,
    after: FieldDocument,
    forward: readonly FieldEditOperation[],
    inverse: readonly FieldEditOperation[],
  ): boolean {
    const targetIds = fieldEditTargets(forward),
      beforeTargets = snapshotTargets(before, forward),
      afterTargets = snapshotTargets(after, forward);
    if (!beforeTargets || !afterTargets) {
      return false;
    }
    const beforeNodes = findNodes(before, targetIds)!;
    const nextSignature = signature(forward, beforeNodes);
    if (!nextSignature) {
      return false;
    }
    const encodedSignature = JSON.stringify(nextSignature);
    if (this.editSignature !== undefined) {
      if (
        encodedSignature !== this.editSignature ||
        !sameCompositionValue(this.latestTargets, beforeTargets)
      ) {
        return false;
      }
    } else {
      this.editSignature = encodedSignature;
      this.initialDocument = before;
      this.initialTargets = beforeTargets;
      this.firstInverse = structuredClone(inverse);
    }
    this.latestDocument = after;
    this.latestTargets = afterTargets;
    this.latestForward = structuredClone(forward);
    return true;
  }

  finish(): FieldHistoryEntry | undefined {
    if (
      this.editSignature === undefined ||
      !this.initialDocument ||
      !this.latestDocument ||
      !this.initialTargets ||
      !this.latestTargets ||
      !this.firstInverse ||
      !this.latestForward
    ) {
      this.clear();
      return undefined;
    }
    if (sameCompositionValue(this.initialTargets, this.latestTargets)) {
      this.clear();
      return undefined;
    }

    // The first accepted inverse may omit targets/properties that were initially no-ops.
    // Prefer it when complete; otherwise ask the model owner for the exact baseline inverse.
    const firstRestore = applyFieldEdits(this.latestDocument, this.firstInverse).document,
      firstRestoredTargets = snapshotTargets(firstRestore, this.latestForward);
    const inverse =
      firstRestoredTargets && sameCompositionValue(this.initialTargets, firstRestoredTargets)
        ? this.firstInverse
        : applyFieldEdits(this.initialDocument, this.latestForward).inverse;
    const replayAcceptedValues =
      this.latestForward.some(
        ({ kind }) =>
          kind === 'set-gravity-release' ||
          kind === 'set-gravity-orbit-speed' ||
          kind === 'apply-grid-setup' ||
          kind === 'apply-analytic-setup' ||
          kind === 'set-orbital-angle' ||
          kind === 'apply-quantum-setup' ||
          kind === 'apply-wave-setup' ||
          kind === 'patch-emitter-frequency' ||
          kind === 'patch-grid-preset-dial',
      ) || this.latestForward.every(({ kind }) => kind === 'patch-spatial-transform');
    const canonical = replayAcceptedValues
      ? (() => {
          const restored = applyFieldEdits(this.latestDocument!, inverse);
          const forward = restored.inverse;
          const exactInverse = applyFieldEdits(restored.document, forward).inverse;
          return { forward, inverse: exactInverse };
        })()
      : { forward: this.latestForward, inverse };
    if (!canonical.inverse.length) {
      this.clear();
      throw Error('Changed field gesture produced no inverse operation');
    }
    const entry: FieldHistoryEntry = {
      label: this.label,
      forward: canonical.forward,
      inverse: canonical.inverse,
    };
    this.clear();
    return entry;
  }

  private clear(): void {
    this.editSignature = undefined;
    this.initialDocument = undefined;
    this.latestDocument = undefined;
    this.initialTargets = undefined;
    this.latestTargets = undefined;
    this.firstInverse = undefined;
    this.latestForward = undefined;
  }
}
