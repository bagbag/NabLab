import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
});

test('the Mallet sets off at one click, boosts, sands, waits in a pause and starts again on Replay', async () => {
  await page.viewport(1440, 900);
  host = document.body.appendChild(document.createElement('div'));
  mounted = mountMainExplorer(host, initialMainRecipe('steam-train'));
  const { controller } = mounted;
  await controller.ready;
  const card = page.getByRole('region', { name: 'Scene overview', exact: true }),
    button = (name: string | RegExp) => page.getByRole('button', { name, exact: true }).first(),
    engine = () =>
      [...controller.presentedScenes.value.values()].flatMap(({ submitted: { steam } }) => steam ?? [])[0],
    reads = (name: 'gone' | 'boost' | 'sand' | 'time' | 'speed') => engine()?.reading[name] ?? -1;
  await expect.poll(() => engine()?.goes).toBe(false);
  await card.getByRole('button', { name: 'Set off', exact: true }).click();
  await expect.poll(() => reads('gone'), { timeout: 15_000 }).toBeGreaterThan(1);
  expect(reads('time')).toBeLessThan(4);

  await button('Boost on the engine').click();
  await expect.poll(() => reads('boost')).toBe(1);
  await card.getByRole('switch', { name: 'All controls', exact: true }).click();
  await button('Sand: hand').click();
  await card.getByRole('button', { name: 'Both', exact: true }).click();
  await expect.poll(() => reads('sand')).toBe(3);
  await button('Sand, front wheels').click();
  await expect.poll(() => reads('sand')).toBe(1);

  await button('Pause').click();
  await expect.element(button('Play')).toBeVisible();
  // What was under way is shown first.
  await new Promise((done) => setTimeout(done, 300));
  const stands = reads('time');
  await new Promise((done) => setTimeout(done, 500));
  expect(reads('time')).toBe(stands);
  await button('Play').click();
  await expect.poll(() => reads('time')).toBeGreaterThan(stands + 0.5);

  controller.restartTime('start');
  await expect.poll(() => reads('time'), { interval: 20 }).toBeLessThan(stands);
  await expect.poll(() => reads('gone'), { timeout: 15_000 }).toBeGreaterThan(0.5);
});
