import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldAggregate, FieldGroupDefinition } from '../../model/field-document';
import { commitNumber } from '../fixtures/commit-number';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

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

const fieldGroup = (controller: Awaited<ReturnType<typeof mount>>) => {
  const { document, workspace } = controller.acceptedView;
  const subject = workspace.viewState.views[0]!.subject;
  const group = document.root.children.find(({ id }) => id === subject.object);
  if (group?.kind !== 'group') {
    throw new Error('The mounted scalar scene did not show its composition group');
  }
  return group;
};

const group = (controller: Awaited<ReturnType<typeof mount>>, index: number) =>
  fieldGroup(controller).children[index] as FieldGroupDefinition;

test('Holes draws its Max cutouts together on open and keeps the composition editable', async () => {
  const controller = await mount('droplets');
  const playback = page.getByRole('region', { name: 'Playback' });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Holes');
  await page.elementLocator(host!.querySelector<HTMLButtonElement>('[data-scene-card="holes"]')!).click();
  const openedAt = performance.now();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  const presented = () => {
    const current = controller.presentedScene(0);
    const provenance = current?.workspace.viewState.provenance;
    return provenance?.kind === 'preset' && provenance.id === 'holes' ? current : undefined;
  };
  await expect.poll(() => presented()?.commit.time ?? 0).toBeGreaterThan(0.2);
  const openMs = Math.round(performance.now() - openedAt);
  expect(presented()!.workspace.playback).toMatchObject({ playing: true, speed: 1 });

  const root = fieldGroup(controller);
  expect((root.aggregate as Scalar).method).toBe('subtract');
  const cutouts = root.children[1] as FieldGroupDefinition;
  expect(cutouts.name).toBe('Cutouts');
  expect((cutouts.aggregate as Scalar).method).toBe('max');
  expect(cutouts.children).toHaveLength(3);

  await expect.poll(() => presented()?.commit.time ?? 0, { timeout: 10_000 }).toBeGreaterThan(2.8);
  await playback.getByRole('button', { name: 'Pause', exact: true }).click();
  await applied(controller);
  await expect.poll(() => presented()?.workspace.playback.playing).toBe(false);
  await expect.poll(() => presented()?.commit.time).toBe(controller.committed.value!.time);
  await expect
    .poll(() => host!.querySelector('.explorer-morph')?.hasAttribute('data-morph') ?? false)
    .toBe(false);
  const later = presented()!.commit;
  const laterCenter = await controller.readValueAt(0, [0.5, 0.5]);
  await page.screenshot({ element: host!, path: browserScreenshotPath('holes-clumping.png') });

  await playback.getByRole('button', { name: 'Restart time', exact: true }).click();
  await expect.poll(() => presented()?.commit.time).toBe(0);
  await applied(controller);
  const start = presented()!.commit;
  const baseId = root.children[0].id;
  const base = start.poses[baseId]!.frame;
  expect(later.poses[baseId]?.frame).toEqual(base);
  const spread = (commit: typeof start) =>
    Math.max(
      ...cutouts.children.map(({ id }) =>
        Math.hypot(commit.poses[id]!.frame.x - base.x, commit.poses[id]!.frame.y - base.y),
      ),
    );
  const startRadius = spread(start);
  const laterRadius = spread(later);
  expect(startRadius).toBeCloseTo(0.13);
  expect(laterRadius).toBeLessThan(0.08);
  const startCenter = await controller.readValueAt(0, [0.5, 0.5]);
  if (startCenter === null || laterCenter === null) {
    throw new Error('Holes did not publish its signed center values');
  }
  expect(startCenter - laterCenter).toBeGreaterThan(0.5);
  console.info('HOLES_CLUMPING', {
    openMs,
    time: later.time,
    startRadius,
    laterRadius,
    startCenter,
    laterCenter,
  });
  await page.screenshot({ element: host!, path: browserScreenshotPath('holes-start.png') });

  // The reset setup has a negative value inside the cutouts and a positive field elsewhere.
  await expect.poll(() => controller.getDisplayControls(0)?.identity.time).toBe(0);
  expect(controller.getDisplayControls(0)!.statistics.min).toBeLessThan(0);
  expect(controller.getDisplayControls(0)!.statistics.max).toBeGreaterThan(0.5);

  // Sources shows with the Edit tool.
  Array.from(host!.querySelectorAll('button'))
    .find((button) => button.textContent?.trim() === 'Edit')!
    .click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]'))
    .find((candidate) => candidate.getAttribute('aria-label') === 'Cutouts')!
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
}, 20_000);

test('Saturating sum bounds the field at its Level; Strongest keeps both signs of a dipole', async () => {
  const droplets = await mount('droplets');
  const before = droplets.getDisplayControls(0)!.statistics.max;
  expect(before).toBeGreaterThan(0.3);
  const id = fieldGroup(droplets).id;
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
  const dipoleRoot = fieldGroup(dipole);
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
  const controller = await mount('dipole');
  const root = fieldGroup(controller);
  // Make both equal-radius blobs positive so their overlapping values are equal at the midpoint.
  await controller.edit(
    [{ kind: 'patch-scalar-values', targets: [root.children[1].id], patch: { gain: 1 } }],
    false,
    'strength',
  );
  const midpoint = () => controller.readValueAt(0, [0.5, 0.5]);
  await expect.poll(midpoint).toBeGreaterThan(1);
  const summed = (await midpoint())!;
  await controller.edit(
    [{ kind: 'patch-scalar-aggregate', target: root.id, patch: { method: 'max' } }],
    false,
    'combine',
  );
  await expect.poll(midpoint).toBeCloseTo(summed / 2, 4);
  const hard = (await midpoint())!;
  await controller.edit(
    [{ kind: 'patch-scalar-aggregate', target: root.id, patch: { blend: { width: 0.3 } } }],
    false,
    'group-blend',
  );
  await expect.poll(midpoint).toBeGreaterThan(hard + 0.01);
  expect(controller.error.value).toBe('');
});
