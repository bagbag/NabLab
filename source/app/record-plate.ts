import { isPairLaw } from '../field';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  GridFieldObject,
} from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import { gridCellAxes, gridLattice } from '../model/grid-field';
import { fieldSceneLimits, scalarObjectDefaults } from '../model/scalar-document';
import type { ViewPoint } from '../model/view-transform';
import type { WaveRectangle, WaveRectangleCapture } from '../runtime/field-session';
import { resolvedMotions, spatialWorldFrames } from '../runtime/spatial-state';
import { maxHistoryPaintValues } from './field-history';
import type { PresentedFieldScene } from './main-controller';

export type RecordPlateTarget = Readonly<{
  grid: string;
  output: 'density' | 'value';
  role: 'loss' | 'index';
}>;
type PlatePlacement = Readonly<{ receiver: string; isolated: boolean }>;
export type RecordPlateDraft = Readonly<{
  target: RecordPlateTarget;
  placement: PlatePlacement;
  capture: WaveRectangleCapture;
  object: FieldObjectDefinition;
  id: string;
  signal: AbortSignal;
}>;

function gridPath(
  root: FieldGroupDefinition,
  id: string,
  path: readonly FieldGroupDefinition[] = [],
): Readonly<{ grid: GridFieldObject; path: readonly FieldGroupDefinition[] }> | undefined {
  if (!root.enabled) {
    return;
  }
  const ancestors = [...path, root];
  for (const child of root.children) {
    if (child.kind === 'grid' && child.id === id && child.enabled && child.grid.solver === 'wave') {
      return { grid: child, path: ancestors };
    }
    if (child.kind === 'group') {
      const nested = gridPath(child, id, ancestors);
      if (nested) {
        return nested;
      }
    }
  }
}

export function recordPlatePlacement(
  document: FieldDocument,
  target: RecordPlateTarget,
): PlatePlacement | undefined {
  const found = gridPath(document.root, target.grid);
  if (!found || found.grid.grid.inputs[target.role]) {
    return;
  }
  const motions = resolvedMotions(document.root);
  let isolated: PlatePlacement | undefined;
  for (let depth = found.path.length - 1; depth >= 0; depth--) {
    const group = found.path[depth];
    if (group.aggregate !== null) {
      continue;
    }
    const modes = group.children.filter(({ enabled }) => enabled).map(({ id }) => motions.get(id)!.mode);
    if (modes.some((mode) => mode === 'attract' || mode === 'repel')) {
      continue;
    }
    if (depth + 1 <= fieldSceneLimits.depth && modes.every((mode) => !isPairLaw(mode))) {
      return { receiver: group.id, isolated: false };
    }
    // A zero-strength Still organization group stays out of Gravity/Coulomb coupling.
    if (depth + 2 <= fieldSceneLimits.depth) {
      isolated ??= { receiver: group.id, isolated: true };
    }
  }
  return isolated;
}

export function recordPlateGrid(scene: PresentedFieldScene, grid: string) {
  const node = gridPath(scene.document.root, grid)?.grid;
  if (!node) {
    return;
  }
  const pose = spatialWorldFrames(scene.document.root, {
    poses: scene.commit.poses,
    time: scene.commit.time,
    update: scene.commit.generation.update,
  }).get(grid)!;
  const { nx, ny } = gridLattice(node.grid, node.frame);
  return { axes: gridCellAxes(node, pose), nx, ny };
}

type PlateGrid = NonNullable<ReturnType<typeof recordPlateGrid>>;

export function recordPlateRectangle(
  { axes, nx, ny }: PlateGrid,
  start: ViewPoint,
  end: ViewPoint,
): WaveRectangle | undefined {
  const { origin, column, row } = axes;
  const along = (point: ViewPoint, direction: ViewPoint) =>
    ((point.x - origin.x) * direction.x + (point.y - origin.y) * direction.y) /
    (direction.x ** 2 + direction.y ** 2);
  const extent = (axis: ViewPoint, count: number) => {
    const a = along(start, axis),
      b = along(end, axis);
    const low = Math.min(a, b),
      high = Math.max(a, b);
    if (high < -0.5 || low > count - 0.5) {
      return;
    }
    const snap = (value: number) => Math.max(0, Math.min(count - 1, Math.round(value)));
    return [snap(low), snap(high)] as const;
  };
  const x = extent(column, nx),
    y = extent(row, ny);
  if (x && y) {
    return { column: x[0], row: y[0], width: x[1] - x[0] + 1, height: y[1] - y[0] + 1 };
  }
}

export function recordPlateCorners({ axes }: PlateGrid, rectangle: WaveRectangle): readonly ViewPoint[] {
  const { origin, column, row } = axes;
  const left = rectangle.column - 0.5,
    top = rectangle.row - 0.5;
  const right = left + rectangle.width,
    bottom = top + rectangle.height;
  return [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ].map(([x, y]) => ({
    x: origin.x + x * column.x + y * row.x,
    y: origin.y + x * column.y + y * row.y,
  }));
}

export function recordPlateFits(root: FieldObjectDefinition, side: number): boolean {
  const samples = (node: FieldObjectDefinition): number =>
    node.kind === 'group'
      ? node.children.reduce((sum, child) => sum + samples(child), 0)
      : node.kind === 'field' && node.producer.kind === 'painted'
        ? node.producer.values.length
        : 0;
  const square = side * side;
  return square <= maxHistoryPaintValues && samples(root) + square <= fieldSceneLimits.paintedValues;
}

export function prepareRecordPlate(
  target: RecordPlateTarget,
  placement: PlatePlacement,
  capture: WaveRectangleCapture,
  id: string,
  signal: AbortSignal,
): RecordPlateDraft | undefined {
  let low = Infinity,
    high = -Infinity;
  for (const value of capture.values) {
    if (!Number.isFinite(value)) {
      return;
    }
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (!(high > low)) {
    return;
  }
  const { width, height } = capture;
  const samples = Math.max(width, height);
  const values = Array<number>(samples ** 2).fill(0);
  capture.values.forEach((value, i) => {
    values[Math.floor(i / width) * samples + (i % width)] = (value - low) / (high - low);
  });
  const plate = {
    ...scalarObjectDefaults(id),
    kind: 'field',
    name: 'Recorded plate',
    motion: { mode: 'still' },
    frame: capture.frame,
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples, values },
  } as const;
  const object: FieldObjectDefinition = placement.isolated
    ? {
        ...scalarObjectDefaults(`group-${id}`),
        kind: 'group',
        name: 'Plate',
        motion: { mode: 'still' },
        memberMotion: { mode: 'still' },
        aggregate: null,
        children: [plate],
      }
    : plate;
  return { target, capture, placement, object, id, signal };
}

export function recordPlateOperations(
  document: FieldDocument,
  basis: WaveRectangleCapture['generation'] | undefined,
  draft: RecordPlateDraft,
): readonly FieldEditOperation[] | undefined {
  if (
    draft.signal.aborted ||
    basis?.session !== draft.capture.generation.session ||
    basis.document !== draft.capture.generation.document
  ) {
    return;
  }
  const { target, placement } = draft;
  const current = recordPlatePlacement(document, target);
  if (
    current?.receiver !== placement.receiver ||
    current.isolated !== placement.isolated ||
    !recordPlateFits(document.root, Math.max(draft.capture.width, draft.capture.height))
  ) {
    return;
  }
  const { grid } = gridPath(document.root, target.grid)!;
  return [
    { kind: 'insert-object', parent: placement.receiver, object: draft.object },
    {
      kind: 'replace-grid',
      target: grid.id,
      grid: {
        ...grid.grid,
        inputs: {
          ...grid.grid.inputs,
          [target.role]: { object: draft.id, mapping: target.role === 'loss' ? { scale: 1 } : {} },
        },
      },
    },
  ];
}
