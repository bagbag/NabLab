import type { CompositionFrame } from '../composition';
import type { FieldGroupDefinition, GridFieldObject } from '../model/field-document';
import { gridCellTransform, gridLattice } from '../model/grid-field';
import type { FieldGpuGridPeakRegion } from './field-webgpu-queries';
import type { GridEmitter } from './grid-webgpu';

type Point = Readonly<{ x: number; y: number }>;
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const difference = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export type LensFocusRegion = Omit<FieldGpuGridPeakRegion, 'buffer' | 'wordOffset'> &
  Readonly<{ key: string; worldAt(column: number, row: number): Point }>;

/** Locate the native downstream search window for a two-circle Index lens and its incident emitter line. */
export function lensFocusRegion(
  grid: GridFieldObject,
  lens: FieldGroupDefinition,
  frames: ReadonlyMap<string, CompositionFrame>,
  emitters: readonly GridEmitter[],
): LensFocusRegion | undefined {
  if (
    lens.aggregate?.kind !== 'scalar' ||
    lens.aggregate.method !== 'intersection' ||
    lens.children.length !== 2 ||
    !lens.children.every(
      (face) => face.kind === 'field' && face.producer.kind === 'shape' && face.producer.shape === 'circle',
    )
  ) {
    return undefined;
  }
  const [first, second] = lens.children.map((face) => frames.get(face.id));
  const gridFrame = frames.get(grid.id);
  const origin = emitters[0]?.world;
  const tip =
    origin &&
    emitters.reduce((end, item) => {
      const length = (point: Point) => Math.hypot(point.x - origin.x, point.y - origin.y);
      return length(item.world) > length(end) ? item.world : end;
    }, origin);
  if (!first || !second || !gridFrame || !origin || !tip) {
    return undefined;
  }
  const line = difference(tip, origin);
  const length = Math.hypot(line.x, line.y);
  const radius = Math.min(first.size, second.size);
  const spacing = gridFrame.size / grid.grid.size;
  const separation = difference(first, second);
  if (
    length <= 2 * spacing ||
    radius <= 2 * spacing ||
    Math.hypot(separation.x, separation.y) >= first.size + second.size
  ) {
    return undefined;
  }
  const side = { x: line.x / length, y: line.y / length };
  const normal = { x: side.y, y: -side.x };
  if (emitters.some(({ world }) => Math.abs(dot(difference(world, origin), normal)) > spacing)) {
    return undefined;
  }
  const center = midpoint(first, second);
  const forwardSign = Math.sign(dot(difference(center, origin), normal));
  if (!forwardSign) {
    return undefined;
  }
  const forward = { x: normal.x * forwardSign, y: normal.y * forwardSign };
  // The overlap ends no later than either circle's far edge. Leave two native cells between it and the window.
  const start = Math.min(dot(first, forward) + first.size, dot(second, forward) + second.size) + 2 * spacing;
  const span = 1.35 * radius;
  const across = 0.9 * radius;
  const low = dot(center, side) - across / 2;
  const [a, b, c, d, e, f] = gridCellTransform(grid, gridFrame);
  const det = a * e - b * d;
  if (!Number.isFinite(det) || det === 0) {
    return undefined;
  }
  const worldAt = (column: number, row: number): Point => ({
    x: (e * (column - c) - b * (row - f)) / det,
    y: (a * (row - f) - d * (column - c)) / det,
  });
  const corner = (along: number, cross: number) => {
    const x = forward.x * along + side.x * cross;
    const y = forward.y * along + side.y * cross;
    return { x: a * x + b * y + c, y: d * x + e * y + f };
  };
  const corners = [
    corner(start, low),
    corner(start + span, low),
    corner(start, low + across),
    corner(start + span, low + across),
  ];
  const { nx, ny } = gridLattice(grid.grid, grid.frame);
  const left = Math.max(0, Math.floor(Math.min(...corners.map(({ x }) => x))));
  const top = Math.max(0, Math.floor(Math.min(...corners.map(({ y }) => y))));
  const right = Math.min(nx - 1, Math.ceil(Math.max(...corners.map(({ x }) => x))));
  const bottom = Math.min(ny - 1, Math.ceil(Math.max(...corners.map(({ y }) => y))));
  if (right < left || bottom < top) {
    return undefined;
  }
  const coeff = (axis: Point, offset: number, range: number): [number, number, number] => {
    const worldOrigin = worldAt(0, 0);
    return [
      dot(difference(worldAt(1, 0), worldOrigin), axis) / range,
      dot(difference(worldAt(0, 1), worldOrigin), axis) / range,
      (dot(worldOrigin, axis) - offset) / range,
    ];
  };
  const nodes = [nx, ny] as const;
  const box = [left, top, right - left + 1, bottom - top + 1] as const;
  const u = coeff(forward, start, span);
  const v = coeff(side, low, across);
  const separationCells = (radius * 0.15) / spacing;
  return {
    nodes,
    box,
    u,
    v,
    separationCells,
    worldAt,
    key: JSON.stringify([grid.id, lens.id, nodes, box, u, v, separationCells, a, b, c, d, e, f]),
  };
}
