import {
  composeCompositionFrames,
  compositionTransformPoint,
  compositionTransformVector,
  identityCompositionFrame,
  inverseCompositionFrame,
  resolveCompositionMotion,
  snapCompositionMotionRoundoff,
  transformCompositionOrbit,
  transformCompositionWander,
  type CompositionFrame,
  type CompositionMotion,
  type ResolvedCompositionMotion,
} from '../composition';
import {
  advanceSourceTargets,
  defaultMotionSettings,
  type MotionActor,
  type OrbitPath,
  type WanderRegion,
} from '../field';
import type { SpatialObjectBase } from '../model/spatial-document';

/** Admitted spatial structure only; family payloads never enter motion. */
export interface MotionNode extends SpatialObjectBase {
  readonly children?: readonly MotionNode[];
  readonly memberMotion?: CompositionMotion;
}
export type MotionGroup = MotionNode &
  Readonly<{ children: readonly MotionNode[]; memberMotion: CompositionMotion }>;
export type WorldCursor = Readonly<{ x: number; y: number }>;

function isGroup(node: MotionNode): node is MotionGroup {
  return node.children !== undefined;
}

export type ObjectPose = Readonly<{
  frame: CompositionFrame;
  velocity: Readonly<{ x: number; y: number }>;
  orbit?: OrbitPath;
  wander?: WanderRegion;
  motionEpochTime?: number;
}>;
export type SpatialRuntimeState = Readonly<{
  /** Advances taken since the scene loaded; identifies a state, where `time` says how far simulated time has run. */
  update: number;
  time: number;
  poses: Readonly<Record<string, ObjectPose>>;
}>;

export type SpatialDefinitionChange = Readonly<{
  before: SpatialObjectBase;
  after: SpatialObjectBase;
}>;
export type SpatialTopologyChange = Readonly<{
  addedIds: readonly string[];
  removedIds: readonly string[];
}>;

function createObjectPose(node: SpatialObjectBase, motionEpochTime?: number): ObjectPose {
  return {
    frame: { ...node.frame },
    velocity: { ...node.initialVelocity },
    ...(node.orbit ? { orbit: { ...node.orbit } } : {}),
    ...(node.wander ? { wander: { ...node.wander } } : {}),
    ...(motionEpochTime === undefined ? {} : { motionEpochTime }),
  };
}

export function createSpatialState(root: MotionGroup): SpatialRuntimeState {
  const poses: Record<string, ObjectPose> = Object.create(null);
  const visit = (node: MotionNode): void => {
    poses[node.id] = createObjectPose(node);
    if (isGroup(node)) {
      node.children.forEach(visit);
    }
  };
  visit(root);
  return { update: 0, time: 0, poses };
}

function hasSpatialDifference(before: SpatialObjectBase, after: SpatialObjectBase): boolean {
  return (
    !Object.is(before.frame.x, after.frame.x) ||
    !Object.is(before.frame.y, after.frame.y) ||
    !Object.is(before.frame.size, after.frame.size) ||
    !Object.is(before.frame.rotation, after.frame.rotation) ||
    (before.orbit !== undefined &&
      after.orbit !== undefined &&
      (!Object.is(before.orbit.cx, after.orbit.cx) || !Object.is(before.orbit.cy, after.orbit.cy))) ||
    (before.wander !== undefined &&
      after.wander !== undefined &&
      (!Object.is(before.wander.cx, after.wander.cx) || !Object.is(before.wander.cy, after.wander.cy)))
  );
}

function indexMotionTree(root: MotionGroup): ReadonlyMap<string, MotionNode> {
  const nodes = new Map<string, MotionNode>();
  const visit = (node: MotionNode): void => {
    nodes.set(node.id, node);
    if (isGroup(node)) {
      node.children.forEach(visit);
    }
  };
  visit(root);
  return nodes;
}

/** Reconcile a definition edit against resident poses without advancing the shared scene clock. */
export function reconcileSpatialEdits(
  root: MotionGroup,
  state: SpatialRuntimeState,
  changes: readonly SpatialDefinitionChange[],
  replay?: 'restart-affected',
): SpatialRuntimeState {
  if (!changes.length) {
    return state;
  }
  const nodes = indexMotionTree(root),
    poses: Record<string, ObjectPose> = { ...state.poses };
  let changed = false;
  const seen = new Set<string>();

  for (const { before, after } of changes) {
    if (before.id !== after.id || seen.has(after.id)) {
      throw new Error('Spatial edits require unique, stable target ids');
    }
    seen.add(after.id);
    if (!nodes.has(after.id)) {
      throw new Error(`Unknown spatial edit target '${after.id}'`);
    }
    const pose = state.poses[after.id];
    if (!pose) {
      throw new Error(`Missing runtime pose '${after.id}'`);
    }
    if (replay === 'restart-affected') {
      poses[after.id] = createObjectPose(after, state.time);
      changed = true;
      continue;
    }
    if (!hasSpatialDifference(before, after)) {
      continue;
    }

    const frame: CompositionFrame = {
      x: Object.is(before.frame.x, after.frame.x)
        ? pose.frame.x
        : pose.frame.x + (after.frame.x - before.frame.x),
      y: Object.is(before.frame.y, after.frame.y)
        ? pose.frame.y
        : pose.frame.y + (after.frame.y - before.frame.y),
      size: Object.is(before.frame.size, after.frame.size)
        ? pose.frame.size
        : pose.frame.size * (after.frame.size / before.frame.size),
      rotation: Object.is(before.frame.rotation, after.frame.rotation)
        ? pose.frame.rotation
        : pose.frame.rotation + (after.frame.rotation - before.frame.rotation),
    };
    const orbit =
      pose.orbit && before.orbit && after.orbit
        ? {
            ...pose.orbit,
            ...(Object.is(before.orbit.cx, after.orbit.cx)
              ? {}
              : { cx: pose.orbit.cx + (after.orbit.cx - before.orbit.cx) }),
            ...(Object.is(before.orbit.cy, after.orbit.cy)
              ? {}
              : { cy: pose.orbit.cy + (after.orbit.cy - before.orbit.cy) }),
          }
        : pose.orbit;
    const wander =
      pose.wander && before.wander && after.wander
        ? {
            ...pose.wander,
            ...(Object.is(before.wander.cx, after.wander.cx)
              ? {}
              : { cx: pose.wander.cx + (after.wander.cx - before.wander.cx) }),
            ...(Object.is(before.wander.cy, after.wander.cy)
              ? {}
              : { cy: pose.wander.cy + (after.wander.cy - before.wander.cy) }),
          }
        : pose.wander;
    const orbitChanged =
      orbit !== pose.orbit && (orbit?.cx !== pose.orbit?.cx || orbit?.cy !== pose.orbit?.cy);
    const wanderChanged =
      wander !== pose.wander && (wander?.cx !== pose.wander?.cx || wander?.cy !== pose.wander?.cy);
    const frameChanged =
      !Object.is(frame.x, pose.frame.x) ||
      !Object.is(frame.y, pose.frame.y) ||
      !Object.is(frame.size, pose.frame.size) ||
      !Object.is(frame.rotation, pose.frame.rotation);
    if (frameChanged || orbitChanged || wanderChanged) {
      poses[after.id] = {
        ...pose,
        ...(frameChanged ? { frame } : {}),
        ...(orbitChanged ? { orbit } : {}),
        ...(wanderChanged ? { wander } : {}),
      };
      changed = true;
    }
  }

  return changed ? { ...state, poses } : state;
}

/** Reconcile inserted/removed definitions while retaining resident poses and the shared clock. */
export function reconcileSpatialTopology(
  root: MotionGroup,
  state: SpatialRuntimeState,
  change: SpatialTopologyChange,
): SpatialRuntimeState {
  const added = new Set(change.addedIds),
    removed = new Set(change.removedIds);
  if (added.size !== change.addedIds.length || removed.size !== change.removedIds.length) {
    throw Error('Spatial topology changes require unique object ids');
  }
  for (const id of added) {
    if (removed.has(id)) {
      throw Error(`Spatial object '${id}' cannot be added and removed in one topology change`);
    }
  }

  const nodes = new Map<string, MotionNode>();
  const visit = (node: MotionNode): void => {
    if (nodes.has(node.id)) {
      throw Error(`Duplicate spatial object id '${node.id}'`);
    }
    nodes.set(node.id, node);
    if (isGroup(node)) {
      node.children.forEach(visit);
    }
  };
  visit(root);

  for (const id of added) {
    if (!nodes.has(id) || state.poses[id] !== undefined) {
      throw Error(`Added spatial object '${id}' must be new in the edited tree`);
    }
  }
  for (const id of removed) {
    if (nodes.has(id) || state.poses[id] === undefined) {
      throw Error(`Removed spatial object '${id}' must exist only in the prior state`);
    }
  }
  for (const id of Object.keys(state.poses)) {
    if (!nodes.has(id) && !removed.has(id)) {
      throw Error(`Spatial topology change omitted removed object '${id}'`);
    }
  }
  for (const id of nodes.keys()) {
    if (!state.poses[id] && !added.has(id)) {
      throw Error(`Spatial topology change omitted added object '${id}'`);
    }
  }
  if (!added.size && !removed.size) {
    return state;
  }

  const poses: Record<string, ObjectPose> = { ...state.poses };
  for (const id of removed) {
    delete poses[id];
  }
  for (const id of added) {
    poses[id] = createObjectPose(nodes.get(id)!, state.time);
  }
  return { ...state, poses };
}

export function spatialWorldFrames(
  root: MotionGroup,
  state: SpatialRuntimeState,
): ReadonlyMap<string, CompositionFrame> {
  const result = new Map<string, CompositionFrame>();
  const visit = (node: MotionNode, parent: CompositionFrame): void => {
    const pose = state.poses[node.id];
    if (!pose) {
      throw new Error(`Missing runtime pose '${node.id}'`);
    }
    const frame = composeCompositionFrames(parent, pose.frame);
    result.set(node.id, frame);
    if (isGroup(node)) {
      node.children.forEach((child) => visit(child, frame));
    }
  };
  visit(root, identityCompositionFrame);
  return result;
}

/** The enabled sources (leaves) under the root `rootId`: the ones the source markers show. */
export function enabledSourceLeaves(root: MotionGroup, rootId: string): MotionNode[] {
  const leaves: MotionNode[] = [];
  const visit = (node: MotionNode, enabled: boolean, inside: boolean): void => {
    enabled &&= node.enabled;
    inside ||= node.id === rootId;
    if (isGroup(node)) {
      node.children.forEach((child) => visit(child, enabled, inside));
    } else if (enabled && inside) {
      leaves.push(node);
    }
  };
  visit(root, true, false);
  return leaves;
}

/** World positions of `enabledSourceLeaves`. */
export function enabledSourcePositions(
  root: MotionGroup,
  state: SpatialRuntimeState,
  rootId: string,
): [number, number][] {
  const frames = spatialWorldFrames(root, state);
  return enabledSourceLeaves(root, rootId).map((node) => {
    const frame = frames.get(node.id)!;
    return [frame.x, frame.y];
  });
}

/** One scene step of `seconds`. Select a branch's member controllers by id while retaining
 * ancestor enablement, inherited motion and pre-tick world frames from the full root.
 * The selected wrapper and outside poses retain identity (e.g. retained Painted).
 */
export function advanceSpatialState(
  root: MotionGroup,
  state: SpatialRuntimeState,
  seconds: number,
  cursor?: WorldCursor,
  activeRootId = root.id,
): SpatialRuntimeState {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw Error('A scene step must advance a positive, finite time');
  }
  if (
    cursor !== undefined &&
    (!cursor ||
      !Number.isFinite(cursor.x) ||
      !Number.isFinite(cursor.y) ||
      cursor.x < 0 ||
      cursor.x > 1 ||
      cursor.y < 0 ||
      cursor.y > 1)
  ) {
    throw Error('Motion target must have finite coordinates in [0, 1]');
  }
  if (activeRootId !== root.id) {
    const containsGroup = (node: MotionNode): boolean =>
      isGroup(node) && (node.id === activeRootId || node.children.some(containsGroup));
    if (!containsGroup(root)) {
      throw Error(`Unknown active motion group '${activeRootId}'`);
    }
  }
  const worldFrames = cursor === undefined ? undefined : spatialWorldFrames(root, state);
  const poses: Record<string, ObjectPose> = { ...state.poses };
  const radius = (node: MotionNode): number => {
    const frame = state.poses[node.id].frame;
    if (!isGroup(node)) {
      return frame.size;
    }
    let extent = 0.05;
    for (const child of node.children) {
      if (child.enabled) {
        const childFrame = state.poses[child.id].frame;
        extent = Math.max(extent, Math.hypot(childFrame.x - 0.5, childFrame.y - 0.5) + radius(child));
      }
    }
    return frame.size * extent;
  };
  const actor = (node: MotionNode, domain: CompositionFrame): MotionActor => {
    const pose = state.poses[node.id],
      inverse = inverseCompositionFrame(domain);
    const point = compositionTransformPoint(inverse, pose.frame.x, pose.frame.y);
    const velocity = compositionTransformVector(inverse, pose.velocity.x, pose.velocity.y);
    const result = {
      id: node.id,
      name: node.name,
      x: point.x,
      y: point.y,
      vx: velocity.x,
      vy: velocity.y,
      radius: radius(node) / domain.size,
      ...(node.motionKey !== undefined ? { motionKey: node.motionKey } : {}),
      ...(pose.orbit ? { orbit: transformCompositionOrbit(pose.orbit, inverse) } : {}),
      ...(pose.wander ? { wander: transformCompositionWander(pose.wander, inverse) } : {}),
    };
    snapCompositionMotionRoundoff(result);
    return result;
  };
  const visit = (group: MotionGroup, inherited: ResolvedCompositionMotion, active: boolean): void => {
    if (!group.enabled) {
      return;
    }
    const members = resolveCompositionMotion(group.memberMotion, inherited),
      siblings = group.children.filter((node) => node.enabled);
    const localCursor =
      cursor === undefined
        ? undefined
        : compositionTransformPoint(inverseCompositionFrame(worldFrames!.get(group.id)!), cursor.x, cursor.y);
    for (const node of siblings) {
      const motion = resolveCompositionMotion(node.motion, members),
        pose = state.poses[node.id];
      if (active && motion.mode !== 'still') {
        const domain = node.domain ?? identityCompositionFrame;
        const actors = siblings.map((sibling) => actor(sibling, domain)),
          index = siblings.indexOf(node);
        const target =
          localCursor === undefined
            ? undefined
            : compositionTransformPoint(inverseCompositionFrame(domain), localCursor.x, localCursor.y);
        if (target) {
          target.x = Math.max(0, Math.min(1, target.x));
          target.y = Math.max(0, Math.min(1, target.y));
        }
        const next = advanceSourceTargets(
          actors,
          [index],
          seconds,
          motion.mode,
          target,
          state.time - (pose.motionEpochTime ?? 0),
          motion.settings,
        )[index];
        const point = compositionTransformPoint(domain, next.x, next.y),
          velocity = compositionTransformVector(domain, next.vx, next.vy);
        poses[node.id] = {
          frame: { ...pose.frame, ...point },
          velocity,
          ...(next.orbit ? { orbit: transformCompositionOrbit(next.orbit, domain) } : {}),
          ...(next.wander ? { wander: transformCompositionWander(next.wander, domain) } : {}),
          ...(pose.motionEpochTime === undefined ? {} : { motionEpochTime: pose.motionEpochTime }),
        };
      }
      if (isGroup(node)) {
        visit(node, members, active || node.id === activeRootId);
      }
    }
  };
  visit(root, { mode: 'still', settings: defaultMotionSettings }, activeRootId === root.id);
  return { update: state.update + 1, time: state.time + seconds, poses };
}
