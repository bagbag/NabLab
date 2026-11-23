import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import { withViewPolicy } from '../../model/field-workspace';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = host = undefined;
});

const nodes = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
  node,
  ...(node.kind === 'group' ? node.children.flatMap(nodes) : []),
];
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

test('S solos the selected source, S or Esc returns, and the solo is never saved or in Undo', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('charge-dance');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent === 'Edit')!
    .click();
  const living = controller.acceptedView.document.root.children.find(
    (node) => node.id === controller.workspace.value.experiments.living,
  )!;
  const source = nodes(living).find((node) => node.kind === 'field')!;
  const shownObject = () => controller.workspace.value.modes.living.views[0].subject.object;
  const original = shownObject();
  expect(original).not.toBe(source.id);
  const chip = () => host!.querySelector('.explorer-solo-chip')?.textContent ?? null;

  const view = () => controller.workspace.value.modes.living.views[0];
  controller.setWorkspace(
    withViewPolicy(controller.workspace.value, [view().id], (policy) => ({
      ...policy,
      threshold: 0.123,
      autoThreshold: false,
      rangeMode: 'manual',
    })),
  );
  const quantities = () => ({ subject: view().subject, policies: view().policies });
  const typed = quantities();
  controller.selectObject(source.id);
  await expect.poll(() => controller.workspace.value.selection).toEqual([source.id]);
  press('s');
  await expect.poll(shownObject).toBe(source.id);
  expect(chip()).toBe(`Solo: ${source.name}`);
  expect(controller.canUndo).toBe(false);
  // Save and Copy link read this snapshot: the view's own output, not the solo.
  expect(controller.snapshotForRecipe().workspace.modes.living.views[0].subject.object).toBe(original);
  await applied(controller);

  press('s');
  await expect.poll(shownObject).toBe(original);
  expect(chip()).toBeNull();
  expect(quantities()).toEqual(typed);

  press('s');
  await expect.poll(shownObject).toBe(source.id);
  press('Escape');
  await expect.poll(shownObject).toBe(original);
  expect(chip()).toBeNull();
  expect(quantities()).toEqual(typed);
  expect(controller.canUndo).toBe(false);

  press('s');
  await expect.poll(shownObject).toBe(source.id);
  controller.handle({ kind: 'add-view' });
  await expect.poll(chip).toBeNull();
  expect(controller.workspace.value.modes.living.views.map((v) => v.subject.object)).toEqual([
    original,
    original,
  ]);
});
