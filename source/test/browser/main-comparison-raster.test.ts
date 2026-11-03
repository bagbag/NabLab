import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { ViewRaster } from '../../model/view-transform';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let host: HTMLDivElement | undefined;
let restoreBusyPredicate: (() => void) | undefined;
afterEach(() => {
  mounted?.dispose();
  restoreBusyPredicate?.();
  restoreBusyPredicate = undefined;
  vi.restoreAllMocks();
  host?.remove();
});

test('comparison measures its raster while playback continues', async () => {
  await page.viewport(1600, 1200);
  host = document.createElement('div');
  host.style.width = '1400px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('droplets', 17));
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.acceptedView.commit!.generation.tick).toBeGreaterThanOrEqual(7);
  const resize = vi.spyOn(controller, 'resizeComparison');
  const checkbox = Array.from(host.querySelectorAll('label'))
    .find((label) => label.textContent?.trim() === 'Compare')!
    .querySelector('input')!;
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.acceptedView.workspace.modes.living.comparison).not.toBeNull();
  await expect
    .poll(() =>
      resize.mock.calls.some(
        ([raster]) => typeof raster !== 'number' && raster.cssWidth > 300 && raster.cssHeight > 300,
      ),
    )
    .toBe(true);
  const stage = host.querySelector<HTMLElement>('[aria-label="Comparison field canvas"]')!;
  const bounds = stage.getBoundingClientRect();
  const last = resize.mock.calls.at(-1)!;
  expect((last[0] as ViewRaster).cssWidth).toBeCloseTo(bounds.width);
  expect((last[0] as ViewRaster).cssHeight).toBeCloseTo(bounds.height);
  expect(controller.workspace.value.playback.playing).toBe(true);
  expect(controller.error.value).toBe('');
});

test('pre-enabled comparison measures its raster without requiring UI idleness', async () => {
  await page.viewport(1600, 1200);
  host = document.createElement('div');
  host.style.width = '1400px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('droplets', 17));
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.acceptedView.commit!.generation.tick).toBeGreaterThanOrEqual(7);

  // Isolate the UI idle predicate while actual session commands and rendering continue.
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(controller.busy), 'value')!;
  Object.defineProperty(controller.busy, 'value', {
    configurable: true,
    get: () => true,
    set(value: boolean) {
      descriptor.set!.call(this, value);
    },
  });
  restoreBusyPredicate = () => {
    if (!Reflect.deleteProperty(controller.busy, 'value')) {
      throw Error('Could not restore the UI busy predicate');
    }
  };
  const attach = vi.spyOn(controller, 'attachComparison'),
    resize = vi.spyOn(controller, 'resizeComparison'),
    workspace = controller.workspace.value,
    mode = workspace.modes.living;
  if (mode.primary.kind !== 'scalar') {
    throw Error('This comparison fixture requires a scalar field');
  }
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: { ...mode, comparison: { ...mode.primary, shadingOverride: 'solid' } },
    },
  });
  await expect.poll(() => controller.acceptedView.workspace.modes.living.comparison).not.toBeNull();
  await expect.poll(() => attach.mock.calls.length).toBe(1);
  const stage = host.querySelector<HTMLElement>('[aria-label="Comparison field canvas"]')!;
  await expect.poll(() => stage.dataset.surfaceReady).toBe('true');
  await expect
    .poll(() =>
      resize.mock.calls.some(
        ([raster]) => typeof raster !== 'number' && raster.cssWidth > 300 && raster.cssHeight > 300,
      ),
    )
    .toBe(true);
  const bounds = stage.getBoundingClientRect(),
    last = resize.mock.calls.at(-1)!;
  expect((last[0] as ViewRaster).cssWidth).toBeCloseTo(bounds.width);
  expect((last[0] as ViewRaster).cssHeight).toBeCloseTo(bounds.height);
  expect(controller.workspace.value.playback.playing).toBe(true);
  expect(controller.error.value).toBe('');
});
