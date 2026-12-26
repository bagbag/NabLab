import { expect, test } from 'vite-plus/test';

import {
  clearEdges,
  createViewTransform,
  measuredViewRaster,
  packViewTransform,
  viewCssToWorld,
  viewWorldToCss,
} from '../model/view-transform';

const camera = { x: 0.5, y: 0.5, zoom: 1 };
const sides = { left: 0, right: 0, top: 0, bottom: 0 };
const view = (cover: Partial<typeof sides>, frame?: typeof sides, at = camera) =>
  createViewTransform(at, {
    ...measuredViewRaster(1600, 900, 1, undefined, { ...sides, ...cover }),
    ...(frame && { frame }),
  });

test('the scene stays in the middle until a panel would cover it, then moves just clear at the same scale', () => {
  expect(view({ right: 300 }).center).toEqual({ x: 800, y: 450 });
  const moved = view({ right: 500 });
  expect(moved.pixelsPerWorld).toBe(900);
  expect(viewWorldToCss(moved, { x: 1, y: 0.5 }).x).toBe(1100);
  expect(moved.camera).toEqual(camera);
  expect(viewCssToWorld(moved, viewWorldToCss(moved, { x: 0.2, y: 0.9 })).x).toBeCloseTo(0.2, 12);
});

test('a scene too large for the free area shrinks to fit it, whatever its proportions', () => {
  const square = view({ top: 90, bottom: 90 });
  expect(square.pixelsPerWorld).toBe(720);
  const wide = view(
    { left: 300, right: 500, top: 90, bottom: 90 },
    { left: 0.8, right: 0.7, top: 0.4, bottom: 0.4 },
  );
  const clear = clearEdges(wide.raster);
  expect(viewWorldToCss(wide, { x: 0.5 - 0.8, y: 0.5 }).x).toBeCloseTo(clear.left, 6);
  expect(viewWorldToCss(wide, { x: 0.5 + 0.7, y: 0.5 }).x).toBeCloseTo(clear.right, 6);
});

test('a scene that fills the stage has no gap beside or behind the panels', () => {
  const sea = { left: 1.05, right: 1.05, top: 0.58, bottom: 0.58, fills: true } as const;
  for (const cover of [{}, { left: 300, right: 100 }, { left: 300, right: 500, top: 80, bottom: 90 }]) {
    const filled = view(cover, sea);
    const [low, high] = [viewCssToWorld(filled, { x: 0, y: 0 }), viewCssToWorld(filled, { x: 1600, y: 900 })];
    expect(Math.min(low.x - (0.5 - sea.left), 0.5 + sea.right - high.x)).toBeGreaterThan(0);
    expect(Math.min(low.y - (0.5 - sea.top), 0.5 + sea.bottom - high.y)).toBeGreaterThan(0);
  }
  // The picture moves towards the clear part.
  expect(view({ left: 300, right: 500 }, sea).center.x).toBeLessThan(800);
});

test('zooming keeps the place of the camera, since the fit follows the opening view', () => {
  const near = view({ right: 500 }, undefined, { ...camera, zoom: 4 });
  expect(near.center).toEqual(view({ right: 500 }).center);
  expect(near.pixelsPerWorld).toBe(3600);
});

test('the packed uniform carries the same centre the CPU transform uses', () => {
  const moved = view({ right: 500 });
  const packed = packViewTransform(moved);
  const css = viewWorldToCss(moved, { x: 0.3, y: 0.6 });
  expect(packed[1] + (0.3 - packed[2]) * packed[0]).toBeCloseTo(css.x, 3);
  expect(packed[11] + (0.6 - packed[3]) * packed[0]).toBeCloseTo(css.y, 3);
});

test('without a cover the raster and centre stay plain, and a bad cover is rejected', () => {
  expect(measuredViewRaster(300, 200, 1, undefined, sides)).toEqual({
    cssWidth: 300,
    cssHeight: 200,
    width: 300,
    height: 200,
  });
  expect(createViewTransform(camera, measuredViewRaster(300, 200, 1)).center).toEqual({ x: 150, y: 100 });
  for (const right of [-1, Number.NaN]) {
    expect(() =>
      createViewTransform(camera, { ...measuredViewRaster(300, 200, 1), cover: { ...sides, right } }),
    ).toThrow(/cover/);
  }
});
