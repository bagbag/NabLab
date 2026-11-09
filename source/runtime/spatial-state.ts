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
  advancePairBodies,
  advanceSourceTargets,
  defaultMotionSettings,
  gravityConstant,
  isPairLaw,
  pairSlicesPerSecond,
  type MotionActor,
  type OrbitPath,
  type PairBody,
  type WanderRegion,
} from '../field';
import type { SpatialObjectBase } from '../model/spatial-document';

/** Admitted spatial structure. Of the family payloads only a scalar source's strength and softness enter motion:
 * Gravity and Coulomb take them as mass or charge and core. */
export interface MotionNode extends SpatialObjectBase {
  readonly children?: readonly MotionNode[];
  readonly memberMotion?: CompositionMotion;
  readonly gain?: number;
  readonly producer?: Readonly<{ kind: string; softness?: number }>;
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
  /** Strength merges added to the authored strength: running state that Reset and scene load drop (fx-2boih). */
  absorbedStrength?: number;
  /** Absorbed by a merge or merged to zero strength: gone until Reset or a restart of this object. */
  removed?: boolean;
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

function velocityChanged(before: SpatialObjectBase, after: SpatialObjectBase): boolean {
  return (
    !Object.is(before.initialVelocity.x, after.initialVelocity.x) ||
    !Object.is(before.initialVelocity.y, after.initialVelocity.y)
  );
}

function hasSpatialDifference(before: SpatialObjectBase, after: SpatialObjectBase): boolean {
  return (
    !Object.is(before.frame.x, after.frame.x) ||
    !Object.is(before.frame.y, after.frame.y) ||
    !Object.is(before.frame.size, after.frame.size) ||
    !Object.is(before.frame.rotation, after.frame.rotation) ||
    velocityChanged(before, after) ||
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

function resolvedMotions(root: MotionGroup): ReadonlyMap<string, ResolvedCompositionMotion> {
  const result = new Map<string, ResolvedCompositionMotion>();
  const visit = (group: MotionGroup, inherited: ResolvedCompositionMotion): void => {
    const members = resolveCompositionMotion(group.memberMotion, inherited);
    for (const child of group.children) {
      result.set(child.id, resolveCompositionMotion(child.motion, members));
      if (isGroup(child)) {
        visit(child, members);
      }
    }
  };
  visit(root, { mode: 'still', settings: defaultMotionSettings });
  return result;
}

/** The orbit through where the object is, about its path's centre: phase from the current position and both radii
 * scaled to reach it, as far as the ellipse still fits its motion box (fx-9khvq). Orbit steps by phase alone, so
 * without this an object entering Orbit would jump onto its stale path. */
function orbitThroughPose(node: MotionNode, pose: ObjectPose): OrbitPath | undefined {
  const domain = node.domain ?? identityCompositionFrame,
    inverse = inverseCompositionFrame(domain),
    path = transformCompositionOrbit(pose.orbit!, inverse),
    point = compositionTransformPoint(inverse, pose.frame.x, pose.frame.y);
  if (path.rx === 0 || path.ry === 0) {
    return undefined;
  }
  const cosine = Math.cos(path.angle),
    sine = Math.sin(path.angle),
    dx = point.x - path.cx,
    dy = point.y - path.cy;
  const along = (dx * cosine + dy * sine) / path.rx,
    across = (-dx * sine + dy * cosine) / path.ry;
  // Already on its path (still orbiting, or a setting other modes read): keep it exactly.
  if (Math.hypot(along - Math.cos(path.phase), across - Math.sin(path.phase)) <= 1e-9) {
    return undefined;
  }
  const reach = Math.hypot(along, across);
  const extentX = Math.hypot(path.rx * cosine, path.ry * sine),
    extentY = Math.hypot(path.rx * sine, path.ry * cosine);
  const scale = Math.min(
    reach,
    Math.min(path.cx, 1 - path.cx) / extentX,
    Math.min(path.cy, 1 - path.cy) / extentY,
  );
  return transformCompositionOrbit(
    {
      ...path,
      rx: path.rx * scale,
      ry: path.ry * scale,
      phase: reach > 0 ? Math.atan2(across, along) : path.phase,
    },
    domain,
  );
}

/** Reconcile a definition edit against resident poses without advancing the shared scene clock. A target whose
 * spatial definition is unchanged (a motion edit) keeps its pose and runs on under its resolved motion (fx-9khvq);
 * `restart-affected` puts every target back at its authored setup instead (pose Undo and Redo). */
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
  let changed = false,
    motions: ReadonlyMap<string, ResolvedCompositionMotion> | undefined;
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
      if (pose.orbit && (motions ??= resolvedMotions(root)).get(after.id)?.mode === 'orbit') {
        const orbit = orbitThroughPose(nodes.get(after.id)!, pose);
        if (orbit) {
          poses[after.id] = { ...pose, orbit };
          changed = true;
        }
      }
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
    // The arrow sets the running velocity too, so a paused or playing scene goes the way it points.
    const velocity = velocityChanged(before, after);
    if (frameChanged || orbitChanged || wanderChanged || velocity) {
      poses[after.id] = {
        ...pose,
        ...(frameChanged ? { frame } : {}),
        ...(orbitChanged ? { orbit } : {}),
        ...(wanderChanged ? { wander } : {}),
        ...(velocity ? { velocity: { ...after.initialVelocity } } : {}),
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

/** A source's strength as the running scene has it: merges add to the authored strength, so editing Strength
 * mid-run still takes effect. A source a merge removed has none, which keeps it in the shader at zero. */
export function spatialStrength(state: SpatialRuntimeState, id: string, authored: number): number {
  const pose = state.poses[id];
  return pose?.removed ? 0 : authored + (pose?.absorbedStrength ?? 0);
}

/** Objects a merge took away until Reset: no strength, no pull, no marker, and gone from the program where a zero
 * operand would change the answer (`createOrderedFieldProgram`). */
export function removedObjects(state: SpatialRuntimeState): ReadonlySet<string> {
  return new Set(Object.keys(state.poses).filter((id) => state.poses[id].removed));
}

/** The enabled sources (leaves) under the root `rootId`; with `state`, also without those a merge removed, own or
 * an ancestor: the ones the source markers show. */
export function enabledSourceLeaves(
  root: MotionGroup,
  rootId: string,
  state?: Pick<SpatialRuntimeState, 'poses'>,
): MotionNode[] {
  const leaves: MotionNode[] = [];
  const visit = (node: MotionNode, enabled: boolean, inside: boolean): void => {
    enabled &&= node.enabled && !state?.poses[node.id]?.removed;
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
  return enabledSourceLeaves(root, rootId, state).map((node) => {
    const frame = frames.get(node.id)!;
    return [frame.x, frame.y];
  });
}

/** Gravity and Coulomb slices since the scene started. The nudge keeps a boundary that sums of frame times reach
 * within rounding. */
function pairSliceAt(time: number): number {
  return Math.floor(time * pairSlicesPerSecond + 1e-6);
}

/** Pointer input to a scene step: running state only, never saved or in Undo (fx-oi6xf). */
export type SpatialMotionInput = Readonly<{
  /** Objects a drag holds: they keep their pose while the rest moves, and a held mass still pulls. */
  held?: readonly string[];
  /** Running velocities, in each parent's units, set before the step: a throw, stop or slingshot launch. */
  launch?: Readonly<Record<string, Readonly<{ x: number; y: number }>>>;
}>;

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
  input: SpatialMotionInput = {},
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
  if (input.launch) {
    // An id the scene no longer has (a load since the release) launches nothing.
    const launched = { ...state.poses };
    for (const [id, velocity] of Object.entries(input.launch)) {
      if (launched[id]) {
        launched[id] = { ...launched[id], velocity: { x: velocity.x, y: velocity.y } };
      }
    }
    state = { ...state, poses: launched };
  }
  const held = new Set(input.held);
  let worldFrames = cursor === undefined ? undefined : spatialWorldFrames(root, state);
  const poses: Record<string, ObjectPose> = { ...state.poses };
  // Whole slices of the scene clock inside this step: consecutive steps share their boundary time, so frame
  // splits never change a trajectory.
  const slices = pairSliceAt(state.time + seconds) - pairSliceAt(state.time);
  const advancePairs = (
    group: MotionGroup,
    siblings: readonly MotionNode[],
    motions: readonly ResolvedCompositionMotion[],
  ): void => {
    worldFrames ??= spatialWorldFrames(root, state);
    const boxes = new Map<PairBody, CompositionFrame>();
    const bodies = siblings.map((node, index): PairBody => {
      const pose = state.poses[node.id],
        mode = motions[index].mode;
      const body: PairBody = {
        x: pose.frame.x,
        y: pose.frame.y,
        vx: pose.velocity.x,
        vy: pose.velocity.y,
        strength: node.gain === undefined ? 0 : node.gain + (pose.absorbedStrength ?? 0),
        core: (node.producer?.kind === 'influence' ? node.producer.softness! : 0.12) * pose.frame.size,
        ...(isPairLaw(mode) && !held.has(node.id)
          ? { mover: { law: mode, settings: motions[index].settings } }
          : {}),
      };
      if (body.mover) {
        boxes.set(body, inverseCompositionFrame(node.domain ?? identityCompositionFrame));
      }
      return body;
    });
    // Reflect off the motion box like the other motions, clamped: an uncapped body may cross it in one slice.
    const confine = (body: PairBody): void => {
      const toBox = boxes.get(body)!,
        point = compositionTransformPoint(toBox, body.x, body.y),
        velocity = compositionTransformVector(toBox, body.vx, body.vy);
      let hit = false;
      for (const axis of ['x', 'y'] as const) {
        if (point[axis] < 0.02 || point[axis] > 0.98) {
          const low = point[axis] < 0.02;
          point[axis] = Math.max(0.02, Math.min(0.98, low ? 0.04 - point[axis] : 1.96 - point[axis]));
          velocity[axis] = low ? Math.abs(velocity[axis]) : -Math.abs(velocity[axis]);
          hit = true;
        }
      }
      if (hit) {
        const fromBox = inverseCompositionFrame(toBox),
          back = compositionTransformPoint(fromBox, point.x, point.y),
          speed = compositionTransformVector(fromBox, velocity.x, velocity.y);
        body.x = back.x;
        body.y = back.y;
        body.vx = speed.x;
        body.vy = speed.y;
      }
    };
    // Sibling poses are in the group's units; G scales by the cube of its world size so the pull matches the
    // drawn well in world units.
    const size = worldFrames.get(group.id)!.size;
    advancePairBodies(bodies, slices, 1 / pairSlicesPerSecond, gravityConstant / size ** 3, confine);
    bodies.forEach((body, index) => {
      const node = siblings[index],
        pose = state.poses[node.id];
      if (body.removed) {
        poses[node.id] = { ...pose, removed: true };
      } else if (body.mover) {
        const absorbed = node.gain === undefined ? 0 : body.strength - node.gain;
        const { absorbedStrength: _, ...rest } = pose;
        poses[node.id] = {
          ...rest,
          frame: { ...pose.frame, x: body.x, y: body.y },
          velocity: { x: body.vx, y: body.vy },
          ...(absorbed === 0 ? {} : { absorbedStrength: absorbed }),
        };
      }
    });
  };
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
      siblings = group.children.filter((node) => node.enabled && !state.poses[node.id].removed),
      motions = siblings.map((node) => resolveCompositionMotion(node.motion, members));
    if (active && slices > 0 && motions.some((motion) => isPairLaw(motion.mode))) {
      advancePairs(group, siblings, motions);
    }
    const localCursor =
      cursor === undefined
        ? undefined
        : compositionTransformPoint(inverseCompositionFrame(worldFrames!.get(group.id)!), cursor.x, cursor.y);
    for (const [nodeIndex, node] of siblings.entries()) {
      const motion = motions[nodeIndex],
        pose = state.poses[node.id];
      if (active && motion.mode !== 'still' && !isPairLaw(motion.mode) && !held.has(node.id)) {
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
          ...(pose.absorbedStrength === undefined ? {} : { absorbedStrength: pose.absorbedStrength }),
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
