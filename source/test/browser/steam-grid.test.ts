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

test('the Mallet sets off at one click, boosts, sands, takes keys, goes to the crew, waits in a pause and starts again on Replay', async () => {
  await page.viewport(1440, 900);
  host = document.body.appendChild(document.createElement('div'));
  mounted = mountMainExplorer(host, initialMainRecipe('steam-train'));
  const { controller } = mounted;
  await controller.ready;
  const desk = page.getByRole('region', { name: 'Engine', exact: true }),
    button = (name: string | RegExp) => page.getByRole('button', { name, exact: true }).first(),
    engine = () =>
      [...controller.presentedScenes.value.values()].flatMap(({ submitted: { steam } }) => steam ?? [])[0],
    reads = (name: 'gone' | 'boost' | 'sand' | 'time' | 'speed' | 'throttle' | 'whistle') =>
      engine()?.reading[name] ?? -1,
    press = (key: string, type = 'keydown') =>
      document.body.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
  await expect.poll(() => engine()?.goes).toBe(false);
  // Every control is there at once, and the whole desk is in the window.
  for (const name of ['Steam', 'Valve lever', 'Front lever', 'Brake', 'Coal feed', 'Air to fire']) {
    await expect.element(desk.getByRole('slider', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  for (const words of ['Heat to work', 'grip', 'valves open at 15.5']) {
    await expect.element(desk.getByText(words, { exact: true }).first()).toBeInViewport({ ratio: 1 });
  }
  await button('Set off').click();
  await expect.poll(() => reads('gone'), { timeout: 15_000 }).toBeGreaterThan(1);
  expect(reads('time')).toBeLessThan(4);

  // On the engine and at the desk it is the same hand.
  await button('Boost on the engine').click();
  await expect.poll(() => reads('boost')).toBe(1);
  await expect
    .element(desk.getByRole('button', { name: 'Boost', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  // The crew may be sanding already: taken over, it stays as it was until a hand moves it.
  await button('Sand: the crew has it, take it').click();
  await expect.element(button('Sand: yours, give it to the crew')).toBeVisible();
  const sanded = reads('sand');
  await button('Sand rear').click();
  await expect.poll(() => reads('sand')).toBe(sanded ^ 1);
  await button('Sand front').click();
  await expect.poll(() => reads('sand')).toBe(sanded ^ 3);
  // The train's keys come before the page's own (S is Solo elsewhere).
  press('s');
  await expect.poll(() => reads('throttle')).toBeCloseTo(0.75, 5);
  press('h');
  await expect.poll(() => reads('whistle')).toBe(1);
  press('h', 'keyup');
  await expect.poll(() => reads('whistle')).toBe(0);
  await button('All to the crew').click();
  await expect.element(button('Steam: the crew has it, take it')).toBeVisible();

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
