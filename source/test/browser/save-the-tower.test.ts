// Save the tower as a person meets it, on the real GPU: it waits, the button shakes it, and a hand swings it.
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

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

async function open() {
  await page.viewport(1440, 900);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('save-the-tower'));
  await mounted.controller.ready;
  await expect.poll(() => document.querySelectorAll('[data-tower-state]').length).toBe(3);
  return page.getByRole('region', { name: 'Scene overview', exact: true });
}
const tower = (kind: string) => document.querySelector<HTMLElement>(`.tower-name[data-tower="${kind}"]`)!,
  states = () => ['plain', 'bearings', 'weight'].map((kind) => tower(kind).dataset.towerState),
  sway = (kind: string) => Number(tower(kind).querySelector<HTMLElement>('output')!.dataset.towerSway);

test('the towers stand still until Shake, which brings down the plain one, and stand again after Replay', async () => {
  const card = await open(),
    time = () => mounted!.controller.committed.value?.time ?? 0;
  await expect.poll(time, { timeout: 10_000 }).toBeGreaterThan(1);
  expect(['plain', 'bearings', 'weight'].map(sway)).toEqual([0, 0, 0]);
  await card.getByRole('button', { name: 'Shake', exact: true }).click();
  await expect.poll(() => states()[0], { timeout: 60_000 }).toBe('down');
  expect(states()[1]).toBe('whole');
  expect(states()[2]).not.toBe('down');
  await card.getByRole('button', { name: 'Stop', exact: true }).click();
  const tip = () => document.querySelector('.tower-tip')?.getBoundingClientRect().left ?? 0;
  await expect.poll(tip).toBeGreaterThan(tower('plain').getBoundingClientRect().right);
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect.poll(states).toEqual(['whole', 'whole', 'whole']);
  expect(sway('plain')).toBe(0);
}, 90_000);

test('a hand leans a tower, which then swings by itself and stays whole', async () => {
  await open();
  await expect.poll(() => mounted!.controller.committed.value?.time ?? 0).toBeGreaterThan(0.3);
  const reach = document.querySelector<HTMLElement>('[data-tower-reach="plain"]')!,
    { left, top, width, height } = reach.getBoundingClientRect(),
    x = left + width / 2,
    y = top + 0.15 * height,
    does = (type: string, dx: number) =>
      reach.dispatchEvent(
        new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, clientX: x + dx, clientY: y }),
      );
  // A made-up pointer cannot be captured.
  reach.setPointerCapture = () => undefined;
  reach.hasPointerCapture = () => true;
  does('pointerdown', 0);
  // A frame takes only the last of what the hand did.
  await new Promise((resolve) => setTimeout(resolve, 300));
  does('pointermove', 60);
  await expect.poll(() => sway('plain'), { timeout: 15_000 }).toBeGreaterThan(0.2);
  expect(sway('bearings')).toBe(0);
  does('lostpointercapture', 60);
  await expect.poll(() => sway('plain'), { timeout: 60_000 }).toBeLessThan(0.15);
  expect(states()).toEqual(['whole', 'whole', 'whole']);
}, 90_000);

test('Forces shows its key beside the names and the chart, clear of the towers and the playback bar', async () => {
  const card = await open();
  // At this size the card is full, so its views are a list.
  await card.getByRole('combobox', { name: 'Show as', exact: true }).click();
  await page.getByRole('option', { name: 'Forces', exact: true }).click();
  const key = () => document.querySelector('.tower-side [data-shown="forces"]');
  await expect.poll(key, { timeout: 10_000 }).not.toBeNull();
  expect(document.querySelectorAll('.tower-name, [data-tower-chart]')).toHaveLength(4);
  // The wind adds the view from above: the tallest the side gets.
  const shaken = card.getByRole('group', { name: 'Shaken by', exact: true });
  await shaken.getByRole('button', { name: 'Wind', exact: true }).click();
  await expect.poll(() => document.querySelector('.tower-above')).not.toBeNull();
  const side = document.querySelector('.tower-side')!.getBoundingClientRect(),
    bar = document.querySelector('.explorer-transport')!.getBoundingClientRect();
  expect(side.bottom).toBeLessThanOrEqual(bar.top);
  expect(side.left).toBeGreaterThan(tower('weight').getBoundingClientRect().right);
}, 90_000);
