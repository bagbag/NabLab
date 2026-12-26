import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { descendants } from '../../app/output-choices';
import { compositionTransformPoint } from '../../composition';
import { layerOf, on } from '../../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import type { FieldSession } from '../../runtime/field-session';
import { openPanel, pickTool } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import { showPicker } from '../fixtures/show-picker';

let host: HTMLDivElement;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
});

function button(name: string) {
  const result = Array.from(host.querySelectorAll('button')).find(
    (item) => item.getAttribute('aria-label') === name || item.textContent === name,
  );
  if (!result) {
    throw Error(`Missing button '${name}'`);
  }
  return result;
}

function select(name: string) {
  const result = Array.from(host.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith(name))
    ?.querySelector('select');
  if (!result) {
    throw Error(`Missing select '${name}'`);
  }
  return result;
}

function choose(control: HTMLSelectElement, value: string) {
  control.value = value;
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

function enter(control: HTMLInputElement, value: string) {
  control.value = value;
  control.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount() {
  await page.viewport(1000, 760);
  const recipe = initialMainRecipe();
  recipe.workspace = {
    ...recipe.workspace,
    scalarAggregate: null,
    playback: { ...recipe.workspace.playback, playing: false },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  await mounted.controller.ready;
  await applied(mounted.controller);
  return mounted.controller;
}

function velocitySums(root: FieldObjectDefinition): FieldGroupDefinition[] {
  return descendants(root).filter(
    (node): node is FieldGroupDefinition => node.kind === 'group' && node.aggregate?.kind === 'velocity-sum',
  );
}

function currentSum(controller: MainController) {
  return velocitySums(controller.acceptedView.document.root)[0];
}

function nestedSum(controller: MainController) {
  const node = currentSum(controller).children[1];
  if (node?.kind !== 'group' || node.aggregate?.kind !== 'velocity-sum') {
    throw Error('Missing nested Flow sum');
  }
  return node;
}

async function show(controller: MainController, output: FieldRef) {
  Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Look')!
    .click();
  const picker = showPicker(host);
  const key = fieldRefKey(output);
  const operation = output.derive?.[0].op;
  const label =
    currentSum(controller).name + ' · ' + (operation === 'magnitude' ? 'speed' : (operation ?? 'velocity'));
  const option = picker.options.find((item) => item.textContent === label);
  expect(option).toBeDefined();
  picker.choose(option!.value);
  await applied(controller);
  expect(fieldRefKey(controller.acceptedView.workspace.viewState.views[0].subject)).toBe(key);
}

async function samples(
  controller: MainController,
  points: readonly (readonly [number, number])[],
): Promise<readonly (readonly number[])[]> {
  const { session } = controller as unknown as { session: FieldSession };
  const commit = controller.acceptedView.commit!;
  const { subject, id } = controller.acceptedView.workspace.viewState.views[0];
  const output = commit.outputs.find(
    ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(subject),
  );
  if (!output) {
    throw Error('The selected Flow output did not publish');
  }
  const sample = await session.observe(
    {
      view: id,
      kind: 'samples',
      output: output.descriptor.ref,
      latticeId: output.descriptor.lattice.id,
      policyRevision: controller.getQuantityControls(id, output.descriptor.ref)?.identity.policyRevision ?? 0,
      geometryRevision: 0,
      points,
    },
    commit.generation.document,
  );
  if (sample.kind !== 'samples') {
    throw Error('Missing native Flow samples');
  }
  expect(sample.samples.every(({ nativeValid }) => nativeValid)).toBe(true);
  return sample.samples.map(({ components }) => components);
}

test('ordinary Living Add builds an undoable Flow sum and reopens its velocity', async () => {
  const controller = await mount();
  pickTool('e');
  openPanel('Objects');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Add Flow group').click();
  await expect.poll(() => currentSum(controller)?.children.length).toBe(0);
  await applied(controller);
  const sumId = currentSum(controller).id;

  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Flow').click();
  await expect.poll(() => button('Flow').getAttribute('aria-pressed')).toBe('true');
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Add source at centre').click();
  await expect.poll(() => currentSum(controller).children.length).toBe(1);
  await applied(controller);
  controller.selectObject(sumId);
  await applied(controller);
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Add Flow group').click();
  await expect.poll(() => currentSum(controller).children[1]?.kind).toBe('group');
  await applied(controller);
  controller.selectObject(nestedSum(controller).id);
  await applied(controller);
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Flow').click();
  const stage = host.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 5,
      button: 0,
      clientX: bounds.left + bounds.width * 0.45,
      clientY: bounds.top + bounds.height * 0.53,
    }),
  );
  await expect.poll(() => nestedSum(controller).children.length).toBe(1);
  await applied(controller);

  const second = nestedSum(controller).children[0];
  controller.selectObject(nestedSum(controller).id);
  await applied(controller);
  const rotation = host.querySelector<HTMLInputElement>('#explorer-rotation')!;
  rotation.focus();
  enter(rotation, '180');
  rotation.blur();
  await applied(controller);
  expect(nestedSum(controller).frame.rotation).toBeCloseTo(Math.PI);

  const output: FieldRef = { object: sumId, output: 'velocity', meaning: 'velocity' };
  await show(controller, output);
  const [cancelled] = await samples(controller, [[0.55, 0.5]]);
  expect(Math.hypot(cancelled[0], cancelled[1])).toBeLessThan(0.001);
  await show(controller, { object: sumId, output: 'velocity', derive: [{ op: 'magnitude' }] });
  const [speed] = await samples(controller, [[0.55, 0.5]]);
  expect(speed[0]).toBeLessThan(0.001);
  await show(controller, output);

  await controller.edit([{ kind: 'set-enabled', targets: [second.id], enabled: false }]);
  await applied(controller);
  const [enabled] = await samples(controller, [[0.55, 0.5]]);
  expect(enabled[0]).toBeCloseTo(0.125, 3);

  await controller.setSymmetry({ mirrors: 1, twins: 'same' });
  await applied(controller);
  const [mirrored] = await samples(controller, [[0.55, 0.5]]);
  expect(Math.hypot(mirrored[0], mirrored[1])).toBeLessThan(0.001);
  button('Undo').click();
  await expect.poll(() => controller.acceptedView.document.symmetry).toBeUndefined();
  await applied(controller);
  button('Undo').click();
  await expect.poll(() => nestedSum(controller).children[0].enabled).toBe(true);
  await applied(controller);

  const accepted = controller.acceptedView;
  const recipe = decodeFieldRecipe(encodeFieldRecipe(accepted.document, accepted.workspace));
  controller.replace(recipe.document, recipe.workspace);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await applied(controller);
  expect(currentSum(controller).children[0].kind).toBe('vector-field');
  expect(nestedSum(controller).children[0].kind).toBe('vector-field');
  expect(fieldRefKey(controller.acceptedView.workspace.viewState.views[0].subject)).toBe(fieldRefKey(output));
  const [restored] = await samples(controller, [[0.55, 0.5]]);
  expect(Math.hypot(restored[0], restored[1])).toBeLessThan(0.001);

  // A change in the child also changes the native reading of the outer sum.
  const canvasLeaf = nestedSum(controller).children[0];
  pickTool('e');
  openPanel('Objects');
  controller.selectObject(canvasLeaf.id);
  await applied(controller);
  const flowProducer = () => {
    const node = nestedSum(controller).children[0];
    if (node.kind !== 'vector-field') {
      throw Error('Missing edited Flow member');
    }
    return node.producer;
  };
  const strength = () =>
    Array.from(host.querySelectorAll<HTMLLabelElement>('[aria-label="Flow producer editor"] label'))
      .find((label) => label.textContent?.startsWith('Strength'))!
      .querySelector('input')!;
  choose(select('Velocity family'), 'point-vortex');
  await expect.poll(() => flowProducer().kernel).toBe('point-vortex');
  await applied(controller);
  const strengthInput = strength();
  strengthInput.focus();
  enter(strengthInput, '-1');
  strengthInput.blur();
  await expect.poll(() => flowProducer().strength).toBe(-1);
  await applied(controller);

  choose(select('Velocity family'), 'uniform');
  await expect.poll(() => flowProducer()).toMatchObject({ kernel: 'uniform', strength: 1 });
  await applied(controller);
  button('Undo').click();
  await expect.poll(() => flowProducer()).toMatchObject({ kernel: 'point-vortex', strength: -1 });
  await applied(controller);

  const curl: FieldRef = { object: sumId, output: 'velocity', derive: [{ op: 'curl' }] };
  await show(controller, curl);
  const { x, y } = compositionTransformPoint(
    nestedSum(controller).frame,
    canvasLeaf.frame.x,
    canvasLeaf.frame.y,
  );
  const [observedCurl] = await samples(controller, [[x, y]]);
  expect(observedCurl[0]).toBeCloseTo(-2 / flowProducer().scale, 1);
}, 45_000);

test('the cylinder picker starts playing and publishes the ideal exterior and finite core', async () => {
  const controller = await mount();
  const picker = select('Scene');
  const option = Array.from(picker.options).find((item) => item.textContent?.includes('Potential flow'));
  expect(option).toBeDefined();
  choose(picker, option!.value);
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance, { timeout: 10_000 })
    .toMatchObject({ id: option!.value });
  const canvas = host.querySelector<HTMLCanvasElement>('.explorer-stage canvas')!;
  const start = controller.committed.value!.time;
  expect(controller.acceptedView.workspace.playback.playing).toBe(true);
  expect(on(layerOf(controller.acceptedView.workspace.viewState.views[0].look, 'ribbons'))).toBe(true);
  await expect.poll(() => controller.committed.value!.time).toBeGreaterThan(start + 0.25);
  const still = canvas.toDataURL();
  await expect.poll(() => canvas.toDataURL()).not.toBe(still);

  button('Pause').click();
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
  await applied(controller);
  const sum = currentSum(controller);
  const uniform = sum.children.find(
    (node) => node.kind === 'vector-field' && node.producer.kernel === 'uniform',
  );
  const doublet = sum.children.find(
    (node) => node.kind === 'vector-field' && node.producer.kernel === 'doublet',
  );
  if (uniform?.kind !== 'vector-field' || doublet?.kind !== 'vector-field') {
    throw Error('Missing Uniform and Doublet Flow members');
  }
  const radius = doublet.producer.scale / 2;
  const strength = uniform.producer.strength / 2;
  const [front, flank, outside, core] = await samples(controller, [
    [0.5 + radius, 0.5],
    [0.5, 0.5 + radius],
    [0.5 + 1.5 * radius, 0.5 + 0.5 * radius],
    [0.5, 0.5],
  ]);
  expect(Math.hypot(front[0], front[1])).toBeLessThan(0.03);
  expect(flank[0]).toBeCloseTo(2 * strength, 1);
  expect(Math.abs(flank[1])).toBeLessThan(0.03);
  expect(outside[0]).toBeCloseTo(0.68 * strength, 2);
  expect(outside[1]).toBeCloseTo(-0.24 * strength, 2);
  expect(core.every(Number.isFinite)).toBe(true);
}, 30_000);
