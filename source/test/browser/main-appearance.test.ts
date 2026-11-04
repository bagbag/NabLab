import { effect } from '@preact/signals';
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let host: HTMLDivElement | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
});

async function setup(scene: string) {
  const initial = initialMainRecipe(scene, 17);
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: {
      ...initial.workspace.modes,
      living: {
        ...initial.workspace.modes.living,
        look: { ...initial.workspace.modes.living.look, shading: 'heatmap' },
      },
    },
  };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await expect.poll(() => mounted!.controller.busy.value).toBe(false);
  return mounted.controller;
}

async function chooseShading(value: 'mix' | 'phase') {
  const select = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Shading'))!
    .querySelector('select')!;
  const option = select.querySelector<HTMLOptionElement>(`option[value="${value}"]`)!;
  expect(option.disabled).toBe(false);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  // Resolves when the worker presents the selected shading; the test timeout bounds a hung pipeline compile.
  await new Promise<void>((resolve) => {
    const stop = effect(() => {
      if (mounted!.controller.presentedScene('primary')?.workspace.modes.living.look.shading === value) {
        queueMicrotask(() => {
          stop();
          resolve();
        });
      }
    });
  });
  // The canvas shows a submitted frame only after the next frame boundary.
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  expect(mounted!.controller.error.value).toBe('');
}

function image() {
  return host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!.toDataURL();
}

test('main Source colors selection renders the accepted field', async () => {
  await setup('droplets');
  const heatmap = image();
  await chooseShading('mix');
  expect(image()).not.toBe(heatmap);
});

test('main Wave phase selection renders and advances native waves', async () => {
  const controller = await setup('waves');
  const heatmap = image();
  await chooseShading('phase');
  const phase = image();
  expect(phase).not.toBe(heatmap);
  const tick = controller.acceptedView.commit!.generation.tick;
  controller.handle({ kind: 'step' });
  await expect.poll(() => controller.acceptedView.commit!.generation.tick).toBe(tick + 1);
  expect(controller.error.value).toBe('');
  expect(image()).not.toBe(phase);
});

test('the Contours control switches the main view between Field contours and Marching squares', async () => {
  const initial = initialMainRecipe('charge-dance', 17);
  const living = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: {
      ...initial.workspace.modes,
      living: {
        ...living,
        look: { ...living.look, shading: 'heatmap', overlays: { ...living.look.overlays, contour: true } },
      },
    },
  };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await expect.poll(() => mounted!.controller.busy.value).toBe(false);
  const select = Array.from(host.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Contours'))!
    .querySelector('select')!;
  const shown = async (value: 'field' | 'marching-squares') => {
    await expect
      .poll(() => {
        const primary = mounted!.controller.presentedScene('primary')?.workspace.modes.living.primary;
        return primary?.kind === 'scalar' ? (primary.contourMode ?? 'field') : undefined;
      })
      .toBe(value);
    // The canvas shows a submitted frame only after the next frame boundary.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(mounted!.controller.error.value).toBe('');
    return image();
  };
  const choose = (value: 'field' | 'marching-squares') => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return shown(value);
  };
  const field = await shown('field');
  expect(await choose('marching-squares')).not.toBe(field);
  expect(await choose('field')).toBe(field);
});
