import { expect, test } from 'vite-plus/test';

import { createPaintStroke, extendPaintStroke, finishPaintStroke } from '../app/paint-stroke.ts';

const addresses = (patches: readonly { address: { column: number; row: number } }[]) =>
  patches.map(({ address }) => `${address.column},${address.row}`);

test('a complete stroke emits incremental edits and one precise inverse and redo patch', () => {
  const values = Array.from({ length: 16 }, (_, index) => index / 7),
    started = createPaintStroke(4, values),
    first = extendPaintStroke(started, 0.12345678901234566, { x: 0, y: 0 }),
    second = extendPaintStroke(first.stroke, 0.12345678901234566, { x: 1 / 3, y: 0 });

  expect(addresses(first.patches)).toEqual(['0,0', '1,0', '0,1', '1,1']);
  expect(addresses(second.patches)).toEqual(['2,0', '2,1']);
  const finished = finishPaintStroke(second.stroke);
  expect(addresses(finished.undo)).toEqual(['0,0', '1,0', '0,1', '1,1', '2,0', '2,1']);
  expect(finished.undo.map(({ after }) => after)).toEqual([0, 1 / 7, 4 / 7, 5 / 7, 2 / 7, 6 / 7]);
  expect(addresses(finished.redo)).toEqual(addresses(finished.undo));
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
  expect(painted.patches.map(({ address }) => `${address.column},${address.row}`)).toEqual([
    '0,0',
    '1,0',
    '0,1',
    '1,1',
  ]);
  expect(repainted.patches.every(({ before, after }) => before === 2 && after === 3)).toBe(true);
  expect(restored.patches.every(({ before, after }) => before === 3 && after === 1)).toBe(true);
  const finished = finishPaintStroke(restored.stroke);
  expect(finished.undo.map(({ address }) => `${address.column},${address.row}`)).toEqual([
    '1,0',
    '0,1',
    '1,1',
  ]);
  expect(finished.undo.map(({ after }) => after)).toEqual([4, 5, 6]);
  expect(finished.redo.map(({ after }) => after)).toEqual([1, 1, 1]);
});

test('dense interpolation paints every crossed sample without gaps', () => {
  const update = extendPaintStroke(createPaintStroke(8, Array(64).fill(0)), 9, {
    x: 0,
    y: 0,
  });
  const moved = extendPaintStroke(update.stroke, 9, { x: 1, y: 0 });
  const touched = [...update.patches, ...moved.patches].map(({ address }) => address);
  expect(touched).toHaveLength(16);
  expect(new Set(touched.map(({ column, row }) => `${column},${row}`)).size).toBe(16);
  expect(touched.filter(({ row }) => row === 0).map(({ column }) => column)).toEqual(
    Array.from({ length: 8 }, (_, column) => column),
  );
  expect(touched.filter(({ row }) => row === 1).map(({ column }) => column)).toEqual(
    Array.from({ length: 8 }, (_, column) => column),
  );
});

test('samples outside the 1.5-cell brush radius are ignored', () => {
  const stroke = createPaintStroke(4, Array(16).fill(0)),
    ignored = extendPaintStroke(stroke, 1, { x: -0.6, y: 0 }),
    accepted = extendPaintStroke(ignored.stroke, 1, { x: -0.5, y: 0 });
  expect(ignored.patches).toEqual([]);
  expect(accepted.patches).toEqual([{ address: { column: 0, row: 0 }, before: 0, after: 1 }]);
});

test('an off-grid diagonal stroke reaches crossed cells and nearby brush coverage', () => {
  const start = extendPaintStroke(createPaintStroke(8, Array(64).fill(0)), 1, { x: 0.2, y: 0.2 });
  const diagonal = extendPaintStroke(start.stroke, 1, { x: 0.8, y: 0.8 });
  const painted = new Set(
    [...start.patches, ...diagonal.patches].map(({ address }) => `${address.column},${address.row}`),
  );
  for (let index = 1; index <= 6; index++) {
    expect(painted.has(`${index},${index}`)).toBe(true);
  }
  expect(painted.has('2,3')).toBe(true);
  expect(painted.has('1,4')).toBe(false);
});
