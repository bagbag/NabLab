import { effect } from '@preact/signals';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { createViewTransform } from '../../model/view-transform';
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
const sceneId = (controller: { workspace: { value: { viewState: { provenance: object } } } }) =>
  (controller.workspace.value.viewState.provenance as { id?: string }).id;

async function mount(morphSeconds = 0.5) {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('droplets');
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial, { getItem: () => null, setItem: () => {} });
  const controller = mounted.controller;
  await controller.ready;
  controller.setDisplay({ ...controller.display.value, morphSeconds });
  await applied(controller);
  await expect.poll(() => controller.presentedScene(0)?.view.raster.cssWidth).toBeGreaterThan(0);
  await frames();
  return controller;
}

async function mountKaleido(morphSeconds = 3) {
  const controller = await mount(0);
  controller.handle({ kind: 'scene', id: 'kaleido-droplets' });
  await expect.poll(() => sceneId(controller)).toBe('kaleido-droplets');
  await applied(controller);
  controller.setDisplay({ ...controller.display.value, morphSeconds });
  return controller;
}

const overlay = () => host!.querySelector<HTMLCanvasElement>('.explorer-morph')!;
const shown = () => overlay().hasAttribute('data-morph');

/** Share of the pixels in each view's rect over the overlay that are lit: 0 where the copy is blank. */
const toast = () => host!.querySelector('.explorer-toast')!.textContent;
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

/** Pins the current setup on 1, then picks Standing waves at once (Morph time 0) so no fade is left running. */
async function pinThenChange(controller: Awaited<ReturnType<typeof mount>>) {
  const morphSeconds = controller.display.value.morphSeconds;
  tap('Digit1', true);
  await expect.poll(toast).toBe('Pinned slot 1');
  controller.setDisplay({ ...controller.display.value, morphSeconds: 0 });
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await applied(controller);
  await frames();
  controller.setDisplay({ ...controller.display.value, morphSeconds });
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

test('a scene pick during a fade starts its own dissolve and ends on the pick, overlay gone', async () => {
  const controller = await mount(1);
  await pinThenChange(controller);
  tap('Digit1');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  await expect.poll(() => shown() && Number(overlay().style.opacity) < 1, { timeout: 5000 }).toBe(true);
  controller.handle({ kind: 'scene', id: 'noise' });
  await expect.poll(() => sceneId(controller)).toBe('noise');
  await expect.poll(shown, { timeout: 8000 }).toBe(false);
  expect(controller.replacementPending.value).toBe(false);
});

test('a grid starts from its own things, not from where the scene before had its own', async () => {
  const controller = await mount(0.3);
  for (const id of ['grid-gas-blast-wave', 'grid-gas-dynamics-sod'] as const) {
    const watch = watchOverlay();
    controller.handle({ kind: 'scene', id });
    await expect.poll(() => watch.seen.appeared, { timeout: 5000 }).toBeGreaterThan(0);
    await expect.poll(shown, { timeout: 5000, interval: 10 }).toBe(false);
    watch.stop();
  }
  // The two gauges left of the diaphragm read ten times the air until it bursts, which waits for the button.
  const seconds = () => Number(host!.querySelector('.explorer-clock')!.textContent!.match(/t ([\d.]+)/)?.[1]);
  await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(1.4);
  expect([...host!.querySelectorAll('[data-gauge]')].slice(0, 2).map((dial) => dial.textContent)).toEqual([
    '10',
    '10',
  ]);
});

test('a failed replacement leaves no overlay', async () => {
  const controller = await mount(5);
  await pinThenChange(controller);
  const session = (
    controller as unknown as {
      session: { replace: () => Promise<never>; replaceAhead: () => Promise<never> };
    }
  ).session;
  session.replace = session.replaceAhead = () => Promise.reject(new Error('replace refused'));
  const watch = watchOverlay();
  // The refusal is shown for a frame or two; record every value instead of sampling it.
  const errors: string[] = [];
  const stopErrors = effect(() => void errors.push(controller.error.value));
  tap('Digit1');
  await expect.poll(() => watch.seen.appeared).toBeGreaterThan(0);
  await expect.poll(() => errors.join('|')).toContain('replace refused');
  stopErrors();
  await expect.poll(shown).toBe(false);
  watch.stop();
});

test('two quick recalls end on the second, with the overlay gone', async () => {
  const controller = await mount();
  await pinThenChange(controller);
  tap('Digit2', true);
  await expect.poll(toast).toBe('Pinned slot 2');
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

test('Morph time 0 switches at once, with no overlay, for a recall and a scene pick', async () => {
  const controller = await mount(0);
  await pinThenChange(controller);
  const watch = watchOverlay();
  tap('Digit1');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  await applied(controller);
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await applied(controller);
  await frames(5);
  expect(watch.seen.appeared).toBe(0);
  watch.stop();
});

test('a scene pick and Reset dissolve the old picture', async () => {
  const controller = await mount();
  const watch = watchOverlay();
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => watch.seen.appeared).toBeGreaterThan(0);
  expect(watch.seen.lit[0]).toBeGreaterThan(0.05);
  await expect.poll(shown, { timeout: 5000 }).toBe(false);
  watch.stop();
  const reset = watchOverlay();
  controller.handle({ kind: 'reset' });
  await expect.poll(() => reset.seen.appeared).toBeGreaterThan(0);
  await expect.poll(shown, { timeout: 5000 }).toBe(false);
  reset.stop();
});

test('slot 0 holds the setup a recall or scene pick left, and 0 swaps back and forth', async () => {
  const controller = await mount(0);
  tap('Digit3', true);
  await expect.poll(toast).toBe('Pinned slot 3');
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await applied(controller);
  // The pick left Droplets: slot 0 exists and 0 returns to it.
  tap('Digit0');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  await applied(controller);
  tap('Digit0');
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await applied(controller);
  // A recall of slot 3 (Droplets) leaves Standing waves in slot 0.
  tap('Digit3');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  await applied(controller);
  tap('Digit0');
  await expect.poll(() => sceneId(controller)).toBe('waves');
});

test('startup shows no dissolve, with the default Morph time', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('droplets'), {
    getItem: () => null,
    setItem: () => {},
  });
  const controller = mounted.controller;
  controller.setDisplay({ ...controller.display.value, morphSeconds: 1.6 });
  const watch = watchOverlay();
  await controller.ready;
  await applied(controller);
  await frames(5);
  expect(watch.seen.appeared).toBe(0);
  watch.stop();
});

type Gate = {
  replace: (...args: unknown[]) => Promise<unknown>;
  replaceAhead: (...args: unknown[]) => Promise<unknown>;
};
const gateOf = (controller: Awaited<ReturnType<typeof mount>>) =>
  (controller as unknown as { session: Gate }).session;

test('a failed replacement leaves slot 0 holding the setup it had, so 0 goes back to that one', async () => {
  const controller = await mount(0);
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => sceneId(controller)).toBe('waves');
  await applied(controller);
  // Slot 0 holds Droplets. A refused pick of Noise leaves Standing waves showing and slot 0 alone.
  const session = gateOf(controller),
    replaceAhead = session.replaceAhead;
  session.replaceAhead = () => Promise.reject(new Error('replace refused'));
  controller.handle({ kind: 'scene', id: 'noise' });
  await expect.poll(() => controller.error.value).toContain('replace refused');
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  session.replaceAhead = replaceAhead;
  tap('Digit0');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
});

test('a pick queued during a pending pick leaves slot 0 holding the setup shown before both', async () => {
  const controller = await mount(0);
  const session = gateOf(controller),
    replaceAhead = session.replaceAhead;
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  session.replaceAhead = async (...args) => {
    session.replaceAhead = replaceAhead;
    await held;
    return replaceAhead.apply(session, args);
  };
  controller.handle({ kind: 'scene', id: 'waves' });
  await expect.poll(() => controller.replacementPending.value).toBe(true);
  controller.handle({ kind: 'scene', id: 'noise' });
  release();
  await expect.poll(() => sceneId(controller)).toBe('noise');
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await applied(controller);
  tap('Digit0');
  await expect.poll(() => sceneId(controller)).toBe('droplets');
});

test('a committed carried pair opens Grid even when a later scene pick is refused', async () => {
  const controller = await mount(0);
  controller.handle({ kind: 'add-view' });
  const layout = () => host!.querySelector('.explorer-view-grid')?.getAttribute('data-layout');
  await expect.poll(layout).toBe('grid');
  await applied(controller);
  key('keydown', { code: 'KeyW', key: 'w' });
  key('keyup', { code: 'KeyW', key: 'w' });
  await expect.poll(layout).toBe('wipe');

  const session = gateOf(controller);
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => (enter = resolve));
  const held = new Promise<void>((resolve) => (release = resolve));
  session.replaceAhead = async (...args) => {
    session.replaceAhead = () => Promise.reject(new Error('later pick refused'));
    enter();
    await held;
    return session.replace(...args);
  };

  controller.handle({ kind: 'scene', id: 'wifi-router' });
  await entered;
  try {
    expect(layout()).toBe('wipe');
    controller.handle({ kind: 'scene', id: 'noise' });
  } finally {
    release();
  }
  await expect.poll(() => controller.error.value, { timeout: 12_000 }).toContain('later pick refused');
  await expect.poll(() => sceneId(controller)).toBe('wifi-router');
  await expect.poll(layout).toBe('grid');
});

// Glide (fx-kngk2): paired objects travel beneath the dissolve, the clock holds, the new setup then plays from 0.
const blobs = (document: FieldDocument) => {
  const found: FieldObjectDefinition[] = [];
  const visit = (node: FieldObjectDefinition) => {
    if (node.kind === 'field' && node.producer.kind === 'influence' && node.producer.formula === 'blob') {
      found.push(node);
    }
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  return found;
};
const firstBlobX = (controller: Awaited<ReturnType<typeof mount>>) =>
  blobs(controller.document.value)[0].frame.x;

test('Reset glides an edited source back, holding the clock, then plays from time 0', async () => {
  const controller = await mountKaleido(1.5);
  const first = blobs(controller.document.value)[0],
    preset = first.frame.x;
  await controller.edit([
    { kind: 'patch-spatial-transform', target: first.id, patch: { frame: { x: preset + 0.3 } } },
  ]);
  await applied(controller);
  expect(firstBlobX(controller)).toBeCloseTo(preset + 0.3, 6);
  controller.handle({ kind: 'reset' });
  await expect
    .poll(() => firstBlobX(controller), { timeout: 5000 })
    .toSatisfy((x: number) => x > preset + 0.01 && x < preset + 0.29);
  expect(controller.committed.value!.time).toBe(0);
  await expect.poll(shown, { timeout: 8000 }).toBe(false);
  await expect.poll(() => firstBlobX(controller)).toBe(preset);
  await expect.poll(() => controller.committed.value!.time, { timeout: 5000 }).toBeGreaterThan(0);
});

test('a scene pick that only moves the camera plays while it glides', async () => {
  const controller = await mountKaleido(3);
  controller.handle({ kind: 'scene', id: 'grid-fluid-heater' });
  await expect.poll(() => sceneId(controller), { timeout: 5000 }).toBe('grid-fluid-heater');
  await expect.poll(() => controller.committed.value!.time, { timeout: 2000 }).toBeGreaterThan(0.2);
  expect(shown()).toBe(true);
});

test('a scene pick glides same-formula sources in order and leaves the rest where the target has them', async () => {
  const controller = await mountKaleido(1.5);
  const before = blobs(controller.document.value).map((node) => node.frame);
  controller.handle({ kind: 'scene', id: 'cluster' });
  await expect.poll(() => sceneId(controller)).toBe('cluster');
  const target = blobs(controller.snapshotForRecipe().document).map((node) => node.frame);
  expect(target.length).toBeGreaterThan(before.length);
  await expect.poll(() => blobs(controller.document.value).length, { timeout: 5000 }).toBe(target.length);
  await expect
    .poll(() => blobs(controller.document.value)[0].frame.x !== target[0].x, { timeout: 5000 })
    .toBe(true);
  // The unpaired source sits at its target place from the start; the paired ones travel.
  const live = blobs(controller.document.value).map((node) => node.frame);
  expect(live[before.length]).toEqual(target[before.length]);
  await expect.poll(shown, { timeout: 8000 }).toBe(false);
  await expect.poll(() => blobs(controller.document.value).map((node) => node.frame)).toEqual(target);
});

test('an edit or a save snapshot mid-glide acts on the target', async () => {
  const controller = await mountKaleido(3);
  controller.handle({ kind: 'scene', id: 'cluster' });
  await expect.poll(() => sceneId(controller)).toBe('cluster');
  const snapshot = controller.snapshotForRecipe();
  const target = blobs(snapshot.document)[0];
  // The target's sources are in the document only once the replacement is accepted, and then the glide runs.
  await expect
    .poll(() => blobs(controller.document.value).length, { timeout: 5000 })
    .toBe(blobs(snapshot.document).length);
  await expect.poll(() => firstBlobX(controller) !== target.frame.x, { timeout: 5000 }).toBe(true);
  // The snapshot read mid-glide is the target while the screen shows the intermediate.
  expect(blobs(controller.snapshotForRecipe().document)[0].frame.x).toBe(target.frame.x);
  await controller.edit([{ kind: 'patch-scalar-values', targets: [target.id], patch: { gain: 2 } }]);
  expect(firstBlobX(controller)).toBe(target.frame.x);
  await expect.poll(shown).toBe(false);
  await expect.poll(() => (blobs(controller.document.value)[0] as { gain: number }).gain).toBe(2);
});

test('a scene pick mid-glide drops the first glide; the second dissolves its full time and lands its target', async () => {
  const controller = await mountKaleido(3);
  controller.handle({ kind: 'scene', id: 'cluster' });
  await expect.poll(() => sceneId(controller)).toBe('cluster');
  const start = firstBlobX(controller);
  const firstDoc = controller.snapshotForRecipe().document,
    first = blobs(firstDoc)[0];
  expect(Math.abs(first.frame.x - start)).toBeGreaterThan(0.05);
  await expect
    .poll(() => blobs(controller.document.value).length, { timeout: 15000 })
    .toBe(blobs(firstDoc).length);
  // Halfway along the first glide: a stale first fade would end 1.5 s later, long before the second dissolve does.
  await expect
    .poll(() => (firstBlobX(controller) - start) / (first.frame.x - start), { timeout: 5000 })
    .toBeGreaterThan(0.5);
  const before = performance.now();
  controller.handle({ kind: 'scene', id: 'droplets' });
  await expect.poll(() => sceneId(controller)).toBe('droplets');
  const target = blobs(controller.snapshotForRecipe().document).map((node) => node.frame);
  await expect.poll(shown, { timeout: 8000 }).toBe(false);
  expect(performance.now() - before).toBeGreaterThan(2800);
  await expect.poll(() => blobs(controller.document.value).map((node) => node.frame)).toEqual(target);
  await expect.poll(() => controller.committed.value!.time, { timeout: 5000 }).toBeGreaterThan(0);
});

test('a refused scene pick during a scene and camera glide lands the accepted setup', async () => {
  const controller = await mountKaleido(0);
  const camera = () => controller.workspace.value.camera,
    start = camera(),
    goal = { x: start.x + 0.2, y: start.y + 0.1, zoom: start.zoom * 2 };
  controller.handle({ kind: 'scene', id: 'cluster' });
  await expect.poll(() => sceneId(controller)).toBe('cluster');
  await applied(controller);
  controller.setWorkspace({ ...controller.workspace.value, camera: goal });
  await applied(controller);
  tap('Digit1', true);
  await expect.poll(toast).toBe('Pinned slot 1');

  controller.setWorkspace({ ...controller.workspace.value, camera: start });
  await applied(controller);
  controller.handle({ kind: 'scene', id: 'kaleido-droplets' });
  await expect.poll(() => sceneId(controller)).toBe('kaleido-droplets');
  await applied(controller);
  controller.setDisplay({ ...controller.display.value, morphSeconds: 3 });

  const previousDocument = controller.committed.value!.generation.document;
  tap('Digit1');
  await expect.poll(() => sceneId(controller)).toBe('cluster');
  await expect.poll(() => controller.committed.value!.generation.document !== previousDocument).toBe(true);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  const acceptedTarget = controller.snapshotForRecipe(),
    acceptedFrames = blobs(acceptedTarget.document).map((node) => ({ ...node.frame }));
  await expect.poll(() => camera().zoom > start.zoom && camera().zoom < goal.zoom).toBe(true);
  await expect
    .poll(() => blobs(controller.document.value).map((node) => node.frame))
    .not.toEqual(acceptedFrames);

  let rejected = 0;
  gateOf(controller).replaceAhead = () => {
    rejected++;
    return Promise.reject(new Error('replace refused'));
  };
  controller.handle({ kind: 'scene', id: 'droplets' });
  expect(sceneId(controller)).toBe('droplets');
  await expect.poll(() => rejected).toBe(1);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  expect(sceneId(controller)).toBe('cluster');
  await expect.poll(() => camera()).toEqual(goal);
  expect(blobs(controller.document.value)).toHaveLength(acceptedFrames.length);
  await expect.poll(() => blobs(controller.document.value).map((node) => node.frame)).toEqual(acceptedFrames);
});

test('a pin mid-glide stores the target camera', async () => {
  const controller = await mount(3);
  const w = () => controller.workspace.value;
  const goal = { x: w().camera.x + 0.2, y: w().camera.y, zoom: w().camera.zoom * 2 };
  const start = w().camera;
  (controller as any).updateWorkspace({ ...w(), camera: goal });
  await applied(controller);
  tap('Digit1', true);
  await expect.poll(toast).toBe('Pinned slot 1');
  (controller as any).updateWorkspace({ ...w(), camera: start });
  await applied(controller);
  tap('Digit1');
  await expect
    .poll(() => w().camera.zoom !== start.zoom && w().camera.zoom !== goal.zoom, { timeout: 5000 })
    .toBe(true);
  expect(shown()).toBe(true);
  expect(controller.snapshotForRecipe().workspace.camera).toEqual(goal);
  expect(controller.snapshotForRecipe().workspace.camera).toEqual(goal);
});

test('wheel zoom during a scene glide starts from the landed camera', async () => {
  const controller = await mount(3);
  const w = () => controller.workspace.value;
  const start = w().camera,
    goal = { x: start.x + 0.2, y: start.y, zoom: start.zoom * 2 };
  (controller as any).updateWorkspace({ ...w(), camera: goal });
  await applied(controller);
  tap('Digit1', true);
  await expect.poll(toast).toBe('Pinned slot 1');
  (controller as any).updateWorkspace({ ...w(), camera: start });
  await applied(controller);
  tap('Digit1');
  await expect
    .poll(() => w().camera.zoom !== start.zoom && w().camera.zoom !== goal.zoom, { timeout: 5000 })
    .toBe(true);

  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height / 2,
      deltaY: -650,
    }),
  );
  const afterWheel = w().camera.zoom;
  expect(afterWheel).toBeGreaterThan(goal.zoom);
  await expect.poll(shown, { timeout: 8000 }).toBe(false);
  expect(w().camera.zoom).toBeCloseTo(afterWheel, 6);
});

test('pan during a scene glide uses the landed zoom immediately', async () => {
  const controller = await mount(3);
  const w = () => controller.workspace.value;
  const start = w().camera,
    goal = { x: start.x + 0.2, y: start.y, zoom: start.zoom * 2 };
  (controller as any).updateWorkspace({ ...w(), camera: goal });
  await applied(controller);
  tap('Digit1', true);
  await expect.poll(toast).toBe('Pinned slot 1');
  (controller as any).updateWorkspace({ ...w(), camera: start });
  await applied(controller);
  tap('Digit1');
  await expect
    .poll(() => w().camera.zoom !== start.zoom && w().camera.zoom !== goal.zoom, { timeout: 5000 })
    .toBe(true);
  controller.handle({ kind: 'tool', tool: 'pan' });

  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect(),
    x = bounds.left + bounds.width / 2,
    y = bounds.top + bounds.height / 2;
  stage.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y }),
  );
  expect(w().camera.zoom).toBe(goal.zoom);
  stage.dispatchEvent(
    new PointerEvent('pointermove', { bubbles: true, pointerId: 1, buttons: 1, clientX: x + 80, clientY: y }),
  );
  const afterPan = w().camera;
  expect(afterPan.zoom).toBe(goal.zoom);
  const panRaster = controller.presentedScene(0)!.view.raster,
    logicalDeltaX = (80 * panRaster.cssWidth) / bounds.width,
    landedPixelsPerWorld = createViewTransform(goal, panRaster).pixelsPerWorld;
  expect(afterPan.x).toBeCloseTo(goal.x - logicalDeltaX / landedPixelsPerWorld, 6);
  stage.dispatchEvent(
    new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: x + 80, clientY: y }),
  );
  await expect.poll(shown, { timeout: 8000 }).toBe(false);
  expect(w().camera).toEqual(afterPan);
});
