import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { decodeFieldRecipe } from '../../model/field-recipe';
import { decodeExplorerRecipeFragment } from '../../model/recipe-link';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { openPanel } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import { viewRaster } from '../fixtures/view-raster';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function stroke(
  controller: MainController,
  pointer: number,
  from: readonly [number, number],
  to: readonly [number, number],
  end = true,
) {
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  const view = createViewTransform(controller.workspace.value.camera, viewRaster(controller));
  const dispatch = (type: string, [x, y]: readonly [number, number]) => {
    const css = viewWorldToCss(view, { x, y });
    stage.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: pointer,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: bounds.left + css.x,
        clientY: bounds.top + css.y,
      }),
    );
  };
  dispatch('pointerdown', from);
  dispatch('pointermove', to);
  if (end) {
    dispatch('pointerup', to);
  }
  return () => dispatch('pointerup', to);
}

/** The painting covers the picture from -0.5 to 1.5 with 64 samples per unit. */
const sample = (row: number, column: number) => (row + 32) * 129 + column + 32;

function paintValues(controller: MainController) {
  const paint = controller.document.value.root.children.find(({ id }) => id === 'paint-wall');
  if (paint?.kind !== 'field' || paint.producer.kind !== 'painted') {
    throw Error('The active Wave preset has no Paint field');
  }
  return paint.producer.values;
}

test('desktop Wave Paint draws an off-grid barrier, orders Save and Undo, and reopens authored samples', async () => {
  await page.viewport(1280, 850);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('droplets', 17));
  const { controller } = mounted;
  await controller.ready;
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Paint a wave wall');
  await browser.getByRole('button', { name: /Paint a wave wall/ }).click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.document.value.root.children.some(({ id }) => id === 'paint-wall'))
    .toBe(true);
  await applied(controller);

  const grid = controller.document.value.root.children.find(({ id }) => id === 'grid-paint-wall-grid');
  expect(grid?.kind === 'grid' && grid.grid.inputs.walls?.object).toBe('paint-wall');
  await page.getByRole('button', { name: 'Paint', exact: true }).click();
  await expect.element(page.getByLabelText('Paint target: Paint')).toBeVisible();

  const pane = controller.workspace.value.viewState.views[0].id;
  controller.handle({
    kind: 'select-output',
    views: [pane],
    output: { object: 'grid-paint-wall-grid', output: 'density' },
  });
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.views[0].subject.output)
    .toBe('density');
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30000 }).toBeGreaterThan(3.7);
  const clearFps = controller.fps.value;
  controller.handle({ kind: 'playing', value: false });
  await applied(controller);
  const downstream: readonly [number, number] = [0.72, 0.5];
  const clear = (await controller.readValueAt(pane, downstream)) ?? 0;
  expect(clear).toBeGreaterThan(0.005);
  const before = controller.committed.value!.time;
  controller.handle({ kind: 'playing', value: true });
  const editStarted = performance.now();
  const wallX = 35.5 / 64;
  stroke(controller, 41, [wallX, 0.04], [wallX, 0.96]);
  await expect.poll(() => controller.undoLabel).toBe('Paint stroke');
  const editMs = performance.now() - editStarted;
  await expect
    .poll(() => controller.committed.value?.time ?? 0, { timeout: 30000 })
    .toBeGreaterThan(before + 1.8);
  const paintedFps = controller.fps.value;
  controller.handle({ kind: 'playing', value: false });
  await applied(controller);
  expect(await controller.readValueAt(pane, [wallX, 0.5])).toBeNull();
  const blocked = await controller.readValueAt(pane, downstream);
  expect(blocked).not.toBeNull();
  expect(blocked!).toBeLessThan(clear * 0.45);
  console.log(
    JSON.stringify({
      paintEditMs: editMs.toFixed(1),
      clear,
      blocked,
      clearFps,
      paintedFps,
      sceneSeconds: controller.committed.value!.time - before,
    }),
  );

  controller.undo();
  await applied(controller);
  expect(paintValues(controller).every((sample) => sample === 0)).toBe(true);

  openPanel('Physics');
  const recipes = page.getByRole('region', { name: 'Recipes' });
  const release = stroke(controller, 42, [0.49, 0.04], [0.61, 0.96], false);
  expect(controller.painting.value).toBe(true);
  let saved: Blob | undefined;
  const create = URL.createObjectURL;
  URL.createObjectURL = (blob) => {
    saved = blob as Blob;
    return create(blob);
  };
  try {
    await recipes.getByRole('button', { name: 'Save JSON', exact: true }).click({ timeout: 3000 });
    await expect.poll(() => saved).toBeDefined();
  } finally {
    URL.createObjectURL = create;
    release();
  }
  const recipe = decodeFieldRecipe(await saved!.text());
  const savedPaint = recipe.document.root.children.find(({ id }) => id === 'paint-wall');
  expect(
    savedPaint?.kind === 'field' && savedPaint.producer.kind === 'painted' && savedPaint.producer.values,
  ).toEqual(paintValues(controller));
  expect(paintValues(controller)[sample(60, 39)]).toBe(1);
  expect(await controller.readValueAt(pane, [0.55, 0.5])).toBeNull();
  expect(controller.undoLabel).toBe('Paint stroke');
  controller.undo();
  await applied(controller);
  expect(paintValues(controller).every((sample) => sample === 0)).toBe(true);

  openPanel('Physics');
  const copyRelease = stroke(controller, 43, [0.54, 0.2], [0.54, 0.8], false);
  const writeText = vi.fn(async (_text: string) => {});
  vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
  Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  await page.getByRole('button', { name: 'Share', exact: true }).click({ timeout: 3000 });
  await expect.poll(() => writeText).toHaveBeenCalled();
  const link = writeText.mock.calls[0][0];
  Reflect.deleteProperty(navigator, 'share');
  vi.restoreAllMocks();
  const linked = await decodeExplorerRecipeFragment(new URL(link).hash);
  const linkedPaint = linked?.document.root.children.find(({ id }) => id === 'paint-wall');
  expect(
    linkedPaint?.kind === 'field' &&
      linkedPaint.producer.kind === 'painted' &&
      linkedPaint.producer.values[sample(50, 35)],
  ).toBe(1);
  copyRelease();

  controller.undo();
  await applied(controller);
  const pinRelease = stroke(controller, 44, [0.52, 0.2], [0.52, 0.8], false);
  const digit = (type: string, shiftKey: boolean) =>
    window.dispatchEvent(new KeyboardEvent(type, { key: shiftKey ? '!' : '1', code: 'Digit1', shiftKey }));
  controller.handle({ kind: 'playing', value: true });
  expect(controller.workspace.value.playback.playing).toBe(true);
  expect(controller.painting.value).toBe(true);
  controller.handle({ kind: 'playing', value: false });
  digit('keydown', true);
  digit('keyup', true);
  await expect.poll(() => host!.querySelector('.explorer-toast')?.textContent).toBe('Pinned slot 1');
  pinRelease();
  await expect.poll(() => controller.painting.value).toBe(false);
  controller.undo();
  await applied(controller);
  expect(paintValues(controller)[sample(49, 33)]).toBe(0);
  digit('keydown', false);
  digit('keyup', false);
  await expect.poll(() => paintValues(controller)[sample(49, 33)]).toBe(1);

  controller.replace(recipe.document, recipe.workspace);
  await expect.poll(() => paintValues(controller)[sample(60, 39)]).toBe(1);
  expect(await controller.readValueAt(pane, [0.55, 0.5])).toBeNull();
  controller.handle({ kind: 'playing', value: true });
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 18000 }).toBeGreaterThan(3.8);
  controller.handle({ kind: 'playing', value: false });
  await applied(controller);
  expect((await controller.readValueAt(pane, downstream)) ?? Infinity).toBeLessThan(clear * 0.45);
}, 40000);
