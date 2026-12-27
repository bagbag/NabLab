import { expect, test } from 'vite-plus/test';

import { landToWorld, tornadoDrag, tornadoEye, tornadoGround, worldToLand } from '../model/tornado';
import { layLand, pieceKinds } from '../model/tornado-land';
import { tiltPitchLimit } from '../model/view-tilt';
import { createViewTransform } from '../model/view-transform';

const raster = { cssWidth: 1440, cssHeight: 900, width: 1440, height: 900 },
  view = (camera: Partial<{ x: number; y: number; zoom: number }> = {}, turn = 0, pitch = tiltPitchLimit) =>
    createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1, ...camera, tilt: { turn, pitch, height: 1, round: 0 } },
      raster,
    ),
  /** Where a place shows, as fields/field-tornado.wgsl projects it. */
  shown = (of: ReturnType<typeof view>, x: number, y: number, z = 0) => {
    const { eye, ahead, right, up } = tornadoEye(of),
      dot = (a: readonly number[], b: readonly number[]) =>
        a.reduce((sum, value, k) => sum + value * b[k], 0),
      normal = [
        up[1] * right[2] - up[2] * right[1],
        up[2] * right[0] - up[0] * right[2],
        up[0] * right[1] - up[1] * right[0],
      ],
      q = [x - eye[0], y - eye[1], z - eye[2]],
      far = dot(q, normal) / Math.hypot(...normal),
      aside = q.map((value, k) => value - far * ahead[k]);
    return {
      x: (dot(aside, right) / dot(right, right) / far + 1) * 720,
      y: (1 - dot(aside, up) / dot(up, up) / far) * 450,
    };
  };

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
  expect(Math.hypot(x, y)).toBeLessThan(0.45);
  expect(y).toBeGreaterThan(-0.4);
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
