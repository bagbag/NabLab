import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldAggregate, FieldGroupDefinition } from '../../model/field-document';
import { commitNumber } from '../fixtures/commit-number';

type Scalar = Extract<FieldAggregate, { kind: 'scalar' }>;
let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

async function mount(sceneId: string) {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe(sceneId);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  return controller;
}

const group = (controller: Awaited<ReturnType<typeof mount>>, index: number) => {
  const living = controller.acceptedView.document.root.children[1] as FieldGroupDefinition;
  return (living.children[0] as FieldGroupDefinition).children[index] as FieldGroupDefinition;
};

test('Holes opens as the field minus a Max group of positive cutouts, and the Group row shows it', async () => {
  const controller = await mount('holes');
  const living = controller.acceptedView.document.root.children[1] as FieldGroupDefinition,
    root = living.children[0] as FieldGroupDefinition;
  expect((root.aggregate as Scalar).method).toBe('subtract');
  const cutouts = root.children[1] as FieldGroupDefinition;
  expect(cutouts.name).toBe('Cutouts');
  expect((cutouts.aggregate as Scalar).method).toBe('max');
  expect(cutouts.children).toHaveLength(3);
  // The base deepens to cutouts' depth only: below zero in the holes, above it elsewhere.
  expect(controller.getDisplayControls(0)!.statistics.min).toBeLessThan(0);
  expect(controller.getDisplayControls(0)!.statistics.max).toBeGreaterThan(0.5);

  // Sources shows with the Edit tool.
  Array.from(host!.querySelectorAll('button'))
    .find((button) => button.textContent?.trim() === 'Edit')!
    .click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  Array.from(host!.querySelectorAll<HTMLElement>('.explorer-source-row'))
    .find((candidate) => candidate.querySelector('label')?.textContent?.trim() === 'Cutouts')!
    .querySelector<HTMLInputElement>('input[type="checkbox"]')!
    .click();
  await expect.poll(() => host!.querySelector('#explorer-group-combine')).not.toBeNull();
  const combine = host!.querySelector<HTMLSelectElement>('#explorer-group-combine')!;
  expect(Array.from(combine.options).map((option) => option.textContent)).toEqual([
    'Sum',
    'Mean',
    'Max',
    'Min',
    'Strongest',
    'Saturating sum',
    'Product',
    'Root-sum-square',
    'Subtract',
  ]);
  // A hard Max shows width 0; the first drag creates the blend and the picture still draws.
  const width = host!.querySelector<HTMLInputElement>('#explorer-group-blend')!;
  expect(Number(width.value)).toBe(0);
  width.focus();
  commitNumber(width, '0.3');
  await expect.poll(() => (group(controller, 1).aggregate as Scalar).blend?.width).toBe(0.3);
  width.blur();
  controller.undo();
  await expect.poll(() => (group(controller, 1).aggregate as Scalar).blend).toBeUndefined();

  combine.value = 'saturate';
  combine.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => (group(controller, 1).aggregate as Scalar).level).toBe(1);
  await expect.poll(() => host!.querySelector('#explorer-group-level')).not.toBeNull();
  expect(host!.querySelector('#explorer-group-blend')).toBeNull();
  controller.undo();
  await expect.poll(() => (group(controller, 1).aggregate as Scalar).method).toBe('max');
  expect(controller.error.value).toBe('');
});

test('Saturating sum bounds the field at its Level; Strongest keeps both signs of a dipole', async () => {
  const droplets = await mount('droplets');
  const before = droplets.getDisplayControls(0)!.statistics.max;
  expect(before).toBeGreaterThan(0.3);
  const root = droplets.acceptedView.document.root.children[1] as FieldGroupDefinition,
    id = (root.children[0] as FieldGroupDefinition).id;
  await droplets.edit(
    [{ kind: 'patch-scalar-aggregate', target: id, patch: { method: 'saturate', level: 0.2 } }],
    false,
    'combine',
  );
  await expect.poll(() => droplets.getDisplayControls(0)!.statistics.max).toBeLessThanOrEqual(0.2 + 1e-4);
  expect(droplets.error.value).toBe('');
  mounted!.dispose();
  host!.remove();

  const dipole = await mount('dipole');
  const dipoleRoot = (dipole.acceptedView.document.root.children[1] as FieldGroupDefinition)
    .children[0] as FieldGroupDefinition;
  await dipole.edit(
    [{ kind: 'patch-scalar-aggregate', target: dipoleRoot.id, patch: { method: 'strongest' } }],
    false,
    'combine',
  );
  await expect.poll(() => dipole.getDisplayControls(0)!.statistics.min).toBeLessThan(-0.1);
  expect(dipole.getDisplayControls(0)!.statistics.max).toBeGreaterThan(0.1);
  expect(dipole.error.value).toBe('');
});

test('a Max crease rounds as the Blend width rises', async () => {
  const controller = await mount('droplets');
  const root = (controller.acceptedView.document.root.children[1] as FieldGroupDefinition)
      .children[0] as FieldGroupDefinition,
    peak = (): number => {
      const { max } = controller.getDisplayControls(0)!.statistics;
      if (max === undefined) {
        throw new Error('display statistics have no max yet');
      }
      return max;
    };
  await controller.edit(
    [{ kind: 'patch-scalar-aggregate', target: root.id, patch: { method: 'max' } }],
    false,
    'combine',
  );
  const summed = peak();
  // Max never exceeds Sum; wait for the hard Max to be drawn before reading it.
  await expect.poll(peak).toBeLessThan(summed - 0.001);
  const hard = peak();
  await controller.edit(
    [{ kind: 'patch-scalar-aggregate', target: root.id, patch: { blend: { width: 3 } } }],
    false,
    'group-blend',
  );
  // A smooth Max is never below the hard one and rises where the blobs' values are within the width.
  await expect.poll(peak).toBeGreaterThan(hard + 0.01);
  expect(controller.error.value).toBe('');
});
