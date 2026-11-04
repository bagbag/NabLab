import { expect, test } from 'vite-plus/test';

import {
  createViewTransform,
  measuredViewRaster,
  packViewTransform,
  viewCssToWorld,
  viewWorldToCss,
} from '../model/view-transform';

const camera = { x: 0.5, y: 0.5, zoom: 1 };

test('an inset shifts the view centre without changing scale or the camera', () => {
  const plain = createViewTransform(camera, measuredViewRaster(1600, 900, 1));
  const shifted = createViewTransform(camera, measuredViewRaster(1600, 900, 1, undefined, 400));
  expect(shifted.pixelsPerWorld).toBe(plain.pixelsPerWorld);
  expect(shifted.camera).toEqual(camera);
  expect(viewWorldToCss(plain, camera)).toEqual({ x: 800, y: 450 });
  expect(viewWorldToCss(shifted, camera)).toEqual({ x: 600, y: 450 });
  expect(viewCssToWorld(shifted, { x: 600, y: 450 })).toEqual({ x: 0.5, y: 0.5 });
  const point = { x: 0.2, y: 0.9 };
  const css = viewWorldToCss(shifted, point);
  expect(css.x - viewWorldToCss(plain, point).x).toBe(-200);
  expect(viewCssToWorld(shifted, css).x).toBeCloseTo(point.x, 12);
});

test('the packed uniform carries the same centre the CPU transform uses', () => {
  const view = createViewTransform(camera, measuredViewRaster(1600, 900, 1, undefined, 400));
  const packed = packViewTransform(view);
  const point = { x: 0.3, y: 0.6 };
  const css = viewWorldToCss(view, point);
  expect(packed[1]).toBe(600);
  expect(packed[11]).toBe(450);
  expect(packed[1] + (point.x - packed[2]) * packed[0]).toBeCloseTo(css.x, 3);
  expect(packed[11] + (point.y - packed[3]) * packed[0]).toBeCloseTo(css.y, 3);
});

test('no inset leaves the raster and centre as before, and a bad inset is rejected', () => {
  expect(measuredViewRaster(300, 200, 1)).toEqual({ cssWidth: 300, cssHeight: 200, width: 300, height: 200 });
  expect(createViewTransform(camera, measuredViewRaster(300, 200, 1)).center).toEqual({ x: 150, y: 100 });
  for (const insetRight of [-1, Number.NaN, 301]) {
    expect(() => createViewTransform(camera, { ...measuredViewRaster(300, 200, 1), insetRight })).toThrow(
      /inset/,
    );
  }
});
