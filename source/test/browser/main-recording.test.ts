import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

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
    (candidate) => candidate.textContent === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}

async function waitForAccepted(controller: MainController, predicate: () => boolean) {
  await expect.poll(() => predicate() && !controller.busy.value, { timeout: 20000 }).toBe(true);
}

test('mounted app records accepted GPU fields and drains ordered samples on stop', async () => {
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

  namedButton('Point probe').click();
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
    namedButton('Step').click();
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
