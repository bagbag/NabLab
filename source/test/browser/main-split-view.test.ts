import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { planOrbitPaths } from '../../app/orbit-path-plan';
import { layerOf, on, patchLook } from '../../looks';
import type { FieldGroupDefinition } from '../../model/field-document';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import {
  subjectContourMode,
  subjectPolicy,
  type ArtContourMode,
  type WorkspaceView,
} from '../../model/field-workspace';
import { FieldSession } from '../../runtime/field-session';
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
function contoured(scene = 'droplets') {
  const initial = initialMainRecipe(scene);
  const living = initial.workspace.modes.living,
    a = living.views[0];
  initial.workspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: {
        ...living,
        views: [
          {
            ...a,
            look: patchLook(a.look, {
              layers: { contours: { hidden: undefined, threshold: { hidden: undefined } } },
            }),
          },
        ],
      },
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
  await expect.poll(() => controller.presentedScene(0)?.view.raster.cssWidth).toBeGreaterThan(0);
  return controller;
}

const views = (controller: MainController) => controller.workspace.value.modes.living.views;
const grid = () => host!.querySelector<HTMLElement>('.explorer-view-grid')!;
const stage = (letter: string) => host!.querySelector<HTMLElement>(`[aria-label="Field canvas ${letter}"]`)!;
const isHidden = (element: HTMLElement) => getComputedStyle(element).visibility === 'hidden';
const panel = () => host!.querySelector<HTMLElement>('.explorer-floating-panel')!;
const namedButton = (name: string, within: ParentNode = host!) =>
  Array.from(within.querySelectorAll('button')).find((button) => button.textContent === name)!;
const selector = () => host!.querySelector<HTMLElement>('[aria-label="Edit views"]');
const pressed = () =>
  Array.from(selector()!.querySelectorAll('button'))
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.textContent);
const contourSelect = () => host!.querySelector<HTMLSelectElement>('.explorer-contour select');
const fade = () =>
  Array.from(host!.querySelectorAll('[aria-label="Quality settings"] label'))
    .find((label) => label.textContent?.trim() === 'Fade unresolved')!
    .querySelector('input')!;
const toast = () => host!.querySelector('.explorer-toast')!.textContent;
const contourMode = (view: WorkspaceView | undefined) => (view && subjectContourMode(view)) ?? 'field';

function change(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

const viewActions = () => host!.querySelector<HTMLElement>('[aria-label="Views"]')!;
const addButton = () => namedButton('Add view', viewActions());
const removeButton = () => namedButton('Remove view', viewActions());

/** Adds a view through the real control. */
async function addView(controller: MainController) {
  const count = views(controller).length;
  addButton().click();
  await expect.poll(() => views(controller).length).toBe(count + 1);
  await settled(controller);
}

/** Removes the selected view through the real control. */
async function removeView(controller: MainController) {
  const count = views(controller).length;
  removeButton().click();
  await expect.poll(() => views(controller).length).toBe(count - 1);
}

/** Every visible view has presented a frame at its stage's current size. */
async function settled(controller: MainController) {
  await expect
    .poll(() =>
      views(controller).every(({ id }) => {
        const element = host!.querySelector<HTMLElement>(`.explorer-stage[data-view="${id}"]`)!,
          bounds = element.getBoundingClientRect(),
          raster = controller.presentedScene(id)?.submitted.raster;
        return (
          getComputedStyle(element).visibility === 'hidden' ||
          (raster &&
            Math.abs(raster.cssWidth - bounds.width) < 0.5 &&
            Math.abs(raster.cssHeight - bounds.height) < 0.5)
        );
      }),
    )
    .toBe(true);
  await frames();
}

/** The contour mode of the workspace a view's last presented frame was accepted under. */
function presentedContourMode(controller: MainController, surface: number) {
  return contourMode(
    controller.presentedScene(surface)?.workspace.modes.living.views.find((v) => v.id === surface),
  );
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

/** Pixels that differ in the sampled middle rows of two pictures. */
function differing(a: ImageData, b: ImageData, firstRow = 0.25) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let count = 0;
  for (let y = Math.floor(a.height * firstRow); y < Math.floor(a.height * 0.65); y++) {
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

/** Distinct values, to half a pixel. */
const distinct = (values: readonly number[]) =>
  values.filter((value, i) => values.findIndex((other) => Math.abs(other - value) < 0.5) === i).length;
const stageBoxes = () =>
  Array.from(host!.querySelectorAll<HTMLElement>('.explorer-stage')).map((element) =>
    element.getBoundingClientRect(),
  );

test('Add and Remove keep the views in a near-square grid beside the open panel, one computation per grid', async () => {
  const controller = await mount();
  const opened = controller.snapshotForRecipe();
  const singleOutputs = controller.committed.value!.outputs.length;
  // One view: Add is there, Remove is not available.
  expect(addButton().disabled).toBe(false);
  expect(removeButton().disabled).toBe(true);
  for (let i = 0; i < 4; i++) {
    await addView(controller);
  }
  expect(Array.from(selector()!.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
    'A',
    'B',
    'C',
    'D',
    'E',
    'All',
  ]);
  expect(pressed()).toEqual(['E']);
  // Five views: three columns, two rows, every one clear of the panel, presenting at its own size.
  let boxes = stageBoxes();
  expect([distinct(boxes.map((box) => box.left)), distinct(boxes.map((box) => box.top))]).toEqual([3, 2]);
  expect(Math.max(...boxes.map((box) => box.right))).toBeLessThanOrEqual(
    panel().getBoundingClientRect().left,
  );
  expect(Math.max(...boxes.map((box) => box.bottom))).toBeLessThanOrEqual(window.innerHeight + 0.5);
  expect(boxes.every((box) => box.width > 200 && box.height > 200)).toBe(true);
  expect([distinct(boxes.map((box) => box.width)), distinct(boxes.map((box) => box.height))]).toEqual([1, 1]);
  // Copies share a grid: the commit publishes their output once.
  await applied(controller);
  expect(controller.committed.value!.outputs.length).toBe(singleOutputs);
  expect(new Set(controller.committed.value!.outputs.map((output) => output.grid)).size).toBe(1);

  // Remove needs exactly one selected view.
  expect(removeButton().disabled).toBe(false);
  namedButton('All', selector()!).click();
  await expect.poll(() => removeButton().disabled).toBe(true);
  namedButton('C', selector()!).click();
  await expect.poll(pressed).toEqual(['C']);
  namedButton('D', selector()!).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  await expect.poll(pressed).toEqual(['C', 'D']);
  expect(removeButton().disabled).toBe(true);
  namedButton('C', selector()!).click();
  await expect.poll(() => removeButton().disabled).toBe(false);
  await removeView(controller);
  expect(views(controller).map((view) => view.id)).toEqual([0, 1, 3, 4]);
  // Letters follow position: the old D is C now.
  await expect.poll(() => host!.querySelectorAll('.explorer-stage').length).toBe(4);
  expect(stage('C').dataset.view).toBe('3');
  await settled(controller);
  boxes = stageBoxes();
  expect([distinct(boxes.map((box) => box.left)), distinct(boxes.map((box) => box.top))]).toEqual([2, 2]);

  // A goes like any view; the views left keep drawing and a new one attaches.
  namedButton('A', selector()!).click();
  await expect.poll(pressed).toEqual(['A']);
  await removeView(controller);
  expect(views(controller).map((view) => view.id)).toEqual([1, 3, 4]);
  await expect.poll(() => controller.presentedScene(0)).toBeUndefined();
  await addView(controller);
  expect(views(controller).map((view) => view.id)).toEqual([1, 3, 4, 5]);
  controller.handle({ kind: 'zoom', value: 2 });
  await expect
    .poll(() => [1, 3, 4, 5].every((id) => controller.presentedScene(id)?.submitted.camera.zoom === 2))
    .toBe(true);
  // Down to one: Remove is unavailable again.
  for (const letter of ['D', 'C', 'B']) {
    namedButton(letter, selector()!).click();
    await expect.poll(pressed).toEqual([letter]);
    await removeView(controller);
  }
  expect(selector()).toBeNull();
  expect(removeButton().disabled).toBe(true);
  // A recipe that has view 0 again gives it a canvas that draws.
  controller.replace(opened.document, opened.workspace);
  await expect.poll(() => views(controller).map((view) => view.id)).toEqual([0]);
  await settled(controller);
  expect(controller.presentedScene(0)!.submitted.raster.cssWidth).toBeGreaterThan(200);
  expect(controller.error.value).toBe('');
});

test('below 901 px many views stack or sit near-square in flow, and nothing scrolls sideways', async () => {
  for (const width of [700, 860]) {
    const controller = await mount(width);
    for (let i = 0; i < 4; i++) {
      await addView(controller);
    }
    const boxes = stageBoxes();
    expect(boxes.every((box) => box.width > 150)).toBe(true);
    expect(distinct(boxes.map((box) => box.left))).toBe(width <= 800 ? 1 : 3);
    expect(Math.max(...boxes.map((box) => box.right))).toBeLessThanOrEqual(width);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(removeButton().disabled).toBe(false);
    await removeView(controller);
    await expect.poll(() => host!.querySelectorAll('.explorer-stage').length).toBe(4);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(controller.error.value).toBe('');
    closeMount();
  }
});

test('F cycles through every view from the selected one and the selector follows', async () => {
  const controller = await mount();
  const status = () => host!.querySelector('.explorer-split-layout [role="status"]')?.textContent;
  await addView(controller);
  expect(status()).toBe('Showing A and B');
  await addView(controller);
  namedButton('B', selector()!).click();
  await expect.poll(pressed).toEqual(['B']);
  for (const letter of ['B', 'C', 'A', 'B']) {
    press({ key: 'f' });
    await expect.poll(() => toast()).toBe(`Showing ${letter}`);
    expect(pressed()).toEqual([letter]);
    expect(isHidden(stage(letter))).toBe(false);
    expect(['A', 'B', 'C'].filter((other) => isHidden(stage(other)))).toHaveLength(2);
    // The shown view fills the grid, whatever rows the grid had.
    const shown = stage(letter).getBoundingClientRect(),
      area = grid().getBoundingClientRect();
    expect(Math.abs(shown.height - area.height)).toBeLessThan(1);
    expect(Math.abs(shown.width - area.width)).toBeLessThan(1);
  }
  expect(status()).toBe('Showing B');
  namedButton('Back to grid').click();
  await expect.poll(() => grid().dataset.layout).toBe('grid');
  expect(status()).toBe('Showing all 3 views');
});

test('view 0 draws on the startup canvas without attaching again, and returns on it after A was removed', async () => {
  const attach = vi.spyOn(FieldSession.prototype, 'attachView');
  try {
    const controller = await mount();
    const opened = controller.snapshotForRecipe();
    const startup = host!.querySelector<HTMLCanvasElement>('.explorer-stage[data-view="0"] canvas')!;
    await expect.poll(() => controller.presentedScene(0)?.submitted.raster.cssWidth).toBeGreaterThan(200);
    // The session attached it at startup; the stage adopts that attachment.
    expect(attach.mock.calls.filter(([surface]) => surface === 0)).toEqual([]);

    await addView(controller);
    namedButton('A', selector()!).click();
    await expect.poll(pressed).toEqual(['A']);
    await removeView(controller);
    await expect.poll(() => controller.presentedScene(0)).toBeUndefined();

    controller.replace(opened.document, opened.workspace);
    await expect.poll(() => views(controller).map((view) => view.id)).toEqual([0]);
    await settled(controller);
    expect(attach.mock.calls.filter(([surface]) => surface === 0)).toEqual([[0, startup]]);
    expect(host!.querySelector('.explorer-stage[data-view="0"] canvas')).toBe(startup);
    expect(controller.presentedScene(0)!.submitted.raster.cssWidth).toBeGreaterThan(200);
    expect(controller.error.value).toBe('');
  } finally {
    attach.mockRestore();
  }
});

test('the selector has one entry per view plus All, hidden with one view, and Ctrl/Shift-click multi-selects', async () => {
  const controller = await mount();
  expect(selector()).toBeNull();
  await addView(controller);
  // Add selects the new view (fx-4ovlx).
  expect(Array.from(selector()!.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
    'A',
    'B',
    'All',
  ]);
  expect(pressed()).toEqual(['B']);
  expect(controller.viewSelection).toEqual([1]);
  const viewRow = host!.querySelector('.explorer-subbar')!;
  expect(viewRow.contains(selector())).toBe(true);

  namedButton('A', selector()!).click();
  await expect.poll(pressed).toEqual(['A']);
  namedButton('B', selector()!).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  await expect.poll(pressed).toEqual(['All']);
  expect(controller.viewSelection).toEqual([0, 1]);
  namedButton('A', selector()!).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
  await expect.poll(pressed).toEqual(['B']);
  // The last selected view cannot be toggled off.
  namedButton('B', selector()!).dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
  await frames();
  expect(pressed()).toEqual(['B']);
  namedButton('All', selector()!).click();
  await expect.poll(pressed).toEqual(['All']);

  // Removing B leaves A alone, and the selector goes.
  namedButton('B', selector()!).click();
  await expect.poll(pressed).toEqual(['B']);
  await removeView(controller);
  await expect.poll(selector).toBeNull();
  expect(controller.viewSelection).toEqual([0]);
});

test('under All a typed threshold reaches every scalar view, whatever output it shows (fx-94gme)', async () => {
  const controller = await mount();
  await addView(controller);
  const a = views(controller)[0],
    living = controller.workspace.value.experiments.living;
  const branch = (function find(node: FieldGroupDefinition): FieldGroupDefinition {
    return node.id === living
      ? node
      : find(node.children.find((child) => child.kind === 'group') as FieldGroupDefinition);
  })(controller.acceptedView.document.root as FieldGroupDefinition);
  const scene = branch.children[0] as FieldGroupDefinition;
  const other = { ...a.subject, object: scene.children[0].id } as typeof a.subject;
  controller.handle({ kind: 'select-output', views: [1], output: other });
  await expect.poll(() => views(controller)[1].subject).toEqual(other);
  await applied(controller);

  namedButton('All', selector()!).click();
  await expect.poll(pressed).toEqual(['All']);
  const input = host!.querySelector<HTMLInputElement>(
    '.mc-dock-threshold > .mc-number input[aria-label="Threshold"]',
  )!;
  input.focus();
  input.value = '0.37';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await expect
    .poll(() => views(controller).map((view) => subjectPolicy(view)?.threshold))
    .toEqual([0.37, 0.37]);
  expect(views(controller).map((view) => view.subject)).toEqual([a.subject, other]);
});

test('each view draws its own contour mode and keeps it through a recipe save and reopen', async () => {
  const controller = await mount(1600, contoured());
  expect(contourSelect()).not.toBeNull();
  await addView(controller);

  // Add opens B as a copy of A with the other contour mode, and the pictures differ by that alone.
  const [a, b] = views(controller);
  expect(b.look).toEqual(a.look);
  expect(contourMode(a)).toBe('field');
  expect(contourMode(b)).toBe('marching-squares');
  // The Contours select shows the first selected view: B, just added.
  expect(contourSelect()!.value).toBe('marching-squares');
  // Wait on the draws, then screenshot once: a screenshot under load can outlast a poll's deadline.
  const difference = async (modeA: ArtContourMode, modeB: ArtContourMode) => {
    await expect
      .poll(() => [0, 1].map((surface) => presentedContourMode(controller, surface)))
      .toEqual([modeA, modeB]);
    await settled(controller);
    const first = await picture(stage('A')),
      second = await picture(stage('B'));
    return differing(first, second, 0.31);
  };
  expect(await difference('field', 'marching-squares')).toBeGreaterThan(200);

  // Both comparisons exclude the Zen control floating over the first stage.
  change(contourSelect()!, 'field');
  expect(await difference('field', 'field')).toBeLessThan(20);

  // The other way round, so neither view's mode can be a default that survives by accident.
  namedButton('A', selector()!).click();
  await expect.poll(pressed).toEqual(['A']);
  change(contourSelect()!, 'marching-squares');
  await expect.poll(() => contourMode(views(controller)[0])).toBe('marching-squares');
  expect(contourMode(views(controller)[1])).toBe('field');

  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  closeMount();
  const reopened = await mount(1600, {
    document: decoded.document,
    workspace: decoded.workspace,
  } as ReturnType<typeof initialMainRecipe>);
  expect(views(reopened).map(contourMode)).toEqual(['marching-squares', 'field']);
  // A reopened recipe starts at A in the grid.
  await expect.poll(() => contourSelect()?.value).toBe('marching-squares');
  expect(pressed()).toEqual(['A']);
  expect(grid().dataset.layout).toBe('grid');
});

test('F shows one view at a time in the same place on the same camera, selection follows, and a pan moves all', async () => {
  const controller = await mount(1600, contoured());
  await addView(controller);
  const workspace = controller.workspace.value;
  const recipe = () => {
    const snapshot = controller.snapshotForRecipe();
    return encodeFieldRecipe(snapshot.document, snapshot.workspace);
  };
  const before = recipe();
  const undoable = controller.canUndo;
  expect(grid().dataset.layout).toBe('grid');

  // From the grid, F shows the first selected view: B, just added.
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('single');
  expect(toast()).toBe('Showing B');
  await settled(controller);
  const placeB = stage('B').getBoundingClientRect();
  const viewB = controller.presentedScene(1)!;
  const pictureB = await picture(stage('B'));
  expect(isHidden(stage('A'))).toBe(true);

  press({ key: 'F' });
  await expect.poll(() => toast()).toBe('Showing A');
  expect(pressed()).toEqual(['A']);
  await settled(controller);
  expect(stage('A').getBoundingClientRect().toJSON()).toEqual(placeB.toJSON());
  expect(isHidden(stage('B'))).toBe(true);
  const viewA = controller.presentedScene(0)!;
  expect(viewA.view.camera).toEqual(viewB.view.camera);
  expect(viewA.view.raster).toEqual(viewB.view.raster);
  expect(viewA.view.center).toEqual(viewB.view.center);
  expect(differing(pictureB, await picture(stage('A')))).toBeGreaterThan(200);

  press({ key: 'f' });
  await expect.poll(() => toast()).toBe('Showing B');
  expect(pressed()).toEqual(['B']);
  expect(stage('B').getBoundingClientRect().toJSON()).toEqual(placeB.toJSON());

  // Showing a view is view state: no workspace change, no history entry, nothing in the saved recipe.
  expect(controller.workspace.value).toBe(workspace);
  expect(controller.canUndo).toBe(undoable);
  expect(recipe()).toBe(before);

  // A real pan on the shown view and a zoom move the one camera every view draws.
  namedButton('Pan').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  const start = controller.workspace.value.camera;
  await userEvent.dragAndDrop(stage('B'), stage('B'), {
    sourcePosition: { x: 300, y: 300 },
    targetPosition: { x: 500, y: 450 },
  });
  await expect.poll(() => controller.workspace.value.camera.x).not.toBe(start.x);
  controller.handle({ kind: 'zoom', value: 2 });
  const drawsCamera = (surface: number) => () =>
    JSON.stringify(controller.presentedScene(surface)?.submitted.camera) ===
    JSON.stringify(controller.workspace.value.camera);
  await expect.poll(drawsCamera(1)).toBe(true);
  // The view that was hidden draws the same moved camera when it is shown.
  press({ key: 'f' });
  await expect.poll(() => toast()).toBe('Showing A');
  await expect.poll(drawsCamera(0)).toBe(true);
  expect(controller.workspace.value.camera.zoom).toBe(2);
});

test('F obeys the hotkey guards and does nothing with one view', async () => {
  const controller = await mount();
  press({ key: 'f' });
  await frames();
  expect(grid().dataset.layout).toBeUndefined();
  expect(toast()).toBe('');

  await addView(controller);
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
  expect(grid().dataset.layout).toBe('grid');
  expect(toast()).toBe('');

  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('single');
});

test('in the grid no surface sits under the open panel and collapsing the drawer gives the area back', async () => {
  const controller = await mount();
  await addView(controller);
  const presented = () => [0, 1].map((surface) => controller.presentedScene(surface)!.view);
  const right = (element: HTMLElement) => element.getBoundingClientRect().right;

  expect(Math.max(right(stage('A')), right(stage('B')))).toBeLessThanOrEqual(
    panel().getBoundingClientRect().left,
  );
  await expect.poll(() => presented().map((view) => view.raster.insetRight)).toEqual([undefined, undefined]);
  const open = stage('B').getBoundingClientRect();

  namedButton('Hide panel').click();
  await expect.poll(() => right(stage('B'))).toBeGreaterThan(open.right + 300);
  await settled(controller);
  await expect.poll(() => presented().map((view) => view.raster.insetRight)).toEqual([undefined, undefined]);
  expect(stage('B').getBoundingClientRect().width).toBeGreaterThan(open.width + 150);

  namedButton('Show panel').click();
  await expect.poll(() => right(stage('B'))).toBe(open.right);

  // One full-window view keeps the existing rule: the scene centres beside the open panel.
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('single');
  await settled(controller);
  expect(right(stage('B'))).toBeGreaterThan(panel().getBoundingClientRect().left);
  await expect
    .poll(() => controller.presentedScene(1)!.view.raster.insetRight)
    .toBeCloseTo(right(stage('B')) - panel().getBoundingClientRect().left, 1);
});

test('below 901 px the grid stacks or sits two-up in flow, one view fills the width, and nothing scrolls sideways', async () => {
  for (const width of [700, 860]) {
    const controller = await mount(width);
    await addView(controller);
    const a = stage('A').getBoundingClientRect(),
      b = stage('B').getBoundingClientRect();
    expect([a.width, b.width].every((value) => value > 150)).toBe(true);
    if (width <= 800) {
      expect(b.top).toBeGreaterThanOrEqual(a.bottom - 0.5);
      expect(a.width).toBeGreaterThan(width * 0.85);
    } else {
      expect(b.left).toBeGreaterThanOrEqual(a.right - 0.5);
    }
    expect(Math.max(a.right, b.right)).toBeLessThanOrEqual(width);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const surface of [0, 1]) {
      expect(controller.presentedScene(surface)!.view.raster.insetRight).toBeUndefined();
    }
    expect(namedButton('Hide panel').getBoundingClientRect().width).toBeGreaterThan(0);

    press({ key: 'f' });
    await expect.poll(() => grid().dataset.layout).toBe('single');
    await settled(controller);
    expect(stage('B').getBoundingClientRect().width).toBeGreaterThan(width * 0.85);
    expect(isHidden(stage('A'))).toBe(true);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    namedButton('Back to grid').click();
    await expect.poll(() => grid().dataset.layout).toBe('grid');
    closeMount();
  }
});

test('each view shows its letter, with its own GPU total only while profiling is on', async () => {
  const controller = await mount();
  await addView(controller);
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

test('a hidden view stops rendering and draws at once on show, paused, at the camera set meanwhile', async () => {
  const controller = await mount();
  await addView(controller);
  const resizes: unknown[] = [];
  const resize = controller.resizeView.bind(controller);
  controller.resizeView = (...args: Parameters<typeof resize>) => {
    if (args[0] === 0) {
      resizes.push(args[1]);
    }
    return resize(...args);
  };
  const supported = controller.gpuTimingSupported.value === true;
  const sequence = (surface: number) =>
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

  // B shows, A hides.
  press({ key: 'f' });
  await expect.poll(() => toast()).toBe('Showing B');
  await settled(controller);
  await frames(4);
  const hiddenCamera = controller.presentedScene(0)!.submitted.camera;
  const resized = resizes.length;
  if (supported) {
    await advance(2);
    const a = sequence(0),
      b = sequence(1);
    await advance(3);
    // The shown view keeps rendering while the hidden one stops.
    await expect.poll(() => sequence(1)).toBeGreaterThan(b);
    expect(sequence(0)).toBe(a);
  }

  // Zoom while A is hidden, paused: A still shows the old camera until it is shown.
  controller.handle({ kind: 'zoom', value: 2 });
  await expect.poll(() => controller.presentedScene(1)!.submitted.camera.zoom).toBe(2);
  await frames(4);
  expect(controller.presentedScene(0)!.submitted.camera).toEqual(hiddenCamera);

  const tick = controller.committed.value!.generation.update;
  const before = sequence(0);
  press({ key: 'f' });
  await expect.poll(() => toast()).toBe('Showing A');
  await expect.poll(() => controller.presentedScene(0)!.submitted.camera.zoom).toBe(2);
  expect(controller.committed.value!.generation.update).toBe(tick);
  // The stage was already full window while hidden: showing it asks for no resize.
  expect(resizes.length).toBe(resized);
  expect(controller.presentedScene(0)!.submitted.raster).toEqual(
    controller.presentedScene(1)!.submitted.raster,
  );
  if (supported) {
    await advance(2);
    await expect.poll(() => sequence(0)).toBeGreaterThan(before);
    const b = sequence(1);
    await advance(2);
    expect(sequence(1)).toBe(b);
  }
});

test('B shown alone has its own probes, value labels, source markers and orbit paths (fx-e9v)', async () => {
  const controller = await mount(1600, initialMainRecipe('charge-dance'));
  await addView(controller);
  // Markers, orbit paths and sample values on B only.
  controller.handle({
    kind: 'look-settings',
    views: [0],
    changes: {
      frame: { objects: undefined, orbitPaths: undefined },
      layers: { analysis: { values: undefined } },
    },
  });
  controller.handle({
    kind: 'look-settings',
    views: [1],
    changes: {
      frame: { objects: 'skins', orbitPaths: true },
      layers: { analysis: { hidden: undefined, values: true, grid: true } },
    },
  });
  await expect
    .poll(() => layerOf(controller.acceptedView.workspace.modes.living.views[1].look, 'analysis')?.values)
    .toBe(true);
  expect(
    controller.acceptedView.workspace.modes.living.views.map((view) => view.look.frame?.objects),
  ).toEqual([undefined, 'skins']);
  press({ key: 'f' });
  await expect.poll(() => toast()).toBe('Showing B');
  await settled(controller);
  const b = stage('B');

  const accepted = controller.acceptedView;
  const expected = planOrbitPaths({
    document: accepted.document,
    spatial: {
      poses: accepted.commit!.poses,
      update: accepted.commit!.generation.update,
      time: accepted.commit!.time,
    },
    experiments: { active: 'living', living: accepted.workspace.experiments.living },
  });
  expect(expected.length).toBeGreaterThan(0);
  await expect.poll(() => b.querySelectorAll('svg [data-orbit-id]').length).toBe(expected.length);
  expect(stage('A').querySelectorAll('svg [data-orbit-id]')).toHaveLength(0);
  // B draws a marker canvas over its sample values; A, without either overlay, draws only the empty values canvas.
  await expect.poll(() => b.querySelectorAll('canvas[aria-hidden="true"]').length).toBe(2);
  expect(stage('A').querySelectorAll('canvas[aria-hidden="true"]')).toHaveLength(1);
  await expect.poll(() => controller.valueLabels.value.get(1)?.length ?? 0).toBeGreaterThan(0);
  expect(controller.valueLabels.value.get(0) ?? []).toEqual([]);

  // A probe placed with B shown names B and reads B's output.
  namedButton('Point probe').click();
  await expect.poll(() => controller.workspace.value.probes.point?.view).toBe(1);
  // Paused, a reading is captured on request (as main-source-types reads one).
  controller.clearProbes();
  await expect.poll(() => controller.canCaptureProbes).toBe(true);
  controller.captureProbes();
  await expect.poll(() => controller.pointReading.value?.value ?? null).not.toBeNull();
  await expect.poll(() => b.querySelector('.explorer-probe-point')).not.toBeNull();
  expect(controller.error.value).toBe('');
});

test('Remove and straight back Add reattaches B without an error', async () => {
  const controller = await mount();
  // A frame between steps lets B's stage mount and unmount, so a detach can land while its attach is pending.
  const errors: string[] = [];
  controller.error.subscribe((value) => value && errors.push(value));
  for (const kind of ['add-view', 'remove-view', 'add-view', 'remove-view', 'add-view'] as const) {
    controller.selectViews([views(controller).at(-1)!.id]);
    controller.handle({ kind });
    await frames(1);
  }
  await expect.poll(() => views(controller).length).toBe(2);
  // A remount waits behind the queued attach and detach, so allow for each pipeline build.
  await expect
    .poll(() => stage('B')?.dataset.surfaceReady === 'true' || errors.join(' | '), { timeout: 10_000 })
    .toBe(true);
  await settled(controller);
  expect(controller.presentedScene(1)?.submitted.raster.cssWidth).toBeGreaterThan(0);
  expect(controller.error.value).toBe('');
});

test('Add and Remove start from the grid, not the full-window layout left from before', async () => {
  const controller = await mount(1600, contoured());
  await addView(controller);
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('single');
  await addView(controller);
  await expect.poll(() => grid().dataset.layout).toBe('grid');
  expect(isHidden(stage('B'))).toBe(false);
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('single');
  await removeView(controller);
  await expect.poll(() => grid().dataset.layout).toBe('grid');
  expect(isHidden(stage('A'))).toBe(false);
  expect(isHidden(stage('B'))).toBe(false);
});

test('Fade unresolved belongs to the selected view, saved with its Look through a recipe save and reopen', async () => {
  const controller = await mount();
  await addView(controller);
  const presentedFade = (surface: number) =>
    layerOf(
      controller.presentedScene(surface)!.workspace.modes.living.views.find((v) => v.id === surface)!.look,
      'field',
    )?.fadeUnresolved !== false;
  // On by default; B is selected, so turning it off leaves A alone.
  expect(fade().checked).toBe(true);
  fade().click();
  await expect.poll(() => [0, 1].map(presentedFade)).toEqual([true, false]);
  expect(fade().checked).toBe(false);
  namedButton('A', selector()!).click();
  await expect.poll(() => fade().checked).toBe(true);
  expect(controller.error.value).toBe('');

  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  closeMount();
  const reopened = await mount(1600, {
    document: decoded.document,
    workspace: decoded.workspace,
  } as ReturnType<typeof initialMainRecipe>);
  expect(views(reopened).map((view) => layerOf(view.look, 'field')?.fadeUnresolved !== false)).toEqual([
    true,
    false,
  ]);
});

test('a scene edit straight after Add view applies, and B gets its scalar controls (fx-463rp)', async () => {
  const controller = await mount();
  const visit = (node: FieldGroupDefinition['children'][number]): (typeof node)[] => [
    node,
    ...(node.kind === 'group' ? node.children.flatMap(visit) : []),
  ];
  const source = visit(controller.acceptedView.document.root).find((node) => node.kind === 'field')!;
  // Same task, no drain between: the edit runs on the accepted workspace, which does not have B yet.
  controller.handle({ kind: 'add-view' });
  await controller.edit([{ kind: 'patch-scalar-values', targets: [source.id], patch: { gain: 0.5 } }]);
  expect(controller.error.value).toBe('');
  const edited = visit(controller.acceptedView.document.root).find((node) => node.id === source.id);
  expect(edited?.kind === 'field' && edited.gain).toBe(0.5);
  await expect.poll(() => views(controller).length).toBe(2);
  await settled(controller);
  // B's first policy waited for the follow-up workspace instead of being dropped.
  await expect.poll(() => controller.getDisplayControls(1)).toBeDefined();
  expect(controller.error.value).toBe('');
});

test('a scene carrying views opens them side by side, and a one-view scene after it keeps both (fx-4udlg)', async () => {
  const controller = await mount();
  controller.handle({ kind: 'scene', id: 'wifi-router' });
  await expect
    .poll(() => views(controller).map((view) => view.subject.object))
    .toEqual(['wifi-router-view', 'wifi-router-grid']);
  await expect.poll(() => host!.querySelectorAll('.explorer-stage').length).toBe(2);
  await settled(controller);
  const boxes = stageBoxes();
  expect([distinct(boxes.map((box) => box.left)), distinct(boxes.map((box) => box.top))]).toEqual([2, 1]);
  // Each view presents its own output: the exact field in A, the wave grid in B.
  for (const [id, object] of [
    [0, 'wifi-router-view'],
    [1, 'wifi-router-grid'],
  ] as const) {
    await expect
      .poll(
        () =>
          controller.presentedScene(id)?.workspace.modes.living.views.find((view) => view.id === id)?.subject
            .object,
      )
      .toBe(object);
  }
  expect(controller.error.value).toBe('');

  // From one view full window, a load that sets carried views opens them in the grid (fx-4jjjf), even with the same ids.
  press({ key: 'f' });
  await expect.poll(() => grid().dataset.layout).toBe('single');
  controller.handle({ kind: 'scene', id: 'wifi-router' });
  await expect.poll(() => grid().dataset.layout).toBe('grid');
  await settled(controller);
  expect(controller.viewSelection).toEqual([0]);

  controller.handle({ kind: 'scene', id: 'wave-two-slits' });
  await expect
    .poll(() => views(controller).map((view) => view.subject.object))
    .toEqual(['wave-two-slits-view', 'wave-two-slits-view']);
  await settled(controller);
  expect(host!.querySelectorAll('.explorer-stage').length).toBe(2);
  expect(controller.error.value).toBe('');
});

test('with nine views, Remove selects the next view, or the previous when the last went (fx-506xf)', async () => {
  const controller = await mount();
  for (let i = 0; i < 8; i++) {
    await addView(controller);
  }
  expect(views(controller).map((view) => view.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  namedButton('G', selector()!).click();
  await expect.poll(pressed).toEqual(['G']);
  await removeView(controller);
  expect(views(controller).map((view) => view.id)).toEqual([0, 1, 2, 3, 4, 5, 7, 8]);
  expect(controller.viewSelection).toEqual([7]);
  namedButton('H', selector()!).click();
  await expect.poll(pressed).toEqual(['H']);
  await removeView(controller);
  expect(controller.viewSelection).toEqual([7]);
  await expect.poll(pressed).toEqual(['G']);
}, 60_000);

test('with all views selected, the R key turns Ribbons on in each and a Ribbon click places a ribbon on B', async () => {
  const controller = await mount();
  await addView(controller);
  namedButton('All', selector()!).click();
  await expect.poll(() => controller.viewSelection).toEqual([0, 1]);
  const particles = () => views(controller).map((view) => on(layerOf(view.look, 'ribbons')));
  expect(particles()).toEqual([false, false]);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }));
  await expect.poll(() => controller.workspace.value.tool).toBe('ribbon-point');
  await expect.poll(particles).toEqual([true, true]);
  await settled(controller);
  // The click handler reads the presented Look, which follows the requested one a frame later.
  await expect
    .poll(() =>
      on(
        layerOf(
          controller.presentedScene(views(controller)[1].id)!.workspace.modes.living.views[1].look,
          'ribbons',
        ),
      ),
    )
    .toBe(true);
  await frames();
  const pane = stage('B');
  const bounds = pane.getBoundingClientRect();
  const position = { x: bounds.width * 0.5, y: bounds.height * 0.5 };
  expect(pane.contains(document.elementFromPoint(bounds.left + position.x, bounds.top + position.y))).toBe(
    true,
  );
  await userEvent.click(pane, { position });
  await expect.poll(() => layerOf(views(controller)[1].look, 'ribbons')?.start).toBe('point');
});
