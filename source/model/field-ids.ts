import { sourceColorHex } from '../colors';
import type { FieldAggregate, FieldObjectDefinition, GridFieldObject } from './field-document';
import type { FieldRef } from './field-output';

/** Allocate collision-free import IDs while preserving every available incoming ID. */
export function allocateFieldIds(
  incomingIds: readonly string[],
  reservedIds: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const uniqueIds = new Set(incomingIds),
    allocated = new Set([...reservedIds, ...uniqueIds]),
    remapped = new Map<string, string>();
  for (const id of uniqueIds) {
    if (!reservedIds.has(id)) {
      remapped.set(id, id);
      continue;
    }
    let suffix = 1,
      replacement: string;
    do {
      const tail = `~import-${suffix++}`;
      if (tail.length > 128) {
        throw Error(`Unable to allocate an ID for '${id}' within the 128-character limit`);
      }
      replacement = `${id.slice(0, 128 - tail.length)}${tail}`;
    } while (allocated.has(replacement));
    allocated.add(replacement);
    remapped.set(id, replacement);
  }
  return remapped;
}

/** Allocate IDs for authored object subtrees using the same traversal as their import remapping. */
export function allocateFieldSubtreeIds(
  roots: readonly FieldObjectDefinition[],
  reservedIds: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const collect = (node: FieldObjectDefinition): string[] => [
    node.id,
    ...(node.kind === 'group' ? node.children.flatMap(collect) : []),
  ];
  return allocateFieldIds(roots.flatMap(collect), reservedIds);
}

function remapAggregate(
  aggregate: FieldAggregate | null,
  ids: ReadonlyMap<string, string>,
): FieldAggregate | null {
  const childOutputs = aggregate?.childOutputs;
  if (!childOutputs) {
    return aggregate;
  }
  let changed = false;
  const remapped = Object.fromEntries(
    Object.entries(childOutputs).map(([id, selection]) => {
      const nextId = ids.get(id) ?? id;
      changed ||= nextId !== id;
      return [nextId, selection];
    }),
  );
  return changed ? { ...aggregate, childOutputs: remapped } : aggregate;
}

function remapGrid(node: GridFieldObject, ids: ReadonlyMap<string, string>): GridFieldObject['grid'] {
  const { grid } = node,
    reference = grid.reference === undefined ? undefined : (ids.get(grid.reference) ?? grid.reference);
  let changed = reference !== grid.reference;
  const inputs = Object.fromEntries(
    Object.entries(grid.inputs).map(([role, input]) => {
      const object = ids.get(input!.object) ?? input!.object;
      changed ||= object !== input!.object;
      return [role, object === input!.object ? input : { ...input!, object }];
    }),
  );
  return changed ? { ...grid, inputs, ...(reference === undefined ? {} : { reference }) } : grid;
}

/** Remap one authored subtree, materializing id-derived identity only when its ID changes. */
export function remapFieldSubtree<T extends FieldObjectDefinition>(
  root: T,
  ids: ReadonlyMap<string, string>,
): T {
  const id = ids.get(root.id) ?? root.id,
    idChanged = id !== root.id,
    motionKey = idChanged && root.motionKey === undefined ? root.id : root.motionKey;

  if (root.kind === 'field') {
    if (!idChanged) {
      return root;
    }
    const renamed = { ...root, id, ...(motionKey === undefined ? {} : { motionKey }) };
    return (root.color === undefined ? { ...renamed, color: sourceColorHex(root) } : renamed) as T;
  }
  if (root.kind === 'grid') {
    const grid = remapGrid(root, ids);
    return idChanged || grid !== root.grid
      ? ({
          ...root,
          ...(idChanged ? { id, ...(motionKey === undefined ? {} : { motionKey }) } : {}),
          grid,
        } as T)
      : root;
  }
  if (root.kind !== 'group') {
    return idChanged ? ({ ...root, id, ...(motionKey === undefined ? {} : { motionKey }) } as T) : root;
  }

  const children = root.children.map((child) => remapFieldSubtree(child, ids)),
    aggregate = remapAggregate(root.aggregate, ids),
    childrenChanged = children.some((child, index) => child !== root.children[index]),
    aggregateChanged = aggregate !== root.aggregate;
  if (!idChanged && !childrenChanged && !aggregateChanged) {
    return root;
  }
  return {
    ...root,
    ...(idChanged ? { id, ...(motionKey === undefined ? {} : { motionKey }) } : {}),
    ...(childrenChanged ? { children } : {}),
    ...(aggregateChanged ? { aggregate } : {}),
  } as T;
}

/** Remap the object address of a typed output reference without copying unchanged references. */
export function remapFieldRef<T extends FieldRef>(ref: T, ids: ReadonlyMap<string, string>): T {
  const object = ids.get(ref.object) ?? ref.object;
  return object === ref.object ? ref : ({ ...ref, object } as T);
}
