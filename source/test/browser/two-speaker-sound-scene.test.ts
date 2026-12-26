import { expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { descendants } from '../../app/output-choices';
import { viewWorldToCss } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

test('reversing one speaker cancels the sound at the equidistant microphone', async () => {
  await page.viewport(1440, 900);
  const host = document.createElement('div');
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  const playback = page.getByRole('region', { name: 'Playback' });
  const play = playback.getByRole('button', { name: 'Play', exact: true });
  const point = [0.5, 0.75] as const;
  try {
    await controller.ready;
    await page.getByRole('button', { name: 'All scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Two speakers in open air');
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.provenance)
      .toMatchObject({ id: 'grid-sound-two-speakers' });
    await expect.poll(() => controller.presentedScene(0)?.view.camera.zoom).toBe(0.4);
    // Running when opened; the probe is placed in silence.
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await playback.getByRole('button', { name: 'Replay', exact: true }).click();
    await expect.poll(() => controller.committed.value?.time).toBe(0);
    await expect.element(play).toBeVisible();

    const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas"]')!;
    await page.getByRole('button', { name: 'Probe', exact: true }).click();
    await applied(controller);
    const css = viewWorldToCss(controller.presentedScene(0)!.view, { x: point[0], y: point[1] });
    const bounds = stage.getBoundingClientRect();
    stage.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerId: 92,
        clientX: bounds.left + css.x,
        clientY: bounds.top + css.y,
      }),
    );
    await applied(controller);
    const probe = controller.acceptedView.workspace.probes.point!;
    expect(probe.position[0]).toBeCloseTo(point[0], 3);
    expect(probe.position[1]).toBeCloseTo(point[1], 3);

    const measure = async (name: string) => {
      await play.click();
      await expect.poll(() => controller.committed.value?.time, { timeout: 30_000 }).toBeGreaterThan(11);
      await playback.getByRole('button', { name: 'Pause', exact: true }).click();
      await applied(controller);
      controller.captureProbes();
      const generation = controller.committed.value!.generation;
      await expect.poll(() => controller.pointReading.value?.generation).toEqual(generation);
      const microphone = controller.pointReading.value!.value;
      const offAxis = await controller.readValueAt(0, [0.625, point[1]]);
      await page.screenshot({ path: browserScreenshotPath(`sound-${name}.png`), element: stage });
      if (microphone === null || offAxis === null) {
        throw Error('The Sound probe did not return the two mean-square pressure readings');
      }
      return { microphone, offAxis };
    };

    const inPhase = await measure('reinforcement');
    await page.getByRole('tab', { name: 'Objects', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Right speaker', exact: true }).click();
    const amplitude = page.getByRole('spinbutton', { name: 'Amplitude real', exact: true });
    await amplitude.fill('-0.25');
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => {
        const right = descendants(controller.acceptedView.document.root).find(
          ({ name }) => name === 'Right speaker',
        );
        return right?.kind === 'complex-field' && right.producer.kind === 'emitter'
          ? right.producer.amplitude
          : null;
      })
      .toEqual([-0.25, 0]);
    await playback.getByRole('button', { name: 'Replay', exact: true }).click();
    await expect.poll(() => controller.committed.value?.time).toBe(0);
    expect(await controller.readValueAt(0, point)).toBe(0);
    const reversed = await measure('cancellation');

    console.info('SOUND_TWO_SPEAKERS', JSON.stringify({ inPhase, reversed }));
    expect(inPhase.microphone).toBeGreaterThan(1e-3);
    expect(reversed.microphone).toBeLessThan(inPhase.microphone * 0.01);
    expect(reversed.offAxis).toBeGreaterThan(inPhase.microphone * 0.05);
    expect(controller.error.value).toBe('');
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 90_000);
