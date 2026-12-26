import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { pickTool } from '../fixtures/explorer-shell';
import { viewRaster } from '../fixtures/view-raster';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const button = (name: string) => {
  const found = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name,
  );
  if (!found) {
    throw Error(`Missing button '${name}'`);
  }
  return found;
};
const press = (key: string) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

async function mount(width: number, height: number) {
  await page.viewport(width, height);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await expect.poll(() => mounted!.controller.available.value).toBe(true);
  await expect.poll(() => viewRaster(mounted!.controller).cssWidth).toBeGreaterThan(0);
  return mounted.controller;
}

test('desktop Zen hides shell controls and pointer exit restores focus and the same stage', async () => {
  const controller = await mount(1280, 900);
  const stage = host!.querySelector('.explorer-view-grid');
  button('Hide controls').click();

  await expect.poll(() => host!.querySelector('.main-explorer')?.getAttribute('data-zen')).toBe('true');
  const exit = button('Show controls');
  expect(document.activeElement).toBe(exit);
  expect(host!.querySelector('.explorer-view-grid')).toBe(stage);
  expect(getComputedStyle(host!.querySelector('.explorer-toolbar')!).display).toBe('none');
  expect(getComputedStyle(host!.querySelector('.explorer-bottom')!).display).toBe('none');

  exit.click();
  await expect.poll(() => host!.querySelector('.main-explorer')?.hasAttribute('data-zen')).toBe(false);
  expect(document.activeElement).toBe(button('Hide controls'));
  expect(host!.querySelector('.explorer-view-grid')).toBe(stage);
  expect(controller.error.value).toBe('');
});

test('narrow Zen fills the window and Escape exits before cancelling the armed Add', async () => {
  const controller = await mount(390, 844);
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  pickTool('e');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  button('Charge').click();
  button('Play').click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(true);
  const camera = JSON.stringify(controller.workspace.value.camera);
  controller.error.value = 'GPU operation failed';

  button('Hide controls').click();
  await expect.poll(() => host!.querySelector('.main-explorer')?.getAttribute('data-zen')).toBe('true');
  const bounds = stage.getBoundingClientRect();
  expect([bounds.left, bounds.top, bounds.width, bounds.height]).toEqual([0, 0, 390, 844]);
  expect(button('Show controls').getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
  expect(host!.querySelector('.explorer-error')!.getBoundingClientRect().width).toBeGreaterThan(0);
  expect(controller.placement.value).toBe('blob');

  press('Escape');
  await expect.poll(() => host!.querySelector('.main-explorer')?.hasAttribute('data-zen')).toBe(false);
  expect(controller.placement.value).toBe('blob');
  expect(controller.workspace.value.playback.playing).toBe(true);
  expect(JSON.stringify(controller.workspace.value.camera)).toBe(camera);
  expect(document.activeElement).toBe(button('Hide controls'));
});
