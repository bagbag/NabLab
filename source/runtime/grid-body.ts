import {
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  type CompositionFrame,
} from '../composition';
import {
  sceneGrids,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
} from '../model/field-document';
import { gridSolverRows } from '../model/grid-field';
import type { GridAdapter, GridMedium } from './grid-webgpu';
import { drawnSpatialState, spatialWorldFrames, type SpatialRuntimeState } from './spatial-state';

type Order = NonNullable<GridMedium['body']>['order'];

function findIn(
  group: FieldGroupDefinition,
  id: string,
  enabled = group.enabled,
): Readonly<{ object: FieldObjectDefinition; parent: string; enabled: boolean }> | undefined {
  for (const object of group.children) {
    const on = enabled && object.enabled;
    if (object.id === id) {
      return { object, parent: group.id, enabled: on };
    }
    const found = object.kind === 'group' ? findIn(object, id, on) : undefined;
    if (found) {
      return found;
    }
  }
  return undefined;
}

/** Whether a grid takes this object along once it is let go: the body in its water, or a magnet beside its metal. */
export const movedByGrid = ({ grid }: GridFieldObject, object: FieldObjectDefinition | undefined) =>
  object !== undefined &&
  (grid.solver === 'brake'
    ? object.appearance === 'bar-magnet'
    : gridSolverRows[grid.solver].roles.some(
        ({ key, kind }) => kind === 'body' && grid.inputs[key]?.object === object.id,
      ));

/**
 * The bodies that grids move themselves (the `body` role), before an advance of `seconds`: one that `orderOf` leaves
 * alone takes the pose its grid last reported, so the picture, the pointer and the panels find it where it floats; a
 * held or placed one keeps its pose, for the grid to follow. Returns the poses and what each grid is told.
 */
export function followGridBodies(
  document: FieldDocument,
  state: SpatialRuntimeState,
  grids: ReadonlyMap<string, GridAdapter>,
  seconds: number,
  orderOf: (id: string) => Order,
): Readonly<{ state: SpatialRuntimeState; bodies: ReadonlyMap<string, GridMedium['body']> }> {
  const bodies = new Map<string, GridMedium['body']>();
  let frames: ReadonlyMap<string, CompositionFrame> | undefined;
  for (const { node } of sceneGrids(document)) {
    const role = gridSolverRows[node.grid.solver].roles.find(({ kind }) => kind === 'body');
    const id = role && node.grid.inputs[role.key]?.object;
    const found = id === undefined ? undefined : findIn(document.root, id);
    if (id === undefined || !found?.enabled) {
      continue;
    }
    frames ??= spatialWorldFrames(document.root, drawnSpatialState(state));
    const { x, y, size } = frames.get(id)!,
      parent = frames.get(found.parent)!,
      pose = state.poses[id]!,
      order = orderOf(id),
      read = order ? undefined : grids.get(node.id)?.body(frames.get(node.id)!, seconds);
    if (read) {
      const local = inverseCompositionFrame(parent),
        frame = { ...pose.frame, ...compositionTransformPoint(local, read.x, read.y) },
        velocity = compositionTransformVector(local, read.velocity.x, read.velocity.y);
      state = { ...state, poses: { ...state.poses, [id]: { ...pose, frame, velocity } } };
    }
    bodies.set(node.id, {
      ...(read ?? {
        x,
        y,
        velocity: compositionTransformVector(parent, pose.velocity.x, pose.velocity.y),
      }),
      radius: size,
      ...(order && { order }),
    });
  }
  return { state, bodies };
}
