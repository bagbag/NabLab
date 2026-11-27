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
  host.style.width = '1000px';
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
  const picker = () => showPicker(host!);
  const image = () => host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!.toDataURL();
  const options = picker().options;
  const labels = options.map((option) => option.textContent?.trim());
  for (const name of ['Pressure', 'Mach', 'Schlieren']) {
    expect(labels.some((label) => label?.includes(name))).toBe(true);
  }
  // A running scene changes every frame, so pause it: only the output then changes the picture.
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent?.startsWith('Pause'))!
    .click();
  await applied(controller);
  const initial = image();
  const drawn = new Set<string>([initial]);
  const output = () => controller.presentedScene(0)?.workspace.modes.living.views[0].subject;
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
    expect(controller.error.value).toBe('');
    drawn.add(image());
    await page.screenshot({
      path: browserScreenshotPath(`outputs-${name.toLowerCase()}.png`),
      element: host!.querySelector<HTMLElement>('.explorer-stage') ?? host!,
    });
  }
  expect(drawn.size).toBe(4);
});
