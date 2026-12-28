import { expect, test } from 'vitest';

import type { GridFieldObject } from '../model/field-document';
import { createFieldScene } from '../model/field-scenes';
import { indicatorMarks } from '../model/loco-gauges';
import { gripAt, locomotive } from '../model/locomotive';
import { steamNames, steamReading } from '../model/steam-scene';
import {
  gasCelsius,
  heatColour,
  heatShare,
  indicatorLoops,
  steamAxes,
  steamCamera,
  steamForces,
  steamLayout,
  steamPlace,
  steamStands,
} from '../model/steam-view';
import { createViewTransform } from '../model/view-transform';

const grid = createFieldScene('steam-train').document.root.children.find(
    (object): object is GridFieldObject => object.kind === 'grid',
  )!,
  raster = (cssWidth: number, cssHeight: number) => ({
    width: 2 * cssWidth,
    height: 2 * cssHeight,
    cssWidth,
    cssHeight,
    cover: { left: 273, right: 119, top: 85, bottom: 85 },
  }),
  now = (values: Readonly<Record<string, number>>) =>
    steamReading(steamNames.map((name) => values[name] ?? 0));

test.each([
  [1440, 900, false],
  [2560, 1440, true],
])('the engine and its instruments share a window of %i × %i', (width, height, big) => {
  const axes = steamAxes(grid),
    screen = raster(width, height),
    stand = steamStands(axes, createViewTransform(steamCamera, screen)),
    rear = steamPlace(stand, 0, 0, 0),
    front = steamPlace(stand, 0, 11, 4.1),
    layout = steamLayout(screen, axes, false);
  expect(front.x - rear.x).toBeCloseTo(11 * stand.scale, 3);
  expect(rear.x).toBeGreaterThan(0);
  expect(front.x).toBeLessThan(width);
  expect(front.y).toBeGreaterThan(40);
  expect(layout.big).toBe(big);
  expect(layout.room.top).toBeGreaterThan(rear.y);
  expect(layout.room.bottom).toBeLessThanOrEqual(height - 85);
  expect(layout.chart.right - layout.chart.left).toBeGreaterThan(200);
  expect(layout.chart.bottom - layout.chart.top).toBeGreaterThan(100);
  if (layout.close) {
    expect(layout.close.left).toBeGreaterThan(layout.chart.right);
  }
});

test('the engine turns about its middle with the slope and keeps its size', () => {
  const stand = { scale: 100, rail: { x: 500, y: 400 } },
    [rear, front] = [0, 11].map((x) => steamPlace(stand, 0.025, x, 0));
  expect(steamPlace(stand, 0.025, 5.5, 0)).toEqual({ x: 500, y: 400 });
  expect(Math.hypot(front.x - rear.x, front.y - rear.y)).toBeCloseTo(1100, 6);
  expect(front.y).toBeLessThan(rear.y);
});

test('forces: steady on the hill the pull is what holds the train back', () => {
  const values = { pull: 40, push: 45, limit: 60, speed: 8, slope: 0.0143, brake: 0, sand: 0 },
    { pull, hill, rolling, brakes } = steamForces(now({ ...values, slip: 0.1 })),
    mass = locomotive.weight + 3 * locomotive.carriage;
  expect(pull).toBe(40);
  expect(hill).toBeCloseTo((mass * 9.81 * 0.0143) / 1000, 6);
  expect(rolling).toBeGreaterThan(0);
  expect(brakes).toBe(0);
  // Slipping wheels: what the rail gives in this moment, far less than its most.
  expect(steamForces(now({ ...values, slip: 5 })).pull).toBeCloseTo(
    gripAt(9.81 * locomotive.driven, 5, 8, 0) / 1000,
    6,
  );
});

test('the indicator draws only what it has measured, and a closed loop is work', () => {
  const marks = new Float32Array(2 * indicatorMarks);
  marks[0] = 10;
  marks[2] = 10;
  const [begun, far] = indicatorLoops(marks, 0);
  expect(begun.points).toHaveLength(2);
  expect(begun.work).toBeUndefined();
  expect(far.points).toHaveLength(0);
  // 10 bar on the way out and 1 bar on the way back: 9 bar over all the litres of a stroke.
  for (let mark = 0; mark < indicatorMarks; mark++) {
    marks[2 * mark] = mark < indicatorMarks / 2 ? 10 : 1;
    marks[2 * mark + 1] = 1;
  }
  const { size } = locomotive,
    litres = 1000 * (Math.PI / 4) * size.bore ** 2 * size.stroke;
  expect(indicatorLoops(marks, 1)[0].work).toBeCloseTo((9 * litres) / 10, 0);
});

test('heat: the scale is even between its marks, and the gas cools towards the water', () => {
  expect(heatShare(15)).toBe(0);
  expect(heatShare(300)).toBeCloseTo(0.5, 6);
  expect(heatShare(2000)).toBe(1);
  expect(heatColour(1)).toBe('rgb(255 242 194)');
  const reading = now({ fire: 1200, boiler_celsius: 190, draught: 1, burns: 0.1 }),
    [first, half, last] = [0, 0.5, 1].map((share) => gasCelsius(reading, share));
  expect(first).toBeCloseTo(1200, 6);
  expect(half).toBeLessThan(first);
  expect(last).toBeLessThan(half);
  expect(last).toBeGreaterThan(190);
});
