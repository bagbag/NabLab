import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldGroupDefinition } from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
function closeMount() {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
}
afterEach(closeMount);

const groupId = 'orbital-superposition';

test('Combine switches an orbital group to densities, its view follows, and Undo restores both', async () => {
  await page.viewport(1600, 900);
  const initial = initialMainRecipe(groupId);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);

  const kind = () => {
    const living = controller.document.value.root.children[1] as FieldGroupDefinition,
      parent = living.children[0] as FieldGroupDefinition,
      group = parent.children[0] as FieldGroupDefinition;
    return group.aggregate?.kind;
  };
  const shown = () => fieldRefKey(controller.acceptedView.workspace.modes.living.views[0].binding.output);
  const phaseDensity = shown();
  expect(kind()).toBe('coherent-amplitude');

  await controller.combineAmplitudeGroup(groupId, 'incoherent-density');
  expect(kind()).toBe('incoherent-density');
  expect(shown()).toBe(fieldRefKey({ object: groupId, kind: 'scalar', output: 'density' }));
  expect(controller.undoLabel).toBe('Combine');

  controller.undo();
  await expect.poll(kind).toBe('coherent-amplitude');
  await expect.poll(shown).toBe(phaseDensity);
  expect(controller.error.value).toBe('');
});

async function mountEditing(scene: string) {
  await page.viewport(1600, 900);
  const initial = initialMainRecipe(scene);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent?.trim() === 'Edit')!
    .click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  return controller;
}

function selectGroup(name: string) {
  const row = Array.from(host!.querySelectorAll<HTMLElement>('.explorer-source-row')).find(
    (candidate) => candidate.querySelector('label')?.textContent?.trim() === name,
  );
  row!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
}

test('the Combine select switches the group, and offers only the sums the parent can read', async () => {
  const controller = await mountEditing(groupId);
  selectGroup('Moving 1s + 2p orbital superposition');
  await expect.poll(() => host!.querySelector('#explorer-group-combine')).not.toBeNull();
  const combine = host!.querySelector<HTMLSelectElement>('#explorer-group-combine')!;
  expect(Array.from(combine.options).map((option) => option.textContent)).toEqual([
    'Sum amplitudes',
    'Sum densities',
  ]);
  expect(Array.from(combine.options).every((option) => !option.disabled)).toBe(true);
  expect(Array.from(combine.options).map((option) => option.title)).toEqual([
    'Coherent: the waves interfere before the density is taken',
    'Incoherent: no interference, the densities add',
  ]);
  combine.value = 'incoherent-density';
  combine.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.undoLabel).toBe('Combine');
  closeMount();

  // The signed-amplitude scene reads its group's signed amplitude, which a density sum does not have.
  await mountEditing('orbital-signed');
  selectGroup('3d orbital');
  await expect.poll(() => host!.querySelector('#explorer-group-combine')).not.toBeNull();
  const signed = host!.querySelector<HTMLSelectElement>('#explorer-group-combine')!;
  const densities = Array.from(signed.options).find((option) => option.textContent === 'Sum densities')!;
  expect(densities.disabled).toBe(true);
  expect(densities.title).toContain('Not available');
});
