import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { layerOf, on, patchLook, contourColorDefault, type Look } from '../../looks';
import { drawnSamples } from '../../model/analysis-lattice';
import { fieldRefKey } from '../../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import { viewGridKey } from '../../model/field-workspace';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(async () => {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
  await page.viewport(1600, 900);
});

async function mount(width: number, zoom = 2) {
  await page.viewport(width, 900);
  const initial = initialMainRecipe();
  // Paused, so two pictures differ only by what the test changes; zoomed in, so grid cells are wide enough to draw.
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    camera: { x: 0.5, y: 0.5, zoom },
  };
  // The Look's own threshold line off, so any contour-coloured line is X-ray's marching squares, which takes the
  // Look's line colour: set to the default, since the Droplets opening Look draws white.
  const living = initial.workspace,
    [first, ...rest] = living.viewState.views;
  initial.workspace = {
    ...living,
    viewState: {
      ...living.viewState,
      views: [
        {
          ...first,
          look: patchLook(first.look, {
            layers: { contours: { threshold: { hidden: true, color: contourColorDefault } } },
          }),
        },
        ...rest,
      ],
    },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted.controller);
  xrayTab().click();
  return mounted.controller;
}

function xrayTab() {
  return Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]')).find(
    (tab) => tab.textContent === 'X-ray',
  )!;
}

function xrayCheckbox() {
  return Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.trim() === 'Show X-ray over the art')!
    .querySelector('input')!;
}

const xrayOf = (controller: MainController) => controller.workspace.value.viewState.views[0].xray;
const stage = () => host!.querySelector<HTMLElement>('.explorer-stage')!;

/** The primary side has presented a frame at its stage's size, accepted under the wanted X-ray state. */
async function presented(controller: MainController, xray: boolean) {
  await expect
    .poll(() => {
      const scene = controller.presentedScene(0),
        bounds = stage().getBoundingClientRect();
      return (
        scene !== undefined &&
        (scene.workspace.viewState.views[0].xray === true) === xray &&
        Math.abs(scene.submitted.raster.cssWidth - bounds.width) < 0.5 &&
        Math.abs(scene.submitted.raster.cssHeight - bounds.height) < 0.5
      );
    })
    .toBe(true);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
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

/**
 * Offsets of the pixels compared: the middle rows, clear of the tool strip and dock laid over the stage, and left
 * of the drawer where it floats over the stage (its content changes with the panels and wears the accent colour).
 */
function region(image: ImageData) {
  const bounds = stage().getBoundingClientRect(),
    drawer = host!.querySelector('.explorer-floating-panel')!.getBoundingClientRect(),
    right = Math.min(image.width, Math.floor(((drawer.left - bounds.left) * image.width) / bounds.width));
  const offsets: number[] = [];
  for (let y = Math.floor(image.height * 0.25); y < Math.floor(image.height * 0.65); y++) {
    for (let x = 0; x < (right > 0 ? right : image.width); x++) {
      offsets.push((y * image.width + x) * 4);
    }
  }
  return offsets;
}

function differing(a: ImageData, b: ImageData) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  return region(a).filter(
    (at) =>
      Math.max(...[0, 1, 2].map((channel) => Math.abs(a.data[at + channel] - b.data[at + channel]))) > 8,
  ).length;
}

/** Pixels in the contour colour, which the marching squares line X-ray draws takes. */
function contourPixels(image: ImageData) {
  return region(image).filter((at) =>
    [117, 241, 209].every((value, channel) => Math.abs(image.data[at + channel] - value) < 24),
  ).length;
}

for (const width of [1600, 800]) {
  test(`at ${width} px the X-ray toggle lays the grid, points, values and its line over the art`, async () => {
    const controller = await mount(width);
    expect(xrayOf(controller)).toBeUndefined();
    expect(analysisFlag(controller.workspace.value.viewState.views[0].look, 'grid')).toBe(false);
    await presented(controller, false);
    const plain = await picture(stage());
    expect(controller.valueLabels.value.get(0) ?? []).toEqual([]);

    xrayCheckbox().click();
    await expect.poll(() => xrayOf(controller)).toBe(true);
    await presented(controller, true);
    const xrayed = await picture(stage());
    expect(differing(plain, xrayed)).toBeGreaterThan(2000);
    expect(contourPixels(plain)).toBeLessThan(50);
    expect(contourPixels(xrayed)).toBeGreaterThan(500);
    await expect.poll(() => controller.valueLabels.value.get(0)?.length ?? 0).toBeGreaterThan(0);
    // Switching X-ray on turns the Look's Analysis layer on, which draws the grid, points and values.
    expect(analysisFlag(controller.workspace.value.viewState.views[0].look, 'grid')).toBe(true);

    // It saves with the recipe, like the other view toggles.
    const snapshot = controller.snapshotForRecipe();
    const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
    expect(decoded.workspace.viewState.views[0].xray).toBe(true);

    xrayCheckbox().click();
    await expect.poll(() => xrayOf(controller)).toBeUndefined();
    await presented(controller, false);
    // Off removes only the technical line; the rest belongs to the Analysis layer and goes with its own switch.
    expect(contourPixels(await picture(stage()))).toBeLessThan(50);
    expect(analysisFlag(controller.workspace.value.viewState.views[0].look, 'grid')).toBe(true);
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
      .find((tab) => tab.textContent === 'Look')!
      .click();
    const analysis = () =>
      Array.from(host!.querySelectorAll('[aria-label="Analysis layer"] label'))
        .find((label) => label.textContent?.trim() === 'Analysis')
        ?.querySelector('input') ?? null;
    await expect.poll(analysis).not.toBeNull();
    analysis()!.click();
    await expect.poll(() => controller.valueLabels.value.get(0) ?? []).toEqual([]);
    await presented(controller, false);
    await expect.poll(async () => differing(plain, await picture(stage()))).toBeLessThan(20);
    expect(controller.error.value).toBe('');
  });
}

const analysisFlag = (look: Look, key: 'grid' | 'points' | 'criticalPoints') => {
  const analysis = layerOf(look, 'analysis');
  return on(analysis) && analysis![key] === true;
};
const criticalOf = (controller: MainController) =>
  analysisFlag(controller.workspace.value.viewState.views[0].look, 'criticalPoints');

for (const width of [1600, 800]) {
  test(`at ${width} px Critical points show and hide through their own Analysis key, X-ray off`, async () => {
    const controller = await mount(width, 1);
    const lookTab = Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]')).find(
      (tab) => tab.textContent === 'Look',
    )!;
    lookTab.click();
    const analysisSwitch = (name: string) =>
      Array.from(host!.querySelectorAll('[aria-label="Analysis layer"] label'))
        .find((label) => label.textContent?.trim() === name)
        ?.querySelector('input') ?? null;
    // The key only renders while the Analysis row is on: turn it on first, as a user would.
    const key = () => analysisSwitch('Critical points')!;
    const shown = async (on: boolean) => {
      await expect
        .poll(() => {
          const scene = controller.presentedScene(0),
            bounds = stage().getBoundingClientRect();
          return (
            scene !== undefined &&
            analysisFlag(scene.workspace.viewState.views[0].look, 'criticalPoints') === on &&
            Math.abs(scene.submitted.raster.cssWidth - bounds.width) < 0.5
          );
        })
        .toBe(true);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };
    const presentedAtSamples = async (samples: number) => {
      await expect
        .poll(() => {
          const scene = controller.presentedScene(0),
            view = scene?.workspace.viewState.views[0];
          if (!scene || !view || view.samples !== samples) {
            return false;
          }
          return scene.commit.outputs.some(
            (output) =>
              output.grid === viewGridKey(scene.workspace, view) &&
              fieldRefKey(output.descriptor.ref) === fieldRefKey(view.subject) &&
              fieldRefKey(output.descriptor.ref) === fieldRefKey(scene.submitted.output) &&
              drawnSamples(output.descriptor.lattice) === samples,
          );
        })
        .toBe(true);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };
    // Marks are white shapes the plain picture lacks. A peak is a filled triangle, which has a full 3x3 white
    // block on the high end of the Droplets palette; a saddle's cross strokes are too thin for one. So the block proves a peak, and the bound on all marks
    // proves the rest of the lattice is not marked.
    const white = (image: ImageData, at: number) => [0, 1, 2].every((c) => image.data[at + c] >= 240);
    const marks = (image: ImageData, base: ImageData) => {
      const mark = new Set(region(image).filter((at) => white(image, at) && !white(base, at)));
      const row = image.width * 4;
      const solid = [...mark].filter((at) =>
        [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => mark.has(at + dy * row + dx * 4))),
      );
      // A peak sits on the palette's high end (red over blue), which a pit does not.
      const top = (at: number) => image.data[at] > image.data[at + 2] + 60;
      const onTop = solid.filter((at) =>
        [-12, -8, 8, 12].some((dy) => [-12, -8, 0, 8, 12].some((dx) => top(at + dy * row + dx * 4))),
      );
      return { count: mark.size, solid: onTop.length, area: region(image).length };
    };
    expect(criticalOf(controller)).toBe(false);
    await shown(false);
    const plain = await picture(stage());

    analysisSwitch('Analysis')!.click();
    await expect.poll(() => analysisSwitch('Critical points')).not.toBeNull();
    key().click();
    await expect.poll(() => criticalOf(controller)).toBe(true);
    await shown(true);
    const marked = await picture(stage());
    expect(xrayOf(controller)).toBeUndefined();
    const found = marks(marked, plain);
    expect(found.count).toBeGreaterThan(20);
    expect(found.count).toBeLessThan(found.area * 0.02);
    expect(found.solid).toBeGreaterThan(0);
    expect(analysisFlag(controller.workspace.value.viewState.views[0].look, 'points')).toBe(false);
    const snapshot = controller.snapshotForRecipe();
    const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
    expect(analysisFlag(decoded.workspace.viewState.views[0].look, 'criticalPoints')).toBe(true);

    // A new lattice reclassifies the nodes: the peak and the bound hold at another density, then at the first.
    for (const samples of [128, 64]) {
      controller.handle({ kind: 'analysis-samples', views: [0], samples });
      await presentedAtSamples(samples);
      const again = marks(await picture(stage()), plain);
      expect(again.count).toBeGreaterThan(20);
      expect(again.count).toBeLessThan(again.area * 0.02);
      expect(again.solid).toBeGreaterThan(0);
    }

    key().click();
    await expect.poll(() => criticalOf(controller)).toBe(false);
    await shown(false);
    expect(differing(plain, await picture(stage()))).toBeLessThan(20);
    expect(controller.error.value).toBe('');
  });
}

test('the histogram shows 64 bins of the scene values and marks the threshold where it is set', async () => {
  const controller = await mount(1600);
  const chart = () => host!.querySelector('[aria-label="Field analytics"] svg');
  await expect.poll(() => chart()?.querySelectorAll('rect').length).toBe(64);
  const bars = Array.from(chart()!.querySelectorAll('rect'));
  expect(bars.some((bar) => Number(bar.getAttribute('height')) > 0)).toBe(true);

  const view = controller.displayWorkspace.viewState.views[0],
    statistics = controller.getDisplayControls(view.id)!.statistics;
  // The bins are the whole statistics grid of this output.
  expect(Array.from(statistics.histogram!).reduce((sum, count) => sum + count, 0)).toBe(
    statistics.validCount,
  );
  const at = (fraction: number) => statistics.min! + fraction * (statistics.max! - statistics.min!);
  const marker = () => Number(chart()!.querySelector('line')?.getAttribute('data-position'));
  for (const fraction of [0.25, 0.75]) {
    controller.setScalarThreshold([view.id], at(fraction));
    await expect.poll(marker).toBeCloseTo(fraction, 2);
    // Bins whose middle lies above the threshold are the ones marked above it.
    const above = Array.from(chart()!.querySelectorAll('rect')).map((bar) =>
      bar.classList.contains('is-above'),
    );
    expect(above.indexOf(true)).toBe(Math.ceil(fraction * 64 - 0.5));
  }
});

test('the histogram marker follows the swept level under Breathe, not the stored threshold', async () => {
  const controller = await mount(1600);
  const chart = () => host!.querySelector('[aria-label="Field analytics"] svg');
  await expect.poll(() => chart()?.querySelectorAll('rect').length).toBe(64);
  const view = controller.displayWorkspace.viewState.views[0];
  controller.handle({
    kind: 'scalar-policy',
    views: [view.id],
    changes: { breathe: { amount: 0.9, period: 2 } },
  });
  controller.handle({ kind: 'playing', value: true });
  const controls = () => controller.getDisplayControls(view.id);
  await expect
    .poll(() => Math.abs((controls()?.level ?? 0) - (controls()?.threshold ?? 0)) > 0.05)
    .toBe(true);
  controller.handle({ kind: 'playing', value: false });
  // Settled once the marker sits where the captured level does, which is away from the centre threshold.
  await expect
    .poll(() => {
      const captured = controls();
      const { min, max } = captured!.statistics;
      const marker = Number(chart()?.querySelector('line')?.getAttribute('data-position'));
      return (
        Math.abs(captured!.level - captured!.threshold) > 0.05 &&
        Math.abs(marker - (captured!.level - min!) / (max! - min!)) < 1e-6
      );
    })
    .toBe(true);
});

test('the Contributions rows of a gain-1 sum scene add up to the probe value', async () => {
  const controller = await mount(1600);
  controller.handle({ kind: 'tool', tool: 'inspect' });
  controller.setProbes({ ...controller.workspace.value.probes, point: { view: 0, position: [0.5, 0.5] } });
  const rows = () => Array.from(host!.querySelectorAll<HTMLElement>('.xray-contributions li[data-object]'));
  const probe = () => Number(host!.querySelector('#field-probe-point-reading')?.getAttribute('data-value'));
  await expect.poll(() => rows().length).toBeGreaterThan(1);
  await expect.poll(() => Number.isFinite(probe())).toBe(true);
  expect(rows().some((row) => row.dataset.object === 'group-offsets')).toBe(false);
  const shown = (row: HTMLElement) => Number(row.querySelector('output')!.getAttribute('data-value'));
  const total = rows().find((row) => row.dataset.object === 'total')!;
  const sum = rows()
    .filter((row) => row !== total)
    .reduce((acc, row) => acc + shown(row), 0);
  expect(Math.abs(sum - probe())).toBeLessThan(1e-4);
  expect(Math.abs(shown(total) - probe())).toBeLessThan(1e-4);
  expect(host!.querySelector('.xray-contributions-note')).toBeNull();
});
