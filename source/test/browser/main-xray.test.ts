import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { activeScalarPolicy } from '../../app/main-controls';
import { mountMainExplorer } from '../../app/main-explorer';
import { decodeExplorerRecipe, encodeFieldRecipe } from '../../model/field-recipe';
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

async function mount(width: number) {
  await page.viewport(width, 900);
  const initial = initialMainRecipe();
  // Paused, so two pictures differ only by what the test changes; zoomed in, so grid cells are wide enough to draw.
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 2 },
  };
  // The Look's own threshold line off, so any contour-coloured line is X-ray's marching squares.
  const living = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: { ...living, look: { ...living.look, overlays: { ...living.look.overlays, contour: false } } },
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

const stage = () => host!.querySelector<HTMLElement>('.explorer-stage')!;

/** The primary side has presented a frame at its stage's size, accepted under the wanted X-ray state. */
async function presented(controller: MainController, xray: boolean) {
  await expect
    .poll(() => {
      const scene = controller.presentedScene('primary'),
        bounds = stage().getBoundingClientRect();
      return (
        scene !== undefined &&
        (scene.workspace.xray === true) === xray &&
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
  test(`at ${width} px the X-ray toggle lays the grid, points and sample values over the art and takes them away`, async () => {
    const controller = await mount(width);
    expect(controller.workspace.value.xray).toBeUndefined();
    expect(controller.workspace.value.modes.living.look.overlays.grid).toBe(false);
    await presented(controller, false);
    const plain = await picture(stage());
    expect(controller.valueLabels.value).toEqual([]);

    xrayCheckbox().click();
    await expect.poll(() => controller.workspace.value.xray).toBe(true);
    await presented(controller, true);
    const xrayed = await picture(stage());
    expect(differing(plain, xrayed)).toBeGreaterThan(2000);
    expect(contourPixels(plain)).toBeLessThan(50);
    expect(contourPixels(xrayed)).toBeGreaterThan(500);
    await expect.poll(() => controller.valueLabels.value.length).toBeGreaterThan(0);
    // X-ray lays itself over the Look; it leaves the Look's own settings alone.
    expect(controller.workspace.value.modes.living.look.overlays.grid).toBe(false);

    // It saves with the recipe, like the other view toggles.
    const snapshot = controller.snapshotForRecipe();
    const decoded = decodeExplorerRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
    expect(decoded.kind === 'field-v2' && decoded.workspace.xray).toBe(true);

    xrayCheckbox().click();
    await expect.poll(() => controller.workspace.value.xray).toBeUndefined();
    await presented(controller, false);
    expect(differing(plain, await picture(stage()))).toBeLessThan(20);
    await expect.poll(() => controller.valueLabels.value).toEqual([]);
    expect(controller.error.value).toBe('');
  });
}

test('the histogram shows 64 bins of the scene values and marks the threshold where it is set', async () => {
  const controller = await mount(1600);
  const chart = () => host!.querySelector('[aria-label="Field analytics"] svg');
  await expect.poll(() => chart()?.querySelectorAll('rect').length).toBe(64);
  const bars = Array.from(chart()!.querySelectorAll('rect'));
  expect(bars.some((bar) => Number(bar.getAttribute('height')) > 0)).toBe(true);

  const policy = activeScalarPolicy(controller.displayWorkspace)!,
    statistics = controller.getDisplayControls(policy.output)!.statistics;
  // The bins are the whole statistics grid of this output.
  expect(Array.from(statistics.histogram!).reduce((sum, count) => sum + count, 0)).toBe(
    statistics.validCount,
  );
  const at = (fraction: number) => statistics.min! + fraction * (statistics.max! - statistics.min!);
  const marker = () => Number(chart()!.querySelector('line')?.getAttribute('data-position'));
  for (const fraction of [0.25, 0.75]) {
    controller.setScalarThreshold(policy.output, at(fraction));
    await expect.poll(marker).toBeCloseTo(fraction, 2);
    // Bins whose middle lies above the threshold are the ones marked above it.
    const above = Array.from(chart()!.querySelectorAll('rect')).map((bar) =>
      bar.classList.contains('is-above'),
    );
    expect(above.indexOf(true)).toBe(Math.ceil(fraction * 64 - 0.5));
  }
});
