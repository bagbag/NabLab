import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { moonStart, tidalSystem } from '../../model/tide';
import { viewWorldToCss } from '../../model/view-transform';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('a moon inside the limit is torn into a stream, and one let go outside by a click survives', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    playback: { ...initial.workspace.playback, playing: false },
  };
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Tidal breakup');
  const card = () => host!.querySelector<HTMLButtonElement>('[data-scene-card="gravity-tidal-breakup"]');
  await expect.poll(() => card() !== null).toBe(true);
  await page.elementLocator(card()!).click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ kind: 'preset', id: 'gravity-tidal-breakup' });
  const lump = () => host!.querySelector('.scene-reading output')?.textContent;
  await expect.poll(lump).toBe('19 of 19');
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(5);
  expect(Number.parseInt(lump()!, 10), 'the biggest piece after five seconds inside the limit').toBeLessThan(
    10,
  );
  await page.screenshot({ path: browserScreenshotPath('gravity-tidal-breakup-stream.png') });

  const { planet } = tidalSystem(controller.acceptedView.document.root)!,
    canvas = host.querySelector<HTMLCanvasElement>('canvas')!,
    { view } = controller.presentedScene(0)!,
    bounds = canvas.getBoundingClientRect(),
    at = viewWorldToCss(view, { x: planet.frame.x, y: planet.frame.y + 0.32 });
  await userEvent.click(canvas, {
    position: {
      x: (at.x * bounds.width) / view.raster.cssWidth,
      y: (at.y * bounds.height) / view.raster.cssHeight,
    },
  });
  await expect
    .poll(() => moonStart(tidalSystem(controller.acceptedView.document.root)!).distance)
    .toBeCloseTo(0.32, 1);
  await expect.poll(() => controller.committed.value?.time ?? 9).toBeLessThan(2);
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(5);
  expect(lump(), 'the moon outside the limit').toBe('19 of 19');
  expect(controller.error.value).toBe('');
}, 120_000);
