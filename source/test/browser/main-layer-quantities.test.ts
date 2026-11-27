import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { descendants, outputChoices } from '../../app/output-choices';
import { layerOf, type SubjectObjectQuantity } from '../../looks';
import { fieldRefKey } from '../../model/field-output';
import { drawnScalars } from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

/** Canvas pixels from a screenshot, since the canvas is offscreen to readback. */
async function picture() {
  const image = new Image();
  image.src = `data:image/png;base64,${await page.screenshot({ element: host!.querySelector('canvas')!, base64: true, save: false })}`;
  await image.decode();
  const scratch = document.createElement('canvas');
  scratch.width = image.width;
  scratch.height = image.height;
  const context = scratch.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

test('each layer on another output is evaluated with its own Auto range, the art reading two roots', async () => {
  await page.viewport(900, 700);
  const initial = initialMainRecipe('droplets', 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const c = mounted.controller;
  await c.ready;
  await expect.poll(() => c.presentedScene(0) !== undefined).toBe(true);
  const view = c.workspace.value.modes.living.views[0];
  const branch = c.document.value.root.children.find(
    (node) => node.id === c.workspace.value.experiments.living,
  )!;
  // Two droplets other than the shown sum: the levels read one, the point classes the other.
  const [lines, points] = outputChoices(descendants(branch))
    .map((choice) => choice.output)
    .filter((ref) => kindOf(ref) === 'scalar' && ref.object !== view.subject.object);
  c.handle({
    kind: 'look-settings',
    views: [view.id],
    changes: {
      layers: {
        field: { draw: 'palette' },
        contours: { quantity: lines, levels: { count: 6 } },
        analysis: { quantity: points, points: true },
      },
    },
  });
  const shown = () => c.workspace.value.modes.living.views[0];
  await expect.poll(() => Object.keys(drawnScalars(shown())).sort()).toEqual(['analysis', 'field', 'lines']);
  // Every quantity reports controls from its own channel: three evaluations, three Auto ranges.
  const refs = [view.subject, lines, points];
  await expect
    .poll(() => refs.every((ref) => c.getQuantityControls(view.id, ref) !== undefined), { timeout: 20_000 })
    .toBe(true);
  const ranges = refs.map((ref) => JSON.stringify(c.getQuantityControls(view.id, ref)!.statistics.max));
  expect(new Set(ranges).size).toBeGreaterThan(1);
  expect(new Set(refs.map(fieldRefKey)).size).toBe(3);
  expect(c.error.value).toBe('');

  // The point classes draw from their own quantity: classing the shown sum instead moves them.
  await applied(c);
  const onPoints = await picture();
  c.handle({
    kind: 'look-settings',
    views: [view.id],
    changes: { layers: { analysis: { quantity: view.subject } } },
  });
  await expect.poll(() => fieldRefKey(drawnScalars(shown()).analysis!)).toBe(fieldRefKey(view.subject));
  await applied(c);
  const onSubject = await picture();
  let changed = 0;
  for (let i = 0; i < onPoints.length; i += 4) {
    changed +=
      Math.abs(onPoints[i] - onSubject[i]) + Math.abs(onPoints[i + 1] - onSubject[i + 1]) > 24 ? 1 : 0;
  }
  expect(changed).toBeGreaterThan(50);
  expect(c.error.value).toBe('');
});

test('a threshold change reaches an absolute contour when Show changes in the same frame', async () => {
  await page.viewport(900, 700);
  const initial = initialMainRecipe('droplets', 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  const view = controller.workspace.value.modes.living.views[0];
  const branch = controller.document.value.root.children.find(
    (node) => node.id === controller.workspace.value.experiments.living,
  )!;
  const next = outputChoices(descendants(branch)).find(
    ({ output }) => kindOf(output) === 'scalar' && output.object !== view.subject.object,
  )!.output;
  controller.handle({
    kind: 'look-settings',
    views: [view.id],
    changes: { layers: { contours: { quantity: view.subject, levels: { count: 6 } } } },
  });
  await applied(controller);
  await expect.poll(() => controller.getQuantityControls(view.id, view.subject)).toBeDefined();

  controller.setScalarThreshold([view.id], 0.37);
  controller.handle({ kind: 'select-output', views: [view.id], output: next });
  await expect.poll(() => controller.getDisplayControls(view.id)?.identity.output).toEqual(next);
  await expect.poll(() => controller.getQuantityControls(view.id, view.subject)?.threshold).toBeCloseTo(0.37);
  expect(controller.error.value).toBe('');
});

test('a portable pressure layer goes dormant on a different subject and returns on the Flow grid', async () => {
  await page.viewport(1180, 900);
  const initial = initialMainRecipe('grid-lbm-karman');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  const shown = () => controller.workspace.value.modes.living.views[0];
  const flow = shown().subject;
  const quantity = {
    from: 'subject-object',
    output: 'named',
    name: 'pressure',
    kind: 'scalar',
  } as const satisfies SubjectObjectQuantity;
  const pressure = { object: flow.object, output: 'named', name: 'pressure', kind: 'scalar' } as const;
  controller.handle({
    kind: 'look-settings',
    views: [0],
    changes: {
      layers: { contours: { quantity, levels: { count: 6 }, threshold: {}, at: '@grid.wet.threshold' } },
    },
  });
  await applied(controller);
  await expect.poll(() => controller.getQuantityControls(0, pressure)).toBeDefined();
  expect(host.textContent).toContain('The contour quantity has no wet shoreline.');
  const cylinder = { object: 'cylinder', output: 'value' } as const;
  controller.handle({ kind: 'select-output', views: [0], output: cylinder });
  await applied(controller);
  expect(controller.acceptedView.workspace.modes.living.views[0].subject).toEqual(cylinder);
  expect(layerOf(shown().look, 'contours')?.quantity).toEqual(quantity);
  expect(drawnScalars(shown(), controller.outputAvailable).lines).toEqual(cylinder);
  expect(host.textContent).toContain('The subject has no pressure output.');
  expect(controller.error.value).toBe('');
  controller.handle({ kind: 'select-output', views: [0], output: flow });
  await applied(controller);
  await expect.poll(() => controller.getQuantityControls(0, pressure)).toBeDefined();
  expect(host.textContent).not.toContain('The subject has no pressure output.');
  controller.handle({
    kind: 'look-settings',
    views: [0],
    changes: {
      layers: {
        field: { draw: 'palette', quantity: { ...quantity, name: 'depth' } },
        contours: { hidden: true },
      },
    },
  });
  await applied(controller);
  const speed =
    drawnScalars(shown(), controller.outputAvailable).field ??
    drawnScalars(shown(), controller.outputAvailable).lines;
  expect(speed).toMatchObject({ object: flow.object, output: 'velocity', derive: [{ op: 'magnitude' }] });
  controller.setScalarThreshold([0], 0.37, speed);
  await applied(controller);
  await expect.poll(() => controller.getQuantityControls(0, speed!)?.threshold).toBeCloseTo(0.37);
  controller.handle({ kind: 'keep-look', value: true });
  controller.handle({ kind: 'scene', id: 'droplets' });
  await applied(controller);
  expect(layerOf(shown().look, 'field')?.quantity).toEqual({ ...quantity, name: 'depth' });
  expect(drawnScalars(shown(), controller.outputAvailable).lines).toEqual(shown().subject);
  expect(controller.error.value).toBe('');
});
