// Scenes whose sounds follow from what happens in them: silent until it is set off, then heard.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { SoundRecipe } from '../../model/scene-hearing';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

const press = (name: string) =>
    [...host.querySelectorAll('button')].find(({ textContent }) => textContent?.trim() === name)!.click(),
  hit = (controller: MainController) =>
    controller.dropRipple([...controller.presentedScenes.peek().keys()][0], [0.5, 0.5]),
  loud = (of: SoundRecipe) => of.kind === 'water' && of.of.broke.some((much) => much > 0.05);

/** What sets each scene off, and what must be heard after it. */
const scenes: readonly (readonly [
  scene: string,
  start: (controller: MainController) => void,
  heard: (of: SoundRecipe) => boolean,
])[] = [
  ['bridge-trucks', () => press('Drive'), (of) => of.kind === 'bridge'],
  ['glass-tension', hit, (of) => of.kind === 'glass' && 'torn' in of.of],
  ['save-the-tower', () => press('Shake'), (of) => of.kind === 'bridge' || of.kind === 'rubble'],
  ['grid-gas-dynamics-sod', () => press('Burst the diaphragm'), (of) => of.kind === 'tube'],
  ['splash-dam-break', () => press('Let the water go'), loud],
  ['grid-growth-lightning', () => press('Strike'), (of) => of.kind === 'thunder'],
];

test.for(scenes)('%s is silent until it is set off', { timeout: 60_000 }, async ([scene, start, heard]) => {
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(scene));
  const { controller } = mounted,
    due = () => {
      const { now, sounds } = controller.hearing!;
      return sounds.filter(({ at }) => at <= now).map(({ of }) => of);
    };
  await controller.ready;
  await applied(controller);
  await expect.poll(() => controller.hearing, { timeout: 20_000 }).toBeDefined();
  for (let frame = 0; frame < 60; frame++) {
    await new Promise(requestAnimationFrame);
    expect(due()).toHaveLength(0);
  }
  start(controller);
  await expect.poll(() => due().some(heard), { timeout: 30_000, interval: 30 }).toBe(true);
});
