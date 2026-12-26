import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';
import { showPicker } from '../fixtures/show-picker';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

// fx-0maku: the gas row's named outputs are pickable in Show and each one draws.
test('the Sod scene offers Pressure, Mach and Schlieren in Show and draws each', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host);
  const { controller } = mounted;
  await controller.ready;
  controller.handle({ kind: 'scene', id: 'grid-gas-dynamics-sod' });
  await applied(controller);
  expect(controller.acceptedView.workspace.probes.line?.quantity).toEqual({
    object: 'grid-gas-dynamics-sod-grid',
    output: 'value',
  });
  await expect.poll(() => controller.lineReading.value?.values.some((value) => value !== null)).toBe(true);
  const fronts = ['Expansion fan', 'Contact', 'Shock'];
  // The list also names the tube's diaphragm and its pressure gauges.
  const labelsOnStage = () =>
    Array.from(host!.querySelectorAll('[aria-label="Scene callouts"] li'), (item) => item.textContent).filter(
      (text) => fronts.includes(text!),
    );
  await expect.poll(labelsOnStage, { timeout: 9000 }).toEqual(fronts);
  const picker = () => showPicker(host!);
  const image = () => host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!.toDataURL();
  const options = picker().options;
  const labels = options.map((option) => option.textContent?.trim());
  for (const name of ['Pressure', 'Mach', 'Schlieren']) {
    expect(labels.some((label) => label?.includes(name))).toBe(true);
  }
  // Three briefly separated slopes can merge again on the 64-point line before the waves resolve.
  await expect.poll(() => controller.lineReading.value?.time ?? 0, { timeout: 9000 }).toBeGreaterThan(0.9);
  // A running scene changes every frame, so pause it: only the output then changes the picture.
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent?.startsWith('Pause'))!
    .click();
  await applied(controller);
  await expect
    .poll(() => controller.lineReading.value?.time === controller.acceptedView.commit?.time)
    .toBe(true);
  await expect.poll(labelsOnStage).toEqual(fronts);
  controller.handle({ kind: 'zoom', value: 0.82 });
  await applied(controller);
  for (const width of [1180, 1440]) {
    await page.viewport(width, 900);
    await expect.poll(labelsOnStage).toEqual(fronts);
    await page.screenshot({ path: browserScreenshotPath(`sod-skins-${width}.png`) });
  }
  const capture = () => controller.captureSlotStill(controller.snapshotForRecipe(), 0);
  const labelledStill = await capture();
  expect(labelledStill).toMatch(/^data:image\/jpeg/);
  const probes = controller.workspace.value.probes;
  controller.setProbes({ ...probes, line: { ...probes.line!, start: [0.47, 0.5] } });
  await expect.poll(labelsOnStage).toEqual([]);
  controller.setProbes(probes);
  await expect.poll(labelsOnStage).toEqual(fronts);
  controller.setProbes({ ...probes, line: null });
  const pendingStill = capture();
  await expect.poll(labelsOnStage).toEqual([]);
  await applied(controller);
  const unlabelledStill = await capture();
  expect(unlabelledStill).toMatch(/^data:image\/jpeg/);
  expect(unlabelledStill).not.toBe(labelledStill);
  expect(await pendingStill).toBe(unlabelledStill);
  controller.setProbes(probes);
  await expect.poll(labelsOnStage).toEqual(fronts);
  const initial = image();
  const drawn = new Set<string>([initial]);
  const output = () => controller.presentedScene(0)?.workspace.viewState.views[0].subject;
  const accepted = output();
  const pressure = options.find((option) => option.textContent?.endsWith('· Pressure'))!;
  picker().open();
  pressure.dispatchEvent(new PointerEvent('pointerenter'));
  await expect.poll(image).not.toBe(initial);
  expect(output()).toEqual(accepted);
  pressure.dispatchEvent(new PointerEvent('pointerleave'));
  await expect.poll(image).toBe(initial);
  for (const name of ['Pressure', 'Mach', 'Schlieren']) {
    picker().choose(options.find((option) => option.textContent?.includes(name))!.value);
    await expect.poll(() => JSON.stringify(output())).toContain(name.toLowerCase());
    // The canvas shows a submitted frame only after the next frame boundary.
    await expect.poll(() => !drawn.has(image())).toBe(true);
    await expect.poll(labelsOnStage).toEqual([]);
    expect(controller.error.value).toBe('');
    drawn.add(image());
    await page.screenshot({
      path: browserScreenshotPath(`outputs-${name.toLowerCase()}.png`),
      element: host!.querySelector<HTMLElement>('.explorer-stage') ?? host!,
    });
  }
  expect(drawn.size).toBe(4);
});
