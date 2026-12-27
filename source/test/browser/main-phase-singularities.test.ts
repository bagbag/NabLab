import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { layerOf, on, type Look } from '../../looks';
import { opticalVortexWavenumber } from '../../model/field-scenes';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { applied, stillView } from '../fixtures/frame-pump';
import { viewRaster } from '../fixtures/view-raster';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(async () => {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
  await page.viewport(1600, 900);
});

type Complex = readonly [number, number];
/** The CPU twin of the shader's cell winding: wrapped phase differences round a closed loop of samples, over 2 pi. */
function winding(samples: readonly Complex[]): number {
  const turn = 2 * Math.PI;
  let sum = 0;
  samples.forEach(([re, im], i) => {
    const [nextRe, nextIm] = samples[(i + 1) % samples.length],
      step = Math.atan2(nextIm, nextRe) - Math.atan2(im, re);
    sum += step - turn * Math.round(step / turn);
  });
  return Math.round(sum / turn);
}
const loop = (field: (x: number, y: number) => Complex, x: number, y: number, radius = 0.01) =>
  winding(
    Array.from({ length: 4 }, (_, i) =>
      field(x + radius * Math.cos((i * Math.PI) / 2), y + radius * Math.sin((i * Math.PI) / 2)),
    ),
  );

test('e^(i theta) about a point winds +1 and its conjugate -1', () => {
  expect(loop((x, y) => [Math.cos(Math.atan2(y, x)), Math.sin(Math.atan2(y, x))], 0, 0)).toBe(1);
  expect(loop((x, y) => [Math.cos(Math.atan2(y, x)), -Math.sin(Math.atan2(y, x))], 0, 0)).toBe(-1);
  // A phase ramp has no singularity, and an offset loop that misses the point sees none.
  expect(loop((x) => [Math.cos(3 * x), Math.sin(3 * x)], 0, 0)).toBe(0);
  expect(loop((x, y) => [Math.cos(Math.atan2(y, x)), Math.sin(Math.atan2(y, x))], 5, 0)).toBe(0);
});

/** The scene's field: three unit-amplitude plane waves at 120 degrees from the centre (the time phase is common). */
const k = opticalVortexWavenumber,
  directions = [0, 1, 2].map((i) => (i * 2 * Math.PI) / 3);
const waves = (x: number, y: number): Complex => {
  let re = 0,
    im = 0;
  for (const a of directions) {
    const phase = k * ((x - 0.5) * Math.cos(a) + (y - 0.5) * Math.sin(a));
    re += Math.cos(phase);
    im += Math.sin(phase);
  }
  return [re, im];
};
/** Where the waves cancel: phases (k1.d, k2.d) at (a, b) with the third at -a-b, the three 120 degrees apart. */
function vortices(): { x: number; y: number; sign: number }[] {
  const [k1, k2] = directions.map((a) => [k * Math.cos(a), k * Math.sin(a)]),
    det = k1[0] * k2[1] - k1[1] * k2[0],
    third = (2 * Math.PI) / 3,
    found: { x: number; y: number; sign: number }[] = [];
  for (const [a, b] of [
    [0, third],
    [third, 2 * third],
    [2 * third, 0],
    [0, 2 * third],
    [2 * third, third],
    [third, 0],
  ]) {
    for (let m = -8; m <= 8; m++) {
      for (let n = -8; n <= 8; n++) {
        const u = a + 2 * Math.PI * m,
          v = b + 2 * Math.PI * n,
          x = 0.5 + (u * k2[1] - v * k1[1]) / det,
          y = 0.5 + (k1[0] * v - k2[0] * u) / det;
        found.push({ x, y, sign: loop(waves, x, y, 0.002) });
      }
    }
  }
  return found.filter(({ x, y, sign }) => sign !== 0 && x > 0.1 && x < 0.9 && y > 0.1 && y < 0.9);
}

test('the analytic vortices alternate in sign and are zeros of the field', () => {
  const found = vortices();
  expect(found.length).toBeGreaterThan(40);
  for (const { x, y, sign } of found) {
    expect(Math.hypot(...waves(x, y))).toBeLessThan(1e-6);
    expect(Math.abs(sign)).toBe(1);
  }
  expect(found.filter(({ sign }) => sign > 0).length).toBe(found.filter(({ sign }) => sign < 0).length);
});

async function mount() {
  // Wide enough that neighbouring marks stay apart between the card and the open panel.
  await page.viewport(2560, 1440);
  const initial = initialMainRecipe('optical-vortices');
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 2 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted.controller);
  mounted.controller.handle({ kind: 'analysis-samples', views: [0], samples: 128 });
  return mounted.controller;
}
const stage = () => host!.querySelector<HTMLElement>('.explorer-stage')!;
const switchIn = (row: string, name: string) =>
  Array.from(host!.querySelectorAll(`[aria-label="${row} layer"] label`))
    .find((label) => label.getAttribute('aria-label') === name || label.textContent?.trim() === name)
    ?.querySelector('input') ?? null;
/** The Phase singularities key in the Look tab; the Analysis row is turned on first, as a user would, when asked. */
const singularitiesKey = async (turnAnalysisOn = false) => {
  Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((element) => element.textContent === 'Look')!
    .click();
  if (turnAnalysisOn) {
    await expect.poll(() => switchIn('Analysis', 'Analysis')).not.toBeNull();
    switchIn('Analysis', 'Analysis')!.click();
  }
  await expect.poll(() => switchIn('Analysis', 'Phase singularities')).not.toBeNull();
  return switchIn('Analysis', 'Phase singularities')!;
};
const singularitiesIn = (look: Look) => {
  const analysis = layerOf(look, 'analysis');
  return on(analysis) && analysis!.phaseSingularities === true;
};
const singularitiesOn = (controller: MainController) =>
  singularitiesIn(controller.workspace.value.viewState.views[0].look);

async function presented(controller: MainController, on: boolean) {
  await expect
    .poll(() => {
      const scene = controller.presentedScene(0),
        bounds = stage().getBoundingClientRect();
      return (
        scene !== undefined &&
        // On a busy machine the first picture after mounting still has the scene's own 64.
        scene.workspace.viewState.views[0].samples === 128 &&
        singularitiesIn(scene.workspace.viewState.views[0].look) === on &&
        Math.abs(scene.submitted.raster.cssWidth - bounds.width) < 0.5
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

test('the Optical vortices scene marks each analytic vortex with the sign of its winding, and the key takes them away', async () => {
  const controller = await mount();
  await presented(controller, true);
  // The open Look panel moves the scene, so both pictures are taken with it open.
  const key = await singularitiesKey();
  await presented(controller, true);
  await stillView(controller);
  const marked = await picture(stage());
  expect(key.disabled).toBe(false);
  expect(key.checked).toBe(true);
  key.click();
  await expect.poll(() => singularitiesOn(controller)).toBe(false);
  await presented(controller, false);
  const plain = await picture(stage());

  // Light pixels the plain picture lacks, in CSS pixels of the stage, clear of the strip, dock and drawer.
  const bounds = stage().getBoundingClientRect(),
    scale = marked.width / bounds.width,
    drawer = host!.querySelector('.explorer-floating-panel')!.getBoundingClientRect(),
    left = host!.querySelector('.explorer-card')!.getBoundingClientRect().right - bounds.left,
    right = Math.min(bounds.width, drawer.left - bounds.left),
    top = bounds.height * 0.25,
    bottom = bounds.height * 0.65;
  // The 1.3 px strokes seldom reach pure white at a pixel, so a mark is a pixel that is light and far lighter than before.
  const level = (image: ImageData, x: number, y: number) =>
    Math.min(...[0, 1, 2].map((c) => image.data[(y * image.width + x) * 4 + c]));
  const lit = (x: number, y: number) =>
    level(marked, x, y) >= 150 && level(marked, x, y) - level(plain, x, y) >= 60;
  const whites: { x: number; y: number }[] = [];
  for (let y = Math.floor(top * scale); y < Math.floor(bottom * scale); y++) {
    for (let x = Math.ceil(left * scale); x < Math.floor(right * scale); x++) {
      if (lit(x, y)) {
        whites.push({ x: x / scale, y: y / scale });
      }
    }
  }
  const view = createViewTransform(controller.workspace.value.camera, viewRaster(controller)),
    css = (x: number, y: number) => viewWorldToCss(view, { x, y }),
    cell = Math.hypot(css(1, 0).x - css(0, 0).x, css(1, 0).y - css(0, 0).y) / 127;
  const inside = vortices()
    .map((vortex) => ({ ...vortex, at: css(vortex.x, vortex.y) }))
    .filter(({ at }) => at.x > left + 20 && at.x < right - 20 && at.y > top + 20 && at.y < bottom - 20);
  expect(inside.length).toBeGreaterThan(8);
  expect(whites.length).toBeGreaterThan(100);

  const reach = 1.5 * cell + 6;
  for (const { at, sign } of inside) {
    const near = whites.filter((w) => Math.hypot(w.x - at.x, w.y - at.y) <= reach);
    expect(near.length, `vortex at ${at.x},${at.y}`).toBeGreaterThan(0);
    const xs = near.map((w) => w.x),
      ys = near.map((w) => w.y),
      centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    // The mark sits on the centre of the cell holding the zero: within one cell of it.
    expect(
      Math.hypot(centre.x - at.x, centre.y - at.y),
      `mark at ${at.x},${at.y} lit from ${Math.min(...xs)},${Math.min(...ys)} to ${Math.max(...xs)},${Math.max(...ys)}`,
    ).toBeLessThanOrEqual(cell);
    // A plus has a vertical bar, a minus does not.
    expect(Math.max(...ys) - Math.min(...ys) > 5, `sign ${sign} at ${at.x},${at.y}`).toBe(sign > 0);
  }
  // Nothing else is marked: every light pixel away from the edges (where a vortex may be cut off) belongs to a glyph.
  const interior = whites.filter(
    (w) =>
      w.x > left + reach + 40 &&
      w.x < right - reach - 40 &&
      w.y > top + reach + 40 &&
      w.y < bottom - reach - 40,
  );
  expect(interior.length).toBeGreaterThan(0);
  expect(
    interior.filter((w) => !inside.some(({ at }) => Math.hypot(w.x - at.x, w.y - at.y) <= reach)),
  ).toEqual([]);
});

test('Phase singularities are off for a scalar output', async () => {
  await page.viewport(1600, 900);
  const initial = initialMainRecipe('droplets');
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted.controller);
  const key = await singularitiesKey(true);
  expect(key.disabled).toBe(true);
  expect(key.checked).toBe(false);
  expect(singularitiesOn(mounted.controller)).toBe(false);
});
