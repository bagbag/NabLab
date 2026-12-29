import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((done) => done()));

test('a click opens the window and the room’s air turns fresh, and only there', async () => {
  await page.viewport(1440, 900);
  const host = document.createElement('div');
  document.body.append(host);
  const { controller, dispose } = mountMainExplorer(host, initialMainRecipe('house-airing'));
  cleanup.push(() => {
    dispose();
    host.remove();
  });
  await controller.ready;
  const fresh = () =>
    host.querySelector('canvas[data-house]')?.getAttribute('data-house')?.split(' ').map(Number) ?? [];
  await expect.poll(fresh, { timeout: 20_000 }).toEqual([0, 0, 0, 0]);
  await page.getByRole('button', { name: 'Open: Living-room window', exact: true }).click();
  await expect.poll(() => fresh()[0], { timeout: 40_000 }).toBeGreaterThan(5);
  expect(fresh().slice(1)).toEqual([0, 0, 0]);
  await expect
    .element(page.getByRole('button', { name: 'Shut: Living-room window', exact: true }))
    .toBeInTheDocument();
  // Behind shut windows the ventilation unit freshens the rooms that it blows into, and only those at first.
  await page.getByRole('button', { name: 'Ventilation unit', exact: true }).click();
  await expect.poll(() => fresh()[0], { timeout: 20_000 }).toBeLessThan(2);
  await expect.poll(() => Math.min(fresh()[0], fresh()[2]), { timeout: 40_000 }).toBeGreaterThan(5);
  expect([fresh()[1], fresh()[3]]).toEqual([0, 0]);
}, 90_000);
