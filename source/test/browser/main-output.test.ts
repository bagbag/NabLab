import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { DisplayStorage } from '../../display';
import { layerOf } from '../../looks';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = host = undefined;
});

const firefox = /Firefox\//.test(navigator.userAgent);
/** The browser's storage is shared by every test file in this origin, so these tests keep their own. */
function memory(): DisplayStorage & { value: string | null } {
  return {
    value: null,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
}
async function mount(storage: DisplayStorage) {
  await page.viewport(1366, 768);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(), storage);
  const c = mounted.controller;
  await c.ready;
  await expect.poll(() => c.presentedScene(0) !== undefined).toBe(true);
  const canvas = host.querySelector<HTMLCanvasElement>('canvas[aria-label="Rendered field"]')!;
  return {
    c,
    line: () => host!.querySelector('[aria-label="Output configuration"]')?.textContent,
    configured: () => (canvas.getContext('webgpu') as GPUCanvasContext).getConfiguration()?.format,
    output: () =>
      Array.from(host!.querySelectorAll('label'))
        .find((label) => label.textContent?.startsWith('Output'))!
        .querySelector('select')!,
  };
}
function choose(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

test('the display setting draws SDR on the 8-bit canvas by default, and HDR moves it to float16 or says it cannot', async () => {
  const storage = memory(),
    { line, configured, output } = await mount(storage);
  const eightBit = navigator.gpu.getPreferredCanvasFormat();
  expect(configured()).toBe(eightBit);
  expect(line()).toMatch(/^Output SDR · /);
  expect(output().value).toBe('sdr');
  choose(output(), 'hdr');
  if (firefox) {
    await expect.poll(line).toMatch(/^Output HDR unavailable, this browser rejects a float16 canvas · /);
    expect(configured()).toBe(eightBit);
  } else {
    await expect.poll(line).toMatch(/^Output HDR configured · rgba16float · /);
    await expect.poll(configured).toBe('rgba16float');
  }
  expect(host!.textContent).toContain('HDR headroom');
  choose(output(), 'sdr');
  await expect.poll(line).toMatch(/^Output SDR · /);
  await expect.poll(configured).toBe(eightBit);
  expect(host!.textContent).not.toContain('HDR headroom');
});

test('the display setting is remembered, and Look presets, scenes and recipes leave it alone', async () => {
  const storage = memory(),
    { c, line, output } = await mount(storage);
  choose(output(), 'hdr');
  const slider = () => host!.querySelector<HTMLInputElement>('input[aria-label="HDR headroom slider"]');
  await expect.poll(slider).not.toBeNull();
  const headroom = slider()!;
  expect(Number(headroom.value)).toBe(1);
  headroom.value = '3';
  headroom.dispatchEvent(new Event('input', { bubbles: true }));
  await expect.poll(() => c.display.value).toMatchObject({ hdr: true, headroom: 8 });
  expect(JSON.parse(storage.value!)).toMatchObject({ hdr: true, headroom: 8 });
  // A preset replaces the whole Look: the display setting is not part of it.
  const fieldDraw = () => layerOf(c.workspace.value.modes.living.views[0].look, 'field')?.draw;
  const before = fieldDraw();
  c.handle({ kind: 'look', views: [0], id: before === 'threshold-fill' ? 'outline' : 'filled' });
  await expect.poll(fieldDraw).not.toBe(before);
  expect(c.display.value).toMatchObject({ hdr: true, headroom: 8 });
  expect(JSON.stringify(c.workspace.value)).not.toMatch(/hdr|headroom/i);
  expect(JSON.stringify(c.snapshotForRecipe())).not.toMatch(/hdr|headroom/i);
  expect(line()).toMatch(/^Output HDR /);
  // A new page load in the same browser starts from it.
  mounted!.dispose();
  host!.remove();
  const again = await mount(storage);
  expect(again.c.display.value).toMatchObject({ hdr: true, headroom: 8 });
  expect(again.output().value).toBe('hdr');
});

test('supersampling is a display setting: Off by default, remembered in this browser and in no Look or recipe', async () => {
  const storage = memory(),
    { c } = await mount(storage);
  const supersampling = () =>
    Array.from(host!.querySelectorAll('label'))
      .find((label) => label.textContent?.startsWith('Supersampling'))!
      .querySelector('select')!;
  expect(supersampling().value).toBe('1');
  expect(Array.from(supersampling().options, (option) => option.textContent)).toEqual(['Off', '2x2', '4x4']);
  choose(supersampling(), '4');
  await expect.poll(() => c.display.value.supersampling).toBe(4);
  expect(JSON.parse(storage.value!)).toMatchObject({ supersampling: 4 });
  expect(JSON.stringify(c.workspace.value)).not.toMatch(/supersampling/i);
  expect(JSON.stringify(c.snapshotForRecipe())).not.toMatch(/supersampling/i);
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  expect(c.error.value).toBe('');
  mounted!.dispose();
  host!.remove();
  await mount(storage);
  expect(supersampling().value).toBe('4');
});

test('the analysis budget is a display setting: clamped to the device, remembered here, never in a recipe, and a coarser grid says what it drew', async () => {
  const storage = memory(),
    { c } = await mount(storage);
  const labelled = (text: string) =>
    Array.from(host!.querySelectorAll('label')).find((label) => label.textContent?.startsWith(text))!;
  const cells = () => labelled('Analysis cells').querySelector('input')!;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  expect(cells().value).toBe('2000000');
  expect(labelled('Grid density').textContent).not.toMatch(/drawn at/);
  type(cells(), '10000');
  await expect.poll(() => c.display.value.analysisCells).toBe(10_000);
  expect(JSON.parse(storage.value!)).toMatchObject({ analysisCells: 10_000 });
  expect(JSON.stringify(c.snapshotForRecipe())).not.toMatch(/analysisCells/);
  c.handle({ kind: 'analysis-samples', views: [0], samples: 512 });
  await expect.poll(() => labelled('Grid density').textContent).toMatch(/drawn at \d+\)/);
  const drawn = c.drawnSamples.value.get(0)!;
  expect(drawn).toBeLessThan(512);
  expect(labelled('Grid density').querySelector('output')!.textContent).toBe('512');
  // Above the device cap the setting clamps; the typed value is refused by the control's max.
  c.setDisplay({ ...c.display.value, analysisCells: c.maxAnalysisCells.value * 4 });
  expect(c.display.value.analysisCells).toBe(c.maxAnalysisCells.value);
  mounted!.dispose();
  host!.remove();
  await mount(storage);
  expect(cells().value).toBe(String(c.maxAnalysisCells.value));
});
