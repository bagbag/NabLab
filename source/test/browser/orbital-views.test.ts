import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf, layerOf, scaleOf } from '../../looks';
import type { FieldObjectDefinition } from '../../model/field-document';
import { subjectPolicy } from '../../model/field-workspace';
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

const labelled = <T extends Element>(name: string, selector: string) => {
  const found = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith(name))
    ?.querySelector<T>(selector);
  if (!found) {
    throw Error(`Missing control '${name}'`);
  }
  return found;
};
const nodes = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
  node,
  ...(node.kind === 'group' ? node.children.flatMap(nodes) : []),
];

/** The paused orbital scene, its one view showing phase × density with fit on. */
async function orbitalScene() {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe('orbital-superposition', 17);
  recipe.workspace = { ...recipe.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  expect(controller.error.value).toBe('');
  return controller;
}

/** Canvas pixels from a screenshot, since the canvas is offscreen to readback; the middle avoids the dock and drawer. */
async function picture() {
  const image = new Image();
  image.src = `data:image/png;base64,${await page.screenshot({ element: host!.querySelector('canvas')!, base64: true, save: false })}`;
  await image.decode();
  const scratch = document.createElement('canvas');
  scratch.width = image.width;
  scratch.height = image.height;
  const context = scratch.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(340, 200, 520, 480).data;
}
const meanDifference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / a.length;
};

test('signed amplitude keeps the palette, offers Use Berlin, says its slice, and inverts at reference phase pi', async () => {
  const controller = await orbitalScene();
  const view = () => controller.workspace.value.modes.living.views[0];
  const object = view().subject.object;
  const preview = labelled<HTMLSelectElement>('Show', 'select');
  const signed = Array.from(preview.options).find(
    (option) =>
      option.textContent ===
      `${nodes(controller.document.value.root).find((node) => node.id === object)!.name} · signed amplitude`,
  )!;
  const before = colorScaleOf(view().look).palette;
  expect(before).not.toBe('berlin');
  preview.value = signed.value;
  preview.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  expect(view().subject).toMatchObject({ object, derive: [{ op: 'signed-amplitude' }] });
  // The phase colours store a scalar's default cyclic reading, its slope's direction, and draw it (Q4).
  const fieldReason = () => host!.querySelector('[aria-label="Field layer"] .mc-reason')?.textContent;
  expect(layerOf(view().look, 'field')?.quantity).toEqual({
    from: 'view',
    derive: [{ op: 'gradient' }, { op: 'direction' }],
  });
  await expect.poll(fieldReason).toBeUndefined();
  const shading = labelled<HTMLSelectElement>('Shading', 'select');
  shading.value = 'palette';
  shading.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  await expect.poll(fieldReason).toBeUndefined();
  expect(colorScaleOf(view().look).palette).toBe(before);
  const useBerlin = () =>
    Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === 'Use Berlin');
  await expect.poll(useBerlin).toBeTruthy();
  useBerlin()!.click();
  await applied(controller);
  expect(colorScaleOf(view().look).palette).toBe('berlin');
  await expect.poll(useBerlin).toBeUndefined();

  controller.handle({ kind: 'look-settings', views: [view().id], changes: { frame: { legend: true } } });
  await applied(controller);
  await expect
    .poll(() => host!.querySelector('[aria-label="Color scale"] .mc-scale-title')?.textContent)
    .toBe('xy slice, z = 0 a0');

  const statistics = () => {
    const controls = controller.getDisplayControls(view().id),
      step = controls?.identity.output.derive?.[0];
    return controls && step?.op === 'signed-amplitude' && controls.statistics.available
      ? { phase: step.referencePhase, ...controls.statistics }
      : undefined;
  };
  await expect.poll(() => statistics()?.phase).toBe(0);
  const atZero = statistics()!;
  expect(atZero.min).toBeLessThan(0);
  expect(atZero.max).toBeGreaterThan(0);

  const phase = labelled<HTMLInputElement>('Reference phase (rad)', 'input[type="number"]');
  phase.value = String(Math.PI);
  phase.dispatchEvent(new Event('input', { bubbles: true }));
  await applied(controller);
  // The select still names signed amplitude, not "Current output" (re-read: the panel may re-render).
  const shownChoice = labelled<HTMLSelectElement>('Show', 'select');
  expect(shownChoice.selectedOptions[0]?.textContent).toBe(signed.textContent);
  await expect.poll(() => statistics()?.phase).toBe(Math.PI);
  const atPi = statistics()!;
  const scale = Math.max(-atZero.min!, atZero.max!);
  expect(Math.abs(atPi.min! + atZero.max!) / scale).toBeLessThan(1e-4);
  expect(Math.abs(atPi.max! + atZero.min!) / scale).toBeLessThan(1e-4);
  // A phase move leaves the palette alone.
  expect(colorScaleOf(view().look).palette).toBe('berlin');

  // A drag is a run of input events on one slider: each phase is a new output, and the panel must not remount.
  const slider = host!.querySelector<HTMLInputElement>('input[aria-label="Reference phase (rad) slider"]')!;
  for (const value of [1, 2]) {
    slider.value = String(value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await applied(controller);
    expect(slider.isConnected).toBe(true);
  }
  expect(view().subject).toMatchObject({ derive: [{ referencePhase: 2 }] });
  expect(controller.error.value).toBe('');
}, 60_000);

test('turning the reference phase keeps a typed threshold and the inspected cell; another output starts at Auto', async () => {
  const controller = await orbitalScene();
  const view = () => controller.workspace.value.modes.living.views[0];
  const choose = async (match: (text: string) => boolean) => {
    const preview = labelled<HTMLSelectElement>('Show', 'select');
    const option = Array.from(preview.options).find((o) => match(o.textContent ?? ''))!;
    preview.value = option.value;
    preview.dispatchEvent(new Event('change', { bubbles: true }));
    await applied(controller);
  };
  const policy = () => {
    const policy = subjectPolicy(view());
    if (!policy) {
      throw Error('expected a scalar view');
    }
    return policy;
  };
  await choose((text) => text.endsWith('· signed amplitude'));
  controller.setScalarThreshold([view().id], 0);
  controller.inspectCell([32, 32], view().id);
  await applied(controller);
  await expect.poll(() => controller.cell.value?.observation.corners).toBeDefined();
  const before = controller.cell.value!.observation.corners!;

  const phase = labelled<HTMLInputElement>('Reference phase (rad)', 'input[type="number"]');
  phase.value = String(Math.PI);
  phase.dispatchEvent(new Event('input', { bubbles: true }));
  await applied(controller);
  expect(view().subject).toMatchObject({ derive: [{ referencePhase: Math.PI }] });
  expect(policy()).toMatchObject({ threshold: 0, autoThreshold: false, rangeMode: 'manual' });
  expect(controller.workspace.value.modes.living.inspectedCell).toEqual({ view: view().id, cell: [32, 32] });
  await expect
    .poll(() => {
      const cell = controller.cell.value,
        step = cell?.output.derive?.[0];
      return cell && step?.op === 'signed-amplitude' && step.referencePhase === Math.PI
        ? cell.observation.corners
        : undefined;
    })
    .toBeDefined();
  const after = controller.cell.value!.observation.corners!;
  expect(after.some((corner, i) => Math.abs(corner - before[i]) > 1e-9)).toBe(true);
  expect(controller.cell.value!.threshold).toBe(0);

  await choose((text) => !text.endsWith('· signed amplitude'));
  expect(controller.error.value).toBe('');
  expect(view().subject).not.toMatchObject({ derive: [{ op: 'signed-amplitude' }] });
  expect(policy()).toMatchObject({ autoThreshold: true, rangeMode: 'auto' });
}, 60_000);

test('phase × density with fit keeps its brightness when the density grows; typed bounds do not', async () => {
  const controller = await orbitalScene();
  const view = () => controller.workspace.value.modes.living.views[0];
  // Phase × density: the Field draws the complex subject's phase, and its density scale fits.
  const density = () => scaleOf(view().look, layerOf(view().look, 'field')!.quantity);
  expect(kindOf(view().subject)).toBe('complex');
  expect(layerOf(view().look, 'field')).toMatchObject({ draw: 'cyclic' });
  expect(density()?.weightFit).not.toBe(false);
  const orbital = nodes(controller.document.value.root).find(
    (node) => node.kind === 'complex-field' && node.producer.kind === 'orbital',
  )!;
  if (orbital.kind !== 'complex-field' || orbital.producer.kind !== 'orbital') {
    throw Error('Orbital scene lost its orbital');
  }
  const original = orbital.producer;
  // Three times the amplitude is nine times the density everywhere, the picture's shape unchanged.
  const grown = {
    ...original,
    terms: original.terms.map((term) => ({
      ...term,
      coefficient: [3 * term.coefficient[0], 3 * term.coefficient[1]] as const,
    })),
  };
  const undo = () => host!.querySelector<HTMLButtonElement>('[aria-label="Edit history"] button')!;
  const redo = () => host!.querySelectorAll<HTMLButtonElement>('[aria-label="Edit history"] button')[1];

  const fitBefore = await picture();
  await controller.edit([{ kind: 'replace-complex-producer', target: orbital.id, producer: grown }]);
  // Undo and Redo re-fit Auto to the field at once, as a load does (fx-3ol), so no playback is needed.
  undo().click();
  await applied(controller);
  redo().click();
  await applied(controller);
  expect(controller.error.value).toBe('');
  const fitGrown = await picture();
  expect(meanDifference(fitBefore, fitGrown)).toBeLessThan(1);

  // Fit reads the density's remembered field range, not the threshold's useful range (that range padded by a tenth of
  // its span each side): a density view on the same grid remembers the same range, and typing it as the bounds gives
  // the same picture.
  const button = (name: string) =>
    Array.from(host!.querySelectorAll('button')).find((b) => b.textContent === name)!;
  button('Add view').click();
  await expect.poll(() => controller.workspace.value.modes.living.views).toHaveLength(2);
  const probe = controller.workspace.value.modes.living.views[1].id;
  controller.handle({
    kind: 'select-output',
    views: [probe],
    output: {
      object: view().subject.object,
      output: 'amplitude',
      derive: [{ op: 'density' }],
    },
  });
  await applied(controller);
  await expect.poll(() => controller.getDisplayControls(probe)?.fieldRange).toBeDefined();
  const { fieldRange, bounds: useful } = controller.getDisplayControls(probe)!;
  expect(useful.max - fieldRange!.max).toBeGreaterThan(0.05 * (fieldRange!.max - fieldRange!.min));
  controller.selectViews([probe]);
  await applied(controller);
  button('Remove view').click();
  await expect.poll(() => controller.workspace.value.modes.living.views).toHaveLength(1);
  controller.selectViews([view().id]);
  await applied(controller);
  expect(meanDifference(await picture(), fitGrown)).toBeLessThan(1);

  // Typing bounds turns fit off.
  for (const [key, value] of [
    ['minimum', fieldRange!.min],
    ['maximum', fieldRange!.max],
  ] as const) {
    const input = labelled<HTMLInputElement>(`Density bounds ${key}`, 'input');
    input.focus();
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await expect.poll(() => density()?.weightFit).toBe(false);
  await applied(controller);
  const typedGrown = await picture();
  console.log(
    'fx-cfc fit',
    JSON.stringify({ fieldRange, useful, typed: meanDifference(typedGrown, fitGrown) }),
  );
  expect(meanDifference(typedGrown, fitGrown)).toBeLessThan(1);
  undo().click();
  await applied(controller);
  const typedBefore = await picture();
  expect(meanDifference(typedBefore, typedGrown)).toBeGreaterThan(8);
}, 60_000);
