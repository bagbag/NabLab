import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import { openPanel, pickTool } from '../fixtures/explorer-shell';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}
function descendants(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(descendants) : [])];
}
function selectSource(id: string, name: string) {
  const row = Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
    (candidate) => candidate.getAttribute('aria-label') === name,
  );
  if (!row) {
    throw Error(`Missing source selector '${name}' (${id})`);
  }
  row.click();
}

test('Sources structure controls add a nested subtree and remove/restore it through history while playing', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  pickTool('e');
  openPanel('Objects');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  namedButton('Play').click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(true);
  await expect.poll(() => controller.acceptedView.commit?.generation.update ?? 0).toBeGreaterThan(0);

  const structureControls = host.querySelector('[aria-label="Source structure"]');
  expect(structureControls).not.toBeNull();
  const beforeSourceIds = new Set(descendants(controller.acceptedView.document.root).map(({ id }) => id));
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  const addSource = namedButton('Add source at centre');
  expect(addSource.disabled).toBe(false);
  addSource.click();
  await expect
    .poll(() =>
      descendants(controller.acceptedView.document.root).find((node) => !beforeSourceIds.has(node.id)),
    )
    .toMatchObject({ kind: 'field', name: 'Source' });
  const standaloneSource = descendants(controller.acceptedView.document.root).find(
    (node) => !beforeSourceIds.has(node.id),
  )!;
  expect(controller.workspace.value.playback.playing).toBe(true);

  const beforeGroupIds = new Set(descendants(controller.acceptedView.document.root).map(({ id }) => id));
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  namedButton('Add group').click();
  await expect
    .poll(() =>
      descendants(controller.acceptedView.document.root).find((node) => !beforeGroupIds.has(node.id)),
    )
    .toMatchObject({ kind: 'group', name: 'Group' });
  const addedGroup = descendants(controller.acceptedView.document.root).find(
    (node) => !beforeGroupIds.has(node.id),
  )!;
  expect(addedGroup.kind).toBe('group');
  if (addedGroup.kind !== 'group') {
    throw Error('Add group did not create a group');
  }

  selectSource(addedGroup.id, addedGroup.name);
  await expect.poll(() => controller.workspace.value.selection).toEqual([addedGroup.id]);
  const beforeChildIds = new Set(descendants(controller.acceptedView.document.root).map(({ id }) => id));
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  namedButton('Add source at centre').click();
  await expect
    .poll(() =>
      descendants(controller.acceptedView.document.root).find((node) => !beforeChildIds.has(node.id)),
    )
    .toMatchObject({ kind: 'field', name: 'Source' });
  const child = descendants(controller.acceptedView.document.root).find(
    (node) => !beforeChildIds.has(node.id),
  )!;
  const groupWithChild = descendants(controller.acceptedView.document.root).find(
    (node) => node.id === addedGroup.id,
  );
  expect(groupWithChild?.kind).toBe('group');
  if (groupWithChild?.kind !== 'group') {
    throw Error('Added group disappeared');
  }
  expect(groupWithChild.children.map(({ id }) => id)).toContain(child.id);
  expect(standaloneSource.id).not.toBe(child.id);
  expect(controller.workspace.value.playback.playing).toBe(true);

  expect(namedButton('Remove selected').disabled).toBe(false);
  namedButton('Remove selected').click();
  await expect
    .poll(() => descendants(controller.acceptedView.document.root).some((node) => node.id === addedGroup.id))
    .toBe(false);
  expect(
    descendants(controller.acceptedView.document.root).some((node) => node.id === standaloneSource.id),
  ).toBe(true);
  expect(controller.workspace.value.playback.playing).toBe(true);

  expect(namedButton('Undo').disabled).toBe(false);
  namedButton('Undo').click();
  await expect.poll(() => host!.querySelector('.explorer-toast')?.textContent).toBe('Undo: Remove objects');
  await expect
    .poll(() => descendants(controller.acceptedView.document.root).some((node) => node.id === child.id))
    .toBe(true);
  expect(controller.workspace.value.playback.playing).toBe(true);

  namedButton('Redo').click();
  await expect
    .poll(() => descendants(controller.acceptedView.document.root).some((node) => node.id === addedGroup.id))
    .toBe(false);
  expect(
    descendants(controller.acceptedView.document.root).some((node) => node.id === standaloneSource.id),
  ).toBe(true);
  expect(controller.workspace.value.playback.playing).toBe(true);
  expect(controller.error.value).toBe('');
});
