import { expect, test } from 'vite-plus/test';

import { createPaintStroke, extendPaintStroke, finishPaintStroke } from '../app/paint-stroke.ts';

test('a complete stroke emits incremental edits and one precise inverse and redo patch', () => {
  const values = Array.from({ length: 16 }, (_, index) => index / 7),
    started = createPaintStroke(4, values),
    first = extendPaintStroke(started, 0.12345678901234566, { x: 0, y: 0 }),
    second = extendPaintStroke(first.stroke, 0.12345678901234566, { x: 1 / 3, y: 0 });

  expect(first.patches).toEqual([{ address: { column: 0, row: 0 }, before: 0, after: 0.12345678901234566 }]);
  expect(second.patches).toEqual([
    { address: { column: 1, row: 0 }, before: 1 / 7, after: 0.12345678901234566 },
  ]);
  expect(finishPaintStroke(second.stroke)).toEqual({
    undo: [
      { address: { column: 0, row: 0 }, before: 0.12345678901234566, after: 0 },
      { address: { column: 1, row: 0 }, before: 0.12345678901234566, after: 1 / 7 },
    ],
    redo: [
      { address: { column: 0, row: 0 }, before: 0, after: 0.12345678901234566 },
      { address: { column: 1, row: 0 }, before: 1 / 7, after: 0.12345678901234566 },
    ],
  });
  expect(values[0]).toBe(0);
  expect(started.current.size).toBe(0);
});

test('no-op samples produce no live edits or completed patches', () => {
  const stroke = createPaintStroke(3, Array(9).fill(0)),
    update = extendPaintStroke(stroke, 0, { x: 0.5, y: 0.5 });
  expect(update.patches).toEqual([]);
  expect(finishPaintStroke(update.stroke)).toEqual({ undo: [], redo: [] });
});

test('revisits preserve first before and final after while live patches remain incremental', () => {
  const initial = createPaintStroke(2, [1, 4, 5, 6]),
    painted = extendPaintStroke(initial, 2, { x: 0, y: 0 }),
    repainted = extendPaintStroke(painted.stroke, 3, { x: 0, y: 0 }),
    restored = extendPaintStroke(repainted.stroke, 1, { x: 0, y: 0 });
  expect(painted.patches).toEqual([{ address: { column: 0, row: 0 }, before: 1, after: 2 }]);
  expect(repainted.patches).toEqual([{ address: { column: 0, row: 0 }, before: 2, after: 3 }]);
  expect(restored.patches).toEqual([{ address: { column: 0, row: 0 }, before: 3, after: 1 }]);
  expect(finishPaintStroke(restored.stroke)).toEqual({ undo: [], redo: [] });
});

test('dense interpolation paints every crossed sample without gaps', () => {
  const update = extendPaintStroke(createPaintStroke(8, Array(64).fill(0)), 9, {
    x: 0,
    y: 0,
  });
  const moved = extendPaintStroke(update.stroke, 9, { x: 1, y: 0 });
  expect([...update.patches, ...moved.patches].map(({ address }) => address)).toEqual(
    Array.from({ length: 8 }, (_, column) => ({ column, row: 0 })),
  );
});

test('samples outside the legacy nearest-node envelope are ignored', () => {
  const stroke = createPaintStroke(4, Array(16).fill(0)),
    ignored = extendPaintStroke(stroke, 1, { x: -0.2, y: 0 }),
    accepted = extendPaintStroke(ignored.stroke, 1, { x: -0.1, y: 0 });
  expect(ignored.patches).toEqual([]);
  expect(accepted.patches).toEqual([{ address: { column: 0, row: 0 }, before: 0, after: 1 }]);
});
