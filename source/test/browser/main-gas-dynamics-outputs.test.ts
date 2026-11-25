import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

// fx-0maku: the gas row's named outputs are pickable in Show and each one draws.
test('the Sod scene offers Pressure, Mach and Schlieren in Show and draws each', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '1000px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('grid-gas-dynamics-sod', 17));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const select = () =>
    Array.from(host!.querySelectorAll('[aria-label="Look settings"] label'))
      .find((label) => label.textContent?.startsWith('Show'))!
      .querySelector('select')!;
  const image = () => host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!.toDataURL();
  const options = Array.from(select().options);
  const labels = options.map((option) => option.textContent?.trim());
  for (const name of ['Pressure', 'Mach', 'Schlieren']) {
    expect(labels.some((label) => label?.includes(name))).toBe(true);
  }
  // A running scene changes every frame, so pause it: only the output then changes the picture.
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent?.startsWith('Pause'))!
    .click();
  await applied(controller);
  const drawn = new Set<string>([image()]);
  for (const name of ['Pressure', 'Mach', 'Schlieren']) {
    select().value = options.find((option) => option.textContent?.includes(name))!.value;
    select().dispatchEvent(new Event('change', { bubbles: true }));
    await expect
      .poll(() => JSON.stringify(controller.presentedScene(0)?.workspace.modes.living.views[0].subject))
      .toContain(name.toLowerCase());
    // The canvas shows a submitted frame only after the next frame boundary.
    await expect.poll(() => !drawn.has(image())).toBe(true);
    expect(controller.error.value).toBe('');
    drawn.add(image());
    await page.screenshot({
      path: browserScreenshotPath(`outputs-${name.toLowerCase()}.png`),
      element: host!.querySelector<HTMLElement>('.explorer-stage') ?? host!,
    });
  }
  expect(drawn.size).toBe(4);
});
