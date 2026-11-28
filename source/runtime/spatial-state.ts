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
  driftPace,
  gravityConstant,
  isPairLaw,
  type MotionActor,
  type MotionMode,
  type MotionSettings,
  type OrbitPath,
  type PairCarry,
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
/** Gravity and Coulomb contact radius at the supplied size, in the same coordinate frame. */
export function pairContactRadius(node: MotionNode, size: number): number {
  return (node.producer?.kind === 'influence' ? node.producer.softness! : 0.12) * size;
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
  /** Coulomb mass added by merges beyond the survivor's current setting/default; also drops on Reset. */
  absorbedMass?: number;
  /** Charge adjustment from merging bodies with different Force strengths; drops on Reset. */
  absorbedCharge?: number;
  /** Absorbed by a merge or merged to zero strength: gone until Reset or a restart of this object. */
  removed?: boolean;
}>;
export type SpatialRuntimeState = Readonly<{
  /** Advances taken since the scene loaded; identifies a state, where `time` says how far simulated time has run. */
  update: number;
  time: number;
  poses: Readonly<Record<string, ObjectPose>>;
  /** Objects held by the latest accepted motion input, even on an advance that takes no motion slice. */
  held?: ReadonlySet<string>;
  /** Each pair-law group's closing accelerations from the last slice, by group id, reused while its bodies are
   * unchanged. Absent after a load or reset; an edit, merge or drag changes a body, so it recomputes. */
  pairCarry?: ReadonlyMap<string, PairCarry>;
  /** The last two slices the poses stepped through, for `drawnPoses`: `after` is `poses` as the step left them. */
  lastSlice?: Readonly<{
    /** The slice rate these were stepped at and the index of the slice `after` is the end of: the blend runs from
     * there, so a rate change mid-play holds the picture until the next slice instead of jumping. */
    rate: number;
    index: number;
    before: Readonly<Record<string, ObjectPose>>;
    after: Readonly<Record<string, ObjectPose>>;
  }>;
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

export function resolvedMotions(root: MotionGroup): ReadonlyMap<string, ResolvedCompositionMotion> {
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

/** The orbit through where the object is, on its path's ellipse shape: phase from the current position, both
 * radii scaled to reach it about the path's centre. Where that ellipse would leave the motion box, the radii
 * shrink just enough and the centre moves so the path still runs through the object (fx-9khvq, fx-jij45); the
 * runtime orbit is drawn from the pose, and Restart time returns the authored one. A path with a zero radius
 * cannot scale: it keeps its radii and phase and moves (and shrinks, to fit) to pass through the object. Orbit
 * steps by phase alone, so without this an object entering Orbit would jump onto its stale path. */
function orbitThroughPose(node: MotionNode, pose: ObjectPose): OrbitPath | undefined {
  const domain = node.domain ?? identityCompositionFrame,
    inverse = inverseCompositionFrame(domain),
    path = transformCompositionOrbit(pose.orbit!, inverse),
    point = compositionTransformPoint(inverse, pose.frame.x, pose.frame.y);
  const cosine = Math.cos(path.angle),
    sine = Math.sin(path.angle),
    // Offset from the centre of the path point at `phase`, on the authored radii, rotated into the domain.
    offsetAt = (phase: number, scale: number): { x: number; y: number } => {
      const x = path.rx * scale * Math.cos(phase),
        y = path.ry * scale * Math.sin(phase);
      return { x: x * cosine - y * sine, y: x * sine + y * cosine };
    };
  // Already on its path (still orbiting, or a setting other modes read): keep it exactly.
  const current = offsetAt(path.phase, 1);
  if (Math.hypot(path.cx + current.x - point.x, path.cy + current.y - point.y) <= 1e-9) {
    return undefined;
  }
  const dx = point.x - path.cx,
    dy = point.y - path.cy;
  const along = (dx * cosine + dy * sine) / path.rx,
    across = (-dx * sine + dy * cosine) / path.ry;
  const flat = path.rx === 0 || path.ry === 0,
    reach = flat ? 1 : Math.hypot(along, across),
    phase = flat || reach === 0 ? path.phase : Math.atan2(across, along);
  // The centre through the object is point - scale * offset; keep the largest scale <= reach whose ellipse
  // fits the box about that centre. Each fit bound is linear in scale and holds at scale 0.
  const offset = offsetAt(phase, 1),
    extentX = Math.hypot(path.rx * cosine, path.ry * sine),
    extentY = Math.hypot(path.rx * sine, path.ry * cosine);
  let scale = reach;
  const limit = (position: number, shift: number, extent: number): void => {
    for (const [room, slope] of [
      [position, shift + extent],
      [1 - position, extent - shift],
    ] as const) {
      if (slope > 0 && room / slope < scale) {
        // Hair under the bound: the fit check in orbitalPosition has no rounding tolerance.
        scale = (room / slope) * (1 - 1e-12);
      }
    }
  };
  limit(point.x, offset.x, extentX);
  limit(point.y, offset.y, extentY);
  return transformCompositionOrbit(
    {
      ...path,
      cx: point.x - offset.x * scale,
      cy: point.y - offset.y * scale,
      rx: path.rx * scale,
      ry: path.ry * scale,
      phase,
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

/** Object paths also follow movement inherited through a moving group's spatial frame. */
export function hasMovingSource(root: MotionGroup, branchId: string): boolean {
  const branch = root.id === branchId ? root : root.children.find(({ id }) => id === branchId);
  if (!root.enabled || !branch) {
    return false;
  }
  const motions = resolvedMotions(root);
  const moves = (node: MotionNode, parentMoves: boolean): boolean => {
    if (!node.enabled) {
      return false;
    }
    const moving = parentMoves || (motions.get(node.id)?.mode ?? 'still') !== 'still';
    return isGroup(node) ? node.children.some((child) => moves(child, moving)) : moving;
  };
  return moves(branch, false);
}

/** World positions of `enabledSourceLeaves`. */
export function enabledSourcePositions(
  root: MotionGroup,
  state: SpatialRuntimeState,
  rootId: string,
): [number, number][] {
  const frames = spatialWorldFrames(root, drawnSpatialState(state));
  return enabledSourceLeaves(root, rootId, state).map((node) => {
    const frame = frames.get(node.id)!;
    return [frame.x, frame.y];
  });
}

/** World positions and live world velocities of enabled source leaves. A held, still, or inactive object contributes
 * no velocity of its own, while any motion inherited from its parent still applies. */
export function enabledSourceStates(
  root: MotionGroup,
  state: SpatialRuntimeState,
  rootId: string,
): [number, number, number, number][] {
  const drawn = drawnPoses(state),
    frames = spatialWorldFrames(root, { update: state.update, time: state.time, poses: drawn }),
    motions = resolvedMotions(root),
    leaves = enabledSourceLeaves(root, rootId, state),
    active = new Set<string>();
  const markActive = (node: MotionNode, inside: boolean): void => {
    inside ||= node.id === rootId;
    if (inside && node.id !== rootId) {
      active.add(node.id);
    }
    if (isGroup(node)) {
      node.children.forEach((child) => markActive(child, inside));
    }
  };
  markActive(root, false);
  const worldVelocity = new Map<string, Readonly<{ x: number; y: number }>>();
  const visit = (
    node: MotionNode,
    parent: CompositionFrame | undefined,
    inherited: Readonly<{ x: number; y: number }>,
  ): void => {
    // `velocity` is in the parent's units; the world frame's linear transform carries it there. Parent translation
    // adds to the child's world motion, while authored parent scale and rotation are fixed during a run.
    const motion = motions.get(node.id);
    const moving = active.has(node.id) && motion?.mode !== 'still' && !state.held?.has(node.id);
    const pace = moving ? (motion?.mode === 'drift' ? driftPace(motion.settings.activity) : 1) : 0;
    const { x, y } = drawn[node.id].velocity;
    const local = { x: x * pace, y: y * pace },
      transformed = parent ? compositionTransformVector(parent, local.x, local.y) : local,
      velocity = { x: inherited.x + transformed.x, y: inherited.y + transformed.y };
    worldVelocity.set(node.id, velocity);
    if (isGroup(node)) {
      const frame = frames.get(node.id)!;
      node.children.forEach((child) => visit(child, frame, velocity));
    }
  };
  visit(root, undefined, { x: 0, y: 0 });
  return leaves.map((node) => {
    const frame = frames.get(node.id)!,
      velocity = worldVelocity.get(node.id)!;
    return [frame.x, frame.y, velocity.x, velocity.y];
  });
}

/** Poses the picture shows: each object blended between the last two slices by the leftover fraction of the slice the
 * scene time is in, one pose for every layer, marker, handle and orbit path. An object a drag, edit or merge replaced
 * or removed, or one not in both slices, shows as it stands. Pause keeps the time, so it keeps the picture. */
export function drawnPoses(state: SpatialRuntimeState): SpatialRuntimeState['poses'] {
  const last = state.lastSlice;
  if (!last) {
    return state.poses;
  }
  const fraction = Math.max(0, Math.min(1, state.time * last.rate - last.index));
  let drawn: Record<string, ObjectPose> | undefined;
  for (const [id, pose] of Object.entries(state.poses)) {
    const earlier = last.before[id];
    if (!earlier || pose !== last.after[id] || pose.removed) {
      continue;
    }
    const to = pose.frame,
      from = earlier.frame;
    (drawn ??= { ...state.poses })[id] = {
      ...pose,
      frame: {
        x: from.x + (to.x - from.x) * fraction,
        y: from.y + (to.y - from.y) * fraction,
        size: from.size + (to.size - from.size) * fraction,
        rotation: from.rotation + (to.rotation - from.rotation) * fraction,
      },
    };
  }
  return drawn ?? state.poses;
}

/** `state` with `drawnPoses`: what the picture's frames and positions read. */
export function drawnSpatialState(state: SpatialRuntimeState): SpatialRuntimeState {
  return state.lastSlice ? { update: state.update, time: state.time, poses: drawnPoses(state) } : state;
}

/** Slices at `rate` since the scene started. The nudge keeps a boundary that sums of frame times reach within
 * rounding. */
function sliceAt(time: number, rate: number): number {
  return Math.floor(time * rate + 1e-6);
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
  sliceRate: number,
  cursor?: WorldCursor,
  activeRootId = root.id,
  input: SpatialMotionInput = {},
  onSlice?: (time: number, poses: SpatialRuntimeState['poses']) => void,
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
    const motions = resolvedMotions(root);
    for (const [id, velocity] of Object.entries(input.launch)) {
      if (launched[id]) {
        // Inputs carry actual running speed. Drift keeps its unit-pace velocity between motion steps.
        const motion = motions.get(id);
        const pace = motion?.mode === 'drift' ? driftPace(motion.settings.activity) : 1;
        launched[id] = { ...launched[id], velocity: { x: velocity.x / pace, y: velocity.y / pace } };
      }
    }
    state = { ...state, poses: launched };
  }
  const held = new Set(input.held);
  // Whole slices of the scene clock inside this step: consecutive steps share their boundary time, so frame
  // splits never change a trajectory. The leftover fraction of a slice only advances `time`.
  const first = sliceAt(state.time, sliceRate),
    slices = sliceAt(state.time + seconds, sliceRate) - first;
  let before = state.poses,
    poses = state.poses,
    pairCarry = state.pairCarry;
  for (let slice = 0; slice < slices; slice++) {
    before = poses;
    ({ poses, pairCarry } = advanceSlice(
      root,
      { ...state, poses, pairCarry },
      (first + slice) / sliceRate,
      sliceRate,
      cursor,
      activeRootId,
      held,
    ));
    onSlice?.((first + slice + 1) / sliceRate, poses);
  }
  const next = {
    update: state.update + 1,
    time: state.time + seconds,
    poses,
    ...(held.size ? { held } : {}),
    ...(pairCarry ? { pairCarry } : {}),
  };
  if (slices === 0) {
    return state.lastSlice ? { ...next, lastSlice: state.lastSlice } : next;
  }
  // A merge moves the survivor and removes the absorbed object within a slice: they snap instead of gliding.
  const stepped = { ...before };
  for (const [id, pose] of Object.entries(poses)) {
    if (pose.removed !== before[id]?.removed || pose.absorbedStrength !== before[id]?.absorbedStrength) {
      delete stepped[id];
    }
  }
  return { ...next, lastSlice: { rate: sliceRate, index: first + slices, before: stepped, after: poses } };
}

/** One slice of motion from `state`'s poses (the slice starts at scene time `time`), every group stepped together
 * so the force loops read slice-start states. */
function advanceSlice(
  root: MotionGroup,
  state: SpatialRuntimeState,
  time: number,
  sliceRate: number,
  cursor: WorldCursor | undefined,
  activeRootId: string,
  held: ReadonlySet<string>,
): { poses: Record<string, ObjectPose>; pairCarry: ReadonlyMap<string, PairCarry> } {
  const seconds = 1 / sliceRate;
  const pairCarry = new Map<string, PairCarry>();
  let worldFrames = cursor === undefined ? undefined : spatialWorldFrames(root, state);
  const poses: Record<string, ObjectPose> = { ...state.poses };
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
      const strength = node.gain === undefined ? 0 : node.gain + (pose.absorbedStrength ?? 0);
      const body: PairBody = {
        x: pose.frame.x,
        y: pose.frame.y,
        vx: pose.velocity.x,
        vy: pose.velocity.y,
        strength,
        ...(motions[index].mode === 'coulomb'
          ? { mass: (motions[index].settings.mass ?? Math.abs(node.gain ?? 0)) + (pose.absorbedMass ?? 0) }
          : {}),
        ...(motions[index].mode === 'coulomb'
          ? { charge: (node.gain ?? 0) * motions[index].settings.forceStrength + (pose.absorbedCharge ?? 0) }
          : {}),
        core: pairContactRadius(node, pose.frame.size),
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
    pairCarry.set(
      group.id,
      advancePairBodies(
        bodies,
        1,
        seconds,
        gravityConstant / size ** 3,
        confine,
        state.pairCarry?.get(group.id),
      ),
    );
    bodies.forEach((body, index) => {
      const node = siblings[index],
        pose = state.poses[node.id];
      if (body.removed) {
        poses[node.id] = { ...pose, removed: true };
      } else if (body.mover) {
        const absorbed = node.gain === undefined ? 0 : body.strength - node.gain;
        const baseMass =
          motions[index].mode === 'coulomb'
            ? (motions[index].settings.mass ?? Math.abs(node.gain ?? 0))
            : Math.abs(body.strength);
        const absorbedMass = motions[index].mode === 'coulomb' ? body.mass! - baseMass : 0;
        const baseCharge =
          motions[index].mode === 'coulomb' ? (node.gain ?? 0) * motions[index].settings.forceStrength : 0;
        const absorbedCharge = motions[index].mode === 'coulomb' ? body.charge! - baseCharge : 0;
        const { absorbedStrength: _, absorbedMass: __, absorbedCharge: ___, ...rest } = pose;
        poses[node.id] = {
          ...rest,
          frame: { ...pose.frame, x: body.x, y: body.y },
          velocity: { x: body.vx, y: body.vy },
          ...(absorbed === 0 ? {} : { absorbedStrength: absorbed }),
          ...(absorbedMass === 0 ? {} : { absorbedMass }),
          ...(absorbedCharge === 0 ? {} : { absorbedCharge }),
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
    if (active && motions.some((motion) => isPairLaw(motion.mode))) {
      advancePairs(group, siblings, motions);
    }
    const localCursor =
      cursor === undefined
        ? undefined
        : compositionTransformPoint(inverseCompositionFrame(worldFrames!.get(group.id)!), cursor.x, cursor.y);
    // Nodes sharing a motion, its settings, epoch and domain step as one batch: one actor list and one force loop
    // per batch instead of per node.
    const batches: {
      mode: MotionMode;
      settings: MotionSettings;
      epoch: number;
      domain: CompositionFrame;
      indices: number[];
    }[] = [];
    for (const [nodeIndex, node] of siblings.entries()) {
      const motion = motions[nodeIndex];
      if (active && motion.mode !== 'still' && !isPairLaw(motion.mode) && !held.has(node.id)) {
        const domain = node.domain ?? identityCompositionFrame,
          epoch = state.poses[node.id].motionEpochTime ?? 0;
        const batch = batches.find(
          (candidate) =>
            candidate.mode === motion.mode &&
            candidate.settings === motion.settings &&
            candidate.epoch === epoch &&
            candidate.domain === domain,
        );
        if (batch) {
          batch.indices.push(nodeIndex);
        } else {
          batches.push({ mode: motion.mode, settings: motion.settings, epoch, domain, indices: [nodeIndex] });
        }
      }
    }
    for (const batch of batches) {
      const actors = siblings.map((sibling) => actor(sibling, batch.domain));
      const target =
        localCursor === undefined
          ? undefined
          : compositionTransformPoint(inverseCompositionFrame(batch.domain), localCursor.x, localCursor.y);
      if (target) {
        target.x = Math.max(0, Math.min(1, target.x));
        target.y = Math.max(0, Math.min(1, target.y));
      }
      const next = advanceSourceTargets(
        actors,
        batch.indices,
        seconds,
        batch.mode,
        target,
        // An object added or restarted mid-slice has an epoch after the slice start: its clock starts at zero.
        Math.max(0, time - batch.epoch),
        batch.settings,
      );
      for (const index of batch.indices) {
        const pose = state.poses[siblings[index].id],
          result = next[index];
        const point = compositionTransformPoint(batch.domain, result.x, result.y),
          velocity = compositionTransformVector(batch.domain, result.vx, result.vy);
        poses[siblings[index].id] = {
          frame: { ...pose.frame, ...point },
          velocity,
          ...(result.orbit ? { orbit: transformCompositionOrbit(result.orbit, batch.domain) } : {}),
          ...(result.wander ? { wander: transformCompositionWander(result.wander, batch.domain) } : {}),
          ...(pose.motionEpochTime === undefined ? {} : { motionEpochTime: pose.motionEpochTime }),
          ...(pose.absorbedStrength === undefined ? {} : { absorbedStrength: pose.absorbedStrength }),
        };
      }
    }
    for (const node of siblings) {
      if (isGroup(node)) {
        visit(node, members, active || node.id === activeRootId);
      }
    }
  };
  visit(root, { mode: 'still', settings: defaultMotionSettings }, activeRootId === root.id);
  return { poses, pairCarry };
}
