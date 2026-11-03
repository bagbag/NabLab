import type { PaintAddress, PaintValuePatch } from '../model/field-edits.ts';

export type PaintPoint = Readonly<{ x: number; y: number }>;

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
  point: PaintPoint,
  value: number,
): PaintValuePatch | null {
  const { samples } = stroke;
  const x = point.x * (samples - 1),
    y = point.y * (samples - 1),
    roundedColumn = Math.round(x),
    roundedRow = Math.round(y),
    column = roundedColumn === 0 ? 0 : roundedColumn,
    row = roundedRow === 0 ? 0 : roundedRow;
  if (column < 0 || row < 0 || column >= samples || row >= samples || Math.hypot(x - column, y - row) > 0.5) {
    return null;
  }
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
  const from = stroke.previousPoint ?? point,
    distance = Math.hypot(point.x - from.x, point.y - from.y),
    maxStep = 1 / (3 * (stroke.samples - 1)),
    steps = Math.max(1, Math.ceil(distance / maxStep)),
    current = new Map(stroke.current),
    changes = new Map(stroke.changes),
    nextStroke: PaintStroke = { ...stroke, current, changes, previousPoint: { ...point } },
    patches: PaintValuePatch[] = [];
  for (let step = 0; step <= steps; step++) {
    const t = step / steps,
      sample = { x: from.x + (point.x - from.x) * t, y: from.y + (point.y - from.y) * t },
      patch = paintPoint(nextStroke, current, changes, sample, brushValue);
    if (patch) {
      patches.push(patch);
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
