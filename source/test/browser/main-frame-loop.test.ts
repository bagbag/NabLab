import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { descendants } from '../../app/output-choices';
import type { FieldSession } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let draws = 0;
const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture;

beforeEach(() => {
  draws = 0;
  // Each surface render takes the canvas texture once, so this counts submitted draws.
  GPUCanvasContext.prototype.getCurrentTexture = function (this: GPUCanvasContext) {
    draws++;
    return getCurrentTexture.call(this);
  };
});
afterEach(() => {
  GPUCanvasContext.prototype.getCurrentTexture = getCurrentTexture;
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

async function mount(initial: ReturnType<typeof initialMainRecipe>) {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  expect(controller.error.value).toBe('');
  return controller;
}

/** Calls `onFrame` on every display frame for `ms` and returns how many frames arrived. */
function frames(ms: number, onFrame: (index: number) => void): Promise<number> {
  return new Promise((resolve) => {
    const started = performance.now();
    let count = 0;
    const step = (now: number) => {
      onFrame(count++);
      if (now - started >= ms) {
        resolve(count);
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** Makes every advance and edit of the controller's session cost about two frames. */
function slowUpdates(controller: Awaited<ReturnType<typeof mount>>) {
  const { session } = controller as unknown as { session: FieldSession };
  const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
  const advance = session.advance.bind(session),
    editAhead = session.editAhead.bind(session);
  session.advance = (...args) => wait().then(() => advance(...args));
  session.editAhead = (...args) => wait().then(() => editAhead(...args));
}

test('a fast pan draws no more often than frames arrive', async () => {
  const initial = initialMainRecipe('signed-noise');
  initial.workspace = { ...initial.workspace, playback: { playing: true, speed: 1 } };
  const controller = await mount(initial);
  const start = controller.workspace.value.camera.x;
  await expect.poll(() => draws).toBeGreaterThan(0);
  draws = 0;
  // Four camera updates per frame: faster than the display can show.
  const arrived = await frames(2000, (index) => {
    for (let update = 0; update < 4; update++) {
      const camera = controller.workspace.value.camera;
      controller.setWorkspace({
        ...controller.workspace.value,
        camera: { ...camera, x: start + Math.sin((index * 4 + update) / 40) * 0.2 },
      });
    }
  });
  // Counted before the loop settles: only the frames of the pan itself.
  const drawn = draws;
  await applied(controller);
  expect(controller.workspace.value.camera.x).not.toBe(start);
  expect(drawn).toBeLessThanOrEqual(arrived);
  // The art keeps up: nearly every frame had something new to draw.
  expect(drawn).toBeGreaterThan(arrived / 2);
  expect(controller.error.value).toBe('');
});

test('an update costing more than a frame keeps drawing while playing', async () => {
  const initial = initialMainRecipe();
  const controller = await mount({
    ...initial,
    workspace: { ...initial.workspace, playback: { playing: true, speed: 1 } },
  });
  slowUpdates(controller);
  const time = controller.committed.value!.time;
  draws = 0;
  const arrived = await frames(2000, () => {});
  expect(controller.error.value).toBe('');
  // Each update costs two frames or more, so draws follow updates, not frames; the loop must not starve them.
  expect(controller.committed.value!.time).toBeGreaterThan(time);
  expect(draws).toBeGreaterThan(10);
  expect(draws).toBeLessThanOrEqual(arrived);
});

test('an update costing more than a frame keeps drawing during a drag', async () => {
  const initial = initialMainRecipe();
  const controller = await mount({
    ...initial,
    workspace: { ...initial.workspace, playback: { playing: false, speed: 1 } },
  });
  slowUpdates(controller);
  const generation = controller.committed.value!.generation.document;
  draws = 0;
  const arrived = await frames(2000, (index) => {
    void controller
      .edit([{ kind: 'patch-scalar-values', targets: ['source-1'], patch: { gain: 1 + (index % 7) * 0.01 } }])
      .catch(() => undefined);
  });
  expect(controller.committed.value!.generation.document).toBeGreaterThan(generation);
  expect(draws).toBeGreaterThan(10);
  expect(draws).toBeLessThanOrEqual(arrived);
});

test('playing a heat scene neither waits for the GPU nor renders the whole explorer on each frame', async () => {
  const controller = await mount(initialMainRecipe('grid-heat-thermal-cloak'));
  let scopes = 0,
    renders = 0;
  const popErrorScope = GPUDevice.prototype.popErrorScope;
  GPUDevice.prototype.popErrorScope = function () {
    scopes++;
    return popErrorScope.call(this);
  };
  // The toolbar reads this once each time the explorer renders.
  Object.defineProperty(controller, 'canUndo', {
    get() {
      renders++;
      return false;
    },
  });
  try {
    // Loading settles first: late compiles and the first readings may still render.
    await frames(1000, () => {});
    scopes = renders = 0;
    const { update } = controller.committed.value!.generation;
    await frames(1000, () => {});
    expect(controller.committed.value!.generation.update - update).toBeGreaterThan(10);
    expect(scopes).toBe(0);
    expect(renders).toBeLessThan(5);
  } finally {
    GPUDevice.prototype.popErrorScope = popErrorScope;
  }
  expect(controller.error.value).toBe('');
});

test('dragging a burner of a heat scene never waits for the GPU and ends where it was let go', async () => {
  const controller = await mount(initialMainRecipe('grid-heat-copper-pan'));
  const popErrorScope = GPUDevice.prototype.popErrorScope;
  let scopes = 0;
  GPUDevice.prototype.popErrorScope = function () {
    scopes++;
    return popErrorScope.call(this);
  };
  try {
    let x = 0.5;
    const drag = () => {
      x += 0.0005;
      void controller.edit([
        { kind: 'patch-spatial-transform', target: 'burner-steel', patch: { frame: { x } } },
      ]);
    };
    // The first edits may still make room; the ones after them need no more.
    await frames(500, drag);
    scopes = 0;
    const { document } = controller.committed.value!.generation;
    await frames(1000, drag);
    await expect.poll(() => controller.committed.value!.poses['burner-steel'].frame.x).toBeCloseTo(x);
    expect(controller.committed.value!.generation.document - document).toBeGreaterThan(10);
    expect(scopes).toBe(0);
  } finally {
    GPUDevice.prototype.popErrorScope = popErrorScope;
  }
  expect(controller.error.value).toBe('');
});

test('dragging a slider renders the explorer once per edit and no closed panel, which opens with current values', async () => {
  const controller = await mount(initialMainRecipe('grid-heat-copper-pan'));
  controller.selectObject('burner-steel');
  const slider = () =>
    host!.querySelector<HTMLInputElement>('.scene-card-selected input[type="range"][aria-label="Size"]')!;
  await expect.poll(slider).not.toBeNull();
  const size = () =>
    descendants(controller.document.value.root).find(({ id }) => id === 'burner-steel')!.frame.size;
  const panelSize = () => host!.querySelector<HTMLInputElement>('#explorer-size')!;
  const tab = () => host!.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Objects"]')!;
  const section = () => host!.querySelector<HTMLDetailsElement>('[data-drawer-tab="objects"] details')!;
  section().open = !section().open;
  const start = size(),
    opened = section().open,
    kept = panelSize();
  const min = Number(slider().min),
    max = Number(slider().max);
  let step = 0;
  const drag = () => {
    const input = slider();
    input.value = String(min + (max - min) * (0.5 + 0.3 * Math.sin(++step / 20)));
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
  };

  slider().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await frames(500, drag);
  let renders = 0;
  // The toolbar reads this once each time the explorer renders.
  Object.defineProperty(controller, 'undoLabel', {
    configurable: true,
    get() {
      renders++;
      return undefined;
    },
  });
  const objectsRenders = vi.spyOn(controller, 'canAddInto');
  const { document: first } = controller.committed.value!.generation;
  await frames(1000, drag);
  const edits = controller.committed.value!.generation.document - first;
  expect(edits).toBeGreaterThan(10);
  expect(renders).toBeLessThanOrEqual(edits + 3);
  expect(objectsRenders).not.toHaveBeenCalled();
  Reflect.deleteProperty(controller, 'undoLabel');

  tab().click();
  await frames(300, drag);
  await expect.poll(() => Number(panelSize().value)).toBeCloseTo(size(), 2);
  expect(section().open).toBe(opened);
  tab().click();
  await frames(300, drag);
  slider().dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  await expect.poll(() => Number(panelSize().value)).toBeCloseTo(size(), 2);
  expect(panelSize()).toBe(kept);

  await expect.poll(() => controller.canUndo).toBe(true);
  controller.undo();
  await expect.poll(size).toBe(start);
  await expect.poll(() => controller.canUndo).toBe(false);
  await expect.poll(() => Number(panelSize().value)).toBeCloseTo(start, 2);
  expect(controller.error.value).toBe('');
});
