import { expect, test } from 'vite-plus/test';

import {
  coreLayers,
  groundDrag,
  landToWorld,
  stormCore,
  tornadoDrag,
  tornadoGround,
  tornadoScale,
  tornadoShown,
  tornadoSpin,
  worldToLand,
} from '../model/tornado';
import { layLand, pieceKinds, thingKinds } from '../model/tornado-land';
import { tiltPitchLimit } from '../model/view-tilt';
import { createViewTransform } from '../model/view-transform';

const raster = { cssWidth: 1440, cssHeight: 900, width: 1440, height: 900 },
  view = (camera: Partial<{ x: number; y: number; zoom: number }> = {}, turn = 0, pitch = tiltPitchLimit) =>
    createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1, ...camera, tilt: { turn, pitch, height: 1, round: 0 } },
      raster,
    ),
  shown = (of: ReturnType<typeof view>, x: number, y: number, z = 0) => tornadoShown(of, [x, y, z]);

test('a click finds the place on the land that is drawn there, from every side and in a moved view', () => {
  for (const of of [view(), view({}, 0.7), view({ x: 0.6, y: 0.42, zoom: 1.8 }, -0.4, 0.6), view({}, 2, 0)]) {
    const css = shown(of, 0.07, -0.3),
      found = tornadoGround(of, css);
    expect(found.x).toBeCloseTo(0.07, 6);
    expect(found.y).toBeCloseTo(-0.3, 6);
    expect(worldToLand(landToWorld(found)).y).toBeCloseTo(-0.3, 6);
  }
});

test('a click in the sky means the land below it, as far away as the storm', () => {
  const { x, y } = tornadoGround(view(), { x: 720, y: 100 });
  expect(x).toBeCloseTo(0, 6);
  expect(y).toBeCloseTo(0, 6);
});

test('a click at the foot of the funnel means the storm, one in the field before it the field', () => {
  const storm = { x: -0.05, y: 0 };
  expect(tornadoGround(view(), shown(view(), -0.02, 0.25), storm)).toEqual(storm);
  expect(tornadoGround(view(), shown(view(), -0.05, -0.5), storm).y).toBeCloseTo(-0.5, 6);
  expect(tornadoGround(view(), shown(view(), 0.3, 0.1), storm).x).toBeCloseTo(0.3, 6);
});

test('the storm follows the hand and stays over the land', () => {
  const start = { x: 0, y: 0 },
    aside = tornadoDrag(view(), start, { x: 200, y: 0 });
  // As far as the pointer went, seen at the storm, to a few percent.
  expect((shown(view(), aside.x, aside.y).x - shown(view(), 0, 0).x) / 200).toBeCloseTo(1, 1);
  expect(tornadoDrag(view(), start, { x: 0, y: 100 }).y).toBeLessThan(-0.1);
  // Behind the barn at the nearest, so that it stays in sight.
  const { x, y } = tornadoDrag(view(), start, { x: 300, y: 3000 });
  expect(Math.hypot(x, y)).toBeLessThan(0.75);
  expect(y).toBeGreaterThan(-0.6);
});

test('the barn stands in the free middle of the picture', () => {
  const roof = layLand().pieces.filter(([, , , kind]) => kind === pieceKinds.sheet);
  expect(roof).toHaveLength(54);
  for (const [x, y, z] of roof) {
    const css = shown(view(), x, y, z);
    expect(css.x).toBeGreaterThan(360);
    expect(css.x).toBeLessThan(1080);
    expect(css.y).toBeLessThan(800);
  }
});

test('circulation and roughness length mean what a textbook says', () => {
  const { height, speed, cells } = tornadoScale;
  // 50,000 m²/s round a circle of 100 m is 80 m/s.
  expect((tornadoSpin(50_000) * speed * height) / 100).toBeCloseTo(79.6, 1);
  // The drag of the lowest cell by the law of the wall: (0.4 / ln(z / z0))² of its height, 10.4 m up.
  expect(groundDrag(0.03) / cells).toBeCloseTo((0.4 / Math.log(10.42 / 0.03)) ** 2, 4);
  expect(groundDrag(1.5)).toBeGreaterThan(8 * groundDrag(0.03));
});

test('the core of a known whirlwind is found where it is', () => {
  const { cells, speed } = tornadoScale,
    across = 2 * cells,
    [cx, cy] = [cells + 3.2, cells - 5.7],
    wide = 3.5,
    turning = 0.6,
    pressure = new Float32Array(across * across),
    wind = new Float32Array(4 * across * across),
    low = new Float32Array(4 * across * across).fill(-0.25),
    // Turns fastest at `wide`, as a Burgers vortex nearly does.
    round = (x: number, y: number) => {
      const r = Math.hypot(x - cx, y - cy) / wide;
      return (turning * 2) / (1 + r * r) / wide;
    };
  for (let j = 0; j < across; j++) {
    for (let i = 0; i < across; i++) {
      const o = j * across + i;
      pressure[o] = -1 / (1 + ((i - cx) ** 2 + (j - cy) ** 2) / wide ** 2) ** 2;
      // Each speed on its own face of the cell.
      wind[4 * o] = -(j - cy) * round(i - 0.5, j);
      wind[4 * o + 1] = (i - cx) * round(i, j - 0.5);
    }
  }
  const core = stormCore(pressure, wind, low, low);
  expect(core.axis[0]).toBeCloseTo((cx + 0.5) / cells - 1, 2);
  expect(core.axis[1]).toBeCloseTo((cy + 0.5) / cells - 1, 2);
  expect(core.radius).toBeCloseTo((wide * tornadoScale.height) / cells, -1);
  expect(core.turning / speed).toBeCloseTo(turning, 1);
  expect(core.rises).toBeCloseTo(-0.25 * speed, 4);
  expect(coreLayers.whole).toBeLessThan(cells);
});

test('every wire hangs between two frames of the power line that can fall', () => {
  const { pieces, things } = layLand(),
    wires = things.filter(([, , , kind]) => kind === thingKinds.wire),
    frames = pieces.filter(([, , , kind]) => kind === pieceKinds.frame);
  // Three wires in eight parts between each two.
  expect(wires).toHaveLength(24 * (frames.length - 1));
  for (const [, y, , , , , near, next] of wires) {
    expect(pieces[near][3]).toBe(pieceKinds.frame);
    expect(pieces[next][3]).toBe(pieceKinds.frame);
    expect(y).toBeGreaterThan(pieces[near][1]);
    expect(y).toBeLessThan(pieces[next][1]);
  }
  for (const [x, y, , kind, , , own] of things) {
    if (kind === thingKinds.frame) {
      expect(pieces[own].slice(0, 2)).toEqual([x, y]);
    }
  }
});

test('from the farm too, a place on the land is found again under its pixel', () => {
  const of = view();
  for (const place of [
    { x: 0.05, y: -0.7 },
    { x: 0.1, y: -0.6 },
  ]) {
    const css = tornadoShown(of, [place.x, place.y, 0], 1),
      found = tornadoGround(of, css, undefined, 1);
    expect(found.x).toBeCloseTo(place.x, 3);
    expect(found.y).toBeCloseTo(place.y, 3);
  }
});
