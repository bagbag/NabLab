import { effect } from '@preact/signals';
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { LookSettings } from '../../looks';
import type { ModeWorkspace } from '../../model/field-workspace';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';
import { viewRaster } from '../fixtures/view-raster';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let host: HTMLDivElement | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
});

/** The mode with view A's Look changed by `changes`. */
function withLook(mode: ModeWorkspace, changes: Partial<LookSettings>): ModeWorkspace {
  const [first, ...rest] = mode.views;
  return { ...mode, views: [{ ...first, look: { ...first.look, ...changes } }, ...rest] };
}

async function setup(scene: string) {
  const initial = initialMainRecipe(scene, 17);
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: {
      ...initial.workspace.modes,
      living: withLook(initial.workspace.modes.living, { shading: 'heatmap' }),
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
      if (mounted!.controller.presentedScene(0)?.workspace.modes.living.views[0].look.shading === value) {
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
      living: withLook(living, {
        shading: 'heatmap',
        overlays: { ...living.views[0].look.overlays, contour: true },
      }),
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
        const binding = mounted!.controller.presentedScene(0)?.workspace.modes.living.views[0].binding;
        return binding?.kind === 'scalar' ? (binding.contourMode ?? 'field') : undefined;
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
  const presented = () => controller.presentedScene(0)?.workspace.modes.living.views[0].look;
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
      const { width, height } = viewRaster(controller);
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

test('Offset rings and their count reach the presented Look and the picture, and turning them off restores it', async () => {
  const controller = await setup('droplets');
  const presented = () => controller.presentedScene(0)?.workspace.modes.living.views[0].look;
  const shown = async (done: () => boolean) => {
    await expect.poll(done).toBe(true);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(controller.error.value).toBe('');
    return image();
  };
  const canvas = host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!;
  const plain = await shown(() => {
    const { width, height } = viewRaster(controller);
    return width > 0 && canvas.width === width && canvas.height === height;
  });
  const box = () =>
    Array.from(host!.querySelectorAll('label'))
      .find((label) => label.textContent === 'Offset rings')!
      .querySelector('input')!;
  box().click();
  const ringed = await shown(() => presented()?.offsetRings === true);
  expect(ringed).not.toBe(plain);
  const countInput = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Ring count'))!
    .querySelector('input')!;
  countInput.value = '9';
  countInput.dispatchEvent(new Event('input', { bubbles: true }));
  expect(await shown(() => presented()?.offsetRingCount === 9)).not.toBe(ringed);
  box().click();
  expect(await shown(() => presented()?.offsetRings === false)).toBe(plain);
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
      const { width, height } = viewRaster(controller);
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
      .poll(() => controller.presentedScene(0)?.workspace.modes.living.views[0].look.particles === true)
      .toBe(on);
    return frame();
  };
  expect(particles.disabled).toBe(false);
  const bare = await show(false);
  expect(await step()).toBe(bare);
  // Trails draw one step behind, so a paused scene shows them from its second step.
  await show(true);
  const ribbons = await step();
  expect(ribbons).not.toBe(bare);
  expect(await step()).not.toBe(ribbons);
});

test('every ribbon control reaches the presented Look, and drawn ones change the picture at once', async () => {
  const initial = initialMainRecipe('field-vortex', 17);
  const living = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: { ...initial.workspace.modes, living: withLook(living, { bloom: true }) },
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
      const { width, height } = viewRaster(controller);
      return width > 0 && canvas.width === width && canvas.height === height;
    })
    .toBe(true);
  expect(living.views[0].look.particles).toBe(true);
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
  // A Flow has no slope to fall down.
  expect(Array.from((control('Ribbon follow') as HTMLSelectElement).options, ({ value }) => value)).toEqual([
    'even',
    'true',
  ]);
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
      .poll(() => controller.presentedScene(0)?.workspace.modes.living.views[0].look[key])
      .toBe(value);
    const after = await frame();
    if (drawn) {
      expect(after, label).not.toBe(before);
    }
  }
});

test('Fall on a slope offers its strength, sets swirl and speed aside and draws moving ribbons', async () => {
  const initial = initialMainRecipe('charge-dance', 17);
  const living = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: { ...initial.workspace.modes, living: withLook(living, { particles: true }) },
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
      const { width, height } = viewRaster(controller);
      return width > 0 && canvas.width === width && canvas.height === height;
    })
    .toBe(true);
  const control = (label: string) =>
    Array.from(host!.querySelectorAll('.mc-ribbons label'))
      .find((element) => element.textContent?.startsWith(label))
      ?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
  const presented = () => controller.presentedScene(0)?.workspace.modes.living.views[0].look;
  const set = async (label: string, value: string, key: 'ribbonFollow' | 'ribbonStrength', want: unknown) => {
    const input = control(label)!;
    input.value = value;
    input.dispatchEvent(
      new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
    );
    await expect.poll(() => presented()?.[key]).toBe(want);
  };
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
  expect(control('Ribbon fall strength')).toBeUndefined();
  expect(control('Ribbon birth')).toBeUndefined();
  await set('Ribbon follow', 'fall', 'ribbonFollow', 'fall');
  expect(control('Ribbon swirl')!.disabled).toBe(true);
  expect(control('Ribbon speed')!.disabled).toBe(true);
  await set('Ribbon fall strength', '3', 'ribbonStrength', 3);
  const birth = control('Ribbon birth') as HTMLSelectElement;
  birth.value = 'orbit';
  birth.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => presented()?.ribbonBirth).toEqual({ kind: 'orbit', sense: 1 });
  expect(control('Ribbon orbit sense')).toBeDefined();
  await step();
  await step();
  const ribbons = await step();
  // Ribbons at rest draw nothing, so only moving ones tell this paused frame from the same one without them.
  Array.from(host.querySelectorAll('label'))
    .find((label) => label.textContent === 'Particles')!
    .querySelector('input')!
    .click();
  await expect.poll(() => presented()?.particles).toBe(false);
  expect(await frame()).not.toBe(ribbons);
});

// A Flow and a slope: the start is a Ribbons setting, and the two tools place the point and the line.
test.each([
  ['a Flow', 'field-vortex'],
  ['a slope', 'charge-dance'],
])(
  'on %s the ribbon start is chosen in Layers, and the point and line tools place their positions',
  async (_, scene) => {
    const initial = initialMainRecipe(scene, 17);
    initial.workspace = {
      ...initial.workspace,
      playback: { playing: false, speed: 1 },
      modes: {
        ...initial.workspace.modes,
        living: withLook(initial.workspace.modes.living, { particles: true }),
      },
    };
    host = document.createElement('div');
    host.style.width = '1000px';
    document.body.append(host);
    mounted = mountMainExplorer(host, initial);
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    const look = () => controller.presentedScene(0)?.workspace.modes.living.views[0].look;
    const startSelect = Array.from(host.querySelectorAll('.mc-ribbons label'))
      .find((element) => element.textContent?.startsWith('Ribbon start'))!
      .querySelector('select')!;
    expect(Array.from(startSelect.options, ({ value }) => value)).toEqual([
      'random',
      'sources',
      'point',
      'line',
    ]);
    expect(startSelect.value).toBe('random');
    for (const choice of ['sources', 'point', 'line', 'random'] as const) {
      startSelect.value = choice;
      startSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await expect.poll(() => look()?.ribbonStart).toBe(choice);
    }

    const button = (name: string) =>
      Array.from(host!.querySelectorAll('button')).find((element) => element.textContent === name)!;
    const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas"]')!;
    await expect
      .poll(() => Math.abs(viewRaster(controller).cssWidth - stage.getBoundingClientRect().width))
      .toBeLessThan(1);
    const clickWorld = (x: number, y: number) => {
      const css = viewWorldToCss(
        createViewTransform(controller.acceptedView.workspace.camera, { ...viewRaster(controller) }),
        { x, y },
      );
      const bounds = stage.getBoundingClientRect();
      stage.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 91,
          button: 0,
          clientX: bounds.left + css.x,
          clientY: bounds.top + css.y,
        }),
      );
    };
    button('Ribbon point').click();
    await expect.poll(() => controller.workspace.value.tool).toBe('ribbon-point');
    clickWorld(0.23, 0.71);
    await expect.poll(() => look()?.ribbonStart).toBe('point');
    expect(look()!.ribbonPoint![0]).toBeCloseTo(0.23, 6);
    expect(look()!.ribbonPoint![1]).toBeCloseTo(0.71, 6);

    button('Ribbon line').click();
    await expect.poll(() => controller.workspace.value.tool).toBe('ribbon-line');
    clickWorld(0.2, 0.3);
    // One click only starts the line.
    expect(look()?.ribbonStart).toBe('point');
    clickWorld(0.8, 0.7);
    await expect.poll(() => look()?.ribbonStart).toBe('line');
    expect(look()!.ribbonLine![0][0]).toBeCloseTo(0.2, 6);
    expect(look()!.ribbonLine![1][1]).toBeCloseTo(0.7, 6);
    // The point stays where it was put, for when Point is chosen again.
    expect(look()!.ribbonPoint![0]).toBeCloseTo(0.23, 6);

    // With the ribbons off the tools stay greyed but offer to turn Particles on (covered by the fix test below).
    host.querySelectorAll('label').forEach((label) => {
      if (label.textContent === 'Particles') {
        label.querySelector('input')!.click();
      }
    });
    await expect.poll(() => look()?.particles).toBe(false);
    expect(button('Ribbon point').className).toBe('mc-fixable');
    expect(button('Ribbon line').className).toBe('mc-fixable');
  },
  30_000,
);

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
  const chosen = () => JSON.stringify(controller.workspace.value.modes.living.views[0].binding.output);
  const presented = () =>
    JSON.stringify(controller.presentedScene(0)?.workspace.modes.living.views[0].binding.output);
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

test('a greyed Ribbon point offers its fix: one click turns on Particles and picks the tool', async () => {
  const initial = initialMainRecipe('field-vortex', 17);
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: {
      ...initial.workspace.modes,
      living: withLook(initial.workspace.modes.living, { particles: false }),
    },
  };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const ribbon = () =>
    Array.from(host!.querySelectorAll('button')).find((element) => element.textContent === 'Ribbon point')!;
  expect(ribbon().disabled).toBe(false);
  expect(ribbon().getAttribute('aria-label')).toBe('Ribbon point: Turn on Particles');
  ribbon().click();
  await expect.poll(() => controller.workspace.value.tool).toBe('ribbon-point');
  await expect
    .poll(() => controller.presentedScene(0)?.workspace.modes.living.views[0].look.particles)
    .toBe(true);
  expect(ribbon().getAttribute('aria-label')).toBe('Ribbon point');
});

test('Edit marks the sources even when the Look hides them', async () => {
  const initial = initialMainRecipe('field-vortex', 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const look = () => controller.presentedScene(0)?.workspace.modes.living.views[0].look;
  const overlays = () => host!.querySelectorAll('canvas[aria-hidden="true"]').length;
  controller.handle({ kind: 'look-settings', views: [0], changes: { overlays: { markers: false } } });
  controller.handle({ kind: 'tool', tool: 'pan' });
  await expect.poll(() => look()?.overlays.markers).toBe(false);
  const without = overlays();
  controller.handle({ kind: 'tool', tool: 'edit' });
  await expect.poll(overlays).toBe(without + 1);
});
