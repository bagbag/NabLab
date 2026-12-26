import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { openPanel, stepOnce } from '../fixtures/explorer-shell';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}

async function waitForAccepted(controller: MainController, predicate: () => boolean) {
  await expect.poll(() => predicate() && !controller.busy.value, { timeout: 20000 }).toBe(true);
}

test('mounted app records accepted GPU fields, plots them while recording and drains ordered samples on stop', async () => {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe();
  recipe.workspace = { ...recipe.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await waitForAccepted(controller, () => controller.committed.value !== null);

  openPanel('Measure');
  namedButton('Probe').click();
  await waitForAccepted(controller, () => controller.workspace.value.probes.point !== null);
  namedButton('Inspect').click();
  await waitForAccepted(controller, () => controller.workspace.value.tool === 'inspect');
  const recording = host.querySelector<HTMLInputElement>('#field-probe-record');
  if (!recording) {
    throw Error('Missing point recording control');
  }
  recording.click();
  await waitForAccepted(controller, () => controller.acceptedView.workspace.probes.recording);

  for (let tick = 1; tick <= 3; tick++) {
    stepOnce();
    await waitForAccepted(controller, () => controller.committed.value?.generation.update === tick);
  }
  controller.captureProbes();
  const finalGeneration = controller.committed.value!.generation;
  await expect.poll(() => controller.pointReading.value?.generation).toEqual(finalGeneration);
  const actualGpuValue = controller.pointReading.value!.value;
  if (actualGpuValue === null) {
    throw Error('Expected a finite GPU point sample');
  }
  expect(Number.isFinite(actualGpuValue)).toBe(true);
  // The plot follows the recording rather than waiting for Stop (fx-bnm).
  await expect
    .poll(() => host!.querySelector<SVGSVGElement>('#field-probe-point-history')?.dataset.count, {
      timeout: 20000,
    })
    .toBe('3');
  expect(controller.acceptedView.workspace.probes.recording).toBe(true);

  recording.click();
  await waitForAccepted(controller, () => !controller.acceptedView.workspace.probes.recording);
  await expect.poll(() => controller.pointHistory.value.length).toBe(3);
  const history = controller.pointHistory.value;
  expect(history.map(({ time }) => time)).toEqual([1 / 60, 2 / 60, 3 / 60]);
  expect(history.map(({ generation }) => generation.update)).toEqual([1, 2, 3]);
  expect(history.at(-1)?.generation).toEqual(finalGeneration);
  expect(history.at(-1)?.time).toBe(controller.pointReading.value!.time);
  expect(history.at(-1)?.value).toBeCloseTo(actualGpuValue, 5);
  expect(history.every(({ value }) => value === null || Number.isFinite(value))).toBe(true);
  expect(host.querySelector<SVGSVGElement>('#field-probe-point-history')?.dataset.count).toBe('3');
});

test('at a phone width the Cell inspector, probes and the recording plot fit the stacked drawer', async () => {
  await page.viewport(390, 844);
  const recipe = initialMainRecipe();
  recipe.workspace = { ...recipe.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await waitForAccepted(controller, () => controller.committed.value !== null);

  openPanel('Measure');
  namedButton('Probe').click();
  await waitForAccepted(controller, () => controller.workspace.value.probes.point !== null);
  namedButton('Inspect').click();
  await waitForAccepted(controller, () => controller.workspace.value.tool === 'inspect');
  const inspector = host.querySelector<HTMLElement>('[aria-label="Cell inspector"]')!;
  expect(inspector.closest('[role=tabpanel]')?.hasAttribute('hidden')).toBe(false);
  host.querySelector<HTMLInputElement>('#field-probe-record')!.click();
  await waitForAccepted(controller, () => controller.acceptedView.workspace.probes.recording);
  for (let tick = 1; tick <= 2; tick++) {
    stepOnce();
    await waitForAccepted(controller, () => controller.committed.value?.generation.update === tick);
  }
  await expect
    .poll(() => host!.querySelector<SVGSVGElement>('#field-probe-point-history')?.dataset.count, {
      timeout: 20000,
    })
    .toBe('2');

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  const controls = inspector.querySelectorAll<Element>('input, button, select, svg');
  expect(controls.length).toBeGreaterThan(5);
  for (const control of controls) {
    const rect = control.getBoundingClientRect();
    const name = control.id || control.getAttribute('aria-label') || control.textContent || control.tagName;
    expect(rect.left, name).toBeGreaterThanOrEqual(0);
    expect(rect.right, name).toBeLessThanOrEqual(390);
  }
});
