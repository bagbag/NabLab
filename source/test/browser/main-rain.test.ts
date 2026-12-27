// The weather radar in the running app: a click on the land makes a shower there, beside the land it makes none, and the
// radar knows nothing before its beam has turned.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { createRecipeFragment, decodeExplorerRecipeFragment } from '../../model/recipe-link';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let host: HTMLElement;
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

async function open(recipe: Parameters<typeof mountMainExplorer>[1]) {
  mounted?.dispose();
  host?.remove();
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  await mounted.controller.ready;
  await applied(mounted.controller);
  return mounted.controller;
}
const showersOf = (controller: Awaited<ReturnType<typeof open>>) => {
  const group = controller.acceptedView.document.root.children.find(({ id }) => id === 'showers');
  return group?.kind === 'group' ? group.children : [];
};

test('undo takes a shower away and redo brings it back, and a link opens the same rain', async () => {
  const controller = await open(initialMainRecipe('weather-radar')),
    [surface] = [...controller.presentedScenes.peek().keys()],
    before = showersOf(controller);
  controller.dropByClick(surface, [0.7, 0.4]);
  await expect.poll(() => showersOf(controller).length).toBe(before.length + 1);
  const made = showersOf(controller);
  controller.undo();
  await expect.poll(() => showersOf(controller)).toEqual(before);
  controller.redo();
  await expect.poll(() => showersOf(controller)).toEqual(made);
  await controller.edit([
    { kind: 'patch-grid-parameter', target: 'weather-radar-grid', parameter: 'wide', value: 1.7 },
  ]);
  const { document: saved } = controller.acceptedView,
    opened = await decodeExplorerRecipeFragment(
      await createRecipeFragment(saved, controller.acceptedView.workspace),
    ),
    again = await open(opened!);
  expect(showersOf(again)).toEqual(made);
  expect(again.acceptedView.document.root).toEqual(saved.root);
});

test('a click makes a shower, and a press turns the beam', async () => {
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('weather-radar'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const [surface] = [...controller.presentedScenes.peek().keys()],
    shown = () => [...controller.presentedScenes.peek().values()][0]!,
    showers = () => {
      const group = shown().document.root.children.find(({ id }) => id === 'showers');
      return group?.kind === 'group' ? group.children : [];
    };
  const before = showers().length;
  expect(controller.dropByClick(surface, [1.2, 0.5])).toBe(false);
  expect(controller.dropByClick(surface, [0.7, 0.4])).toBe(true);
  await expect.poll(() => showers().length).toBe(before + 1);
  // The air has carried the showers a little way since the start.
  expect(showers().at(-1)!.frame.x).toBeCloseTo(0.7, 1);
  expect(showers().at(-1)!.frame.y).toBeCloseTo(0.4, 1);
  expect(shown().submitted.rain?.heard).toBe(false);
  controller.triggerGrid('weather-radar-grid', 'turn');
  await expect.poll(() => shown().submitted.rain?.heard).toBe(true);
});
