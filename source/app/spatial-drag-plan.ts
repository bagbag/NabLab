import {
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  snapCompositionMotionRoundoff,
  transformCompositionOrbit,
  transformCompositionWander,
  type CompositionFrame,
} from '../composition';
import { orbitalPosition, validateWanderRegion, type MotionActor } from '../field';
import type { FieldEditOperation } from '../model/field-edits';
import { microphoneOf } from '../model/microphone-object';
import { quakeRest } from '../model/quake-ground';
import type { ViewPoint } from '../model/view-transform';
import type { SpatialEditPlanRequest, SpatialEditTarget } from './spatial-edit-plan';
import { planSpatialEdit } from './spatial-edit-plan';

const fieldEdgeLow = 0.02;
const fieldEdgeHigh = 0.98;
const minSize = 0.02;
const maxLeafSize = 0.5;
const maxGroupSize = 3;
const roundoffInset = 16 * Number.EPSILON;

export type SpatialDragIntent =
  | Readonly<{ kind: 'move'; worldDelta: ViewPoint }>
  | Readonly<{ kind: 'size'; ratio: number }>
  | Readonly<{ kind: 'rotate'; angleDelta: number }>
  /** The starting velocity in world units per scene second, absolute rather than a step. */
  | Readonly<{ kind: 'velocity'; velocity: ViewPoint }>;
export type SpatialDragPlan = Readonly<{
  operations: readonly FieldEditOperation[];
  acceptedPointerProgress: SpatialDragIntent;
  appliedWorldDelta: ViewPoint;
  limited: boolean;
  centerShiftWorld?: ViewPoint;
}>;

type Point = Readonly<{ x: number; y: number }>;

function boundsPoints(
  center: Point,
  orbit?: NonNullable<SpatialEditTarget['authored']['orbit']>,
  wander?: NonNullable<SpatialEditTarget['authored']['wander']>,
): Point[] {
  const points: Point[] = [{ x: center.x, y: center.y }];
  if (orbit) {
    const cosine = Math.cos(orbit.angle),
      sine = Math.sin(orbit.angle),
      extentX = Math.hypot(orbit.rx * cosine, orbit.ry * sine),
      extentY = Math.hypot(orbit.rx * sine, orbit.ry * cosine);
    points.push(
      { x: orbit.cx - extentX, y: orbit.cy - extentY },
      { x: orbit.cx + extentX, y: orbit.cy + extentY },
    );
  }
  if (wander) {
    points.push(
      { x: wander.cx - wander.outer, y: wander.cy - wander.outer },
      { x: wander.cx + wander.outer, y: wander.cy + wander.outer },
    );
  }
  return points;
}

function fractionWithin(points: readonly Point[], delta: Point, minimum: number, maximum: number): number {
  let fraction = 1;
  for (const point of points) {
    for (const axis of ['x', 'y'] as const) {
      if (delta[axis] > 0) {
        fraction = Math.min(fraction, (maximum - point[axis]) / delta[axis]);
      } else if (delta[axis] < 0) {
        fraction = Math.min(fraction, (minimum - point[axis]) / delta[axis]);
      }
    }
  }
  fraction = Math.max(0, Math.min(1, fraction));
  return fraction < 1 ? fraction * (1 - roundoffInset) : fraction;
}

function movePathCenter<T extends { cx: number; cy: number } | undefined>(path: T, delta: Point): T {
  return path ? ({ ...path, cx: path.cx + delta.x, cy: path.cy + delta.y } as T) : path;
}

function domainPoints(
  target: SpatialEditTarget,
  frame: CompositionFrame,
  orbit: SpatialEditTarget['authored']['orbit'],
  wander: SpatialEditTarget['authored']['wander'],
): Point[] {
  const actor = normalizedMotionActor(target, frame, orbit, wander);
  snapCompositionMotionRoundoff(actor);
  return boundsPoints(
    { x: actor.x, y: actor.y },
    target.motion.mode === 'orbit' ? actor.orbit : undefined,
    target.motion.mode === 'wander' ? actor.wander : undefined,
  );
}

function normalizedMotionActor(
  target: SpatialEditTarget,
  frame: CompositionFrame,
  orbit: SpatialEditTarget['authored']['orbit'],
  wander: SpatialEditTarget['authored']['wander'],
): MotionActor {
  const inverseDomain = inverseCompositionFrame(target.domainFrame),
    center = compositionTransformPoint(inverseDomain, frame.x, frame.y);
  return {
    id: target.id,
    name: target.authored.name,
    x: center.x,
    y: center.y,
    vx: 0,
    vy: 0,
    radius: frame.size / target.domainFrame.size,
    ...(target.motion.mode === 'orbit' && orbit
      ? { orbit: transformCompositionOrbit(orbit, inverseDomain) }
      : {}),
    ...(target.motion.mode === 'wander' && wander
      ? { wander: transformCompositionWander(wander, inverseDomain) }
      : {}),
  };
}

function validateMotionGeometry(
  target: SpatialEditTarget,
  frame: CompositionFrame,
  orbit: SpatialEditTarget['authored']['orbit'],
  wander: SpatialEditTarget['authored']['wander'],
): void {
  if (target.motion.mode === 'still') {
    return;
  }
  const actor = normalizedMotionActor(target, frame, orbit, wander);
  snapCompositionMotionRoundoff(actor);
  if (actor.x < 0 || actor.x > 1 || actor.y < 0 || actor.y > 1) {
    throw Error(`Spatial drag moves '${target.id}' outside its motion domain`);
  }
  if (target.motion.mode === 'orbit' && actor.orbit) {
    orbitalPosition(actor.orbit);
  }
  if (target.motion.mode === 'wander' && actor.wander) {
    validateWanderRegion(actor.wander);
  }
}

function motionFraction(
  target: SpatialEditTarget,
  worldDelta: Point,
  spatial: SpatialEditPlanRequest['spatial'],
) {
  if (target.motion.mode === 'still') {
    return 1;
  }
  const pose = spatial.poses[target.id];
  if (!pose) {
    throw Error(`Missing spatial drag pose '${target.id}'`);
  }
  const parentDelta = compositionTransformVector(target.inverseParentWorldFrame, worldDelta.x, worldDelta.y),
    domainDelta = compositionTransformVector(
      inverseCompositionFrame(target.domainFrame),
      parentDelta.x,
      parentDelta.y,
    ),
    current = domainPoints(target, pose.frame, pose.orbit, pose.wander),
    authored = domainPoints(target, target.authored.frame, target.authored.orbit, target.authored.wander);
  return Math.min(fractionWithin(current, domainDelta, 0, 1), fractionWithin(authored, domainDelta, 0, 1));
}

function worldPathPoints(
  target: SpatialEditTarget,
  pose: SpatialEditPlanRequest['spatial']['poses'][string],
) {
  return boundsPoints(
    { x: target.worldFrame.x, y: target.worldFrame.y },
    pose.orbit ? transformCompositionOrbit(pose.orbit, target.parentWorldFrame) : undefined,
    pose.wander ? transformCompositionWander(pose.wander, target.parentWorldFrame) : undefined,
  );
}

function translationPatch(
  target: SpatialEditTarget,
  localDelta: Point,
  frame: Partial<CompositionFrame>,
): FieldEditOperation[] {
  const authored = target.authored,
    patch: {
      frame?: Partial<CompositionFrame>;
      orbitCenter?: { cx: number; cy: number };
      wanderCenter?: { cx: number; cy: number };
    } = {};
  if (Object.keys(frame).length) {
    patch.frame = frame;
  }
  if (localDelta.x !== 0 || localDelta.y !== 0) {
    if (authored.orbit) {
      patch.orbitCenter = { cx: authored.orbit.cx + localDelta.x, cy: authored.orbit.cy + localDelta.y };
    }
    if (authored.wander) {
      patch.wanderCenter = {
        cx: authored.wander.cx + localDelta.x,
        cy: authored.wander.cy + localDelta.y,
      };
    }
  }
  if (!patch.frame && !patch.orbitCenter && !patch.wanderCenter) {
    return [];
  }
  return [{ kind: 'patch-spatial-transform', target: target.id, patch }];
}

function normalizedAngle(value: number): number {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function assertIntent(intent: SpatialDragIntent): void {
  if (intent.kind === 'move') {
    if (![intent.worldDelta.x, intent.worldDelta.y].every(Number.isFinite)) {
      throw Error('Spatial move requires a finite world delta');
    }
  } else if (intent.kind === 'size') {
    if (!Number.isFinite(intent.ratio) || intent.ratio <= 0) {
      throw Error('Spatial size requires a finite positive ratio');
    }
  } else if (intent.kind === 'velocity') {
    if (![intent.velocity.x, intent.velocity.y].every(Number.isFinite)) {
      throw Error('Spatial velocity requires a finite velocity');
    }
  } else if (!Number.isFinite(intent.angleDelta)) {
    throw Error('Spatial rotation requires a finite angle delta');
  }
}

/** Materialize one incremental pointer intent against the latest accepted authored and runtime state. */
export function materializeSpatialDrag(
  request: SpatialEditPlanRequest,
  intent: SpatialDragIntent,
): SpatialDragPlan {
  assertIntent(intent);
  const plan = planSpatialEdit(request);
  if (!plan || !plan.handles.length) {
    throw Error('Spatial drag requires a visible object edit handle');
  }
  const appliedWorldDelta = { x: 0, y: 0 };
  if (intent.kind === 'move') {
    let fraction = 1;
    for (const target of plan.targets) {
      const pose = request.spatial.poses[target.id];
      if (!pose) {
        throw Error(`Missing spatial drag pose '${target.id}'`);
      }
      fraction = Math.min(
        fraction,
        // The microphone goes as far as its air does (model/microphone-object.ts).
        microphoneOf(request.document.root)?.id === target.id
          ? 1
          : fractionWithin(worldPathPoints(target, pose), intent.worldDelta, fieldEdgeLow, fieldEdgeHigh),
        motionFraction(target, intent.worldDelta, request.spatial),
      );
    }
    appliedWorldDelta.x = intent.worldDelta.x * fraction;
    appliedWorldDelta.y = intent.worldDelta.y * fraction;
    if (plan.targets.length === 1) {
      const { id, worldFrame } = plan.targets[0];
      const node = request.document.root.children.find((child) => child.id === id);
      const rest =
        node &&
        quakeRest(request.document.root, node, {
          x: worldFrame.x + appliedWorldDelta.x,
          y: worldFrame.y + appliedWorldDelta.y,
        });
      if (rest) {
        appliedWorldDelta.x = rest.x - worldFrame.x;
        appliedWorldDelta.y = rest.y - worldFrame.y;
      }
    }
    const operations = plan.targets.flatMap((target) => {
      const localDelta = compositionTransformVector(
        target.inverseParentWorldFrame,
        appliedWorldDelta.x,
        appliedWorldDelta.y,
      );
      if (localDelta.x === 0 && localDelta.y === 0) {
        return [];
      }
      const pose = request.spatial.poses[target.id]!,
        authoredFrame = {
          ...target.authored.frame,
          x: target.authored.frame.x + localDelta.x,
          y: target.authored.frame.y + localDelta.y,
        },
        runtimeFrame = {
          ...pose.frame,
          x: pose.frame.x + localDelta.x,
          y: pose.frame.y + localDelta.y,
        },
        authoredOrbit = movePathCenter(target.authored.orbit, localDelta),
        authoredWander = movePathCenter(target.authored.wander, localDelta),
        runtimeOrbit = movePathCenter(pose.orbit, localDelta),
        runtimeWander = movePathCenter(pose.wander, localDelta);
      validateMotionGeometry(target, authoredFrame, authoredOrbit, authoredWander);
      validateMotionGeometry(target, runtimeFrame, runtimeOrbit, runtimeWander);
      return translationPatch(target, localDelta, { x: authoredFrame.x, y: authoredFrame.y });
    });
    return {
      operations,
      acceptedPointerProgress: { kind: 'move', worldDelta: { ...appliedWorldDelta } },
      appliedWorldDelta,
      limited: fraction < 1,
    };
  }

  if (plan.targets.length !== 1) {
    throw Error('Spatial Size, Rotate and Velocity require one selected root');
  }
  const target = plan.targets[0];
  if (intent.kind === 'velocity') {
    const local = compositionTransformVector(
        target.inverseParentWorldFrame,
        intent.velocity.x,
        intent.velocity.y,
      ),
      authored = target.authored.initialVelocity;
    return {
      operations:
        Object.is(local.x, authored.x) && Object.is(local.y, authored.y)
          ? []
          : [{ kind: 'patch-spatial-transform', target: target.id, patch: { initialVelocity: local } }],
      acceptedPointerProgress: { kind: 'velocity', velocity: { ...intent.velocity } },
      appliedWorldDelta: { x: 0, y: 0 },
      limited: false,
    };
  }
  if (intent.kind === 'size') {
    const maximum = target.kind === 'group' ? maxGroupSize : maxLeafSize,
      requested = target.authored.frame.size * intent.ratio,
      nextSize = Math.max(minSize, Math.min(maximum, requested)),
      effectiveRatio = nextSize / target.authored.frame.size;
    let centerShiftWorld: Point | undefined,
      frameTranslation: Point = { x: 0, y: 0 },
      compensationLimited = false;
    if (target.kind === 'group') {
      const compensation = compensatedGroupTranslation(
        target,
        plan.centerWorld!,
        effectiveRatio,
        0,
        request.spatial,
      );
      frameTranslation = compensation.worldDelta;
      compensationLimited = compensation.limited;
      const oldOrigin = { x: target.worldFrame.x, y: target.worldFrame.y },
        newOrigin = { x: oldOrigin.x + frameTranslation.x, y: oldOrigin.y + frameTranslation.y };
      centerShiftWorld = transformedPivotShift(plan.centerWorld!, oldOrigin, newOrigin, effectiveRatio, 0);
    }
    return spatialTransformResult(
      target,
      request.spatial,
      intent,
      nextSize === target.authored.frame.size ? {} : { size: nextSize },
      frameTranslation,
      effectiveRatio,
      0,
      centerShiftWorld,
      requested !== nextSize || compensationLimited,
    );
  }

  const equivalentIntentAngle = intent.angleDelta % (2 * Math.PI),
    nextRotation =
      equivalentIntentAngle === 0
        ? target.authored.frame.rotation
        : normalizedAngle(target.authored.frame.rotation + intent.angleDelta),
    effectiveRotationDelta = Object.is(nextRotation, target.authored.frame.rotation)
      ? 0
      : normalizedAngle(nextRotation - target.authored.frame.rotation);
  let centerShiftWorld: Point | undefined,
    frameTranslation: Point = { x: 0, y: 0 },
    compensationLimited = false;
  if (target.kind === 'group') {
    const compensation = compensatedGroupTranslation(
      target,
      plan.centerWorld!,
      1,
      effectiveRotationDelta,
      request.spatial,
    );
    frameTranslation = compensation.worldDelta;
    compensationLimited = compensation.limited;
    const oldOrigin = { x: target.worldFrame.x, y: target.worldFrame.y },
      newOrigin = { x: oldOrigin.x + frameTranslation.x, y: oldOrigin.y + frameTranslation.y };
    centerShiftWorld = transformedPivotShift(
      plan.centerWorld!,
      oldOrigin,
      newOrigin,
      1,
      effectiveRotationDelta,
    );
  }
  return spatialTransformResult(
    target,
    request.spatial,
    intent,
    nextRotation === target.authored.frame.rotation ? {} : { rotation: nextRotation },
    frameTranslation,
    1,
    effectiveRotationDelta,
    centerShiftWorld,
    compensationLimited,
  );
}

function compensatedGroupTranslation(
  target: SpatialEditTarget,
  pivot: Point,
  scale: number,
  angle: number,
  spatial: SpatialEditPlanRequest['spatial'],
): Readonly<{ worldDelta: Point; limited: boolean }> {
  const oldOrigin = { x: target.worldFrame.x, y: target.worldFrame.y },
    cosine = Math.cos(angle),
    sine = Math.sin(angle),
    offset = { x: oldOrigin.x - pivot.x, y: oldOrigin.y - pivot.y },
    wantedOrigin = {
      x: pivot.x + scale * (cosine * offset.x - sine * offset.y),
      y: pivot.y + scale * (sine * offset.x + cosine * offset.y),
    },
    requested = { x: wantedOrigin.x - oldOrigin.x, y: wantedOrigin.y - oldOrigin.y },
    fraction = motionFraction(target, requested, spatial);
  return {
    worldDelta: { x: requested.x * fraction, y: requested.y * fraction },
    limited: fraction < 1,
  };
}

function transformedPivotShift(
  pivot: Point,
  oldOrigin: Point,
  newOrigin: Point,
  scale: number,
  angle: number,
): Point {
  const cosine = Math.cos(angle),
    sine = Math.sin(angle),
    offset = { x: pivot.x - oldOrigin.x, y: pivot.y - oldOrigin.y },
    next = {
      x: newOrigin.x + scale * (cosine * offset.x - sine * offset.y),
      y: newOrigin.y + scale * (sine * offset.x + cosine * offset.y),
    };
  return { x: next.x - pivot.x, y: next.y - pivot.y };
}

function spatialTransformResult(
  target: SpatialEditTarget,
  spatial: SpatialEditPlanRequest['spatial'],
  intent: SpatialDragIntent,
  primaryFramePatch: Partial<CompositionFrame>,
  worldTranslation: Point,
  sizeRatio: number,
  rotationDelta: number,
  centerShiftWorld: Point | undefined,
  limited: boolean,
): SpatialDragPlan {
  const localDelta = compositionTransformVector(
      target.inverseParentWorldFrame,
      worldTranslation.x,
      worldTranslation.y,
    ),
    authoredFrame: CompositionFrame = {
      ...target.authored.frame,
      ...primaryFramePatch,
      ...(localDelta.x !== 0 ? { x: target.authored.frame.x + localDelta.x } : {}),
      ...(localDelta.y !== 0 ? { y: target.authored.frame.y + localDelta.y } : {}),
    },
    pose = spatial.poses[target.id];
  if (!pose) {
    throw Error(`Missing spatial drag pose '${target.id}'`);
  }
  const runtimeFrame: CompositionFrame = {
      ...pose.frame,
      ...(primaryFramePatch.size !== undefined ? { size: pose.frame.size * sizeRatio } : {}),
      ...(primaryFramePatch.rotation !== undefined ? { rotation: pose.frame.rotation + rotationDelta } : {}),
      ...(localDelta.x !== 0 ? { x: pose.frame.x + localDelta.x } : {}),
      ...(localDelta.y !== 0 ? { y: pose.frame.y + localDelta.y } : {}),
    },
    authoredOrbit = movePathCenter(target.authored.orbit, localDelta),
    authoredWander = movePathCenter(target.authored.wander, localDelta),
    runtimeOrbit = movePathCenter(pose.orbit, localDelta),
    runtimeWander = movePathCenter(pose.wander, localDelta);
  validateMotionGeometry(target, authoredFrame, authoredOrbit, authoredWander);
  validateMotionGeometry(target, runtimeFrame, runtimeOrbit, runtimeWander);
  const framePatch = {
      ...primaryFramePatch,
      ...(localDelta.x !== 0 ? { x: authoredFrame.x } : {}),
      ...(localDelta.y !== 0 ? { y: authoredFrame.y } : {}),
    },
    operations = translationPatch(target, localDelta, framePatch);
  if (intent.kind === 'move' || intent.kind === 'velocity') {
    throw Error('Spatial transform result requires Size or Rotate intent');
  }
  return {
    operations,
    acceptedPointerProgress:
      intent.kind === 'size'
        ? { kind: 'size', ratio: sizeRatio }
        : { kind: 'rotate', angleDelta: intent.angleDelta },
    appliedWorldDelta: worldTranslation,
    limited,
    ...(centerShiftWorld ? { centerShiftWorld } : {}),
  };
}
