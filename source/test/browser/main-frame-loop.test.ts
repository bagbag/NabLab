import { afterEach, beforeEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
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

function nodes(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(nodes) : [])];
}

/** Every evaluation of this source costs about two frames, in the custom worker. */
const slowCode =
  '(x, y, t, softness) => { const n = performance.now(); if (!globalThis.s || n - globalThis.s > 10) { while (performance.now() - n < 30) {} globalThis.s = performance.now(); } return 0.5; }';

function slowRecipe(playing: boolean) {
  const initial = initialMainRecipe();
  const target = nodes(initial.document.root).find(
    (node) => node.kind === 'field' && node.producer.kind === 'influence',
  );
  if (target?.kind !== 'field' || target.producer.kind !== 'influence') {
    throw Error('Missing scalar influence fixture');
  }
  const withSlow = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind === 'field' && node.id === target.id && node.producer.kind === 'influence') {
      return { ...node, producer: { ...node.producer, formula: 'custom', code: slowCode } };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(withSlow) } : node;
  };
  const document = {
    ...initial.document,
    root: { ...initial.document.root, children: initial.document.root.children.map(withSlow) },
  };
  return {
    target: target.id,
    document,
    workspace: { ...initial.workspace, playback: { playing, speed: 1 } },
  };
}

test('a fast pan draws no more often than frames arrive', async () => {
  const initial = initialMainRecipe('signed-noise');
  initial.workspace = { ...initial.workspace, playback: { playing: true, speed: 1 } };
  const controller = await mount(initial);
  const start = controller.workspace.value.camera.x;
  await expect.poll(() => draws).toBeGreaterThan(0);
  draws = 0;
  // Four camera updates per frame: faster than the display can show.
  const arrived = await frames(5000, (index) => {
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

test('a source costing more than a frame keeps drawing while playing', async () => {
  const { document, workspace } = slowRecipe(true);
  const controller = await mount(initialMainRecipe());
  controller.replace(document, workspace, true);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await expect.poll(() => controller.error.value).toBe('');
  const time = controller.committed.value!.time;
  draws = 0;
  const arrived = await frames(2000, () => {});
  expect(controller.error.value).toBe('');
  // Each update costs two frames or more, so draws follow updates, not frames; the loop must not starve them.
  expect(controller.committed.value!.time).toBeGreaterThan(time);
  expect(draws).toBeGreaterThan(10);
  expect(draws).toBeLessThanOrEqual(arrived);
});

test('a source costing more than a frame keeps drawing during a drag', async () => {
  const { document, workspace, target } = slowRecipe(false);
  const controller = await mount(initialMainRecipe());
  controller.replace(document, workspace, true);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await expect.poll(() => controller.error.value).toBe('');
  const generation = controller.committed.value!.generation.document;
  draws = 0;
  const arrived = await frames(2000, (index) => {
    void controller
      .edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1 + (index % 7) * 0.01 } }])
      .catch(() => undefined);
  });
  expect(controller.committed.value!.generation.document).toBeGreaterThan(generation);
  expect(draws).toBeGreaterThan(10);
  expect(draws).toBeLessThanOrEqual(arrived);
});
