import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { DisplayStorage } from '../../display';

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
  await expect.poll(() => c.presentedScene('primary') !== undefined).toBe(true);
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
  expect(Number(headroom.value)).toBe(2);
  headroom.value = '3';
  headroom.dispatchEvent(new Event('input', { bubbles: true }));
  await expect.poll(() => c.display.value).toEqual({ hdr: true, headroom: 3 });
  expect(JSON.parse(storage.value!)).toEqual({ hdr: true, headroom: 3 });
  // A preset replaces the whole Look: the display setting is not part of it.
  const before = c.workspace.value.modes.living.look;
  c.handle({ kind: 'look', id: before.shading === 'solid' ? 'outline' : 'filled' });
  await expect.poll(() => c.workspace.value.modes.living.look.shading).not.toBe(before.shading);
  expect(c.display.value).toEqual({ hdr: true, headroom: 3 });
  expect(JSON.stringify(c.workspace.value)).not.toMatch(/hdr|headroom/i);
  expect(JSON.stringify(c.snapshotForRecipe())).not.toMatch(/hdr|headroom/i);
  expect(line()).toMatch(/^Output HDR /);
  // A new page load in the same browser starts from it.
  mounted!.dispose();
  host!.remove();
  const again = await mount(storage);
  expect(again.c.display.value).toEqual({ hdr: true, headroom: 3 });
  expect(again.output().value).toBe('hdr');
});
