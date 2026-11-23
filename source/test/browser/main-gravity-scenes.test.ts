import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldGroupDefinition } from '../../model/field-document';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const browser = navigator.userAgent.includes('Firefox') ? 'firefox' : 'chromium';

test('every gravity scene opens from the Scene menu, plays and moves its bodies', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  for (const id of [
    'gravity-solar-system',
    'gravity-binary-stars',
    'gravity-figure-eight',
    'gravity-slingshot',
    'gravity-lagrange',
    'gravity-sandbox',
  ]) {
    controller.handle({ kind: 'scene', id });
    await expect.poll(() => controller.workspace.value.modes.living.provenance).toMatchObject({ id });
    expect(controller.workspace.value.playback.playing).toBe(true);
    const view = controller.workspace.value.modes.living.views[0].id;
    await expect
      .poll(() => controller.getDisplayControls(view)?.statistics.available, { timeout: 15_000 })
      .toBe(true);
    const living = controller.acceptedView.document.root.children.find((node) => node.id === '$living');
    const system = (living as FieldGroupDefinition).children[0] as FieldGroupDefinition;
    expect(system.memberMotion.mode, id).toBe('gravity');
    if (id === 'gravity-sandbox') {
      expect(system.children).toHaveLength(1);
    }
    if (id === 'gravity-slingshot') {
      expect(controller.workspace.value.playback.loop).toBe(5);
    }
    // The last body is a planet, a star or a test particle, which crosses 0.01 world within 4 s.
    const moving = system.children.at(-1)!;
    const x0 = moving.frame.x,
      y0 = moving.frame.y;
    const start = controller.committed.value!.time;
    await expect.poll(() => controller.committed.value!.time, { timeout: 20_000 }).toBeGreaterThan(start + 4);
    expect(controller.error.value, id).toBe('');
    const pose = controller.committed.value!.poses[moving.id].frame;
    if (id !== 'gravity-sandbox') {
      expect(Math.hypot(pose.x - x0, pose.y - y0), id).toBeGreaterThan(0.01);
    }
    // Each scene's picture, for judging by eye (test-results/screenshots).
    await page.screenshot({
      path: `../../../test-results/screenshots/${browser}-${id}.png`,
      element: host.querySelector('canvas')!,
    });
  }
}, 240_000);
