import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

/** Scene seconds the app runs a wind scene for. */
const SCENE_SECONDS = 3;

test('a wind scene runs in the app without the grid blowing up', async () => {
  const host = window.document.createElement('div');
  window.document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe('grid-lbm-wind-tunnel'));
  try {
    const controller = mounted.controller;
    await controller.ready;
    await expect
      .poll(() => controller.committed.value !== null && !controller.busy.value, { timeout: 20000 })
      .toBe(true);
    for (let now = 0, halted = false; now < SCENE_SECONDS * 1000 && !halted; now += 16) {
      await controller.frame(now);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      halted = controller.startedAgain.value !== undefined;
      expect(halted).toBe(false);
    }
    // The loop did advance the scene, not idle.
    expect(controller.committed.value!.time).toBeGreaterThan(SCENE_SECONDS * 0.9);
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 60_000);
