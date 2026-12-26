import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

async function mount(width: number, height: number) {
  await page.viewport(width, height);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted.controller);
  await expect.poll(() => mounted!.controller.presentedScene(0)?.view.raster.cssWidth).toBeGreaterThan(0);
  return mounted.controller;
}
const part = (selector: string) => host!.querySelector<HTMLElement>(selector)!;
const box = (selector: string) => part(selector).getBoundingClientRect();
const tab = (name: string) => part(`[role="tab"][aria-label="${name}"]`);
const chrome = [
  '.explorer-left',
  '.explorer-toolbar',
  '.explorer-transport',
  '.explorer-strip',
  '.explorer-rail',
  '.explorer-zen',
];

for (const [width, height] of [
  [1180, 900],
  [1440, 900],
  [2560, 1440],
] as const) {
  test(`the stage fills ${width}×${height} and no two controls overlap, with the panel closed and open`, async () => {
    const controller = await mount(width, height);
    expect(box('.explorer-stage').toJSON()).toMatchObject({ left: 0, top: 0, width, height });
    expect(part('.explorer-floating-panel').hidden).toBe(true);

    const overlaps = (selectors: readonly string[]) =>
      selectors.flatMap((a, at) =>
        selectors.slice(at + 1).flatMap((b) => {
          const [p, q] = [box(a), box(b)];
          return p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom
            ? [`${a} and ${b}`]
            : [];
        }),
      );
    expect(overlaps(chrome)).toEqual([]);
    tab('Look').click();
    await expect.poll(() => box('.explorer-floating-panel').height).toBeGreaterThan(100);
    expect(overlaps([...chrome, '.explorer-floating-panel'])).toEqual([]);
    for (const selector of [...chrome, '.explorer-floating-panel']) {
      const { left, right, top, bottom } = box(selector);
      expect(Math.min(left, top), selector).toBeGreaterThanOrEqual(0);
      expect(right, selector).toBeLessThanOrEqual(width);
      expect(bottom, selector).toBeLessThanOrEqual(height);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(controller.error.value).toBe('');
  });
}

test('text keeps its size on a large screen', async () => {
  await mount(1440, 900);
  const size = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
  expect(size()).toBeCloseTo(15, 1);
  await page.viewport(2560, 1440);
  expect(size()).toBeCloseTo(15, 1);
});

test('controls take the pointer over their own area and the stage keeps it between them', async () => {
  await mount(1600, 900);
  tab('Look').click();
  await expect.poll(() => box('.explorer-floating-panel').height).toBeGreaterThan(100);
  const stage = part('.explorer-stage');
  const panel = box('.explorer-floating-panel'),
    rail = box('.explorer-rail'),
    toolbar = box('.explorer-toolbar');
  const at = (x: number, y: number) => document.elementFromPoint(x, y);
  expect(part('.explorer-floating-panel').contains(at(panel.left + 20, panel.bottom - 20))).toBe(true);
  expect(stage.contains(at(panel.left - 20, panel.top + 20))).toBe(true);
  expect(stage.contains(at(rail.left + 10, rail.bottom + 20))).toBe(true);
  expect(stage.contains(at(toolbar.right + 20, toolbar.top + 10))).toBe(true);

  const received = vi.fn();
  for (const type of ['pointerdown', 'pointerup', 'click', 'wheel']) {
    stage.addEventListener(type, received);
  }
  await userEvent.click(part('[aria-label="Hide panel"]'));
  await expect.poll(() => part('.explorer-floating-panel').hidden).toBe(true);
  expect(received).not.toHaveBeenCalled();
});

test('the rail opens one panel at a time, closes it on a second click and keeps every panel mounted', async () => {
  await mount(1600, 900);
  const panels = () =>
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tabpanel"]'))
      .filter((panel) => panel.getBoundingClientRect().height > 0)
      .map((panel) => panel.dataset.drawerTab);
  const field = part('[data-drawer-tab="look"] select');
  expect(panels()).toEqual([]);
  await userEvent.click(tab('Look'));
  await expect.poll(panels).toEqual(['look']);
  await userEvent.click(tab('Engine'));
  await expect.poll(panels).toEqual(['engine']);
  expect(tab('Engine').getAttribute('aria-selected')).toBe('true');
  await userEvent.keyboard('{ArrowUp}');
  await expect.poll(panels).toEqual(['xray']);
  expect(document.activeElement).toBe(tab('Measure'));
  await userEvent.click(tab('Measure'));
  await expect.poll(panels).toEqual([]);
  expect(tab('Measure').getAttribute('aria-selected')).toBe('false');
  expect(part('[data-drawer-tab="look"] select')).toBe(field);
});

test('an error stays on the stage with everything folded and hidden', async () => {
  const controller = await mount(1600, 900);
  part('[aria-label="Fold scene card"]').click();
  await expect.poll(() => part('.explorer-card').hidden).toBe(true);
  part('[aria-label="Hide controls"]').click();
  await expect.poll(() => box('.explorer-rail').width).toBe(0);
  controller.error.value = 'GPU operation failed';
  await expect.poll(() => part('.explorer-error')?.getBoundingClientRect().height).toBeGreaterThan(0);
  expect(part('.explorer-top').contains(part('.explorer-error'))).toBe(true);
  part('[aria-label="Show controls"]').click();
  part('[aria-label="Unfold scene card"]').click();
});
