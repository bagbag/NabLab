import { effect } from '@preact/signals';
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { layerOf, on, patchLook, type FieldDraw, type LookPatch } from '../../looks';
import { subjectContourMode, type MainWorkspace } from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { commitNumber } from '../fixtures/commit-number';
import { pickTool } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import { showPicker } from '../fixtures/show-picker';
import { viewRaster } from '../fixtures/view-raster';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let host: HTMLDivElement | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
});

/** The mode with view A's Look changed by `changes`. */
function withLook(workspace: MainWorkspace, changes: LookPatch): MainWorkspace {
  const [first, ...rest] = workspace.viewState.views;
  return {
    ...workspace,
    viewState: {
      ...workspace.viewState,
      views: [{ ...first, look: patchLook(first.look, changes) }, ...rest],
    },
  };
}

/** A control of the Look panel by its label (exact, or by prefix). */
const lookLabel = (text: string, exact = false) =>
  Array.from(host!.querySelectorAll('[aria-label="Look settings"] label')).find((label) =>
    exact ? label.textContent?.trim() === text : label.textContent?.startsWith(text),
  )!;
/** A layer row's switch; its controls render only while it is on. */
const rowSwitch = (row: string) =>
  Array.from(host!.querySelectorAll(`[aria-label="${row} layer"] label`))
    .find((label) => label.textContent?.trim() === row)!
    .querySelector('input')!;
async function turnRowOn(row: string) {
  if (!rowSwitch(row).checked) {
    rowSwitch(row).click();
    await expect.poll(() => rowSwitch(row).checked).toBe(true);
  }
}
const presentedLook = (controller: {
  presentedScene(view: number): { workspace: MainWorkspace } | undefined;
}) => controller.presentedScene(0)?.workspace.viewState.views[0].look;

async function setup(scene: string) {
  const initial = initialMainRecipe(scene, 17);
  initial.workspace = {
    ...withLook(initial.workspace, { layers: { field: { draw: 'palette', hidden: undefined } } }),
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted!.controller);
  return mounted.controller;
}

async function chooseShading(value: FieldDraw) {
  const select = lookLabel('Shading').querySelector('select')!;
  const option = select.querySelector<HTMLOptionElement>(`option[value="${value}"]`)!;
  expect(option.disabled).toBe(false);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  // Resolves when the session presents the selected shading; the test timeout bounds a hung pipeline compile.
  await new Promise<void>((resolve) => {
    const stop = effect(() => {
      if (layerOf(presentedLook(mounted!.controller)!, 'field')?.draw === value) {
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
  await chooseShading('source-colors');
  expect(image()).not.toBe(heatmap);
});

test('main Wave phase selection renders and advances native waves', async () => {
  const controller = await setup('waves');
  const heatmap = image();
  await chooseShading('wave-phase');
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
  initial.workspace = {
    ...withLook(initial.workspace, {
      layers: {
        field: { draw: 'palette', hidden: undefined },
        contours: { hidden: undefined, threshold: { hidden: undefined } },
      },
    }),
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted!.controller);
  const select = host.querySelector<HTMLSelectElement>('.explorer-contour select')!;
  const shown = async (value: 'field' | 'marching-squares') => {
    await expect
      .poll(() => {
        const view = mounted!.controller.presentedScene(0)?.workspace.viewState.views[0];
        return view && (subjectContourMode(view) ?? 'field');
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
  const box = (name: string) => lookLabel(name, true).querySelector('input')!;
  const presented = () => presentedLook(controller);
  const isOn = (name: 'Relief' | 'Bloom') => {
    const look = presented();
    return (
      look !== undefined && (name === 'Relief' ? on(layerOf(look, 'field')?.relief) : on(look.effects?.bloom))
    );
  };
  const toggle = async (name: 'Relief' | 'Bloom', want: boolean) => {
    await applied(controller);
    box(name).click();
    await expect.poll(() => isOn(name)).toBe(want);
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
  const relief = await toggle('Relief', true);
  expect(relief).not.toBe(plain);
  const both = await toggle('Bloom', true);
  expect(both).not.toBe(relief);
  expect(await toggle('Relief', false)).not.toBe(both);
  expect(await toggle('Bloom', false)).toBe(plain);
  await applied(controller);
  expect(box('Relief').disabled).toBe(false);
  await chooseShading('cyclic');
  await applied(controller);
  expect(box('Relief').disabled).toBe(true);
  Array.from(host!.querySelectorAll('button'))
    .find((button) => button.textContent === 'Use Heatmap')!
    .click();
  await expect.poll(() => layerOf(presentedLook(controller)!, 'field')?.draw).toBe('palette');
  await expect.poll(() => isOn('Relief')).toBe(true);
  expect(box('Bloom').disabled).toBe(false);
});

test('Offset rings and their count reach the presented Look and the picture, and turning them off restores it', async () => {
  const controller = await setup('droplets');
  const rings = () => {
    const look = presentedLook(controller);
    return look && layerOf(look, 'contours')?.rings;
  };
  const shown = async (done: () => boolean) => {
    await expect.poll(done).toBe(true);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(controller.error.value).toBe('');
    return image();
  };
  const canvas = host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!;
  const box = () => lookLabel('Offset rings', true).querySelector('input')!;
  // The Offset rings switch renders under the Contours row, which a user turns on first.
  await turnRowOn('Contours');
  await applied(controller);
  const plain = await shown(() => {
    const { width, height } = viewRaster(controller);
    return width > 0 && canvas.width === width && canvas.height === height;
  });
  box().click();
  const ringed = await shown(() => on(rings()));
  expect(ringed).not.toBe(plain);
  const countInput = lookLabel('Ring count').querySelector('input')!;
  commitNumber(countInput, '9');
  expect(await shown(() => rings()?.count === 9)).not.toBe(ringed);
  box().click();
  expect(await shown(() => !on(rings()))).toBe(plain);
});

test('Contours draw over a scene that paints the whole view itself, and leave it as it was', async () => {
  const initial = initialMainRecipe('magnet-table', 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  const picture = async (drawn: boolean) => {
    await expect.poll(() => on(layerOf(presentedLook(controller)!, 'contours'))).toBe(drawn);
    await applied(controller);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return image();
  };
  const table = await picture(false);
  rowSwitch('Contours').click();
  expect(await picture(true)).not.toBe(table);
  rowSwitch('Contours').click();
  expect(await picture(false)).toBe(table);
});

test('Ribbons draw on the Vortex flow velocity, moving where the bare field stays still', async () => {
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
  const particles = () => rowSwitch('Ribbons');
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
  const show = async (drawn: boolean) => {
    await applied(controller);
    if (particles().checked !== drawn) {
      particles().click();
    }
    await expect.poll(() => on(layerOf(presentedLook(controller)!, 'ribbons'))).toBe(drawn);
    return frame();
  };
  expect(particles().disabled).toBe(false);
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
  initial.workspace = {
    ...withLook(initial.workspace, { effects: { bloom: { hidden: undefined } } }),
    playback: { playing: false, speed: 1 },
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
  expect(on(layerOf(initial.workspace.viewState.views[0].look, 'ribbons'))).toBe(true);
  const control = (label: string) =>
    Array.from(host!.querySelectorAll('[aria-label="Ribbon settings"] label'))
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
    ['Ribbon follow', 'follow', 'even', false],
    ['Ribbon speed', 'speed', 2, false],
    ['Ribbon count', 'count', 600, true],
    ['Ribbon tail points', 'tail', 12, true],
    ['Ribbon width', 'width', 4, true],
    ['Ribbon opacity', 'opacity', 1, true],
    ['Ribbon lifetime', 'lifetime', 1, false],
    ['Ribbon swirl', 'swirl', 45, false],
    ['Ribbon color', 'coloring', 'single', true],
    ['Ribbon one color', 'color', '#ff0000', true],
    ['Ribbon glow', 'glow', 1, true],
  ] as const;
  // A Flow has no slope to fall down.
  expect(Array.from((control('Ribbon follow') as HTMLSelectElement).options, ({ value }) => value)).toEqual([
    'even',
    'true',
    'smoke',
    'capped',
  ]);
  for (const [label, key, value, drawn] of rows) {
    // A segment draws from a path's second step, so a few steps show ribbons after any start.
    for (let steps = 0; steps < 3; steps++) {
      await step();
    }
    const before = await frame();
    const input = control(label);
    expect(input.disabled, label).toBe(false);
    if (input instanceof HTMLInputElement && input.role === 'spinbutton') {
      commitNumber(input, String(value));
    } else {
      input.value = String(value);
      input.dispatchEvent(
        new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
      );
    }
    await expect.poll(() => layerOf(presentedLook(controller)!, 'ribbons')?.[key]).toBe(value);
    const after = await frame();
    if (drawn) {
      expect(after, label).not.toBe(before);
    }
  }
});

test('Fall on a slope offers its strength, sets swirl and speed aside and draws moving ribbons', async () => {
  const initial = initialMainRecipe('charge-dance', 17);
  initial.workspace = {
    ...withLook(initial.workspace, { layers: { ribbons: { hidden: undefined } } }),
    playback: { playing: false, speed: 1 },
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
    Array.from(host!.querySelectorAll('[aria-label="Ribbon settings"] label'))
      .find((element) => element.textContent?.startsWith(label))
      ?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
  const presented = () => {
    const look = presentedLook(controller);
    return look && layerOf(look, 'ribbons');
  };
  const set = async (label: string, value: string, key: 'follow' | 'strength', want: unknown) => {
    const input = control(label)!;
    if (input instanceof HTMLInputElement && input.role === 'spinbutton') {
      commitNumber(input, value);
    } else {
      input.value = value;
      input.dispatchEvent(
        new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
      );
    }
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
  await set('Ribbon follow', 'fall', 'follow', 'fall');
  expect(control('Ribbon swirl')!.disabled).toBe(true);
  expect(control('Ribbon speed')!.disabled).toBe(true);
  await set('Ribbon fall strength', '3', 'strength', 3);
  const birth = control('Ribbon birth') as HTMLSelectElement;
  birth.value = 'orbit';
  birth.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => presented()?.birth).toEqual({ kind: 'orbit', sense: 1 });
  expect(control('Ribbon orbit sense')).toBeDefined();
  await step();
  await step();
  const ribbons = await step();
  // Ribbons at rest draw nothing, so only moving ones tell this paused frame from the same one without them.
  rowSwitch('Ribbons').click();
  await expect.poll(() => on(presented())).toBe(false);
  expect(await frame()).not.toBe(ribbons);
});

// A Flow and a slope: the start is a Ribbons setting, and the two tools place the point and the line.
test.each([
  ['a Flow', 'field-vortex'],
  ['a slope', 'charge-dance'],
])(
  'on %s the ribbon start is chosen in the Ribbons row, and the point and line tools place their positions',
  async (_, scene) => {
    const initial = initialMainRecipe(scene, 17);
    initial.workspace = {
      ...withLook(initial.workspace, { layers: { ribbons: { hidden: undefined } } }),
      playback: { playing: false, speed: 1 },
    };
    host = document.createElement('div');
    host.style.width = '1000px';
    document.body.append(host);
    mounted = mountMainExplorer(host, initial);
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    const look = () => {
      const presented = presentedLook(controller);
      return presented && layerOf(presented, 'ribbons');
    };
    const startSelect = Array.from(host.querySelectorAll('[aria-label="Ribbon settings"] label'))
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
      await expect.poll(() => look()?.start).toBe(choice);
    }

    const button = (name: string) =>
      Array.from(host!.querySelectorAll('button')).find(
        (element) => element.getAttribute('aria-label') === name || element.textContent === name,
      )!;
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
    pickTool('r');
    await expect.poll(() => controller.workspace.value.tool).toBe('ribbon-point');
    clickWorld(0.23, 0.71);
    await expect.poll(() => look()?.start).toBe('point');
    expect(look()!.point![0]).toBeCloseTo(0.23, 6);
    expect(look()!.point![1]).toBeCloseTo(0.71, 6);

    pickTool('n');
    await expect.poll(() => controller.workspace.value.tool).toBe('ribbon-line');
    clickWorld(0.2, 0.3);
    // One click only starts the line.
    expect(look()?.start).toBe('point');
    clickWorld(0.8, 0.7);
    await expect.poll(() => look()?.start).toBe('line');
    expect(look()!.line![0][0]).toBeCloseTo(0.2, 6);
    expect(look()!.line![1][1]).toBeCloseTo(0.7, 6);
    // The point stays where it was put, for when Point is chosen again.
    expect(look()!.point![0]).toBeCloseTo(0.23, 6);

    // With the ribbons off the tool stays greyed but offers to turn Ribbons on (covered by the fix test below).
    rowSwitch('Ribbons').click();
    await expect.poll(() => on(look())).toBe(false);
    expect(button('Ribbon line').className).toBe('mc-fixable');
  },
  30_000,
);

// Scalar projections of a vector or complex root draw through art too, not only the root's own output.
test.each(['field-vortex', 'orbital-superposition'])('%s presents every Show output', async (scene) => {
  const initial = initialMainRecipe(scene, 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  // The panel rebuilds its controls when the output's kind changes.
  const picker = () => showPicker(host!);
  const others = picker()
    .options.filter(({ disabled }) => !disabled)
    .map(({ value }) => value)
    .filter((value) => value !== picker().value);
  expect(others.length).toBeGreaterThan(1);
  const { controller } = mounted;
  const chosen = () => JSON.stringify(controller.workspace.value.viewState.views[0].subject);
  const presented = () => JSON.stringify(controller.presentedScene(0)?.workspace.viewState.views[0].subject);
  for (const value of others) {
    await applied(controller);
    const before = chosen();
    picker().choose(value);
    await expect.poll(chosen).not.toBe(before);
    // Pinned here: a refused output rolls the workspace back, and the presented view would match that too.
    const wanted = chosen();
    await expect.poll(presented).toBe(wanted);
    await applied(controller);
    expect(chosen()).toBe(wanted);
    expect(controller.error.value).toBe('');
  }
});

test('a greyed Ribbon point offers its fix: one click turns on Ribbons and picks the tool', async () => {
  const initial = initialMainRecipe('field-vortex', 17);
  initial.workspace = {
    ...withLook(initial.workspace, { layers: { ribbons: { hidden: true } } }),
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  host.querySelector<HTMLElement>('[aria-label="More tools"]')!.click();
  const ribbon = () => host!.querySelector<HTMLButtonElement>('button[aria-label^="Ribbon point"]')!;
  await expect.poll(ribbon).not.toBeNull();
  expect(ribbon().disabled).toBe(false);
  expect(ribbon().getAttribute('aria-label')).toBe('Ribbon point: Turn on Ribbons');
  ribbon().click();
  await expect.poll(() => controller.workspace.value.tool).toBe('ribbon-point');
  await expect.poll(() => on(layerOf(presentedLook(controller)!, 'ribbons'))).toBe(true);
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
  const look = () => controller.presentedScene(0)?.workspace.viewState.views[0].look;
  const overlays = () => host!.querySelectorAll('canvas[aria-hidden="true"]').length;
  controller.handle({ kind: 'look-settings', views: [0], changes: { frame: { objects: undefined } } });
  controller.handle({ kind: 'tool', tool: 'pan' });
  await expect.poll(() => look()?.frame?.objects !== undefined).toBe(false);
  const without = overlays();
  controller.handle({ kind: 'tool', tool: 'edit' });
  await expect.poll(overlays).toBe(without + 1);
});

// fx-vtseo: a kept Look moves between a scalar and a Flow scene unchanged; a layer the subject cannot draw says why
// and draws again where it can.
test('Keep current look carries a Look across a scalar and a Flow scene', async () => {
  const controller = await setup('droplets');
  const fieldReason = () => host!.querySelector('[aria-label="Field layer"] .mc-reason')?.textContent ?? null;
  const open = async (id: string) => {
    controller.handle({ kind: 'scene', id });
    await expect
      .poll(() => controller.presentedScene(0)?.workspace.viewState.provenance)
      .toMatchObject({ id });
    await applied(controller);
  };
  controller.handle({ kind: 'keep-look', value: true });
  const kept = controller.workspace.value.viewState.views[0].look;
  expect(fieldReason()).toBeNull();

  await open('field-vortex');
  const flow = controller.workspace.value.viewState.views[0];
  expect(kindOf(flow.subject)).toBe('vector');
  // The kept heatmap stores the Flow's default reading, its speed, and draws it (docs/layered-view.md, Q4).
  expect(layerOf(flow.look, 'field')?.quantity).toEqual({ from: 'view', derive: [{ op: 'magnitude' }] });
  await expect.poll(fieldReason).toBeNull();
  expect(controller.error.value).toBe('');

  await open('droplets');
  // A scalar refuses the speed reading, so the Field reads the shown value again.
  expect(layerOf(controller.workspace.value.viewState.views[0].look, 'field')?.quantity).toBeUndefined();
  expect(layerOf(controller.workspace.value.viewState.views[0].look, 'field')?.draw).toBe(
    layerOf(kept, 'field')?.draw,
  );
  await expect.poll(fieldReason).toBeNull();
  expect(controller.error.value).toBe('');
});
