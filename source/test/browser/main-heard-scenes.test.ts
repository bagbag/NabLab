// Scenes whose sounds follow from what happens in them: silent until it is set off, then heard.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { planSpatialEdit } from '../../app/spatial-edit-plan';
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
  /** The hand draws one thing to another. */
  bring = async (controller: MainController, ids: string[]) => {
    const { document, commit } = controller.acceptedView,
      stage = host.querySelector('[aria-label^="Field canvas"]')!,
      { left, top } = stage.getBoundingClientRect(),
      [from, to] = ids.map(
        (id) =>
          planSpatialEdit({
            document,
            spatial: { poses: commit!.poses, update: commit!.generation.update, time: commit!.time },
            selection: [id],
            view: controller.presentedScene(0)!.view,
          })!.centerCss!,
      ),
      point = (type: string, share: number) =>
        stage.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            clientX: left + from.x + share * (to.x - from.x),
            clientY: top + from.y + share * (to.y - from.y),
          }),
        );
    point('pointerdown', 0);
    for (let k = 1; k <= 40; k++) {
      point('pointermove', (0.7 * k) / 40);
      await new Promise(requestAnimationFrame);
    }
    point('pointerup', 0.7);
  },
  loud = (of: SoundRecipe) => of.kind === 'water' && of.of.broke.some((much) => much > 0.05);

/** What sets each scene off, and what must be heard after it. */
const scenes: readonly (readonly [
  scene: string,
  start: (controller: MainController) => unknown,
  heard: (of: SoundRecipe) => boolean,
])[] = [
  ['bridge-trucks', () => press('Drive'), (of) => of.kind === 'bridge'],
  ['glass-tension', hit, (of) => of.kind === 'glass' && 'torn' in of.of],
  ['wine-glass', () => press('Tap the glass'), (of) => of.kind === 'wine' && 'rings' in of.of],
  [
    'glass-drop',
    (controller) => controller.triggerGrid('glass-drop-grid', 'snip'),
    (of) => of.kind === 'glass' && 'torn' in of.of,
  ],
  ['save-the-tower', () => press('Shake'), (of) => of.kind === 'bridge' || of.kind === 'rubble'],
  ['tree-storm', () => press('Start storm'), (of) => of.kind === 'knock' && of.of.on === 'wood'],
  ['grid-gas-dynamics-sod', () => press('Burst the diaphragm'), (of) => of.kind === 'tube'],
  ['splash-dam-break', () => press('Open the gate'), loud],
  ['grid-gas-district', () => press('Set it off'), (of) => of.kind === 'charge'],
  ['grid-gas-district', () => press('Set it off'), (of) => of.kind === 'rubble'],
  ['building-fall', () => press('Set it off'), (of) => of.kind === 'charge'],
  ['building-fall', () => press('Set it off'), (of) => of.kind === 'rubble'],
  ['grid-gas-shock-bubble', () => press('Send a shock'), (of) => of.kind === 'tube'],
  ['magnet-table', (controller) => bring(controller, ['magnet-b', 'iron']), (of) => of.kind === 'knock'],
  ['magnet-brake', () => press('Let go'), (of) => of.kind === 'knock' && of.of.energy > 3],
  ['grid-elastic-earthquake', () => press('Earthquake'), (of) => of.kind === 'rubble'],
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
  await start(controller);
  await expect.poll(() => due().some(heard), { timeout: 30_000, interval: 30 }).toBe(true);
});
