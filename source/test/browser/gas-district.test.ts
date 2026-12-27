// The district from above on the real GPU: how hard a charge hits its street, its square and what the hall shelters.
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { grabAt } from '../../app/source-marker-plan';
import {
  districtHouses,
  districtScene,
  districtSceneId,
  districtSteps,
  gaugeHigh,
} from '../../model/district-scene';
import { gridOutputBlockWords } from '../../model/grid-field';
import { surfacePole } from '../../model/view-tilt';
import { viewWorldToCss, type ViewPoint } from '../../model/view-transform';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { applied } from '../fixtures/frame-pump';

let context: WebGpuContext | undefined,
  air: GridAdapter | undefined,
  mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  air?.dispose();
  context?.dispose();
  host.remove();
  mounted = air = context = undefined;
});

/** The highest pressures of two seconds over the air's own, worked out in frames of `frame` seconds, and those at the gauges. */
async function highest(frame: number, radius: number) {
  const { grid, gauges } = districtScene(),
    { size, extent, params } = grid.grid,
    { pressure } = params;
  context = await createWebGpuContext();
  air = await createGridAdapter(
    context,
    { ...grid, grid: { ...grid.grid, inputs: {}, params: { ...params, burstRadius: radius } } },
    0,
  );
  const [nx, ny] = air.nodes,
    cells = nx * ny,
    words = gridOutputBlockWords(air.definition, cells),
    outputs = context.device.createBuffer({ size: 4 * words, usage: ['storage', 'copy_src'] }),
    column = (x: number) => Math.round((x - grid.frame.x + extent.width / 2) * size - 0.5),
    row = (y: number) => Math.round((y - grid.frame.y + extent.height / 2) * size - 0.5),
    walls = new Float32Array(cells).fill(-1);
  for (const { x, y } of Object.values(districtHouses)) {
    for (let j = Math.max(0, row(y[0])); j <= Math.min(ny - 1, row(y[1])); j++) {
      walls.fill(1, j * nx + Math.max(0, column(x[0])), j * nx + Math.min(nx - 1, column(x[1])) + 1);
    }
  }
  air.advance(0, outputs.gpu, 0);
  context.device.gpu.queue.writeBuffer(air.inspect().medium, 0, walls);
  for (let k = 0; k < Math.round(2 / frame); k++) {
    air.advance(frame, outputs.gpu, 0);
  }
  expect(air.halted).toBe(false);
  const staging = context.device.createBuffer({ size: 4 * cells, usage: ['copy_dst', 'copy_src'] }),
    encoder = context.device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(outputs.gpu, 4 * (words - cells), staging.gpu, 0, 4 * cells);
  context.device.gpu.queue.submit([encoder.finish()]);
  const values = new Float32Array(await staging.read(4 * cells)).map((value) =>
    Math.max(0, value / pressure - 1),
  );
  outputs.destroy();
  staging.destroy();
  air.dispose();
  context.dispose();
  air = context = undefined;
  return { values, at: gauges.map(({ frame: { x, y } }) => values[row(y) * nx + column(x)]) };
}

test('equally far away, a narrow street is hit much harder than the square and the back of the hall much less, at any frame rate', async () => {
  const { values, at } = await highest(1 / 60, 0.0125),
    [street, square, hall] = at;
  expect(street).toBeGreaterThan(1.5 * square);
  expect(hall).toBeLessThan(0.6 * square);
  // Each in a step of damage of its own.
  expect(at.map((peak) => districtSteps.filter(({ from }) => peak >= from).length)).toEqual([3, 2, 1]);
  const slow = (await highest(1 / 12, 0.0125)).values;
  let apart = 0;
  for (let k = 0; k < values.length; k++) {
    apart = Math.max(apart, Math.abs(values[k] - slow[k]));
  }
  expect(apart).toBeLessThan(0.001);
  const [bigStreet, bigSquare, bigHall] = (await highest(1 / 60, 0.025)).at;
  expect(bigStreet).toBeGreaterThan(1.5 * bigSquare);
  expect(bigHall).toBeLessThan(0.6 * bigSquare);
}, 60_000);

test('the town waits; its gauges keep the highest pressure and tell how far the latest charge was, flat and tilted', async () => {
  await page.viewport(1280, 900);
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(districtSceneId));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const gauge = (id: string) => host.querySelector(`[data-peak-gauge="gauge-${id}"]`)?.textContent ?? '',
    peak = (id: string) => Number(/\+(\d+) %/.exec(gauge(id))?.[1] ?? 0);
  await expect.poll(() => controller.committed.value?.time, { timeout: 10_000 }).toBeGreaterThan(1);
  expect(peak('square')).toBe(0);
  expect(gauge('square')).toContain('22 m');
  await expect.element(page.getByText('House collapsed')).toBeVisible();
  await page.getByRole('button', { name: 'Set it off' }).click();
  await expect.poll(() => peak('hall'), { timeout: 20_000 }).toBeGreaterThan(5);
  expect(peak('street')).toBeGreaterThan(peak('square'));
  const before = peak('street');
  await page.getByRole('button', { name: 'Tilt', exact: true }).click();
  await expect.poll(() => controller.presentedScene(0)?.view.tilt).toBeTruthy();
  // Behind a house its pole is faint, and its head above the roofs is what one takes.
  await vi.waitFor(() => {
    const { view } = controller.presentedScene(0)!,
      { document } = controller.acceptedView,
      { x, y } = districtScene().gauges[0].frame,
      { foot, shown, head } = surfacePole(view, { x, y }, gaugeHigh);
    expect(shown.y).toBeLessThan(foot.y - 5);
    expect(head.y).toBeLessThan(shown.y);
    expect(grabAt(document, createSpatialState(document.root), view, head)?.id).toBe('gauge-street');
  });
  // Another charge beside the square's gauge: only its distance falls, and no peak does.
  const [surface] = controller.presentedScenes.peek().keys();
  expect(controller.dropRipple(surface, [0.8, 0.5])).toBe(true);
  await expect.poll(() => gauge('square'), { timeout: 10_000 }).toMatch(/%4 m$/);
  expect(peak('street')).toBeGreaterThanOrEqual(before);
  // A gauge is dragged without setting anything off; Restart makes the town whole and lets it wait.
  await page.getByRole('button', { name: 'Tilt', exact: true }).click();
  await expect.poll(() => controller.presentedScene(0)?.view.tilt, { timeout: 10_000 }).toBeFalsy();
  const stage = host.querySelector<HTMLElement>('[aria-label^="Field canvas"]')!,
    { left, top } = stage.getBoundingClientRect(),
    place = (x: number, y: number) => viewWorldToCss(controller.presentedScene(0)!.view, { x, y }),
    pointer = (type: string, at: ViewPoint, buttons: number) =>
      stage.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 7,
          buttons,
          clientX: left + at.x,
          clientY: top + at.y,
        }),
      );
  pointer('pointermove', place(0.88, 0.5), 0);
  pointer('pointerdown', place(0.88, 0.5), 1);
  pointer('pointermove', place(0.9, 0.55), 1);
  pointer('pointermove', place(0.9, 0.6), 1);
  pointer('pointerup', place(0.9, 0.6), 0);
  await expect.poll(() => gauge('square'), { timeout: 10_000 }).toContain('%8 m');
  controller.handle({ kind: 'restart-time' });
  await expect.poll(() => gauge('street'), { timeout: 10_000 }).not.toContain('%');
  expect(gauge('square')).not.toContain('%');
  expect(controller.error.value).toBe('');
}, 60_000);
