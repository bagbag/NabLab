import { expect, test } from 'vite-plus/test';

import type { FieldGroupDefinition } from '../model/field-document';
import { mie } from '../model/mie';
import { dropTable, mostShowers, rainRead, rainSizes, rainWaves } from '../model/rain';
import { addShower, rainScene } from '../model/rain-scene';

test('small drops echo with the sixth power of their width, and larger ones leave that rule', () => {
  const table = dropTable(rainWaves[1]),
    echo = (width: number) => {
      const k = 3 * Math.floor((width / 10) * rainSizes),
        real = (10 * (k / 3 + 0.5)) / rainSizes;
      return (table[k] ** 2 + table[k + 1] ** 2) / real ** 6;
    };
  for (const width of [0.3, 1, 2]) {
    expect(echo(width)).toBeGreaterThan(0.9);
    expect(echo(width)).toBeLessThan(1.1);
  }
  expect(Math.abs(echo(6) - 1)).toBeGreaterThan(0.2);
});

test('a ball answers as in the example of Bohren and Huffman', () => {
  // Their appendix A: 1.55 in air, a radius of 0.525 in a wave of 0.6328, given as shares of the ball's own area.
  const { back, out } = mie(1.05, 0.6328, [1.55, 0]),
    area = Math.PI * 0.525 ** 2;
  expect(out / area).toBeCloseTo(3.10543, 4);
  expect((back[0] ** 2 + back[1] ** 2) / area).toBeCloseTo(2.92534, 4);
});

test('a weather service reads 10 mm an hour from an echo of 39 dBZ', () => {
  expect(rainRead(200 * 10 ** 1.6)).toBeCloseTo(10);
});

test('a new shower takes the place of the oldest once the radar has all it takes', () => {
  let group = rainScene().others[0] as FieldGroupDefinition;
  for (let k = 0; k < mostShowers; k++) {
    let children = group.children;
    for (const edit of addShower(group, { x: 0.5, y: 0.5 }, `new-${k}`)) {
      if (edit.kind === 'remove-object') {
        children = children.filter(({ id }) => id !== edit.target);
      } else if (edit.kind === 'insert-object') {
        children = [...children, edit.object];
      }
    }
    group = { ...group, children };
  }
  expect(group.children.map(({ id }) => id)).toEqual(
    Array.from({ length: mostShowers }, (_, k) => `new-${k}`),
  );
});
