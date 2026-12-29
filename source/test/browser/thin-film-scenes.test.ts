import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf } from '../../looks';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const bareId = 'grid-thin-film-bare';
const coatedId = 'grid-thin-film-coated';

test('the desktop picker opens bare and coated thin film on the same color scale and plays the wave', async () => {
  await page.viewport(1280, 900);
  const host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  try {
    await controller.ready;
    await expect.poll(() => controller.available.value).toBe(true);
    const readings = [];
    for (const [id, name] of [
      [bareId, 'Bare glass'],
      [coatedId, 'Coated glass'],
    ]) {
      await page.getByRole('button', { name: 'All scenes', exact: true }).click();
      const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill(`Thin film ${name}`);
      const card = () => host.querySelector<HTMLButtonElement>(`[data-scene-card="${id}"]`);
      await expect.poll(() => card() !== null).toBe(true);
      await page.elementLocator(card()!).click();
      await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
      const started = performance.now();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });
      await expect
        .poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 })
        .toBeGreaterThan(4.5);
      readings.push({
        id,
        time: controller.committed.value?.time,
        elapsedMs: performance.now() - started,
        fps: controller.fps.value,
        reachedSpeed: controller.reachedSpeed.value,
        drawMs: controller.drawMs.value,
        camera: controller.presentedScene(0)?.view.camera,
      });
      controller.handle({ kind: 'playing', value: false });
      await applied(controller);
      const accepted = controller.acceptedView.workspace.viewState.views[0];
      expect(accepted.subject).toEqual({ object: `${id}-grid`, output: 'density' });
      expect(colorScaleOf(accepted.look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
        fixedBounds: { min: 0, max: 0.12 },
      });
      expect(controller.error.value).toBe('');
      const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]');
      if (!stage) {
        throw Error('Expected the mounted thin-film stage');
      }
      await page.screenshot({ element: stage, path: browserScreenshotPath(`${id}-settled.png`) });
      if (id === bareId) {
        controller.handle({ kind: 'playing', value: true });
        await applied(controller);
      }
    }
    console.log('THIN_FILM_PLAYBACK', JSON.stringify(readings));
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 90_000);
