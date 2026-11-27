import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { layerOf, on } from '../../looks';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const key = (type: 'keydown' | 'keyup', init: KeyboardEventInit) =>
  window.dispatchEvent(new KeyboardEvent(type, { bubbles: true, ...init }));

test('Shift+digit pins by event.code, a tap restores the Look, and a hold peeks without restoring', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('charge-dance'));
  const controller = mounted.controller;
  await controller.ready;
  const particles = () => on(layerOf(controller.workspace.value.modes.living.views[0].look, 'ribbons'));
  // Let a frame draw, so the still is not the blank canvas of a scene that has not rendered yet.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const pinnedParticles = particles();

  // A French layout types '&' (or '1' with Shift) on Digit1; only the code counts.
  key('keydown', { code: 'Digit1', key: '1', shiftKey: true });
  key('keyup', { code: 'Digit1', key: '1', shiftKey: true });
  await expect.poll(() => host!.querySelectorAll('.snapshot-slot').length).toBe(1);
  // The slot appears immediately; the accepted post-submit capture supplies its image later.
  await expect.poll(() => host!.querySelector('.snapshot-slot img')).not.toBeNull();
  const still = host.querySelector<HTMLImageElement>('.snapshot-slot img');
  await still!.decode();
  const probe = document.createElement('canvas');
  probe.width = probe.height = 16;
  const context = probe.getContext('2d')!;
  context.drawImage(still!, 0, 0, 16, 16);
  expect(context.getImageData(0, 0, 16, 16).data.some((value, index) => index % 4 < 3 && value > 20)).toBe(
    true,
  );

  controller.handle({
    kind: 'look-settings',
    views: controller.viewSelection,
    changes: { layers: { ribbons: { hidden: pinnedParticles ? true : undefined } } },
  });
  await expect.poll(particles).toBe(!pinnedParticles);

  // Hold: the still shows over the canvas and the edited Look stays.
  key('keydown', { code: 'Digit1', key: '&' });
  await expect.poll(() => host!.querySelector('.snapshot-peek')).not.toBeNull();
  expect(particles()).toBe(!pinnedParticles);
  key('keyup', { code: 'Digit1', key: '&' });
  await expect.poll(() => host!.querySelector('.snapshot-peek')).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(particles()).toBe(!pinnedParticles);
  expect(controller.replacementPending.value).toBe(false);

  // Empty slot: nothing happens.
  key('keydown', { code: 'Digit5', key: '5' });
  key('keyup', { code: 'Digit5', key: '5' });

  // Tap: the pinned Look returns and Undo is cleared.
  key('keydown', { code: 'Digit1', key: '&' });
  key('keyup', { code: 'Digit1', key: '&' });
  await expect.poll(particles).toBe(pinnedParticles);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  expect(controller.canUndo).toBe(false);
  expect(host.querySelector('.snapshot-peek')).toBeNull();
});

test('with several views the still and the peek are of the view shown full window', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('charge-dance'));
  const controller = mounted.controller;
  await controller.ready;
  controller.handle({ kind: 'add-view' });
  await expect.poll(() => host!.querySelectorAll('.explorer-view-cell').length).toBe(2);
  key('keydown', { code: 'KeyF', key: 'f' });
  key('keyup', { code: 'KeyF', key: 'f' });
  await expect.poll(() => host!.querySelector('.explorer-view-cell:nth-child(2)[data-shown]')).not.toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  key('keydown', { code: 'Digit2', key: '@', shiftKey: true });
  key('keyup', { code: 'Digit2', key: '@', shiftKey: true });
  await expect.poll(() => host!.querySelectorAll('.snapshot-slot').length).toBe(1);
  // Pinning leaves the shown view as it is; a hold peeks inside that cell.
  key('keydown', { code: 'Digit2', key: '2' });
  await expect
    .poll(() => host!.querySelector('.explorer-view-cell[data-shown] .snapshot-peek'))
    .not.toBeNull();
  expect(host.querySelectorAll('.snapshot-peek').length).toBe(1);
  key('keyup', { code: 'Digit2', key: '2' });
});
