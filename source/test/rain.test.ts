import { expect, test } from 'vite-plus/test';

import type { FieldGroupDefinition } from '../model/field-document';
import { mie } from '../model/mie';
import {
  dropTable,
  mostShowers,
  rainDbz,
  rainGates,
  rainHeard,
  rainRays,
  rainRead,
  rainRows,
  rainSizes,
  rainWaves,
} from '../model/rain';
import { addShower, rainScene } from '../model/rain-scene';
import { layerEcho, ringAt } from '../model/rain-side';
import { melting, meltStep } from '../model/snow';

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
  let group = rainScene('weather-radar').others[0] as FieldGroupDefinition;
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

test('small flakes melt first, and what has molten is a drop', () => {
  const [small, large] = [melting(1), melting(2.4)];
  // Flakes of 10 mm melt to drops of 2.4 mm. In the wind tunnel of Mitra et al. (1990) they took some 450 m.
  const gone = meltStep * large.indexOf(1);
  expect(gone).toBeGreaterThan(400);
  expect(gone).toBeLessThan(600);
  expect(small.indexOf(1)).toBeLessThan(large.indexOf(1));
  const table = dropTable(rainWaves[0]),
    row = (which: number) => table.slice(3 * which * rainSizes, 3 * (which + 1) * rainSizes),
    known = 3 * Math.floor(0.2 * rainSizes);
  expect(table.every(Number.isFinite)).toBe(true);
  expect(row(rainRows - 1).slice(0, known)).toEqual(row(0).slice(0, known));
});

test('the side view marks the ring where the sum has it', () => {
  const layers = layerEcho({ amount: 4, wide: 1, wave: 0 });
  // In source/test/browser/rain-grid.test.ts the sum of the drops has it at 27 and 17 km.
  expect(Math.abs(ringAt(layers, 3)! - 27)).toBeLessThan(1.5);
  expect(Math.abs(ringAt(layers, 5)! - 17)).toBeLessThan(1.5);
  expect(ringAt(layers, 0.6)).toBeUndefined();
});

test('the reading under the pointer finds the cell that was heard there, and none where the beam has not been', () => {
  const echo = new Float32Array(4 * rainRays * rainGates),
    ray = 90;
  for (let a = -3; a <= 3; a++) {
    for (let gate = 0; gate < rainGates; gate++) {
      echo.set([gate > 90 && gate < 110 ? 1e4 : 1, 12, -7.5], 4 * ((ray + a) * rainGates + gate));
    }
  }
  // Direction 90 is just south of east, a gate is 250 m.
  const there = rainHeard(echo, { x: 25, y: 0.2 })!;
  expect(there.dbz).toBeCloseTo(40, 1);
  expect(there.speed).toBe(-7.5);
  expect(rainHeard(echo, { x: 45, y: 0.2 })!.dbz).toBeCloseTo(0, 1);
  expect(rainHeard(echo, { x: 0, y: -25 })).toBeUndefined();
  expect(rainHeard(echo, { x: 61, y: 0.2 })).toBeUndefined();
  expect(rainRead(10 ** (rainDbz(8) / 10))).toBeCloseTo(8);
});
