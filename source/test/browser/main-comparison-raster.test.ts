import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { patchLook } from '../../looks';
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

/** B's resizes (surface 1), raster first. */
const resizesOfB = (resize: { mock: { calls: unknown[][] } }) =>
  resize.mock.calls.filter(([surface]) => surface === 1).map(([, raster]) => raster as ViewRaster | number);

/** The stage may settle after the first measurement, so the contract is that the raster catches up with it. */
async function expectRasterMatchesStage(resize: { mock: { calls: unknown[][] } }, stage: HTMLElement) {
  const difference = () => {
    const bounds = stage.getBoundingClientRect(),
      raster = resizesOfB(resize).at(-1) as ViewRaster;
    return Math.max(Math.abs(raster.cssWidth - bounds.width), Math.abs(raster.cssHeight - bounds.height));
  };
  await expect.poll(difference).toBeLessThan(0.005);
}

test('an added view measures its raster while playback continues', async () => {
  await page.viewport(1600, 1200);
  host = document.createElement('div');
  host.style.width = '1400px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('droplets', 17));
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.acceptedView.commit!.generation.update).toBeGreaterThanOrEqual(7);
  const resize = vi.spyOn(controller, 'resizeView');
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent === 'Add view')!
    .click();
  await expect.poll(() => controller.acceptedView.workspace.modes.living.views).toHaveLength(2);
  await expect
    .poll(() =>
      resizesOfB(resize).some(
        (raster) => typeof raster !== 'number' && raster.cssWidth > 300 && raster.cssHeight > 300,
      ),
    )
    .toBe(true);
  const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas B"]')!;
  await expectRasterMatchesStage(resize, stage);
  expect(controller.workspace.value.playback.playing).toBe(true);
  expect(controller.error.value).toBe('');
});

test('a second view present from the start measures its raster without requiring UI idleness', async () => {
  await page.viewport(1600, 1200);
  host = document.createElement('div');
  host.style.width = '1400px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('droplets', 17));
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.acceptedView.commit!.generation.update).toBeGreaterThanOrEqual(7);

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
  const attach = vi.spyOn(controller, 'attachView'),
    resize = vi.spyOn(controller, 'resizeView'),
    workspace = controller.workspace.value,
    mode = workspace.modes.living,
    a = mode.views[0];
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: {
        ...mode,
        views: [
          a,
          {
            ...a,
            id: 1,
            look: patchLook(a.look, { layers: { field: { draw: 'threshold-fill' } } }),
            lookId: 'custom',
          },
        ],
      },
    },
  });
  await expect.poll(() => controller.acceptedView.workspace.modes.living.views).toHaveLength(2);
  await expect.poll(() => attach.mock.calls.filter(([surface]) => surface === 1).length).toBe(1);
  const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas B"]')!;
  await expect.poll(() => stage.dataset.surfaceReady).toBe('true');
  await expect
    .poll(() =>
      resizesOfB(resize).some(
        (raster) => typeof raster !== 'number' && raster.cssWidth > 300 && raster.cssHeight > 300,
      ),
    )
    .toBe(true);
  await expectRasterMatchesStage(resize, stage);
  expect(controller.workspace.value.playback.playing).toBe(true);
  expect(controller.error.value).toBe('');
});
