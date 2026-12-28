import { expect, test } from 'vite-plus/test';

import { createFieldScene } from '../model/field-scenes';
import { ballRadius } from '../model/solar-wind';
import { groundWindow, solarWindSceneCatalogue, windSpace } from '../model/solar-wind-scene';
import { clearEdges, createViewTransform, measuredViewRaster, viewWorldToCss } from '../model/view-transform';

test('the window to the ground stays clear of the card, the panels, the bar below and the Earth', () => {
  const { camera } = createFieldScene('solar-wind', 1).workspace,
    unit = 1 / (windSpace.right - windSpace.left),
    earth = { x: -windSpace.left * unit, y: 0.5 },
    // As `openingView` (app/main-controller.ts) sets it.
    frame = {
      left: (camera.x - earth.x + 9 * unit) * camera.zoom,
      right: (earth.x + (windSpace.right - 0.5) * unit - camera.x) * camera.zoom,
      top: windSpace.clear * unit * camera.zoom,
      bottom: windSpace.clear * unit * camera.zoom,
      fills: true as const,
    };
  // What the card, the tool bar and the bar below cover, and the right side with its panel closed and open.
  for (const [wide, high, left, sides] of [
    [1440, 900, 273, [125, 452]],
    [2560, 1440, 386, [147, 571]],
  ] as const) {
    for (const right of sides) {
      const raster = {
          ...measuredViewRaster(wide, high, 2, undefined, { left, right, top: 92, bottom: 104 }),
          frame,
        },
        clear = clearEdges(raster),
        view = createViewTransform(camera, raster),
        ground = groundWindow(raster),
        at = viewWorldToCss(view, earth),
        ball = ballRadius * unit * view.pixelsPerWorld,
        // The grid's open edges lie above and below the picture.
        above = viewWorldToCss(view, { x: earth.x, y: 0.5 - windSpace.clear * unit });
      expect(ground.x + ground.width).toBeLessThan(clear.right);
      expect(ground.y + ground.height).toBeLessThan(clear.bottom);
      // The state box takes the upper right corner.
      expect(ground.y).toBeGreaterThan(clear.top + 200);
      expect(ground.x).toBeGreaterThan(at.x + 2 * ball);
      expect(at.x - 2 * ball).toBeGreaterThan(clear.left);
      expect(above.y).toBeLessThanOrEqual(0);
    }
  }
});

test('the card and the description stay short', () => {
  for (const { description, tryThis } of solarWindSceneCatalogue) {
    expect(description.length).toBeLessThanOrEqual(280);
    expect(tryThis.length).toBeLessThanOrEqual(90);
  }
});
