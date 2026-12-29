import { afterEach, expect, test } from 'vite-plus/test';

import { withViewLookChanges } from '../../model/field-workspace';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import type { FieldSession } from '../../runtime/field-session';
import { openWater } from '../fixtures/water-session';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

test('the coast is drawn from the measured bed, in every Look and only with skins outside Real water', async () => {
  const canvas = document.createElement('canvas');
  canvas.style.width = '640px';
  canvas.style.height = '360px';
  canvas.width = 640;
  canvas.height = 360;
  document.body.append(canvas);
  const water = await openWater(canvas, sessions, 'water-beach');
  const { session, scene } = water;
  async function capture(draw: 'sea' | 'palette', objects: 'skins' | 'markers' | 'off' = 'skins') {
    await session.setWorkspace(
      withViewLookChanges(scene.workspace, [0], {
        frame: { objects: objects === 'off' ? undefined : objects },
        layers: { field: { draw } },
      }),
    );
    const overlay = document.createElement('canvas');
    let view: ReturnType<typeof createViewTransform> | undefined;
    expect(
      await session.captureNextDraw(overlay, {
        surface: 0,
        compose: (_context, { submitted }) => {
          view = createViewTransform(submitted.camera, submitted.raster);
        },
      }),
    ).toBe(true);
    const pixels = overlay.getContext('2d')!.getImageData(0, 0, overlay.width, overlay.height);
    return (x: number, y: number) => {
      const css = viewWorldToCss(view!, { x, y });
      const column = Math.floor((css.x * overlay.width) / view!.raster.cssWidth);
      const row = Math.floor((css.y * overlay.height) / view!.raster.cssHeight);
      const start = (row * overlay.width + column) * 4;
      return Array.from(pixels.data.subarray(start, start + 3));
    };
  }
  const sand = [1.2, 0.5] as const,
    headland = [0.38, 0.01] as const,
    open = [0.4, 0.8] as const;
  const isSand = ([red, , blue]: number[]) => red > blue + 35;
  const isGreen = ([red, green, blue]: number[]) => green > red + 8 && green > blue + 8;
  for (const draw of ['sea', 'palette'] as const) {
    const picture = await capture(draw);
    expect(isSand(picture(...sand)), draw).toBe(true);
    expect(isGreen(picture(...headland)), draw).toBe(true);
  }
  expect(isSand((await capture('sea'))(...open))).toBe(false);
  const off = await capture('palette', 'off');
  expect(isSand(off(...sand))).toBe(false);
  expect((await capture('palette', 'markers'))(...sand)).toEqual(off(...sand));

  // The solver publishes the bed its last step saw: a dragged rock shows, dry once the water over it ran off.
  const before = (await capture('sea'))(...open);
  await water.edit([
    { kind: 'patch-spatial-transform', target: 'rock-c', patch: { frame: { x: open[0], y: open[1] } } },
  ]);
  await water.advance(1);
  const rock = (await capture('sea'))(...open);
  expect(await water.valid([open])).toEqual([false]);
  expect(before[2]).toBeGreaterThan(before[0] + 30);
  expect(Math.max(...rock) - Math.min(...rock)).toBeLessThan(60);
});
