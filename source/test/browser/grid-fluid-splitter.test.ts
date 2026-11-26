import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import type { FieldRef } from '../../model/field-output';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import type { FieldSession } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
});

const nodes = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
  node,
  ...(node.kind === 'group' ? node.children.flatMap(nodes) : []),
];

function playback(controller: MainController, playing: boolean) {
  controller.setWorkspace({ ...controller.workspace.value, playback: { playing, speed: 2 } });
}

async function runFor(controller: MainController, seconds: number) {
  const target = controller.committed.value!.time + seconds;
  playback(controller, true);
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 55_000 }).toBeGreaterThan(target);
  playback(controller, false);
  await applied(controller);
}

const outletSamples = ([first, last]: readonly [number, number]) =>
  [0.83, 0.86, 0.89, 0.92, 0.95].flatMap((x) =>
    Array.from({ length: 13 }, (_, index) => [x, first + (index / 12) * (last - first)] as const),
  );
const upper = outletSamples([0.29, 0.46]);
const lower = outletSamples([0.54, 0.71]);

async function observe(controller: MainController, label: string) {
  // The scratch fixture reads the same session drawn by the mounted explorer.
  const { session } = controller as unknown as { session: FieldSession };
  const commit = controller.committed.value!;
  const descriptor = commit.outputs.find(
    ({ descriptor }) =>
      descriptor.ref.object === 'grid-fluid-splitter-grid' && descriptor.ref.output === 'value',
  )!.descriptor;
  const result = await session.observe(
    {
      view: 0,
      kind: 'samples',
      output: descriptor.ref,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points: [...upper, ...lower],
    },
    commit.generation.document,
  );
  if (result.kind !== 'samples') {
    throw Error('Missing outlet samples');
  }
  const mean = (samples: typeof result.samples) =>
    samples.reduce((sum, sample) => sum + (sample.components[0] ?? 0), 0) / samples.length;
  const snapshot = {
    seconds: commit.time,
    upper: mean(result.samples.slice(0, upper.length)),
    lower: mean(result.samples.slice(upper.length)),
  };
  const canvas = host!.querySelector<HTMLCanvasElement>('[aria-label^="Field canvas"] canvas')!;
  const bounds = canvas.getBoundingClientRect();
  const overlay = document.createElement('canvas');
  Object.assign(overlay.style, {
    position: 'fixed',
    left: `${bounds.left}px`,
    top: `${bounds.top}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
  });
  document.body.append(overlay);
  try {
    expect(await session.captureNextDraw(overlay)).toBe(true);
    expect(overlay.width).toBeGreaterThan(500);
    const pixels = overlay.getContext('2d')!.getImageData(0, 0, overlay.width, overlay.height).data;
    let walls = 0;
    let smoke = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const [red, green, blue] = pixels.subarray(index, index + 3);
      if (blue > 100 && green > red + 5 && blue > green + 5) {
        walls++;
      }
      if (green > 80 && green > red + 20) {
        smoke++;
      }
    }
    expect(walls, `${label}: visible obstacle contour`).toBeGreaterThan(0);
    expect(smoke, `${label}: visible dye`).toBeGreaterThan(0);
  } finally {
    overlay.remove();
  }
  return snapshot;
}

function dragGate(controller: MainController) {
  const stage = host!.querySelector<HTMLElement>('[aria-label^="Field canvas"]')!;
  const canvas = stage.querySelector<HTMLCanvasElement>('canvas')!;
  const bounds = stage.getBoundingClientRect();
  const view = createViewTransform(controller.acceptedView.workspace.camera, {
    cssWidth: bounds.width,
    cssHeight: bounds.height,
    width: canvas.width,
    height: canvas.height,
    insetRight: controller.presentedScene(0)?.view.raster.insetRight,
  });
  const from = viewWorldToCss(view, { x: 0.45, y: 0.37 });
  const to = viewWorldToCss(view, { x: 0.45, y: 0.63 });
  const fire = (type: string, at: { x: number; y: number }) =>
    stage.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 67,
        button: 0,
        clientX: bounds.left + at.x,
        clientY: bounds.top + at.y,
      }),
    );
  const lowerRight = viewWorldToCss(view, { x: 0.95, y: 0.71 });
  const upperRight = viewWorldToCss(view, { x: 0.95, y: 0.29 });
  expect(lowerRight.x).toBeLessThan(bounds.width);
  expect(upperRight.y).toBeGreaterThan(0);
  expect(lowerRight.y).toBeLessThan(bounds.height);
  fire('pointerdown', from);
  fire('pointermove', to);
  fire('pointerup', to);
}

test('the Scene picker opens Smoke splitter and one gate drag switches and clears its outlet', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const scene = Array.from(host.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Scene'))
    ?.querySelector('select');
  expect(scene?.querySelector('option[value="grid-fluid-splitter"]')?.textContent).toBe('Smoke splitter');
  expect(scene?.querySelector('option[value="grid-fluid-cylinder"]')?.textContent).toBe(
    'Flow past a cylinder',
  );
  scene!.value = 'grid-fluid-splitter';
  scene!.dispatchEvent(new Event('change', { bubbles: true }));
  await expect
    .poll(() => controller.workspace.value.modes.living.provenance)
    .toMatchObject({ id: 'grid-fluid-splitter' });
  await expect
    .poll(() => host!.textContent)
    .toContain('Press E and drag the gate across the fork to send smoke through the other outlet.');
  const obstacleGroup = nodes(controller.acceptedView.document.root).find(
      (node) => node.kind === 'group' && node.name === 'Splitter',
    ),
    obstacleRef: FieldRef | undefined = obstacleGroup && { object: obstacleGroup.id, output: 'value' };
  expect(obstacleRef).toBeDefined();
  expect(controller.acceptedView.workspace.modes.living.views[0].policies).toContainEqual({
    quantity: obstacleRef,
    policy: expect.objectContaining({
      threshold: 0,
      autoThreshold: false,
      rangeMode: 'manual',
      bounds: { min: -0.1, max: 0.1 },
    }),
  });
  playback(controller, false);
  await applied(controller);
  await runFor(controller, 3);
  await expect.poll(() => controller.getQuantityControls(0, obstacleRef!)?.statistics.available).toBe(true);
  expect(controller.getQuantityControls(0, obstacleRef!)?.threshold).toBe(0);
  const before = await observe(controller, 'before');

  Array.from(host.querySelectorAll('button'))
    .find(({ textContent }) => textContent === 'Edit')!
    .click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
  dragGate(controller);
  await applied(controller);
  const gate = () => nodes(controller.acceptedView.document.root).find(({ id }) => id === 'gate')!;
  console.info('SPLITTER_DRAG', JSON.stringify({ frame: gate().frame, error: controller.error.value }));
  expect(gate().frame.x).toBeCloseTo(0.45, 2);
  expect(gate().frame.y).toBeCloseTo(0.63, 2);

  await runFor(controller, 0.55);
  await observe(controller, 'transition');
  await runFor(controller, 2.45);
  const after = await observe(controller, 'after');
  expect(before.lower).toBeGreaterThan(0.03);
  expect(before.lower).toBeGreaterThan(before.upper * 3);
  expect(after.upper).toBeGreaterThan(0.03);
  expect(after.upper).toBeGreaterThan(after.lower * 3);
  expect(after.lower).toBeLessThan(before.lower * 0.5);

  // The ordinary responsive layout must keep both outlets and the draggable gate in the field canvas.
  await page.viewport(640, 900);
  await expect.poll(() => controller.presentedScene(0)?.view.raster.cssWidth).toBeGreaterThan(0);
  const stage = host.querySelector<HTMLElement>('[aria-label^="Field canvas"]')!;
  const canvas = stage.querySelector<HTMLCanvasElement>('canvas')!;
  const bounds = stage.getBoundingClientRect();
  const raster = controller.presentedScene(0)!.view.raster;
  const view = createViewTransform(controller.acceptedView.workspace.camera, {
    cssWidth: bounds.width,
    cssHeight: bounds.height,
    width: canvas.width,
    height: canvas.height,
    insetRight: raster.insetRight,
  });
  for (const point of [
    { x: 0.95, y: 0.29 },
    { x: 0.95, y: 0.71 },
    { x: 0.45, y: 0.63 },
  ]) {
    const at = viewWorldToCss(view, point);
    expect(at.x).toBeGreaterThan(0);
    expect(at.x).toBeLessThan(bounds.width);
    expect(at.y).toBeGreaterThan(0);
    expect(at.y).toBeLessThan(bounds.height);
  }
}, 125_000);
