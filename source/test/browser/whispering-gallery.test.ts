import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const sceneId = 'grid-whispering-gallery';
const wave = { object: `${sceneId}-grid`, output: 'value' } as const;

test('the desktop gallery waits for its pulse, sends it again after a setting that restarts it, and waits after Replay', async () => {
  await page.viewport(1440, 900);
  const host = document.createElement('div');
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  const playback = page.getByRole('region', { name: 'Playback' });
  try {
    await controller.ready;
    await applied(controller);
    await page.getByRole('button', { name: 'All scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Whispering gallery');
    const start = performance.now();
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.provenance)
      .toMatchObject({ id: sceneId });
    expect(controller.acceptedView.workspace.viewState.views[0]?.subject).toEqual(wave);
    expect(controller.acceptedView.workspace.playback.playing).toBe(true);
    expect(controller.outputAvailable({ object: wave.object, output: 'density' })).toBe(true);
    const time = () => controller.committed.value?.time ?? 0,
      highest = () => controller.getQuantityControls(0, wave)?.statistics.max ?? 0;
    await expect.poll(time).toBeGreaterThan(3);
    expect(highest()).toBe(0);
    await page.getByRole('button', { name: 'Send a wave', exact: true }).click();
    await expect.poll(highest, { timeout: 5_000 }).toBeGreaterThan(0.08);
    controller.handle({ kind: 'restart-time', mode: 'keep' });
    await expect.poll(time, { interval: 20 }).toBeLessThan(1.5);
    await expect.poll(highest, { timeout: 5_000 }).toBeGreaterThan(0.08);
    const launch = controller.committed.value!.time;
    const launchMs = Math.round(performance.now() - start);
    expect(launch).toBeGreaterThan(0);
    expect(launch).toBeLessThan(10);
    await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(19);
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await applied(controller);
    expect(controller.acceptedView.workspace.playback.playing).toBe(false);
    await expect
      .poll(() => controller.getQuantityControls(0, wave)?.statistics.max ?? 0)
      .toBeGreaterThan(0.1);
    const played = controller.committed.value!.time;
    console.info('GALLERY_MOUNTED', {
      launch,
      launchMs,
      played,
      elapsedMs: Math.round(performance.now() - start),
    });
    await page.screenshot({ path: browserScreenshotPath('whispering-gallery.png'), element: host });

    await playback.getByRole('button', { name: 'Replay', exact: true }).click();
    await expect.poll(() => controller.committed.value?.time).toBe(0);
    await applied(controller);
    expect(await controller.readValueAt(0, [0.79, 0.5])).toBe(0);
    await playback.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(time).toBeGreaterThan(3);
    expect(highest()).toBe(0);
    expect(controller.error.value).toBe('');
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 45_000);
