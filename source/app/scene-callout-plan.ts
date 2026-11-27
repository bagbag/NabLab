import type { CompositionFrame } from '../composition';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import type { PoissonPlateRole } from '../model/scene-presentation';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { spatialWorldFrames, type SpatialRuntimeState } from '../runtime/spatial-state';

export function scenePresentationObjects(
  document: FieldDocument,
  living: string,
  state: Pick<SpatialRuntimeState, 'poses'>,
) {
  const enabled = new Map<string, FieldObjectDefinition>();
  let hasPoisson = false;
  const visit = (node: FieldObjectDefinition, active: boolean) => {
    active = active && node.enabled && !state.poses[node.id]?.removed;
    if (active) {
      enabled.set(node.id, node);
    }
    if (node.kind === 'grid' && node.grid.solver === 'poisson') {
      hasPoisson = true;
    }
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, active));
    }
  };
  const branch = document.root.children.find(({ id }) => id === living);
  if (branch) {
    visit(branch, document.root.enabled && !state.poses[document.root.id]?.removed);
  }
  return { enabled, hasPoisson };
}

type PresentationObjects = ReturnType<typeof scenePresentationObjects>;
const plateRoles: readonly PoissonPlateRole[] = ['conductor', 'ground'];

function poissonPlate(
  grid: FieldObjectDefinition | undefined,
  role: PoissonPlateRole,
  objects: PresentationObjects,
) {
  if (grid?.kind !== 'grid' || grid.grid.solver !== 'poisson') {
    return undefined;
  }
  const input = grid.grid.inputs[role];
  const object = input && objects.enabled.get(input.object);
  if (!input || !object) {
    return undefined;
  }
  const potential = role === 'ground' ? 0 : input.mapping.held;
  return Number.isFinite(potential) ? { object, potential } : undefined;
}

export function boundPlateMaterials(objects: PresentationObjects): ReadonlySet<string> | undefined {
  if (!objects.hasPoisson) {
    return undefined;
  }
  const targets = new Set<string>();
  for (const grid of objects.enabled.values()) {
    if (grid.kind === 'grid' && grid.grid.solver === 'poisson') {
      for (const role of plateRoles) {
        const plate = poissonPlate(grid, role, objects);
        if (plate?.object.appearance === 'metal-plate') {
          targets.add(plate.object.id);
        }
      }
    }
  }
  return targets;
}

export type SceneCalloutSprite = Readonly<{
  id: string;
  text: string;
  point: ViewPoint;
  opacity: number;
  ground?: true;
}>;

export function projectedPlateBox(node: FieldObjectDefinition, frame: CompositionFrame, view: ViewTransform) {
  if (node.kind !== 'field' || node.producer.kind !== 'shape' || node.producer.shape !== 'box') {
    return undefined;
  }
  const halfHeight = frame.size * view.pixelsPerWorld;
  const halfWidth = halfHeight * node.producer.aspect;
  return Number.isFinite(halfWidth) && Number.isFinite(halfHeight) && halfWidth > 0 && halfHeight > 0
    ? { halfWidth, halfHeight, rotation: frame.rotation }
    : undefined;
}

function onPlate(
  node: FieldObjectDefinition,
  objects: PresentationObjects,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): ViewPoint | undefined {
  if (!objects.enabled.has(node.id)) {
    return undefined;
  }
  if (node.kind === 'group') {
    for (const child of node.children) {
      const point = onPlate(child, objects, frames, view);
      if (point) {
        return point;
      }
    }
    return undefined;
  }
  const frame = frames.get(node.id);
  const box = frame && projectedPlateBox(node, frame, view);
  if (!frame || !box) {
    return undefined;
  }
  // The bound group can be at the scene origin even though the editable plate is a displaced child.
  // Put the label on the long edge of the actual supported box rather than the group origin.
  const { halfWidth, halfHeight, rotation } = box;
  const x = halfWidth >= halfHeight ? halfWidth : 0;
  const y = x ? 0 : -halfHeight;
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  const center = viewWorldToCss(view, frame);
  return { x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos };
}

export function planSceneCallouts(
  document: FieldDocument,
  state: SpatialRuntimeState,
  view: ViewTransform,
  objects: PresentationObjects,
): SceneCalloutSprite[] {
  let frames: ReturnType<typeof spatialWorldFrames> | undefined;
  return (document.callouts ?? []).flatMap(({ id, text, anchor }) => {
    let point: ViewPoint | undefined;
    let ground: true | undefined;
    if (anchor.kind === 'world') {
      point = viewWorldToCss(view, anchor.point);
    } else if (anchor.kind === 'object') {
      if (objects.enabled.has(anchor.object)) {
        frames ??= spatialWorldFrames(document.root, state);
        const frame = frames.get(anchor.object);
        point = frame && viewWorldToCss(view, frame);
      }
    } else {
      const plate = poissonPlate(objects.enabled.get(anchor.grid), anchor.role, objects);
      if (plate) {
        frames ??= spatialWorldFrames(document.root, state);
        point = onPlate(plate.object, objects, frames, view);
        text = `${plate.potential > 0 ? '+' : ''}${plate.potential}${anchor.unit ? ` ${anchor.unit}` : ''}${text ? ` · ${text}` : ''}`;
        ground = anchor.role === 'ground' ? true : undefined;
      }
    }
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return [];
    }
    const { cssWidth, cssHeight, insetRight = 0 } = view.raster;
    const edge = Math.min(point.x, point.y, cssWidth - insetRight - point.x, cssHeight - point.y);
    return edge <= 0 ? [] : [{ id, text, point, opacity: Math.min(1, edge / 24), ...(ground && { ground }) }];
  });
}
