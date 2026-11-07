import { effect } from '@preact/signals';
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';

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
  await applied(mounted!.controller);
  return mounted.controller;
}

async function chooseShading(value: 'mix' | 'phase' | 'direction') {
  const select = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Shading'))!
    .querySelector('select')!;
  const option = select.querySelector<HTMLOptionElement>(`option[value="${value}"]`)!;
  expect(option.disabled).toBe(false);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  // Resolves when the session presents the selected shading; the test timeout bounds a hung pipeline compile.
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
  const tick = controller.acceptedView.commit!.generation.update;
  controller.handle({ kind: 'step' });
  await expect.poll(() => controller.acceptedView.commit!.generation.update).toBe(tick + 1);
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
  await applied(mounted!.controller);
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

test('Relief and Bloom change the picture, and Relief waits for a shading it can light', async () => {
  const controller = await setup('droplets');
  const box = (name: string) =>
    Array.from(host!.querySelectorAll('label'))
      .find((label) => label.textContent === name)!
      .querySelector('input')!;
  const presented = () => controller.presentedScene('primary')?.workspace.modes.living.look;
  const toggle = async (name: 'Relief' | 'Bloom', key: 'relief' | 'bloom', on: boolean) => {
    await applied(controller);
    box(name).click();
    await expect.poll(() => presented()?.[key] === true).toBe(on);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(controller.error.value).toBe('');
    return image();
  };
  // The baseline must be the resized frame, not the first one drawn before the measured raster commits.
  const canvas = host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!;
  await expect
    .poll(() => {
      const { width, height } = controller.raster.value;
      return width > 0 && canvas.width === width && canvas.height === height;
    })
    .toBe(true);
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const plain = image();
  const relief = await toggle('Relief', 'relief', true);
  expect(relief).not.toBe(plain);
  const both = await toggle('Bloom', 'bloom', true);
  expect(both).not.toBe(relief);
  expect(await toggle('Relief', 'relief', false)).not.toBe(both);
  expect(await toggle('Bloom', 'bloom', false)).toBe(plain);
  await applied(controller);
  expect(box('Relief').disabled).toBe(false);
  await chooseShading('direction');
  await applied(controller);
  expect(box('Relief').disabled).toBe(true);
  expect(box('Bloom').disabled).toBe(false);
});

test('Particles draw ribbons on the Vortex flow velocity, moving where the bare field stays still', async () => {
  const initial = initialMainRecipe('field-vortex', 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  // Compare resized frames only, not one drawn before the measured raster commits.
  const canvas = host.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!;
  await expect
    .poll(() => {
      const { width, height } = controller.raster.value;
      return width > 0 && canvas.width === width && canvas.height === height;
    })
    .toBe(true);
  const particles = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent === 'Particles')!
    .querySelector('input')!;
  const frame = async () => {
    await applied(controller);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(controller.error.value).toBe('');
    return image();
  };
  const step = async () => {
    const tick = controller.acceptedView.commit!.generation.update;
    controller.handle({ kind: 'step' });
    await expect.poll(() => controller.acceptedView.commit!.generation.update).toBe(tick + 1);
    return frame();
  };
  const show = async (on: boolean) => {
    await applied(controller);
    if (particles.checked !== on) {
      particles.click();
    }
    await expect
      .poll(() => controller.presentedScene('primary')?.workspace.modes.living.look.particles === true)
      .toBe(on);
    return frame();
  };
  expect(particles.disabled).toBe(false);
  const bare = await show(false);
  expect(await step()).toBe(bare);
  const ribbons = await show(true);
  expect(ribbons).not.toBe(bare);
  expect(await step()).not.toBe(ribbons);
});

test('every ribbon control reaches the presented Look, and drawn ones change the picture at once', async () => {
  const initial = initialMainRecipe('field-vortex', 17);
  const living = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: { ...initial.workspace.modes, living: { ...living, look: { ...living.look, bloom: true } } },
  };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  const canvas = host.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!;
  await expect
    .poll(() => {
      const { width, height } = controller.raster.value;
      return width > 0 && canvas.width === width && canvas.height === height;
    })
    .toBe(true);
  expect(living.look.particles).toBe(true);
  const control = (label: string) =>
    Array.from(host!.querySelectorAll('.mc-ribbons label'))
      .find((element) => element.textContent?.startsWith(label))!
      .querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
  const frame = async () => {
    await applied(controller);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(controller.error.value).toBe('');
    return image();
  };
  const step = async () => {
    const tick = controller.acceptedView.commit!.generation.update;
    controller.handle({ kind: 'step' });
    await expect.poll(() => controller.acceptedView.commit!.generation.update).toBe(tick + 1);
  };
  // Settings that only move particles show on later steps; the rest redraw the paused frame at once, a new count
  // or tail by starting the ribbons over.
  const rows = [
    ['Ribbon follow', 'ribbonFollow', 'even', false],
    ['Ribbon speed', 'ribbonSpeed', 2, false],
    ['Ribbon count', 'ribbonCount', 600, true],
    ['Ribbon tail points', 'ribbonTail', 12, true],
    ['Ribbon width', 'ribbonWidth', 4, true],
    ['Ribbon opacity', 'ribbonOpacity', 1, true],
    ['Ribbon lifetime', 'ribbonLifetime', 1, false],
    ['Ribbon swirl', 'ribbonSwirl', 45, false],
    ['Ribbon color', 'ribbonColoring', 'single', true],
    ['Ribbon one color', 'ribbonColor', '#ff0000', true],
    ['Ribbon glow', 'ribbonGlow', 1, true],
  ] as const;
  for (const [label, key, value, drawn] of rows) {
    // A segment draws from a path's second step, so a few steps show ribbons after any start.
    for (let steps = 0; steps < 3; steps++) {
      await step();
    }
    const before = await frame();
    const input = control(label);
    expect(input.disabled, label).toBe(false);
    input.value = String(value);
    input.dispatchEvent(
      new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
    );
    await expect
      .poll(() => controller.presentedScene('primary')?.workspace.modes.living.look[key])
      .toBe(value);
    const after = await frame();
    if (drawn) {
      expect(after, label).not.toBe(before);
    }
  }
});

// Scalar projections of a vector or complex root draw through art too, not only the root's own output.
test.each(['field-vortex', 'orbital-superposition'])('%s presents every Preview output', async (scene) => {
  const initial = initialMainRecipe(scene, 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  // The panel rebuilds its controls when the output's kind changes.
  const select = () =>
    Array.from(host!.querySelectorAll('label'))
      .find((label) => label.textContent?.startsWith('Preview output'))!
      .querySelector('select')!;
  const others = Array.from(select().options)
    .map(({ value }) => value)
    .filter((value) => value !== select().value);
  expect(others.length).toBeGreaterThan(1);
  const { controller } = mounted;
  const chosen = () => JSON.stringify(controller.workspace.value.modes.living.primary.output);
  const presented = () =>
    JSON.stringify(controller.presentedScene('primary')?.workspace.modes.living.primary.output);
  for (const value of others) {
    // The select ignores changes while busy.
    await applied(controller);
    const before = chosen();
    select().value = value;
    select().dispatchEvent(new Event('change', { bubbles: true }));
    await expect.poll(chosen).not.toBe(before);
    // Pinned here: a refused output rolls the workspace back, and the presented view would match that too.
    const wanted = chosen();
    await expect.poll(presented).toBe(wanted);
    await applied(controller);
    expect(chosen()).toBe(wanted);
    expect(controller.error.value).toBe('');
  }
});
