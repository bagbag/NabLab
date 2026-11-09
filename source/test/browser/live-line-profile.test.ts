import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('on a playing wave scene the line profile moves with ghosts and freezes on Pause', async () => {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe('waves');
  recipe.workspace = { ...recipe.workspace, playback: { playing: true, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.committed.value !== null, { timeout: 20000 }).toBe(true);

  controller.setProbes({
    point: null,
    line: { view: 0, start: [0.1, 0.5], end: [0.9, 0.5] },
    recording: false,
  });
  controller.handle({ kind: 'tool', tool: 'inspect' } as never);
  const tab = Array.from(host.querySelectorAll<HTMLElement>('[role=tab]')).find(
    (candidate) => candidate.textContent === 'X-ray',
  )!;
  tab.click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');

  await expect.poll(() => controller.lineReading.value?.ghosts.length, { timeout: 20000 }).toBeGreaterThan(1);
  await expect
    .poll(() => host!.querySelector('#field-probe-line-profile')?.getAttribute('data-ghosts'))
    .not.toBe('0');
  const first = controller.lineReading.value!.time;
  await expect.poll(() => controller.lineReading.value!.time, { timeout: 20000 }).toBeGreaterThan(first);
  expect(controller.lineReading.value!.ghosts.length).toBeLessThanOrEqual(4);

  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent === 'Pause')!
    .click();
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
  await expect.poll(() => !controller.busy.value).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const frozen = controller.lineReading.value!.time;
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(controller.lineReading.value!.time).toBe(frozen);
});
