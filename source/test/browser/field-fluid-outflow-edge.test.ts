// Ribbons stop at the fluid grid's outflow edge (fx-cfmat): they used to run one step past it and pile up in a ragged band
// where the view shows the page behind the grid.
import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { browserScreenshotPath } from './browser-artifact-path';

test('no ribbon band past the cylinder scene grid edge', async () => {
  await page.viewport(1400, 900);
  const host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  // Zoomed out so the widescreen grid's outflow edge stays clear of the settings panel.
  const recipe = initialMainRecipe('grid-fluid-cylinder'),
    zoom = 0.5;
  const mounted = mountMainExplorer(host, {
    ...recipe,
    workspace: { ...recipe.workspace, camera: { x: 0.5, y: 0.5, zoom } },
  });
  try {
    await mounted.controller.ready;
    // Give ribbons time to reach the outflow even when the browser renders slowly.
    await expect
      .poll(() => mounted.controller.committed.value?.time ?? 0, { timeout: 30_000 })
      .toBeGreaterThan(5);
    expect(mounted.controller.error.value).toBe('');
    const { base64 } = await page.screenshot({
      base64: true,
      path: browserScreenshotPath('fx-cfmat-outflow.png'),
    });
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const scale = image.naturalWidth / window.innerWidth;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    // At zoom 1 a world unit is as wide as the stage is tall, the grid spans 16/9 of one, and the page behind it is dark: its left edge is the first light
    // pixel of a row, so its right edge is one grid width on. The settings panel starts well past the strip.
    const row = context.getImageData(0, Math.round(600 * scale), image.naturalWidth, 1).data;
    let first = 0;
    while (row[first * 4] + row[first * 4 + 1] + row[first * 4 + 2] <= 360) {
      first++;
    }
    const edge =
      first / scale +
      (16 / 9) * zoom * host.querySelector<HTMLElement>('.explorer-stage canvas')!.clientHeight;
    const left = Math.round((edge + 4) * scale),
      width = Math.round(30 * scale),
      top = Math.round(300 * scale),
      height = Math.round(400 * scale);
    const { data } = context.getImageData(left, top, width, height);
    let bright = 0;
    for (let at = 0; at < data.length; at += 4) {
      bright += data[at] + data[at + 1] + data[at + 2] > 360 ? 1 : 0;
    }
    expect(bright).toBe(0);
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 60_000);
