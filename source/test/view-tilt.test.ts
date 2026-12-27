import { describe, expect, it } from 'vitest';

import {
  levelView,
  onSheet,
  reliefGrid,
  surfaceMark,
  tiltedView,
  tiltFit,
  type ReliefMap,
} from '../model/view-tilt';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../model/view-transform';

const raster = { cssWidth: 1200, cssHeight: 800, width: 2400, height: 1600 };
const camera = { x: 0.4, y: 0.6, zoom: 1.3, tilt: { turn: -0.5, pitch: 0.9, height: 1 } };
const flat = createViewTransform(camera, raster);

/** Round hills and hollows, gentle enough that none hides another. */
function hills(): ReliefMap {
  const { nx, ny, cell } = reliefGrid(raster),
    values = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const { x, y } = viewCssToWorld(flat, { x: i * cell, y: j * cell });
      values[j * nx + i] = Math.sin(9 * x) * Math.cos(8 * y);
    }
  }
  return {
    values,
    nx,
    ny,
    row: nx,
    cell,
    view: flat,
    version: 1,
    relief: { scale: 0.05, limit: 0.1, light: 0, around: '#101820', rest: 0 },
  };
}

describe('the tilted view', () => {
  const tilted = tiltedView(flat, hills());

  it('brings a point of the surface back from its pixel', () => {
    for (const x of [0.1, 0.35, 0.6]) {
      for (const y of [0.4, 0.55, 0.8]) {
        const back = viewCssToWorld(tilted, viewWorldToCss(tilted, { x, y }));
        expect(back.x).toBeCloseTo(x, 3);
        expect(back.y).toBeCloseTo(y, 3);
      }
    }
  });

  it('raises a hill over the picture and sinks a hollow', () => {
    const level = tiltedView(flat),
      rise = (at: { x: number; y: number }) => viewWorldToCss(level, at).y - viewWorldToCss(tilted, at).y;
    expect(rise({ x: Math.PI / 18, y: Math.PI / 4 })).toBeGreaterThan(10);
    expect(rise({ x: Math.PI / 18, y: Math.PI / 8 })).toBeLessThan(-10);
  });

  it('keeps a drag on the level it was pressed at', () => {
    const start = viewWorldToCss(tilted, { x: 0.35, y: 0.55 }),
      drag = levelView(tilted, start),
      from = viewCssToWorld(drag, start),
      right = viewCssToWorld(drag, { x: start.x + 40, y: start.y }),
      twice = viewCssToWorld(drag, { x: start.x + 80, y: start.y });
    expect(from.x).toBeCloseTo(0.35, 3);
    expect(twice.x - from.x).toBeCloseTo(2 * (right.x - from.x), 9);
    expect(twice.y - from.y).toBeCloseTo(2 * (right.y - from.y), 9);
  });

  it('stays small as a key, and changes with the heights', () => {
    const key = JSON.stringify(tilted);
    expect(key.length).toBeLessThan(2000);
    expect(JSON.stringify(tiltedView(flat, { ...hills(), version: 2 }))).not.toBe(key);
  });

  it('puts a mark over a hollow at its rim and one on a hill on top', () => {
    const hollow = { x: Math.PI / 18, y: Math.PI / 8 },
      hill = { x: Math.PI / 18, y: Math.PI / 4 },
      level = { ...tilted, tilt: { ...tilted.tilt!, level: 0 } };
    expect(viewWorldToCss(tilted, hollow).y).toBeGreaterThan(viewWorldToCss(level, hollow).y);
    expect(surfaceMark(tilted, hollow).y).toBeCloseTo(viewWorldToCss(level, hollow).y);
    expect(surfaceMark(tilted, hill)).toEqual(viewWorldToCss(tilted, hill));
  });

  it('tells the picture from what lies beside it', () => {
    expect(onSheet(tilted, { x: camera.x, y: camera.y })).toBe(true);
    expect(onSheet(tilted, viewCssToWorld(tilted, { x: 600, y: 5 }))).toBe(false);
  });

  it('is the flat view while it lies flat', () => {
    const lying = tiltedView(
      createViewTransform({ ...camera, tilt: { turn: 0, pitch: 0, height: 1 } }, raster),
      hills(),
    );
    const at = { x: 0.2, y: 0.9 };
    expect(viewWorldToCss(lying, at)).toEqual(viewWorldToCss(flat, at));
    expect(viewCssToWorld(lying, { x: 100, y: 700 }).x).toBeCloseTo(
      viewCssToWorld(flat, { x: 100, y: 700 }).x,
      9,
    );
  });
});

it('shows a cloud at one size from every side, grown out of the flat picture', () => {
  const fit = (turn: number, pitch: number, opened?: number) =>
    tiltFit(flat, { turn, pitch, height: 1, cloud: { reach: 0.4, share: 0.8, opened } });
  expect(fit(-0.5, 1)).toBeCloseTo(fit(2, 0.2), 9);
  expect(fit(0, 0, 0)).toBe(1);
  // The reach takes 0.4 of the shorter side at zoom 1.
  expect(fit(0, 1) * flat.pixelsPerWorld * 0.4).toBeCloseTo(0.4 * raster.cssHeight * camera.zoom, 6);
});
