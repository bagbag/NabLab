import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
});

test('the shock tube reads its gauges and names its waves, and shows Pressure, Mach and Schlieren instead', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host);
  const { controller } = mounted;
  await controller.ready;
  controller.handle({ kind: 'scene', id: 'grid-gas-dynamics-sod' });
  await applied(controller);
  const texts = (selector: string) =>
    Array.from(host!.querySelectorAll(selector), ({ textContent }) => textContent);
  await expect.poll(() => texts('[data-gauge]').length).toBe(4);
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent === 'Burst the diaphragm')!
    .click();
  await expect.poll(() => texts('[data-gauge]')).toEqual(['10', '10', '1.0', '1.0']);
  await expect
    .poll(() => texts('[data-wave]'), { timeout: 5000 })
    .toEqual(['Expansion fan', 'Contact', 'Shock']);
  // A running scene changes every frame, so pause it: only the output then changes the picture.
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent?.startsWith('Pause'))!
    .click();
  await applied(controller);
  const image = () => host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!.toDataURL(),
    drawn = new Set([image()]);
  for (const name of ['Pressure', 'Mach', 'Schlieren']) {
    Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent === name)!
      .click();
    await expect.poll(() => drawn.has(image())).toBe(false);
    drawn.add(image());
    expect(controller.error.value).toBe('');
  }
});
