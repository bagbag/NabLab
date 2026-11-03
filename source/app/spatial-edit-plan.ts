import {
  composeCompositionFrames,
  identityCompositionFrame,
  inverseCompositionFrame,
  resolveCompositionMotion,
  type ResolvedCompositionMotion,
  type CompositionFrame,
} from '../composition';
import { defaultMotionSettings } from '../field';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import type { SpatialObjectBase } from '../model/spatial-document';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { spatialWorldFrames, type SpatialRuntimeState } from '../runtime/spatial-state';

const groupSizeHandleCss = 64;
const minLeafSizeHandleCss = 36;
const maxLeafSizeHandleCss = 64;
const rotationHandleGapCss = 20;
export const spatialEditHandleHitRadiusCss = 14;

export type SpatialEditHandleKind = 'move' | 'size' | 'rotate';
export type SpatialEditHandle = Readonly<{
  kind: SpatialEditHandleKind;
  world: ViewPoint;
  css: ViewPoint;
  line?: Readonly<{ from: ViewPoint; to: ViewPoint; lengthCss: number }>;
}>;
export type SpatialEditTarget = Readonly<{
  id: string;
  kind: FieldObjectDefinition['kind'];
  enabled: boolean;
  authoredFrame: CompositionFrame;
  runtimeFrame: CompositionFrame;
  worldFrame: CompositionFrame;
  parentWorldFrame: CompositionFrame;
  inverseParentWorldFrame: CompositionFrame;
  domainFrame: CompositionFrame;
  worldDomainFrame: CompositionFrame;
  motion: ResolvedCompositionMotion;
  authored: SpatialObjectBase;
}>;
export type SpatialEditMember = Readonly<{
  id: string;
  world: ViewPoint;
  css: ViewPoint;
  radiusWorld: number;
  radiusCss: ViewPoint;
}>;
export type SpatialEditPlan = Readonly<{
  targets: readonly SpatialEditTarget[];
  highlightedIds: readonly string[];
  members: readonly SpatialEditMember[];
  centerWorld?: ViewPoint;
  centerCss?: ViewPoint;
  boundsWorld?: readonly ViewPoint[];
  boundsCss?: readonly ViewPoint[];
  handles: readonly SpatialEditHandle[];
}>;
export type SpatialEditHandleHit = Readonly<{
  kind: SpatialEditHandleKind;
  targets: readonly string[];
  handle: SpatialEditHandle;
}>;
export type SpatialEditPlanRequest = Readonly<{
  document: FieldDocument;
  spatial: SpatialRuntimeState;
  livingRootId: string;
  active: 'painted' | 'living';
  selection: readonly string[];
  view: ViewTransform;
}>;

type IndexedNode = Readonly<{
  node: FieldObjectDefinition;
  parentId?: string;
  parentWorldFrame: CompositionFrame;
  enabled: boolean;
  motion: ResolvedCompositionMotion;
  domainFrame: CompositionFrame;
}>;
type MemberWorld = Readonly<{ id: string; world: ViewPoint; radius: number }>;

/** Map a world direction to a fixed screen length; Strength can reuse its existing 54 CSS pixels. */
export function spatialHandleAtCssLength(
  view: ViewTransform,
  centerWorld: ViewPoint,
  centerCss: ViewPoint,
  angle: number,
  lengthCss: number,
): Readonly<{ world: ViewPoint; css: ViewPoint }> {
  const axis = {
      x: Math.cos(angle) * view.raster.cssWidth,
      y: Math.sin(angle) * view.raster.cssHeight,
    },
    magnitude = Math.hypot(axis.x, axis.y);
  if (!Number.isFinite(lengthCss) || lengthCss < 0 || !Number.isFinite(magnitude) || magnitude === 0) {
    throw Error('Spatial handle requires a finite nonnegative CSS length');
  }
  const css = {
    x: centerCss.x + (axis.x / magnitude) * lengthCss,
    y: centerCss.y + (axis.y / magnitude) * lengthCss,
  };
  const scale = view.span * view.camera.zoom;
  return {
    world: {
      x: centerWorld.x + (css.x - centerCss.x) / (view.raster.cssWidth * scale),
      y: centerWorld.y + (css.y - centerCss.y) / (view.raster.cssHeight * scale),
    },
    css,
  };
}

/** Hit visible transform grips in CSS pixels, matching the source-marker hit radius. */
export function hitSpatialEditHandle(
  plan: SpatialEditPlan | undefined,
  cssPoint: ViewPoint,
): SpatialEditHandleHit | undefined {
  if (!plan) {
    return undefined;
  }
  let hit: SpatialEditHandle | undefined,
    nearestDistanceSquared = spatialEditHandleHitRadiusCss ** 2;
  for (const handle of plan.handles) {
    const distanceSquared = (handle.css.x - cssPoint.x) ** 2 + (handle.css.y - cssPoint.y) ** 2;
    if (distanceSquared <= nearestDistanceSquared) {
      hit = handle;
      nearestDistanceSquared = distanceSquared;
    }
  }
  if (!hit) {
    return undefined;
  }
  return { kind: hit.kind, targets: plan.targets.map(({ id }) => id), handle: hit };
}

/** Pure handle geometry from one accepted document/pose/view snapshot. */
export function planSpatialEdit(request: SpatialEditPlanRequest): SpatialEditPlan | undefined {
  if (request.active !== 'living') {
    return undefined;
  }
  const worldFrames = spatialWorldFrames(request.document.root, request.spatial),
    indexed = new Map<string, IndexedNode>();
  let foundLiving = false;
  const visit = (
    node: FieldObjectDefinition,
    parentId: string | undefined,
    parentWorldFrame: CompositionFrame,
    inheritedEnabled: boolean,
    inheritedMotion: ResolvedCompositionMotion,
    inLiving: boolean,
  ): void => {
    const inBranch = inLiving || node.id === request.livingRootId,
      enabled = inheritedEnabled && node.enabled,
      motion = resolveCompositionMotion(node.motion, inheritedMotion),
      worldFrame = worldFrames.get(node.id)!;
    if (inBranch) {
      indexed.set(node.id, {
        node,
        parentId,
        parentWorldFrame,
        enabled,
        motion,
        domainFrame: node.domain ?? identityCompositionFrame,
      });
      if (node.id === request.livingRootId) {
        foundLiving = true;
      }
    }
    if (node.kind === 'group') {
      const memberMotion = resolveCompositionMotion(node.memberMotion, inheritedMotion);
      for (const child of node.children) {
        visit(child, node.id, worldFrame, enabled, memberMotion, inBranch);
      }
    }
  };
  visit(
    request.document.root,
    undefined,
    identityCompositionFrame,
    true,
    { mode: 'still', settings: defaultMotionSettings },
    false,
  );
  if (!foundLiving) {
    return undefined;
  }

  const selected = new Set(request.selection.filter((id) => id !== request.livingRootId)),
    emitted = new Set<string>(),
    roots = request.selection.filter((id) => {
      if (id === request.livingRootId || !indexed.has(id)) {
        return false;
      }
      if (emitted.has(id)) {
        return false;
      }
      emitted.add(id);
      for (let parent = indexed.get(id)?.parentId; parent; parent = indexed.get(parent)?.parentId) {
        if (selected.has(parent)) {
          return false;
        }
      }
      return true;
    });
  if (!roots.length) {
    return undefined;
  }

  const targets = roots.map((id): SpatialEditTarget => {
    const entry = indexed.get(id)!,
      pose = request.spatial.poses[id],
      worldFrame = worldFrames.get(id)!;
    if (!pose) {
      throw Error(`Missing spatial edit pose '${id}'`);
    }
    return {
      id,
      kind: entry.node.kind,
      enabled: entry.enabled,
      authoredFrame: entry.node.frame,
      runtimeFrame: pose.frame,
      worldFrame,
      parentWorldFrame: entry.parentWorldFrame,
      inverseParentWorldFrame: inverseCompositionFrame(entry.parentWorldFrame),
      domainFrame: entry.domainFrame,
      worldDomainFrame: composeCompositionFrames(entry.parentWorldFrame, entry.domainFrame),
      motion: entry.motion,
      authored: entry.node,
    };
  });
  const visibleRoots = roots.filter((id) => indexed.get(id)!.enabled),
    memberWorld: MemberWorld[] = [];
  const collectMembers = (node: FieldObjectDefinition): void => {
    const entry = indexed.get(node.id)!;
    if (!entry.enabled) {
      return;
    }
    if (node.kind === 'group') {
      node.children.forEach(collectMembers);
    } else {
      const frame = worldFrames.get(node.id)!;
      memberWorld.push({ id: node.id, world: { x: frame.x, y: frame.y }, radius: frame.size });
    }
  };
  for (const id of visibleRoots) {
    collectMembers(indexed.get(id)!.node);
  }
  if (!visibleRoots.length) {
    return { targets, highlightedIds: [], members: [], handles: [] };
  }
  if (!memberWorld.length) {
    for (const id of visibleRoots) {
      const frame = worldFrames.get(id)!;
      memberWorld.push({ id, world: { x: frame.x, y: frame.y }, radius: 0 });
    }
  }
  const members = memberWorld.map(({ id, world, radius }): SpatialEditMember => ({
      id,
      world,
      css: viewWorldToCss(request.view, world),
      radiusWorld: radius,
      radiusCss: {
        x: radius * request.view.raster.cssWidth * request.view.span * request.view.camera.zoom,
        y: radius * request.view.raster.cssHeight * request.view.span * request.view.camera.zoom,
      },
    })),
    primary = targets.length === 1 ? targets[0] : undefined,
    axisAngle = primary?.worldFrame.rotation ?? 0,
    origin = primary ? { x: primary.worldFrame.x, y: primary.worldFrame.y } : { x: 0, y: 0 },
    cosine = Math.cos(axisAngle),
    sine = Math.sin(axisAngle),
    extents = memberWorld.map(({ world, radius }) => ({
      x: cosine * (world.x - origin.x) + sine * (world.y - origin.y),
      y: -sine * (world.x - origin.x) + cosine * (world.y - origin.y),
      radius,
    })),
    left = Math.min(...extents.map(({ x, radius }) => x - radius)),
    right = Math.max(...extents.map(({ x, radius }) => x + radius)),
    top = Math.min(...extents.map(({ y, radius }) => y - radius)),
    bottom = Math.max(...extents.map(({ y, radius }) => y + radius)),
    localCenter = { x: (left + right) / 2, y: (top + bottom) / 2 },
    centerWorld = {
      x: origin.x + cosine * localCenter.x - sine * localCenter.y,
      y: origin.y + sine * localCenter.x + cosine * localCenter.y,
    },
    centerCss = viewWorldToCss(request.view, centerWorld),
    cornersWorld = [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ].map(({ x, y }) => ({
      x: origin.x + cosine * x - sine * y,
      y: origin.y + sine * x + cosine * y,
    })),
    boundsVisible = primary?.kind === 'group' || targets.length > 1,
    memberCssScale = Math.hypot(
      Math.cos(axisAngle) * request.view.raster.cssWidth * request.view.span * request.view.camera.zoom,
      Math.sin(axisAngle) * request.view.raster.cssHeight * request.view.span * request.view.camera.zoom,
    ),
    sizeLength =
      primary?.kind === 'group'
        ? groupSizeHandleCss
        : Math.max(
            minLeafSizeHandleCss,
            Math.min(maxLeafSizeHandleCss, (primary?.worldFrame.size ?? 0) * memberCssScale),
          );
  const handles: SpatialEditHandle[] = [];
  if (visibleRoots.length) {
    handles.push({ kind: 'move', world: centerWorld, css: centerCss });
    if (targets.length === 1) {
      for (const [kind, angle, lengthCss] of [
        ['size', axisAngle, sizeLength],
        ['rotate', axisAngle - Math.PI / 2, sizeLength + rotationHandleGapCss],
      ] as const) {
        const position = spatialHandleAtCssLength(request.view, centerWorld, centerCss, angle, lengthCss);
        handles.push({
          kind,
          ...position,
          line: { from: centerCss, to: position.css, lengthCss },
        });
      }
    }
  }

  return {
    targets,
    highlightedIds: members.map(({ id }) => id),
    members,
    ...(visibleRoots.length ? { centerWorld, centerCss } : {}),
    ...(boundsVisible
      ? {
          boundsWorld: cornersWorld,
          boundsCss: cornersWorld.map((point) => viewWorldToCss(request.view, point)),
        }
      : {}),
    handles,
  };
}
