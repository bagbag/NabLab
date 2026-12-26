import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { clearEdges, viewCssToWorld } from '../../model/view-transform';
import { browserScreenshotPath } from './browser-artifact-path';

const sceneId = 'grid-diffraction-grating';
let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('the grating has a usable Browse preview and opens fitted with the desktop drawer open', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Diffraction through eight slits');
  const card = () => host!.querySelector<HTMLButtonElement>(`[data-scene-card="${sceneId}"]`),
    preview = () => host!.querySelector<HTMLImageElement>('.scene-browser-preview img');
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await expect.poll(() => preview()?.naturalWidth ?? 0).toBe(192);
  await expect.poll(() => preview()?.naturalHeight ?? 0).toBe(128);
  await page.screenshot({
    path: browserScreenshotPath('diffraction-grating-browse.png'),
    element: preview()!,
  });

  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: sceneId });
  await expect.poll(() => controller.presentedScene(0)?.view.camera.zoom).toBe(0.25);
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(8);
  const view = controller.presentedScene(0)!.view,
    clear = clearEdges(view.raster),
    { x: visibleLeft, y: visibleTop } = viewCssToWorld(view, { x: clear.left, y: clear.top }),
    { x: visibleRight, y: visibleBottom } = viewCssToWorld(view, { x: clear.right, y: clear.bottom });
  expect(visibleLeft).toBeLessThan(-0.24);
  expect(visibleRight).toBeGreaterThan(1.24);
  expect(visibleTop).toBeLessThan(0.1015625);
  expect(visibleBottom).toBeGreaterThan(0.5);
  expect(controller.error.value).toBe('');
  const stage = host!.querySelector<HTMLElement>('.explorer-stage[data-view="0"]');
  if (!stage) {
    throw Error('expected the mounted diffraction stage');
  }
  await page.screenshot({ path: browserScreenshotPath('diffraction-grating-settled.png'), element: stage });
});
