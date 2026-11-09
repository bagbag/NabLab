import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const key = (type: 'keydown' | 'keyup', init: KeyboardEventInit) =>
  window.dispatchEvent(new KeyboardEvent(type, { bubbles: true, ...init }));
const tap = (code: string, shiftKey = false) => {
  key('keydown', { code, key: code.slice(-1), shiftKey });
  key('keyup', { code, key: code.slice(-1), shiftKey });
};
const frames = (count = 3) =>
  new Promise<void>((resolve) => {
    const step = (left: number) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
    step(count);
  });
const sceneId = (controller: { workspace: { value: { modes: { living: { provenance: object } } } } }) =>
  (controller.workspace.value.modes.living.provenance as { id?: string }).id;

async function mount(morphSeconds = 0.5) {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('droplets');
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  controller.setDisplay({ ...controller.display.value, morphSeconds });
  await applied(controller);
  await expect.poll(() => controller.presentedScene(0)?.view.raster.cssWidth).toBeGreaterThan(0);
  await frames();
  return controller;
}

const overlay = () => host!.querySelector<HTMLCanvasElement>('.explorer-morph')!;
const shown = () => overlay().hasAttribute('data-morph');

/** Share of the pixels in each view's rect over the overlay that are lit: 0 where the copy is blank. */
function litOverCells() {
  const canvas = overlay(),
    box = canvas.getBoundingClientRect(),
    context = canvas.getContext('2d')!;
  return [...host!.querySelectorAll<HTMLCanvasElement>('canvas[aria-label="Rendered field"]')].map((view) => {
    const rect = view.getBoundingClientRect(),
      scale = canvas.width / box.width,
      data = context.getImageData(
        Math.round((rect.left - box.left) * scale),
        Math.round((rect.top - box.top) * scale),
        Math.round(rect.width * scale),
        Math.round(rect.height * scale),
      ).data;
    let lit = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] > 0 && (data[index] > 20 || data[index + 1] > 20 || data[index + 2] > 20)) {
        lit++;
      }
    }
    return lit / (data.length / 4);
  });
}

/** Share of lit pixels in a fractional rectangle of the overlay. */
function litShare(x0: number, y0: number, x1: number, y1: number) {
  const canvas = overlay(),
    data = canvas
      .getContext('2d')!
      .getImageData(
        Math.round(canvas.width * x0),
        Math.round(canvas.height * y0),
        Math.round(canvas.width * (x1 - x0)),
        Math.round(canvas.height * (y1 - y0)),
      ).data;
  let lit = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] > 0 && (data[index] > 20 || data[index + 1] > 20 || data[index + 2] > 20)) {
      lit++;
    }
  }
  return lit / (data.length / 4);
}

/** Records the overlay's pixels the moment it appears and whether it was ever seen. */
function watchOverlay() {
  const seen = { appeared: 0, lit: [] as number[], opacity: '' };
  const observer = new MutationObserver(() => {
    if (shown() && !seen.appeared) {
      seen.appeared = performance.now();
      seen.lit = litOverCells();
      seen.opacity = overlay().style.opacity;
    }
  });
  observer.observe(overlay(), { attributes: true, attributeFilter: ['data-morph'] });
  return { seen, stop: () => observer.disconnect() };
}

async function pinThenChange(controller: Awaited<ReturnType<typeof mount>>) {
  tap('Digit1', true);
  await expect.poll(() => host!.querySelectorAll('.snapshot-slot').length).toBe(1);
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await applied(controller);
  await frames();
}

test('recalling a slot shows the old picture over the new scene and removes it after Morph time', async () => {
  const controller = await mount();
  await pinThenChange(controller);
  const watch = watchOverlay();
  tap('Digit1');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  await expect.poll(() => watch.seen.appeared).toBeGreaterThan(0);
  expect(watch.seen.opacity).toBe('1');
  expect(watch.seen.lit[0]).toBeGreaterThan(0.05);
  await expect.poll(shown, { timeout: 5000 }).toBe(false);
  watch.stop();
  expect(controller.replacementPending.value).toBe(false);
});

test('paused with two views, the overlay holds both views', async () => {
  const controller = await mount();
  await pinThenChange(controller);
  controller.handle({ kind: 'add-view' });
  await expect.poll(() => host!.querySelectorAll('.explorer-view-cell').length).toBe(2);
  await applied(controller);
  await frames(5);
  controller.handle({ kind: 'playing', value: false });
  await frames(3);
  expect(controller.workspace.value.playback.playing).toBe(false);
  const watch = watchOverlay();
  tap('Digit1');
  await expect.poll(() => watch.seen.appeared, { timeout: 5000 }).toBeGreaterThan(0);
  expect(watch.seen.lit).toHaveLength(2);
  for (const lit of watch.seen.lit) {
    expect(lit).toBeGreaterThan(0.05);
  }
  await expect.poll(shown, { timeout: 5000 }).toBe(false);
  watch.stop();
});

test('with one view full window (F), the overlay holds that view full size, not a grid cell', async () => {
  const controller = await mount();
  await pinThenChange(controller);
  controller.handle({ kind: 'add-view' });
  await expect.poll(() => host!.querySelectorAll('.explorer-view-cell').length).toBe(2);
  await applied(controller);
  key('keydown', { code: 'KeyF', key: 'f' });
  key('keyup', { code: 'KeyF', key: 'f' });
  await expect.poll(() => host!.querySelectorAll('.explorer-view-cell[data-shown]').length).toBe(1);
  await applied(controller);
  await frames(5);
  const watch = watchOverlay();
  tap('Digit1');
  await expect.poll(() => watch.seen.appeared, { timeout: 5000 }).toBeGreaterThan(0);
  watch.stop();
  // The grid layout would squash the shown view into half the window and leave the rest empty.
  expect(litShare(0, 0, 1, 1)).toBeGreaterThan(0.9);
});

test('a scene pick during a fade removes the overlay', async () => {
  const controller = await mount(5);
  await pinThenChange(controller);
  tap('Digit1');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  await expect.poll(() => shown() && Number(overlay().style.opacity) < 1, { timeout: 5000 }).toBe(true);
  controller.handle({ kind: 'scene', id: 'noise' });
  await expect.poll(() => sceneId(controller)).toBe('noise');
  await expect.poll(shown).toBe(false);
});

test('a failed replacement leaves no overlay', async () => {
  const controller = await mount(5);
  await pinThenChange(controller);
  const session = (controller as unknown as { session: { replace: () => Promise<never> } }).session;
  session.replace = () => Promise.reject(new Error('replace refused'));
  const watch = watchOverlay();
  tap('Digit1');
  await expect.poll(() => watch.seen.appeared).toBeGreaterThan(0);
  await expect.poll(() => controller.error.value).toContain('replace refused');
  await expect.poll(shown).toBe(false);
  watch.stop();
});

test('two quick recalls end on the second, with the overlay gone', async () => {
  const controller = await mount();
  await pinThenChange(controller);
  tap('Digit2', true);
  await expect.poll(() => host!.querySelectorAll('.snapshot-slot').length).toBe(2);
  controller.handle({ kind: 'scene', id: 'noise' });
  await expect.poll(() => sceneId(controller)).toBe('noise');
  await applied(controller);
  tap('Digit1');
  tap('Digit2');
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await expect.poll(shown, { timeout: 5000 }).toBe(false);
  expect(sceneId(controller)).toBe('waves');
});

test('Morph time 0 recalls with no overlay, and only a recall fades', async () => {
  const controller = await mount(0);
  await pinThenChange(controller);
  const watch = watchOverlay();
  tap('Digit1');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  await applied(controller);
  await frames(5);
  expect(watch.seen.appeared).toBe(0);
  controller.setDisplay({ ...controller.display.value, morphSeconds: 1 });
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await applied(controller);
  await frames(5);
  expect(watch.seen.appeared).toBe(0);
  watch.stop();
});
