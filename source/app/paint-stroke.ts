import type { PaintAddress, PaintValuePatch } from '../model/field-edits.ts';

export type PaintPoint = Readonly<{ x: number; y: number }>;

export const paintBrushRadius = 1.5;

type StrokeChange = Readonly<{ address: PaintAddress; before: number; after: number }>;

export type PaintStroke = Readonly<{
  samples: number;
  values: readonly number[];
  current: ReadonlyMap<number, number>;
  changes: ReadonlyMap<number, StrokeChange>;
  previousPoint: PaintPoint | null;
}>;

export type PaintStrokeUpdate = Readonly<{ stroke: PaintStroke; patches: readonly PaintValuePatch[] }>;
export type FinishedPaintStroke = Readonly<{
  undo: readonly PaintValuePatch[];
  redo: readonly PaintValuePatch[];
}>;

/** Start a stroke over one admitted painted grid; its resolution stays fixed for its lifetime. */
export function createPaintStroke(samples: number, values: readonly number[]): PaintStroke {
  if (!Number.isSafeInteger(samples) || samples < 2 || values.length !== samples ** 2) {
    throw Error('Paint stroke requires an admitted square sample grid');
  }
  return { samples, values, current: new Map(), changes: new Map(), previousPoint: null };
}

function paintPoint(
  stroke: PaintStroke,
  current: Map<number, number>,
  changes: Map<number, StrokeChange>,
  column: number,
  row: number,
  value: number,
): PaintValuePatch | null {
  const { samples } = stroke;
  const index = row * samples + column,
    before = current.get(index) ?? stroke.values[index];
  if (Object.is(before, value)) {
    return null;
  }
  const address = { column, row },
    existing = changes.get(index);
  current.set(index, value);
  changes.set(index, {
    address,
    before: existing?.before ?? before,
    after: value,
  });
  return { address, before, after: value };
}

/** Add a moved pointer position, returning ordered incremental edits for live application. */
export function extendPaintStroke(
  stroke: PaintStroke,
  brushValue: number,
  point: PaintPoint,
): PaintStrokeUpdate {
  if (!Number.isFinite(brushValue) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw Error('Paint stroke values and coordinates must be finite');
  }
  const last = stroke.previousPoint ?? point,
    scale = stroke.samples - 1,
    x = last.x * scale,
    y = last.y * scale,
    endX = point.x * scale,
    endY = point.y * scale,
    dx = endX - x,
    dy = endY - y,
    length = Math.hypot(dx, dy),
    radius = paintBrushRadius,
    firstRow = Math.max(0, Math.ceil(Math.min(y, endY) - radius)),
    lastRow = Math.min(scale, Math.floor(Math.max(y, endY) + radius)),
    current = new Map(stroke.current),
    changes = new Map(stroke.changes),
    nextStroke: PaintStroke = { ...stroke, current, changes, previousPoint: { ...point } };
  const patches: PaintValuePatch[] = [];
  for (let row = firstRow; row <= lastRow; row++) {
    // Only the portion of the centerline within one radius of this row can cover its samples.
    const a = dy === 0 ? 0 : (row - radius - y) / dy,
      b = dy === 0 ? 1 : (row + radius - y) / dy,
      left = x + dx * Math.max(0, Math.min(a, b)),
      right = x + dx * Math.min(1, Math.max(a, b)),
      firstColumn = Math.max(0, Math.ceil(Math.min(left, right) - radius)),
      lastColumn = Math.min(scale, Math.floor(Math.max(left, right) + radius));
    for (let column = firstColumn; column <= lastColumn; column++) {
      const along = length ? ((column - x) * dx + (row - y) * dy) / length : 0,
        t = length ? Math.max(0, Math.min(1, along / length)) : 0;
      if (Math.hypot(column - (x + t * dx), row - (y + t * dy)) <= radius) {
        const patch = paintPoint(nextStroke, current, changes, column, row, brushValue);
        if (patch) {
          patches.push(patch);
        }
      }
    }
  }
  return { stroke: nextStroke, patches };
}

/** Return the net whole-stroke inverse and redo patches in first-touch order. */
export function finishPaintStroke(stroke: PaintStroke): FinishedPaintStroke {
  const undo: PaintValuePatch[] = [],
    redo: PaintValuePatch[] = [];
  for (const change of stroke.changes.values()) {
    if (Object.is(change.before, change.after)) {
      continue;
    }
    undo.push({ address: change.address, before: change.after, after: change.before });
    redo.push({ address: change.address, before: change.before, after: change.after });
  }
  return { undo, redo };
}
