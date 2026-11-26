import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

async function mount(scene: string, playing = false) {
  await page.viewport(1600, 900);
  const initial = initialMainRecipe(scene);
  initial.workspace = { ...initial.workspace, playback: { playing, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  await expect.poll(() => controller.committed.value !== null, { timeout: 20000 }).toBe(true);
  Array.from(host.querySelectorAll<HTMLElement>('[role=tab]'))
    .find((tab) => tab.textContent === 'Objects')!
    .click();
  await expect.poll(() => mirrorSelect()?.offsetParent).not.toBeNull();
  return controller;
}
const mirrorSelect = () =>
  Array.from(host!.querySelectorAll<HTMLLabelElement>('label.mc-control'))
    .find((label) => label.firstChild?.textContent?.startsWith('Mirror lines'))
    ?.querySelector<HTMLSelectElement>('select');

test('Kaleido Droplets opens with six lines; typing picks a count; Undo returns the plain field', async () => {
  const controller = await mount('kaleido-droplets');
  expect(controller.document.value.symmetry).toEqual({ mirrors: 6, twins: 'same' });
  await expect.poll(() => mirrorSelect()?.value).toBe('6');
  expect(Array.from(mirrorSelect()!.options).map((option) => option.textContent)).toEqual([
    'None',
    '1 Mirror',
    '2 Quad',
    '3',
    '4',
    '5',
    '6 Kaleido',
    '7',
    '8',
    '9',
    '10',
    '11',
    '12',
  ]);

  mirrorSelect()!.focus();
  await userEvent.keyboard('4');
  await expect.poll(() => controller.document.value.symmetry?.mirrors).toBe(4);
  expect(controller.undoLabel).toBe('Symmetry');
  await expect.poll(() => mirrorSelect()?.value).toBe('4');

  mirrorSelect()!.focus();
  // The browser's type-ahead buffer keeps '4' for a second.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await userEvent.keyboard('12');
  await expect.poll(() => controller.document.value.symmetry?.mirrors).toBe(12);

  const twins = Array.from(host!.querySelectorAll<HTMLLabelElement>('label.mc-control'))
    .find((label) => label.firstChild?.textContent?.startsWith('Twins'))!
    .querySelector('select')!;
  twins.value = 'alternating';
  twins.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.document.value.symmetry?.twins).toBe('alternating');

  // None removes the setting; Undo steps back through each pick to the scene's own six lines.
  mirrorSelect()!.value = '0';
  mirrorSelect()!.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.document.value.symmetry).toBeUndefined();
  expect(controller.document.value).not.toHaveProperty('symmetry');
  controller.undo();
  await expect.poll(() => controller.document.value.symmetry?.twins).toBe('alternating');
  controller.undo();
  await expect.poll(() => controller.document.value.symmetry?.twins).toBe('same');
  // Type-ahead passes through 10 on the way to 12: each pick is an Undo step.
  for (const mirrors of [10, 4, 6]) {
    controller.undo();
    await expect.poll(() => controller.document.value.symmetry?.mirrors).toBe(mirrors);
  }
  await expect.poll(() => controller.document.value.symmetry).toEqual({ mirrors: 6, twins: 'same' });
  expect(controller.error.value).toBe('');
});

test('a plain scene shows None, a first pick starts at Same sign, and loading a scene takes its own lines', async () => {
  const controller = await mount('droplets');
  expect(controller.document.value.symmetry).toBeUndefined();
  expect(mirrorSelect()!.value).toBe('0');
  expect(
    Array.from(host!.querySelectorAll<HTMLLabelElement>('label.mc-control')).some((label) =>
      label.firstChild?.textContent?.startsWith('Twins'),
    ),
  ).toBe(false);
  mirrorSelect()!.value = '2';
  mirrorSelect()!.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.document.value.symmetry).toEqual({ mirrors: 2, twins: 'same' });

  controller.handle({ kind: 'scene', id: 'kaleido-droplets' });
  await expect.poll(() => controller.document.value.symmetry).toEqual({ mirrors: 6, twins: 'same' });
  controller.handle({ kind: 'scene', id: 'droplets' });
  await expect.poll(() => controller.document.value.symmetry).toBeUndefined();
  expect(controller.document.value).not.toHaveProperty('symmetry');
});

test('a probe on a twin reads the original source value', async () => {
  const controller = await mount('kaleido-droplets');
  // Kaleido Droplets has one vertical line, so x -> 1 - x is a twin; the first droplet starts at (0.2, 0.25).
  const original = await controller.readValueAt(0, [0.2, 0.25]);
  const twin = await controller.readValueAt(0, [0.8, 0.25]);
  expect(original).not.toBeNull();
  expect(original!).toBeGreaterThan(0.5);
  expect(twin!).toBeCloseTo(original!, 4);
});

test('frame time on Kaleido Droplets at none, 6 and 12 lines', async ({ skip }) => {
  const controller = await mount('kaleido-droplets');
  const toggle = host!.querySelector<HTMLInputElement>('.runtime-diagnostics input[type="checkbox"]')!;
  skip(!controller.gpuTimingSupported.value, 'GPU timing is not supported here');
  toggle.click();
  const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
  const report: Record<string, { evaluate: number; render: number }> = {};
  for (const [name, symmetry] of [
    ['none', null],
    ['6', { mirrors: 6, twins: 'same' as const }],
    ['12', { mirrors: 12, twins: 'same' as const }],
  ] as const) {
    await controller.setSymmetry(symmetry);
    await expect.poll(() => !controller.busy.value).toBe(true);
    const evaluate: number[] = [],
      render: number[] = [];
    for (let i = 0; i < 24; i++) {
      const tick = controller.committed.value!.generation.update;
      controller.handle({ kind: 'step' });
      await expect.poll(() => controller.committed.value!.generation.update).toBeGreaterThan(tick);
      await expect
        .poll(() => controller.gpuPassTimings.value.has('view.render.0'), { timeout: 5000 })
        .toBe(true);
      const timings = controller.gpuPassTimings.value;
      if (i >= 4 && timings.has('field.evaluate') && timings.has('view.render.0')) {
        evaluate.push(timings.get('field.evaluate')!.milliseconds);
        render.push(timings.get('view.render.0')!.milliseconds);
      }
    }
    report[name] = { evaluate: median(evaluate), render: median(render) };
  }
  console.log(`SYMMETRY_FRAME_MS ${JSON.stringify(report)}`);
  expect(Object.values(report).every((entry) => Number.isFinite(entry.render))).toBe(true);
});
