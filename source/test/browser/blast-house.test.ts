// The house of Blast wave on the real GPU: a wall before it saves windows from the smaller charges.
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { blastSceneId } from '../../model/gas-blast-scene';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
  mounted = undefined;
});

test('without the wall a small charge breaks many more windows, and Reset makes the house whole', async () => {
  await page.viewport(1280, 720);
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(blastSceneId));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const press = (role: 'button' | 'switch', name: string) =>
    (page.getByRole(role, { name, exact: true }).element() as HTMLElement).click();
  const broken = () => Number(host.querySelector('[data-broken]')?.textContent?.match(/^\d+/)?.[0]),
    blast = async () => {
      press('button', 'Set it off');
      // The front is past the house.
      await expect.poll(() => controller.committed.value?.time, { timeout: 5000 }).toBeLessThan(1);
      await expect.poll(() => controller.committed.value?.time, { timeout: 30_000 }).toBeGreaterThan(4.5);
      return broken();
    };
  await expect.poll(broken, { timeout: 10_000 }).toBe(0);
  await page.getByRole('slider', { name: 'Charge' }).fill('0.0125');
  await applied(controller);
  const behind = await blast();
  press('switch', 'Wall');
  await applied(controller);
  expect(await blast()).toBeGreaterThan(behind + 5);
  press('button', 'Reset scene');
  await expect.poll(broken, { timeout: 5000 }).toBe(0);
}, 90_000);
