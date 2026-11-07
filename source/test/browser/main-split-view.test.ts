import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { decodeExplorerRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import type { ArtContourMode } from '../../model/field-workspace';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => closeMount());

function closeMount() {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
}

const frames = (count = 2) =>
  new Promise<void>((resolve) => {
    const step = (left: number) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
    step(count);
  });

/** A look that draws the threshold line, the part a contour mode changes. */
function contoured() {
  const initial = initialMainRecipe();
  const living = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: { ...living, look: { ...living.look, overlays: { ...living.look.overlays, contour: true } } },
    },
  };
  return initial;
}

async function mount(width = 1600, initial = initialMainRecipe()) {
  await page.viewport(width, 900);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  await expect.poll(() => controller.presentedScene('primary')?.view.raster.cssWidth).toBeGreaterThan(0);
  return controller;
}

const grid = () => host!.querySelector<HTMLElement>('.explorer-view-grid')!;
const stageA = () => host!.querySelector<HTMLElement>('[aria-label="Field canvas"]')!;
const stageB = () => host!.querySelector<HTMLElement>('[aria-label="Comparison field canvas"]')!;
const isHidden = (element: HTMLElement) => getComputedStyle(element).visibility === 'hidden';
const panel = () => host!.querySelector<HTMLElement>('.explorer-floating-panel')!;
const namedButton = (name: string) =>
  Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === name)!;
const contourSelect = (label: string) =>
  Array.from(host!.querySelectorAll('label'))
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.querySelector('select') ?? null;
const toast = () => host!.querySelector('.explorer-toast')!.textContent;

function change(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Compare on through the real control. */
async function compare(controller: MainController) {
  const checkbox = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.trim() === 'Compare')!
    .querySelector('input')!;
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.workspace.value.modes.living.comparison).not.toBeNull();
  await settled(controller);
}

/** Every visible side has presented a frame at its stage's current size. */
async function settled(controller: MainController) {
  const sides = [
    ['primary', stageA],
    ['comparison', stageB],
  ] as const;
  await expect
    .poll(() =>
      sides.every(([surface, stage]) => {
        const bounds = stage().getBoundingClientRect(),
          raster = controller.presentedScene(surface)?.submitted.raster;
        return (
          getComputedStyle(stage()).visibility === 'hidden' ||
          (raster &&
            Math.abs(raster.cssWidth - bounds.width) < 0.5 &&
            Math.abs(raster.cssHeight - bounds.height) < 0.5)
        );
      }),
    )
    .toBe(true);
  await frames();
}

/** The contour mode of the workspace a side's last presented frame was accepted under. */
function presentedContourMode(controller: MainController, side: 'primary' | 'comparison') {
  const view = controller.presentedScene(side)?.workspace.modes.living[side];
  return (view?.kind === 'scalar' ? view.contourMode : undefined) ?? 'field';
}

async function picture(element: HTMLElement) {
  const base64 = await page.screenshot({ element, save: false });
  const bitmap = await createImageBitmap(
    new Blob(
      [Uint8Array.from(atob(base64.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))],
      { type: 'image/png' },
    ),
  );
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height),
    context = canvas.getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height);
}

/** Pixels that differ in the middle rows, clear of the tag, the tool strip and the dock laid over the stage. */
function differing(a: ImageData, b: ImageData) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let count = 0;
  for (let y = Math.floor(a.height * 0.25); y < Math.floor(a.height * 0.65); y++) {
    for (let x = 0; x < a.width; x++) {
      const at = (y * a.width + x) * 4;
      if (
        Math.max(...[0, 1, 2].map((channel) => Math.abs(a.data[at + channel] - b.data[at + channel]))) > 8
      ) {
        count++;
      }
    }
  }
  return count;
}

const press = (init: KeyboardEventInit & { target?: EventTarget }) => {
  const { target = document.body, ...rest } = init;
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...rest });
  target.dispatchEvent(event);
  return event;
};

test('each side draws its own contour mode and keeps it through a recipe save and reopen', async () => {
  const controller = await mount(1600, contoured());
  expect(contourSelect('Contours')).not.toBeNull();
  await compare(controller);
  await expect.poll(() => [contourSelect('Contours A'), contourSelect('Contours B')]).not.toContain(null);

  // Compare opens B with A's shading and the other contour mode, and the pictures differ by that alone.
  const look = controller.workspace.value.modes.living.look;
  const opened = controller.workspace.value.modes.living;
  expect(opened.comparison).not.toHaveProperty('shadingOverride');
  expect(opened.comparison).toMatchObject({ contourMode: 'marching-squares' });
  expect(opened.primary).not.toMatchObject({ contourMode: 'marching-squares' });
  expect(contourSelect('Comparison shading')!.value).toBe(look.shading);
  expect(contourSelect('Contours A')!.value).toBe('field');
  expect(contourSelect('Contours B')!.value).toBe('marching-squares');
  // Wait on the draws, then screenshot once: a screenshot under load can outlast a poll's deadline.
  const difference = async (a: ArtContourMode, b: ArtContourMode) => {
    await expect
      .poll(() => (['primary', 'comparison'] as const).map((side) => presentedContourMode(controller, side)))
      .toEqual([a, b]);
    await settled(controller);
    return differing(await picture(stageA()), await picture(stageB()));
  };
  expect(await difference('field', 'marching-squares')).toBeGreaterThan(200);

  // Same contour mode on both: the same picture.
  change(contourSelect('Contours B')!, 'field');
  expect(await difference('field', 'field')).toBeLessThan(20);

  // The other way round, so neither side's mode can be a default that survives by accident.
  change(contourSelect('Contours A')!, 'marching-squares');
  change(contourSelect('Contours B')!, 'field');
  await expect
    .poll(() => controller.workspace.value.modes.living.primary)
    .toMatchObject({ contourMode: 'marching-squares' });
  expect(controller.workspace.value.modes.living.comparison).toMatchObject({ contourMode: 'field' });

  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeExplorerRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  expect(decoded.kind).toBe('field-v2');
  closeMount();
  const reopened = await mount(1600, {
    document: decoded.document,
    workspace: decoded.workspace,
  } as ReturnType<typeof initialMainRecipe>);
  expect(reopened.workspace.value.modes.living.primary).toMatchObject({ contourMode: 'marching-squares' });
  expect(reopened.workspace.value.modes.living.comparison).toMatchObject({ contourMode: 'field' });
  await expect.poll(() => contourSelect('Contours A')?.value).toBe('marching-squares');
  expect(contourSelect('Contours B')!.value).toBe('field');
});

test('flip shows the other side in the same place on the same camera, and a pan or zoom moves both', async () => {
  const controller = await mount(1600, contoured());
  await compare(controller);
  const workspace = controller.workspace.value;
  const recipe = () => {
    const snapshot = controller.snapshotForRecipe();
    return encodeFieldRecipe(snapshot.document, snapshot.workspace);
  };
  const before = recipe();
  const undoable = controller.canUndo;
  expect(grid().dataset.layout).toBe('split');

  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('a');
  expect(toast()).toBe('Showing A');
  await settled(controller);
  const placeA = stageA().getBoundingClientRect();
  const viewA = controller.presentedScene('primary')!;
  const pictureA = await picture(stageA());
  expect(isHidden(stageB())).toBe(true);

  press({ key: 'F' });
  await expect.poll(() => grid().dataset.layout).toBe('b');
  expect(toast()).toBe('Showing B');
  await settled(controller);
  const placeB = stageB().getBoundingClientRect();
  expect(placeB.toJSON()).toEqual(placeA.toJSON());
  expect(isHidden(stageA())).toBe(true);
  const viewB = controller.presentedScene('comparison')!;
  expect(viewB.view.camera).toEqual(viewA.view.camera);
  expect(viewB.view.raster).toEqual(viewA.view.raster);
  expect(viewB.view.center).toEqual(viewA.view.center);
  expect(differing(pictureA, await picture(stageB()))).toBeGreaterThan(200);

  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('a');
  expect(stageA().getBoundingClientRect().toJSON()).toEqual(placeA.toJSON());

  // Flip is view state: no workspace change, no history entry, nothing in the saved recipe.
  expect(controller.workspace.value).toBe(workspace);
  expect(controller.canUndo).toBe(undoable);
  expect(recipe()).toBe(before);

  // A real pan on the visible side and a zoom move the one camera both sides draw.
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('b');
  namedButton('Pan').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  const start = controller.workspace.value.camera;
  await userEvent.dragAndDrop(stageB(), stageB(), {
    sourcePosition: { x: 300, y: 300 },
    targetPosition: { x: 500, y: 450 },
  });
  await expect.poll(() => controller.workspace.value.camera.x).not.toBe(start.x);
  controller.handle({ kind: 'zoom', value: 2 });
  const drawsCamera = (surface: 'primary' | 'comparison') => () =>
    JSON.stringify(controller.presentedScene(surface)?.submitted.camera) ===
    JSON.stringify(controller.workspace.value.camera);
  await expect.poll(drawsCamera('comparison')).toBe(true);
  // The side that was hidden draws the same moved camera when it is shown.
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('a');
  await expect.poll(drawsCamera('primary')).toBe(true);
  expect(controller.workspace.value.camera.zoom).toBe(2);
});

test('F obeys the hotkey guards and does nothing without a comparison', async () => {
  const controller = await mount();
  press({ key: 'f' });
  await frames();
  expect(grid().dataset.layout).toBeUndefined();
  expect(toast()).toBe('');

  await compare(controller);
  const typing = ['input', 'textarea', 'select'].map((tag) => {
    const element = document.createElement(tag);
    if (tag === 'input') {
      (element as HTMLInputElement).type = 'text';
    }
    host!.append(element);
    return element;
  });
  const ignored: KeyboardEventInit[] = [
    { key: 'f', repeat: true },
    { key: 'f', ctrlKey: true },
    { key: 'f', metaKey: true },
    { key: 'f', altKey: true },
    { key: 'f', isComposing: true },
  ];
  for (const init of ignored) {
    press(init);
  }
  for (const element of typing) {
    press({ key: 'f', target: element });
  }
  const prevented = (event: Event) => event.preventDefault();
  document.body.addEventListener('keydown', prevented);
  press({ key: 'f' });
  document.body.removeEventListener('keydown', prevented);
  await frames();
  expect(grid().dataset.layout).toBe('split');
  expect(toast()).toBe('');

  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('a');
});

test('in Split no surface sits under the open panel and collapsing the drawer gives the area back', async () => {
  const controller = await mount();
  await compare(controller);
  const views = () => ['primary', 'comparison'].map((s) => controller.presentedScene(s as 'primary')!.view);
  const right = (stage: HTMLElement) => stage.getBoundingClientRect().right;

  expect(Math.max(right(stageA()), right(stageB()))).toBeLessThanOrEqual(
    panel().getBoundingClientRect().left,
  );
  await expect.poll(() => views().map((view) => view.raster.insetRight)).toEqual([undefined, undefined]);
  const open = stageB().getBoundingClientRect();

  namedButton('Hide panel').click();
  await expect.poll(() => right(stageB())).toBeGreaterThan(open.right + 300);
  await settled(controller);
  await expect.poll(() => views().map((view) => view.raster.insetRight)).toEqual([undefined, undefined]);
  expect(stageB().getBoundingClientRect().width).toBeGreaterThan(open.width + 150);

  namedButton('Show panel').click();
  await expect.poll(() => right(stageB())).toBe(open.right);

  // One full-window side keeps the existing rule: the scene centres beside the open panel.
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('a');
  await settled(controller);
  expect(right(stageA())).toBeGreaterThan(panel().getBoundingClientRect().left);
  await expect
    .poll(() => controller.presentedScene('primary')!.view.raster.insetRight)
    .toBeCloseTo(right(stageA()) - panel().getBoundingClientRect().left, 1);
});

test('below 901 px Split stacks or sits two-up in flow, a side fills the width, and nothing scrolls sideways', async () => {
  for (const width of [700, 860]) {
    const controller = await mount(width);
    await compare(controller);
    const a = stageA().getBoundingClientRect(),
      b = stageB().getBoundingClientRect();
    expect([a.width, b.width].every((value) => value > 150)).toBe(true);
    if (width <= 800) {
      expect(b.top).toBeGreaterThanOrEqual(a.bottom - 0.5);
      expect(a.width).toBeGreaterThan(width * 0.85);
    } else {
      expect(b.left).toBeGreaterThanOrEqual(a.right - 0.5);
    }
    expect(Math.max(a.right, b.right)).toBeLessThanOrEqual(width);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const view of ['primary', 'comparison'] as const) {
      expect(controller.presentedScene(view)!.view.raster.insetRight).toBeUndefined();
    }
    expect(namedButton('Hide panel').getBoundingClientRect().width).toBeGreaterThan(0);

    press({ key: 'f' });
    await expect.poll(() => grid().dataset.layout).toBe('a');
    await settled(controller);
    expect(stageA().getBoundingClientRect().width).toBeGreaterThan(width * 0.85);
    expect(isHidden(stageB())).toBe(true);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    namedButton('Back to Split').click();
    await expect.poll(() => grid().dataset.layout).toBe('split');
    closeMount();
  }
});

test('each side shows A or B, with its own GPU total only while profiling is on', async () => {
  const controller = await mount();
  await compare(controller);
  const tags = () => Array.from(host!.querySelectorAll('.explorer-side-tag')).map((tag) => tag.textContent);
  await expect.poll(tags).toEqual(['A', 'B']);
  if (controller.gpuTimingSupported.value !== true) {
    return;
  }
  controller.setGpuProfiling(true);
  controller.handle({ kind: 'step' });
  await expect
    .poll(
      () =>
        tags().every((tag) => / · \d+\.\d\d ms GPU$/.test(tag ?? '')) ||
        (controller.gpuTimingStatus.value?.droppedPasses ?? 0) > 0,
    )
    .toBe(true);
  controller.setGpuProfiling(false);
  await expect.poll(tags).toEqual(['A', 'B']);
});

test('a hidden side stops rendering and draws at once on show, paused, at the camera set meanwhile', async () => {
  const controller = await mount();
  await compare(controller);
  const resizes: unknown[] = [];
  const resize = controller.resizeComparison.bind(controller);
  controller.resizeComparison = (...args: Parameters<typeof resize>) => {
    resizes.push(args[0]);
    return resize(...args);
  };
  const supported = controller.gpuTimingSupported.value === true;
  const sequence = (surface: string) =>
    controller.gpuPassTimings.value.get(`view.render.${surface}`)?.sequence ?? 0;
  const advance = async (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      const tick = controller.committed.value!.generation.update;
      controller.handle({ kind: 'step' });
      await expect.poll(() => controller.committed.value!.generation.update).toBe(tick + 1);
    }
    await frames(4);
  };
  if (supported) {
    controller.setGpuProfiling(true);
  }

  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('a');
  await settled(controller);
  await frames(4);
  const hiddenCamera = controller.presentedScene('comparison')!.submitted.camera;
  const resized = resizes.length;
  if (supported) {
    await advance(2);
    const b = sequence('comparison'),
      a = sequence('primary');
    await advance(3);
    // The visible side keeps rendering while the hidden one stops.
    await expect.poll(() => sequence('primary')).toBeGreaterThan(a);
    expect(sequence('comparison')).toBe(b);
  }

  // Pan and zoom while B is hidden, paused: B still shows the old camera until it is shown.
  controller.handle({ kind: 'zoom', value: 2 });
  await expect.poll(() => controller.presentedScene('primary')!.submitted.camera.zoom).toBe(2);
  await frames(4);
  expect(controller.presentedScene('comparison')!.submitted.camera).toEqual(hiddenCamera);

  const tick = controller.committed.value!.generation.update;
  const before = sequence('comparison');
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('b');
  await expect.poll(() => controller.presentedScene('comparison')!.submitted.camera.zoom).toBe(2);
  expect(controller.committed.value!.generation.update).toBe(tick);
  // The stage was already full window while hidden: showing it asks for no resize.
  expect(resizes.length).toBe(resized);
  expect(controller.presentedScene('comparison')!.submitted.raster).toEqual(
    controller.presentedScene('primary')!.submitted.raster,
  );
  if (supported) {
    await advance(2);
    await expect.poll(() => sequence('comparison')).toBeGreaterThan(before);
    const a = sequence('primary');
    await advance(2);
    expect(sequence('primary')).toBe(a);
  }
});
