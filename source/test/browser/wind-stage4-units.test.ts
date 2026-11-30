import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { fieldRefKey } from '../../model/field-output';
import { drawnNumericReadings, lineProbeQuantity } from '../../model/field-workspace';
import { scalarLinePoints } from '../../model/scalar-probes';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';
import { viewRaster } from '../fixtures/view-raster';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});
const position = [0.2, 0.55] as const;
const lineStart = [0.1, 0.55] as const;
const lineEnd = [0.5, 0.55] as const;
function button(name: string) {
  const found = Array.from(host!.querySelectorAll('button')).find((b) => b.textContent === name);
  if (!found) {
    throw Error('Missing button ' + name);
  }
  return found;
}
async function setup() {
  await page.viewport(1440, 900);
  const initial = initialMainRecipe('grid-lbm-wind-tunnel');
  const first = initial.workspace.viewState.views[0]!;
  const [speed, pressure] = drawnNumericReadings(first);
  expect(speed?.derive).toEqual([{ op: 'magnitude' }]);
  expect(pressure).toMatchObject({ output: 'named', name: 'pressure' });
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    probes: {
      point: { view: first.id, position },
      line: { view: first.id, start: lineStart, end: lineEnd },
      recording: false,
    },
  };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  for (let batch = 0; batch < 5; batch += 1) {
    for (let step = 0; step < 6; step += 1) {
      controller.handle({ kind: 'step' });
    }
    await applied(controller);
  }
  await expect.poll(() => controller.committed.value?.time).toBeGreaterThan(0.49);
  const expected = new Map<string, number>();
  for (const quantity of [speed!, pressure!]) {
    controller.handle({ kind: 'threshold-quantity', views: [first.id], quantity });
    await applied(controller);
    const value = await controller.readValueAt(first.id, position, 'threshold');
    expect(value).not.toBeNull();
    expect(Number.isFinite(value)).toBe(true);
    expected.set(fieldRefKey(quantity), value!);
  }
  controller.captureProbes();
  await applied(controller);
  for (const [key, value] of expected) {
    await expect
      .poll(() => controller.pointReadings.value.get(key)?.value, { timeout: 20_000 })
      .toBeCloseTo(value, 5);
  }
  await expect.poll(() => controller.pointReadings.value.size, { timeout: 20_000 }).toBe(2);
  const drawer = host.querySelector<HTMLElement>('[aria-label="Drawn point readings"]');
  if (!drawer) {
    throw Error('Missing drawn point readings');
  }
  button('Hide panel').click();
  const stage =
    host.querySelector<HTMLElement>('[aria-label="Field canvas A"]') ??
    host.querySelector<HTMLElement>('[aria-label="Field canvas"]');
  if (!stage) {
    throw Error('Missing first stage');
  }
  const point = stage.querySelector<HTMLElement>('[aria-label="Point probe readout"]');
  const line = stage.querySelector<HTMLElement>('[aria-label="Line probe readout"]');
  if (!point || !line) {
    throw Error('Missing probe readout');
  }
  return { controller, first, speed: speed!, pressure: pressure!, expected, stage, point, line, drawer };
}
function visibleRow(element: HTMLElement, key: string) {
  return Array.from(element.querySelectorAll<HTMLElement>('[data-reading]')).find(
    (node) => node.dataset.reading === key,
  );
}
async function hover(scene: Awaited<ReturnType<typeof setup>>) {
  const { controller, stage } = scene;
  const css = viewWorldToCss(
    createViewTransform(controller.acceptedView.workspace.camera, viewRaster(controller)),
    { x: position[0], y: position[1] },
  );
  const bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      pointerId: 71,
      clientX: bounds.left + css.x,
      clientY: bounds.top + css.y,
    }),
  );
  await expect.poll(() => controller.cursorValue.value?.values.size, { timeout: 20_000 }).toBe(2);
  const cursor = stage.querySelector<HTMLElement>('.cursor-readout');
  if (!cursor) {
    throw Error('Missing cursor readout');
  }
  return cursor;
}

test(
  'Wind point, cursor and pressure line match native readings and show units',
  { timeout: 90_000 },
  async () => {
    const scene = await setup();
    const { controller, first, speed, pressure, expected, point, line, drawer } = scene;
    expect(controller.outputUnits(speed)).toBe('world/scene-second');
    expect(expected.get(fieldRefKey(speed))).not.toBe(0);
    expect(drawer.textContent).toContain('world/scene-second');
    for (const [key, value] of expected) {
      expect(controller.pointReadings.value.get(key)?.value).toBeCloseTo(value, 5);
      await expect.poll(() => visibleRow(point, key)?.dataset.value, { timeout: 20_000 }).toBeDefined();
      expect(Number(visibleRow(point, key)!.dataset.value)).toBeCloseTo(value, 5);
      if (key === fieldRefKey(speed)) {
        expect(visibleRow(point, key)!.textContent).toContain('world/scene-second');
      }
    }
    expect(point.textContent).toMatch(/speed.*pressure/i);
    await expect
      .poll(() => controller.lineReading.value?.values.length, { timeout: 20_000 })
      .toBeGreaterThan(0);
    const picker = line.querySelector<HTMLSelectElement>('select');
    if (!picker) {
      throw Error('Missing line picker');
    }
    picker.value = fieldRefKey(pressure);
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    await applied(controller);
    expect(lineProbeQuantity(controller.workspace.value)).toEqual(pressure);
    await expect
      .poll(() => line.querySelector('svg[role="img"]')?.getAttribute('aria-label'), { timeout: 20_000 })
      .toMatch(/pressure/i);
    await expect
      .poll(() => controller.lineReading.value && fieldRefKey(controller.lineReading.value.output), {
        timeout: 20_000,
      })
      .toBe(fieldRefKey(pressure));
    const profile = controller.lineReading.value!;
    const index = profile.values.findIndex((value) => value !== null && Number.isFinite(value));
    expect(index).toBeGreaterThanOrEqual(0);
    const at = scalarLinePoints(lineStart, lineEnd)[index];
    controller.handle({ kind: 'threshold-quantity', views: [first.id], quantity: pressure });
    await applied(controller);
    const nativeLine = await controller.readValueAt(first.id, at, 'threshold');
    expect(nativeLine).not.toBeNull();
    expect(profile.values[index]!).toBeCloseTo(nativeLine!, 5);
    const cursor = await hover(scene);
    expect(cursor.textContent).toMatch(/speed.*pressure/i);
    for (const [key, value] of expected) {
      expect(controller.cursorValue.value?.values.get(key)).toBeCloseTo(value, 5);
      await expect.poll(() => visibleRow(cursor, key)?.dataset.value, { timeout: 20_000 }).toBeDefined();
      expect(Number(visibleRow(cursor, key)!.dataset.value)).toBeCloseTo(value, 5);
      if (key === fieldRefKey(speed)) {
        expect(visibleRow(cursor, key)!.textContent).toContain('world/scene-second');
      }
    }
    console.info(
      'WIND_STAGE4_NUMERIC',
      JSON.stringify({
        speed: expected.get(fieldRefKey(speed)),
        pressure: expected.get(fieldRefKey(pressure)),
        lineIndex: index,
        linePoint: at,
        linePressure: profile.values[index],
        lineNative: nativeLine,
        cursor: Array.from(controller.cursorValue.value!.values.entries()),
        generation: controller.committed.value?.generation,
        time: controller.committed.value?.time,
      }),
    );
  },
);
