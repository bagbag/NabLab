import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

test('each scene runs in the app without halting and draws', async () => {
  // Capture published scene times. Wall time alone can leave the front short of its target on a slower GPU.
  for (const id of ['grid-elastic-earthquake', 'grid-elastic-earth', 'grid-elastic-conversion'] as const) {
    const host = window.document.createElement('div');
    host.style.width = '1000px';
    window.document.body.append(host);
    await page.viewport(1280, 900);
    const mounted = mountMainExplorer(
      host,
      initialMainRecipe(id === 'grid-elastic-earthquake' ? 'droplets' : id),
    );
    try {
      const controller = mounted.controller;
      await controller.ready;
      await expect
        .poll(() => controller.committed.value !== null && !controller.busy.value, { timeout: 20000 })
        .toBe(true);
      if (id === 'grid-elastic-earthquake') {
        await page.getByRole('button', { name: 'All scenes', exact: true }).click();
        const picker = page.getByRole('dialog', { name: 'Scene browser', exact: true });
        await picker.getByRole('searchbox', { name: 'Search scenes' }).fill('Earthquake town');
        await picker.getByRole('button', { name: /^Earthquake town/ }).click();
        await picker.getByRole('button', { name: 'Open', exact: true }).click();
        await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });
        await applied(controller);
      }
      const button = (label: string) =>
        Array.from(host.querySelectorAll('button')).find((item) => item.textContent?.startsWith(label))!;
      let waited = 0;
      for (const seconds of id === 'grid-elastic-earthquake' ? [1.5, 3, 4.5] : [1.5, 3]) {
        controller.restartTime('start');
        await expect
          .poll(() => controller.committed.value!.time, { timeout: 45_000 })
          .toBeGreaterThanOrEqual(seconds);
        waited = controller.committed.value!.time;
        button('Pause').click();
        await applied(controller);
        expect(controller.startedAgain.value).toBeUndefined();
        await page.screenshot({
          path: browserScreenshotPath(`${id}-${seconds}s.png`),
          element:
            id === 'grid-elastic-earthquake'
              ? host
              : (host.querySelector<HTMLElement>('.explorer-stage') ?? host),
        });
        button('Play').click();
      }
      expect(controller.error.value).toBe('');
      expect(waited).toBeGreaterThan(1);
    } finally {
      mounted.dispose();
      host.remove();
    }
  }
}, 300_000);
