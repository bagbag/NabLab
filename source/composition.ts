import {
  advanceSourceTargets,
  createCombiner,
  defaultMotionSettings,
  isSourceEnabled,
  motionSettingBounds,
  prepareLeafKernel,
  sampleLivingField,
  scaleSourceValue,
  validateLeafSource,
} from './field.ts';
import type {
  CombineMethod,
  FieldSource,
  Formula,
  MotionActor,
  MotionMode,
  MotionSettings,
  OrbitPath,
  PreparedLeafKernel,
  WanderRegion,
} from './field.ts';
import type { SpatialObjectBase } from './model/spatial-document';
export type CompositionFrame = { x: number; y: number; size: number; rotation: number };
export type CompositionMotion = { mode: MotionMode | 'inherit'; settings?: MotionSettings };
export type SourceNode = FieldSource & {
  kind: 'source';
  motion?: CompositionMotion;
  domain?: CompositionFrame;
};
export type GroupNode = {
  kind: 'group';
  id: string;
  name: string;
  children: CompositionNode[];
  method: CombineMethod;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  strength: number;
  offset: number;
  enabled?: boolean;
  motion: CompositionMotion;
  memberMotion: CompositionMotion;
  domain?: CompositionFrame;
  orbit?: OrbitPath;
  wander?: WanderRegion;
} & Pick<SpatialObjectBase, 'motionKey'>;
export type CompositionNode = SourceNode | GroupNode;
export type SerializedSourceNode = Omit<SourceNode, 'evaluate'>;
export type SerializedGroupNode = Omit<GroupNode, 'children'> & { children: SerializedCompositionNode[] };
export type SerializedCompositionNode = SerializedSourceNode | SerializedGroupNode;
// Factors are deliberately separate: a valid cancelling scalar tree can have overflowing diagnostic products.
export type CompositionLeaf = { source: FieldSource; gain: readonly number[] };
export const identityCompositionFrame: Readonly<CompositionFrame> = Object.freeze({
  x: 0.5,
  y: 0.5,
  size: 1,
  rotation: 0,
});

export function sourceNode(
  source: FieldSource,
  options: Pick<SourceNode, 'motion' | 'domain'> = {},
): SourceNode {
  return { ...source, ...options, kind: 'source' };
}
export function groupNode(
  id: string,
  children: CompositionNode[] = [],
  options: Partial<Omit<GroupNode, 'kind' | 'id' | 'children'>> = {},
): GroupNode {
  return {
    kind: 'group',
    id,
    name: id,
    children,
    method: 'sum',
    x: 0.5,
    y: 0.5,
    vx: 0,
    vy: 0,
    size: 1,
    rotation: 0,
    strength: 1,
    offset: 0,
    motion: { mode: 'still' },
    memberMotion: { mode: 'inherit' },
    ...options,
  };
}
export function createComposition(
  flat: FieldSource[],
  method: CombineMethod = 'sum',
  motion: MotionMode = 'drift',
  settings: MotionSettings = defaultMotionSettings,
): GroupNode {
  return groupNode(
    'root',
    flat.map((source) => sourceNode(source)),
    { name: 'Field', method, memberMotion: { mode: motion, settings: { ...settings } } },
  );
}

export function compositionTransformPoint(
  frame: CompositionFrame,
  x: number,
  y: number,
): { x: number; y: number } {
  if (frame.size === 1 && frame.rotation === 0 && frame.x === 0.5 && frame.y === 0.5) {
    return { x, y };
  }
  const c = Math.cos(frame.rotation),
    s = Math.sin(frame.rotation),
    dx = x - 0.5,
    dy = y - 0.5;
  return { x: frame.x + frame.size * (c * dx - s * dy), y: frame.y + frame.size * (s * dx + c * dy) };
}
export function compositionTransformVector(
  frame: CompositionFrame,
  x: number,
  y: number,
): { x: number; y: number } {
  const c = Math.cos(frame.rotation),
    s = Math.sin(frame.rotation);
  return { x: frame.size * (c * x - s * y), y: frame.size * (s * x + c * y) };
}
export function composeCompositionFrames(
  parent: CompositionFrame,
  local: CompositionFrame,
): CompositionFrame {
  const point = compositionTransformPoint(parent, local.x, local.y);
  return { ...point, size: parent.size * local.size, rotation: parent.rotation + local.rotation };
}
export function inverseCompositionFrame(frame: CompositionFrame): CompositionFrame {
  const size = 1 / frame.size,
    rotation = -frame.rotation,
    c = Math.cos(rotation),
    s = Math.sin(rotation),
    dx = 0.5 - frame.x,
    dy = 0.5 - frame.y;
  return { x: 0.5 + size * (c * dx - s * dy), y: 0.5 + size * (s * dx + c * dy), size, rotation };
}
export function compositionNodeFrame(node: CompositionNode): CompositionFrame {
  return {
    x: node.x,
    y: node.y,
    size: node.kind === 'group' ? node.size : node.radius,
    rotation: node.rotation ?? 0,
  };
}
export function validateCompositionFrame(frame: CompositionFrame): void {
  if (!frame || ![frame.x, frame.y, frame.size, frame.rotation].every(Number.isFinite) || frame.size <= 0) {
    throw new Error('Composition frame requires finite coordinates, rotation and positive size');
  }
}
export const compositionMotionModes: readonly string[] = [
  'drift',
  'attract',
  'repel',
  'orbit',
  'cursor',
  'still',
  'collapse',
  'vortex',
  'flow',
  'wander',
  'turbulent',
];
export function validateCompositionMotion(binding: CompositionMotion | undefined): void {
  if (binding === undefined) {
    return;
  }
  if (!binding || (binding.mode !== 'inherit' && !compositionMotionModes.includes(binding.mode))) {
    throw new Error('Invalid composition motion');
  }
  if (binding.settings !== undefined) {
    for (const [key, min, max] of motionSettingBounds) {
      if (
        !Number.isFinite(binding.settings[key]) ||
        binding.settings[key] < min ||
        binding.settings[key] > max
      ) {
        throw new Error(`Motion setting '${key}' must be finite in [${min}, ${max}]`);
      }
    }
  }
}
export function validateComposition(root: GroupNode): void {
  if (!root || root.kind !== 'group') {
    throw new Error('Composition root must be a group');
  }
  const ids = new Set<string>(),
    objects = new Set<CompositionNode>();
  const visit = (node: CompositionNode, active: boolean, parent: CompositionFrame): void => {
    if (!node || typeof node !== 'object' || objects.has(node)) {
      throw new Error('Composition must be a single-parent tree without cycles or shared nodes');
    }
    objects.add(node);
    if (typeof node.id !== 'string' || !node.id || ids.has(node.id)) {
      throw new Error(`Duplicate or invalid composition id '${node.id}'`);
    }
    ids.add(node.id);
    if (node.kind !== 'source' && node.kind !== 'group') {
      throw new Error(`Invalid node kind for '${(node as { id: string }).id}'`);
    }
    if (node.enabled !== undefined && typeof node.enabled !== 'boolean') {
      throw new Error(`Invalid enabled flag for '${node.id}'`);
    }
    active = active && isSourceEnabled(node);
    let next = parent;
    if (active) {
      if (node.kind === 'source') {
        validateLeafSource(node);
      } else {
        createCombiner(node.method);
        validateCompositionFrame(compositionNodeFrame(node));
        if (!Number.isFinite(node.strength) || !Number.isFinite(node.offset)) {
          throw new Error(`Group '${node.id}' requires finite strength and offset`);
        }
        validateCompositionMotion(node.memberMotion);
      }
      if (!Number.isFinite(node.vx) || !Number.isFinite(node.vy)) {
        throw new Error(`Node '${node.id}' requires finite velocity`);
      }
      validateCompositionMotion(node.motion);
      if (node.domain !== undefined) {
        validateCompositionFrame(node.domain);
      }
      const world = composeCompositionFrames(parent, compositionNodeFrame(node));
      validateCompositionFrame(world);
      if (node.kind === 'group') {
        next = world;
      }
    }
    if (node.kind === 'group') {
      if (!Array.isArray(node.children)) {
        throw new Error(`Group '${node.id}' requires ordered children`);
      }
      for (const child of node.children) {
        visit(child, active, next);
      }
    }
  };
  visit(root, true, identityCompositionFrame);
  if (
    root.x !== 0.5 ||
    root.y !== 0.5 ||
    root.size !== 1 ||
    root.rotation !== 0 ||
    root.motion.mode !== 'still'
  ) {
    throw new Error('Composition root must have the identity frame and Still own motion');
  }
}
export function findCompositionNode(root: GroupNode, id: string): CompositionNode | null {
  if (root.id === id) {
    return root;
  }
  for (const child of root.children) {
    if (child.id === id) {
      return child;
    }
    if (child.kind === 'group') {
      const found = findCompositionNode(child, id);
      if (found) {
        return found;
      }
    }
  }
  return null;
}
export type ResolvedCompositionMotion = { mode: MotionMode; settings: MotionSettings };
export function resolveCompositionMotion(
  binding: CompositionMotion | undefined,
  inherited: ResolvedCompositionMotion,
): ResolvedCompositionMotion {
  return {
    mode: !binding || binding.mode === 'inherit' ? inherited.mode : binding.mode,
    settings: binding?.settings ?? inherited.settings,
  };
}
export type CompositionWorldEntry = {
  node: CompositionNode;
  parentId: string | null;
  frame: CompositionFrame;
  parentFrame: CompositionFrame;
  enabled: boolean;
  motion: ResolvedCompositionMotion;
  memberMotion: ResolvedCompositionMotion;
};
export function compositionWorldEntries(root: GroupNode): CompositionWorldEntry[] {
  validateComposition(root);
  const entries: CompositionWorldEntry[] = [];
  const visit = (
    node: CompositionNode,
    parentId: string | null,
    parentFrame: CompositionFrame,
    active: boolean,
    inherited: ResolvedCompositionMotion,
  ): void => {
    const frame = composeCompositionFrames(parentFrame, compositionNodeFrame(node));
    active = active && isSourceEnabled(node);
    const motion = resolveCompositionMotion(node.motion, inherited),
      memberMotion =
        node.kind === 'group' ? resolveCompositionMotion(node.memberMotion, inherited) : inherited;
    entries.push({ node, parentId, frame, parentFrame, enabled: active, motion, memberMotion });
    if (node.kind === 'group') {
      for (const child of node.children) {
        visit(child, node.id, frame, active, memberMotion);
      }
    }
  };
  visit(root, null, identityCompositionFrame, true, { mode: 'still', settings: defaultMotionSettings });
  return entries;
}
export function transformCompositionOrbit(path: OrbitPath, frame: CompositionFrame): OrbitPath {
  const center = compositionTransformPoint(frame, path.cx, path.cy);
  return {
    ...path,
    cx: center.x,
    cy: center.y,
    rx: path.rx * frame.size,
    ry: path.ry * frame.size,
    angle: path.angle + frame.rotation,
  };
}
export function transformCompositionWander(region: WanderRegion, frame: CompositionFrame): WanderRegion {
  const center = compositionTransformPoint(frame, region.cx, region.cy);
  return {
    ...region,
    cx: center.x,
    cy: center.y,
    inner: region.inner * frame.size,
    outer: region.outer * frame.size,
  };
}
export function worldCompositionSource(node: SourceNode, parent: CompositionFrame): FieldSource {
  const position = compositionTransformPoint(parent, node.x, node.y),
    velocity = compositionTransformVector(parent, node.vx, node.vy);
  const source: FieldSource = {
    ...(cloneCompositionNode(node) as SourceNode),
    x: position.x,
    y: position.y,
    vx: velocity.x,
    vy: velocity.y,
    radius: node.radius * parent.size,
    rotation: (node.rotation ?? 0) + parent.rotation,
  };
  if (node.orbit) {
    source.orbit = transformCompositionOrbit(node.orbit, parent);
  }
  if (node.wander) {
    source.wander = transformCompositionWander(node.wander, parent);
  }
  return source;
}
export type CompositionSelection = { node: CompositionNode; parent: CompositionFrame; active: boolean };
export function compositionSelection(root: GroupNode, preview?: string): CompositionSelection {
  let found: CompositionSelection | undefined;
  const visit = (node: CompositionNode, parent: CompositionFrame, active: boolean): void => {
    active = active && isSourceEnabled(node);
    if ((preview === undefined && node === root) || node.id === preview) {
      found = { node, parent, active };
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        visit(child, active ? composeCompositionFrames(parent, compositionNodeFrame(node)) : parent, active);
      }
    }
  };
  visit(root, identityCompositionFrame, true);
  if (!found) {
    throw new Error(`Unknown preview node '${preview}'`);
  }
  return found;
}
export function compositionLeaves(root: GroupNode, preview?: string): CompositionLeaf[] {
  validateComposition(root);
  const selected = compositionSelection(root, preview),
    leaves: CompositionLeaf[] = [];
  const visit = (node: CompositionNode, parent: CompositionFrame, gain: readonly number[]): void => {
    if (!isSourceEnabled(node)) {
      return;
    }
    if (node.kind === 'source') {
      leaves.push({ source: worldCompositionSource(node, parent), gain });
      return;
    }
    const frame = composeCompositionFrames(parent, compositionNodeFrame(node)),
      factors = [...gain, node.strength];
    for (const child of node.children) {
      visit(child, frame, factors);
    }
  };
  if (selected.active) {
    visit(selected.node, selected.parent, []);
  }
  return leaves;
}

export function sampleComposition(root: GroupNode, n: number, t = 0, preview?: string): number[][] {
  validateComposition(root);
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new Error('Grid size n must be an integer of at least 2');
  }
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  const selected = compositionSelection(root, preview);
  if (!selected.active) {
    // oxlint-disable-next-line unicorn/no-new-array -- filled at once.
    return Array.from({ length: n }, () => new Array<number>(n).fill(0));
  }
  const node = selected.node;
  if (
    node === root &&
    node.kind === 'group' &&
    node.strength === 1 &&
    node.offset === 0 &&
    node.children.every((child) => child.kind === 'source')
  ) {
    return sampleLivingField(
      node.children.map((child) =>
        isSourceEnabled(child) ? (cloneCompositionNode(child) as SourceNode) : (child as SourceNode),
      ),
      n,
      node.method,
      t,
    );
  }
  type LeafOp = { index: number; kernel: PreparedLeafKernel };
  type GroupOp = {
    index: number;
    node: GroupNode;
    indices: number[];
    inputs: number[];
    combine: (values: number[]) => number;
  };
  const leaves: LeafOp[] = [],
    groups: GroupOp[] = [];
  let count = 0;
  const compile = (node: CompositionNode, parent: CompositionFrame): number => {
    if (node.kind === 'source') {
      const index = count++;
      leaves.push({ index, kernel: prepareLeafKernel(worldCompositionSource(node, parent), n, t) });
      return index;
    }
    const frame = composeCompositionFrames(parent, compositionNodeFrame(node)),
      indices: number[] = [];
    if (node.method === 'subtract' && node.children.length > 0 && !isSourceEnabled(node.children[0])) {
      indices.push(-1);
    }
    for (const child of node.children) {
      if (isSourceEnabled(child)) {
        indices.push(compile(child, frame));
      }
    }
    const index = count++;
    groups.push({
      index,
      node,
      indices,
      // oxlint-disable-next-line unicorn/no-new-array -- reused per sample on the hot path; written before each combine.
      inputs: new Array(indices.length),
      combine: createCombiner(node.method),
    });
    return index;
  };
  const outputIndex = compile(node, selected.parent),
    values = new Float64Array(count),
    // oxlint-disable-next-line unicorn/no-new-array -- filled row by row below.
    field = new Array<number[]>(n);
  for (let row = 0; row < n; row++) {
    // oxlint-disable-next-line unicorn/no-new-array -- hot sampling path; filled column by column below.
    const output = (field[row] = new Array<number>(n));
    for (let column = 0; column < n; column++) {
      for (const leaf of leaves) {
        values[leaf.index] = leaf.kernel.sample(column, row);
      }
      let corrected = false;
      for (let i = 0; i < groups.length; i++) {
        const group = groups[i];
        for (let j = 0; j < group.indices.length; j++) {
          group.inputs[j] = group.indices[j] === -1 ? 0 : values[group.indices[j]];
        }
        try {
          const raw = group.combine(group.inputs),
            candidate = group.node.strength * (raw + group.node.offset);
          if (!corrected && Math.abs(Math.abs(candidate) - 1e6) < 1e6 * Number.EPSILON * 64) {
            for (const leaf of leaves) {
              values[leaf.index] = leaf.kernel.boundary(column, row);
            }
            corrected = true;
            i = -1;
            continue;
          }
          values[group.index] = scaleSourceValue(group.node, raw);
        } catch (error) {
          throw new Error(
            `Group '${group.node.id}' at sample [${column}, ${row}]: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
      }
      output[column] = values[outputIndex];
    }
  }
  return field;
}

export function cloneCompositionNode(node: CompositionNode): CompositionNode {
  const next = { ...node } as CompositionNode;
  if (node.motion) {
    next.motion = { ...node.motion };
    if (node.motion.settings) {
      next.motion.settings = { ...node.motion.settings };
    }
  }
  if (node.domain) {
    next.domain = { ...node.domain };
  }
  if (node.orbit) {
    next.orbit = { ...node.orbit };
  }
  if (node.wander) {
    next.wander = { ...node.wander };
  }
  if (node.kind === 'group') {
    const group = next as GroupNode;
    group.children = node.children.map(cloneCompositionNode);
    group.memberMotion = { ...node.memberMotion };
    if (node.memberMotion.settings) {
      group.memberMotion.settings = { ...node.memberMotion.settings };
    }
  }
  return next;
}
export function sameCompositionValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  const left = Object.keys(a),
    right = Object.keys(b);
  if (left.length !== right.length) {
    return false;
  }
  return left.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      sameCompositionValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}
export function reuseCompositionBranches(previous: CompositionNode, next: CompositionNode): CompositionNode {
  if (sameCompositionValue(previous, next)) {
    return previous;
  }
  if (previous.kind === 'group' && next.kind === 'group') {
    const old = new Map(previous.children.map((child) => [child.id, child]));
    next = {
      ...next,
      children: next.children.map((child) =>
        old.has(child.id) ? reuseCompositionBranches(old.get(child.id)!, child) : child,
      ),
    };
  }
  return next;
}
export function compositionSources(root: GroupNode): SourceNode[] {
  const sources: SourceNode[] = [];
  const visit = (node: CompositionNode): void => {
    if (node.kind === 'source') {
      sources.push(node);
    } else {
      node.children.forEach(visit);
    }
  };
  visit(root);
  return sources;
}
export function mapComposition(
  root: GroupNode,
  mapper: (node: CompositionNode) => CompositionNode | void,
): GroupNode {
  validateComposition(root);
  const visit = (node: CompositionNode): CompositionNode => {
    if (node.kind === 'group') {
      node.children = node.children.map(visit);
    }
    return mapper(node) ?? node;
  };
  const result = visit(cloneCompositionNode(root));
  if (result.kind !== 'group') {
    throw new Error('Composition root must remain a group');
  }
  validateComposition(result);
  return reuseCompositionBranches(root, result) as GroupNode;
}
export function updateCompositionNode(
  root: GroupNode,
  id: string,
  update: (node: CompositionNode) => CompositionNode | void,
): GroupNode {
  const original = findCompositionNode(root, id);
  if (!original) {
    throw new Error(`Unknown composition node '${id}'`);
  }
  const draft = cloneCompositionNode(original),
    next = update(draft) ?? draft;
  if (next.id !== id || next.kind !== original.kind) {
    throw new Error('Updates must preserve node id and kind');
  }
  return mapComposition(root, (node) => (node.id === id ? next : node));
}
export function addCompositionNode(
  root: GroupNode,
  parentId: string,
  node: CompositionNode,
  index?: number,
): GroupNode {
  return updateCompositionNode(root, parentId, (parent) => {
    if (parent.kind !== 'group') {
      throw new Error('New parent must be a group');
    }
    const at = index ?? parent.children.length;
    if (!Number.isSafeInteger(at) || at < 0 || at > parent.children.length) {
      throw new Error('Invalid child index');
    }
    const children = parent.children.slice();
    children.splice(at, 0, node);
    return { ...parent, children };
  });
}
export function deleteCompositionNodes(root: GroupNode, ids: readonly string[]): GroupNode {
  const remove = new Set(ids);
  for (const id of remove) {
    if (id === root.id || !findCompositionNode(root, id)) {
      throw new Error(`Cannot delete composition node '${id}'`);
    }
  }
  return mapComposition(root, (node) =>
    node.kind === 'group' && node.children.some((child) => remove.has(child.id))
      ? { ...node, children: node.children.filter((child) => !remove.has(child.id)) }
      : node,
  );
}
export function reframeCompositionNode(
  node: CompositionNode,
  oldParent: CompositionFrame,
  newParent: CompositionFrame,
): CompositionNode {
  const frame = composeCompositionFrames(inverseCompositionFrame(newParent), oldParent),
    point = compositionTransformPoint(frame, node.x, node.y),
    velocity = compositionTransformVector(frame, node.vx, node.vy);
  const shared = {
    x: point.x,
    y: point.y,
    vx: velocity.x,
    vy: velocity.y,
    rotation: (node.rotation ?? 0) + frame.rotation,
    domain: composeCompositionFrames(frame, node.domain ?? identityCompositionFrame),
  };
  const next: CompositionNode =
    node.kind === 'source'
      ? { ...node, ...shared, radius: node.radius * frame.size }
      : { ...node, ...shared, size: node.size * frame.size };
  if (node.orbit) {
    next.orbit = transformCompositionOrbit(node.orbit, frame);
  }
  if (node.wander) {
    next.wander = transformCompositionWander(node.wander, frame);
  }
  return next;
}
export function reparentCompositionNode(
  root: GroupNode,
  id: string,
  parentId: string,
  index?: number,
): GroupNode {
  const entries = compositionWorldEntries(root),
    entry = entries.find((entry) => entry.node.id === id),
    parent = entries.find((entry) => entry.node.id === parentId);
  if (!entry || !parent || parent.node.kind !== 'group' || entry.node === root) {
    throw new Error('Invalid reparent reference');
  }
  if (entry.node.kind === 'group' && findCompositionNode(entry.node, parentId)) {
    throw new Error('Reparenting cannot create a cycle');
  }
  const node = reframeCompositionNode(entry.node, entry.parentFrame, parent.frame),
    removed = deleteCompositionNodes(root, [id]);
  return addCompositionNode(removed, parentId, node, index);
}
export function groupCompositionNodes(
  root: GroupNode,
  ids: readonly string[],
  groupId: string,
  options: Partial<Omit<GroupNode, 'kind' | 'id' | 'children'>> = {},
): GroupNode {
  validateComposition(root);
  if (!ids.length || findCompositionNode(root, groupId)) {
    throw new Error('Grouping requires selected nodes and a fresh group id');
  }
  const entries = compositionWorldEntries(root),
    byId = new Map(entries.map((entry) => [entry.node.id, entry]));
  for (const id of ids) {
    if (id === root.id || !byId.has(id)) {
      throw new Error(`Invalid grouping node '${id}'`);
    }
  }
  const selected = new Set(ids);
  const isSelected = (entry: CompositionWorldEntry): boolean => {
    let parent = entry.parentId;
    while (parent !== null) {
      if (selected.has(parent)) {
        return false;
      }
      parent = byId.get(parent)!.parentId;
    }
    return selected.has(entry.node.id);
  };
  const chosen = entries.filter(isSelected),
    ancestors = (entry: CompositionWorldEntry): string[] => {
      const result: string[] = [];
      let id = entry.parentId;
      while (id !== null) {
        result.push(id);
        id = byId.get(id)!.parentId;
      }
      return result.toReversed();
    };
  let common = ancestors(chosen[0]);
  for (const entry of chosen.slice(1)) {
    const path = ancestors(entry);
    common = common.filter((id, i) => path[i] === id);
  }
  const parent = byId.get(common[common.length - 1])!,
    container = parent.node as GroupNode;
  const inverse = inverseCompositionFrame(parent.frame),
    positions = chosen.map((entry) => compositionTransformPoint(inverse, entry.frame.x, entry.frame.y));
  const x = positions.reduce((sum, p) => sum + p.x / positions.length, 0),
    y = positions.reduce((sum, p) => sum + p.y / positions.length, 0);
  const group = groupNode(groupId, [], { x, y, ...options }),
    groupWorld = composeCompositionFrames(parent.frame, compositionNodeFrame(group));
  group.children = chosen.map((entry) => reframeCompositionNode(entry.node, entry.parentFrame, groupWorld));
  const directBranch = (entry: CompositionWorldEntry): string => {
    while (entry.parentId !== parent.node.id) {
      entry = byId.get(entry.parentId!)!;
    }
    return entry.node.id;
  };
  const at = Math.min(
    ...chosen.map((entry) => container.children.findIndex((child) => child.id === directBranch(entry))),
  );
  const removed = deleteCompositionNodes(
    root,
    chosen.map((entry) => entry.node.id),
  );
  return addCompositionNode(
    removed,
    parent.node.id,
    group,
    Math.min(at, (findCompositionNode(removed, parent.node.id) as GroupNode).children.length),
  );
}
export function ungroupCompositionNode(root: GroupNode, id: string): GroupNode {
  const entries = compositionWorldEntries(root),
    entry = entries.find((entry) => entry.node.id === id);
  if (!entry || entry.node.kind !== 'group' || entry.parentId === null) {
    throw new Error('Ungroup requires a non-root group');
  }
  const parent = findCompositionNode(root, entry.parentId) as GroupNode,
    children = entry.node.children.map((child) =>
      reframeCompositionNode(child, entry.frame, entry.parentFrame),
    ),
    at = parent.children.findIndex((child) => child.id === id);
  return updateCompositionNode(root, parent.id, (node) => {
    const group = node as GroupNode,
      next = group.children.slice();
    next.splice(at, 1, ...children);
    return { ...group, children: next };
  });
}

export function compositionActorRadius(node: CompositionNode): number {
  if (node.kind === 'source') {
    return node.radius;
  }
  let extent = 0.05;
  for (const child of node.children) {
    if (isSourceEnabled(child)) {
      extent = Math.max(extent, Math.hypot(child.x - 0.5, child.y - 0.5) + compositionActorRadius(child));
    }
  }
  return node.size * extent;
}
export const compositionActorEvaluate: Formula = () => 0;
export function compositionActor(node: CompositionNode, frame: CompositionFrame): FieldSource {
  const inverse = inverseCompositionFrame(frame),
    point = compositionTransformPoint(inverse, node.x, node.y),
    velocity = compositionTransformVector(inverse, node.vx, node.vy);
  const actor: FieldSource = {
    id: node.id,
    name: node.name,
    ...(node.motionKey !== undefined ? { motionKey: node.motionKey } : {}),
    x: point.x,
    y: point.y,
    vx: velocity.x,
    vy: velocity.y,
    radius: compositionActorRadius(node) / frame.size,
    strength: 1,
    shape: 'custom',
    code: '',
    evaluate: compositionActorEvaluate,
  };
  if (node.orbit) {
    actor.orbit = transformCompositionOrbit(node.orbit, inverse);
  }
  if (node.wander) {
    actor.wander = transformCompositionWander(node.wander, inverse);
  }
  return actor;
}
export function snapCompositionMotionRoundoff(actor: MotionActor): void {
  const tolerance = 64 * Number.EPSILON;
  const unit = (value: number): number =>
    value < 0 && value >= -tolerance ? 0 : value > 1 && value <= 1 + tolerance ? 1 : value;
  actor.x = unit(actor.x);
  actor.y = unit(actor.y);
  // Inverse similarity transforms can move an exactly tangent envelope a few ulps outside its box.
  if (actor.orbit) {
    const p = actor.orbit,
      c = Math.cos(p.angle),
      s = Math.sin(p.angle);
    let ex = p.rx === p.ry ? p.rx : Math.hypot(p.rx * c, p.ry * s),
      ey = p.rx === p.ry ? p.ry : Math.hypot(p.rx * s, p.ry * c);
    if (
      ex >= 0 &&
      ey >= 0 &&
      p.cx - ex >= -tolerance &&
      p.cx + ex <= 1 + tolerance &&
      p.cy - ey >= -tolerance &&
      p.cy + ey <= 1 + tolerance
    ) {
      const scale = Math.min(1, 0.5 / ex, 0.5 / ey);
      p.rx *= scale;
      p.ry *= scale;
      ex *= scale;
      ey *= scale;
      p.cx = Math.max(ex, Math.min(1 - ex, p.cx));
      p.cy = Math.max(ey, Math.min(1 - ey, p.cy));
    }
  }
  if (actor.wander) {
    const p = actor.wander;
    if (
      p.outer > 0 &&
      p.cx - p.outer >= -tolerance &&
      p.cx + p.outer <= 1 + tolerance &&
      p.cy - p.outer >= -tolerance &&
      p.cy + p.outer <= 1 + tolerance
    ) {
      p.outer = Math.min(0.5, p.outer);
      p.cx = Math.max(p.outer, Math.min(1 - p.outer, p.cx));
      p.cy = Math.max(p.outer, Math.min(1 - p.outer, p.cy));
    }
  }
}
export function normalizeTargetDomain(
  node: CompositionNode,
  siblings: readonly CompositionNode[],
  target?: { x: number; y: number },
): { actors: FieldSource[]; index: number; domain: CompositionFrame; target?: { x: number; y: number } } {
  const domain = node.domain ?? identityCompositionFrame,
    actors = siblings.map((sibling) => compositionActor(sibling, domain)),
    index = siblings.indexOf(node);
  if (index < 0) {
    throw new Error('Motion target is not an immediate sibling');
  }
  snapCompositionMotionRoundoff(actors[index]);
  const normalized = target
    ? compositionTransformPoint(inverseCompositionFrame(domain), target.x, target.y)
    : undefined;
  if (normalized) {
    normalized.x = Math.max(0, Math.min(1, normalized.x));
    normalized.y = Math.max(0, Math.min(1, normalized.y));
  }
  return { actors, index, domain, target: normalized };
}
export function advanceComposition(
  root: GroupNode,
  dt: number,
  target?: { x: number; y: number },
  time = 0,
): GroupNode {
  validateComposition(root);
  if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(time) || time < 0) {
    throw new Error('Composition motion requires finite nonnegative dt and time');
  }
  if (
    target !== undefined &&
    (!target ||
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.y) ||
      target.x < 0 ||
      target.x > 1 ||
      target.y < 0 ||
      target.y > 1)
  ) {
    throw new Error('Motion target must have finite coordinates in [0, 1]');
  }
  const steps = Math.ceil(dt / (1 / 30));
  if (steps > 100000) {
    throw new Error('Time dt exceeds the 100000-substep simulation limit');
  }
  if (dt === 0) {
    return root;
  }
  const step = dt / steps;
  let current = root;
  for (let tick = 0; tick < steps; tick++) {
    const proposals = new Map<string, CompositionNode>();
    const visit = (
      group: GroupNode,
      parent: CompositionFrame,
      inherited: ResolvedCompositionMotion,
    ): void => {
      if (!isSourceEnabled(group)) {
        return;
      }
      const frame = composeCompositionFrames(parent, compositionNodeFrame(group)),
        member = resolveCompositionMotion(group.memberMotion, inherited),
        siblings = group.children.filter(isSourceEnabled);
      const localTarget = target
        ? compositionTransformPoint(inverseCompositionFrame(frame), target.x, target.y)
        : undefined;
      for (const node of siblings) {
        const motion = resolveCompositionMotion(node.motion, member);
        if (motion.mode !== 'still') {
          const normalized = normalizeTargetDomain(node, siblings, localTarget),
            result = advanceSourceTargets(
              normalized.actors,
              [normalized.index],
              step,
              motion.mode,
              normalized.target,
              time + tick * step,
              motion.settings,
            )[normalized.index];
          const point = compositionTransformPoint(normalized.domain, result.x, result.y),
            velocity = compositionTransformVector(normalized.domain, result.vx, result.vy);
          const next: CompositionNode = { ...node, x: point.x, y: point.y, vx: velocity.x, vy: velocity.y };
          if (result.orbit) {
            next.orbit = transformCompositionOrbit(result.orbit, normalized.domain);
          }
          proposals.set(node.id, next);
        }
        if (node.kind === 'group') {
          visit(node, frame, member);
        }
      }
    };
    visit(current, identityCompositionFrame, { mode: 'still', settings: defaultMotionSettings });
    const commit = (node: CompositionNode): CompositionNode => {
      const proposed = proposals.get(node.id) ?? node;
      if (node.kind === 'source') {
        return proposed;
      }
      const children = node.children.map(commit);
      return children.some((child, i) => child !== node.children[i])
        ? ({ ...proposed, children } as GroupNode)
        : proposed;
    };
    current = commit(current) as GroupNode;
  }
  validateComposition(current);
  return current;
}
