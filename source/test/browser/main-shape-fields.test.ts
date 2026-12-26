import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { displayDefaults } from '../../display';
import type { FieldAggregate, FieldGroupDefinition } from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import { openPanel, pickTool } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import { showPicker } from '../fixtures/show-picker';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

async function mountShapes() {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('shape-union');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  // Sources shows with the Edit tool.
  pickTool('e');
  openPanel('Objects');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  return controller;
}

async function mountDroplets() {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('droplets');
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
  return controller;
}

test('Shapes opens from Browse and Show distinguishes exact Circle depth from the composed field', async () => {
  await page.viewport(1440, 900);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Shapes');
  const card = () => host!.querySelector<HTMLButtonElement>('[data-scene-card="shape-depth"]');
  await expect.poll(() => card() !== null).toBe(true);
  await page.elementLocator(card()!).click();
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: 'shape-depth' });
  await expect
    .poll(() => controller.presentedScene(0)?.workspace.viewState.provenance)
    .toMatchObject({ id: 'shape-depth' });
  expect(controller.morphOverlay).toBeDefined();
  await expect.poll(() => controller.morphOverlay!.hasAttribute('data-morph')).toBe(false);
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  await applied(controller);
  const section = host.querySelector('[aria-label="Look settings"]')!;
  const relief = Array.from(section.querySelectorAll('label')).find(
    (label) => label.textContent?.trim() === 'Relief',
  );
  expect(relief?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
  expect(section.textContent).toContain('Level contours');
  await page.screenshot({ path: browserScreenshotPath('shapes-desktop.png'), element: host });

  const readExactness = async (object: string, label: string) => {
    showPicker(host!).choose(fieldRefKey({ object, output: 'value' }));
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.views[0]?.subject.object)
      .toBe(object);
    controller.setProbes({ point: { view: 0, position: [0.83, 0.51] }, line: null, recording: false });
    controller.clearProbes();
    await expect.poll(() => controller.canCaptureProbes).toBe(true);
    controller.captureProbes();
    await expect
      .poll(() => controller.pointReading.value?.generation)
      .toEqual(controller.committed.value!.generation);
    expect(host!.querySelector('.field-probe-section h3')?.textContent).toContain(label);
  };
  await readExactness('exact-circle', 'exact signed depth');
  await readExactness('shapes', 'approximate signed depth');
  expect(controller.error.value).toBe('');
});

test('Liquid drops opens from Browse and its native Gravity poses carry the joined outline through motion', async () => {
  await page.viewport(1440, 900);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  // The checks count on the opening fade; an earlier test file in the same browser may have saved it as off.
  controller.setDisplay({ ...controller.display.value, morphSeconds: displayDefaults.morphSeconds });
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Liquid drops');
  const card = () => host!.querySelector<HTMLButtonElement>('[data-scene-card="shape-liquid-drops"]');
  await expect.poll(() => card() !== null).toBe(true);
  await page.elementLocator(card()!).click();
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: 'shape-liquid-drops' });
  await expect
    .poll(() => controller.presentedScene(0)?.workspace.viewState.provenance)
    .toMatchObject({ id: 'shape-liquid-drops' });
  await expect.poll(() => controller.morphOverlay!.hasAttribute('data-morph')).toBe(false);
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  await applied(controller);

  controller.handle({ kind: 'playing', value: false });
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  const startA = controller.committed.value!.poses['drop-a'].frame,
    startB = controller.committed.value!.poses['drop-b'].frame;
  expect(startA.x).toBeLessThan(startB.x);
  const initialGap = Math.hypot(startB.x - startA.x, startB.y - startA.y);

  const separation = () => {
    const poses = controller.committed.value!.poses,
      a = poses['drop-a'].frame,
      b = poses['drop-b'].frame;
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const readMidpoint = async () => {
    const poses = controller.committed.value!.poses,
      a = poses['drop-a'].frame,
      b = poses['drop-b'].frame;
    controller.setProbes({
      point: { view: 0, position: [(a.x + b.x) / 2, (a.y + b.y) / 2] },
      line: null,
      recording: false,
    });
    controller.clearProbes();
    await expect.poll(() => controller.canCaptureProbes).toBe(true);
    controller.captureProbes();
    await expect
      .poll(() => controller.pointReading.value?.generation)
      .toEqual(controller.committed.value!.generation);
    return controller.pointReading.value!.value!;
  };
  expect(initialGap).toBeGreaterThan(0.22);
  expect(await readMidpoint()).toBeLessThan(0);
  expect(controller.committed.value!.time).toBeGreaterThan(0.75);
  await page.screenshot({ path: browserScreenshotPath('liquid-drops-separated.png'), element: host });
  controller.handle({ kind: 'playing', value: true });
  await expect.poll(() => separation() < 0.195, { timeout: 10000 }).toBe(true);
  controller.handle({ kind: 'playing', value: false });
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  expect(await readMidpoint()).toBeGreaterThan(0);
  await applied(controller);
  expect(controller.committed.value!.time).toBeGreaterThan(1.5);
  expect(controller.committed.value!.time).toBeLessThan(3);
  const joined = controller.committed.value!.poses;
  expect(joined['drop-a'].frame).not.toEqual(startA);
  expect(joined['drop-b'].frame).not.toEqual(startB);
  const section = host.querySelector('[aria-label="Look settings"]')!;
  const relief = Array.from(section.querySelectorAll('label')).find(
    (label) => label.textContent?.trim() === 'Relief',
  );
  expect(relief?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
  await page.screenshot({ path: browserScreenshotPath('liquid-drops-joined.png'), element: host });

  const joinedDistance = separation();
  controller.handle({ kind: 'playing', value: true });
  await expect.poll(separation, { timeout: 10000 }).toBeGreaterThan(0.22);
  expect(joinedDistance).toBeLessThan(0.195);
  expect(controller.workspace.value.playback.loop ?? 0).toBe(0);
  expect(controller.error.value).toBe('');
});

function findGroup(root: FieldGroupDefinition, id: string): FieldGroupDefinition | undefined {
  return root.id === id
    ? root
    : root.children
        .filter((child): child is FieldGroupDefinition => child.kind === 'group')
        .map((child) => findGroup(child, id))
        .find(Boolean);
}

const shadingControl = () =>
  Array.from(host!.querySelectorAll('[aria-label="Look settings"] label'))
    .find((label) => label.textContent?.trim().startsWith('Shading'))
    ?.querySelector<HTMLSelectElement>('select') ?? null;
const showLookSettings = async () => {
  host!.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Look"]')!.click();
  await expect.poll(() => host!.querySelector('[aria-label="Look settings"]')).not.toBeNull();
};

test('Droplets reads an added Shape Cut as influence after its world fold and preserves it in v3 Undo', async () => {
  const controller = await mountDroplets();
  const findParent = (root: FieldGroupDefinition, id: string): FieldGroupDefinition | undefined => {
    if (root.children.some((child) => child.id === id)) {
      return root;
    }
    return root.children
      .filter((child): child is FieldGroupDefinition => child.kind === 'group')
      .map((child) => findParent(child, id))
      .find(Boolean);
  };
  const allGroups = (root: FieldGroupDefinition): FieldGroupDefinition[] => [
    root,
    ...root.children
      .filter((child): child is FieldGroupDefinition => child.kind === 'group')
      .flatMap(allGroups),
  ];
  const priorGroups = new Set(allGroups(controller.acceptedView.document.root).map(({ id }) => id));
  await controller.addGroup('world');
  const addedSilhouette = allGroups(controller.acceptedView.document.root).find(
    (node) =>
      !priorGroups.has(node.id) && node.aggregate?.kind === 'scalar' && node.aggregate.units === 'world',
  )!;
  const parent = findParent(controller.acceptedView.document.root, addedSilhouette.id)!;
  expect(parent.aggregate?.kind === 'scalar' && parent.aggregate.childOutputs?.[addedSilhouette.id]).toEqual({
    output: 'value',
    derive: [{ op: 'shape-influence' }],
  });
  await controller.selectObject(addedSilhouette.id);
  await controller.addSource('circle');
  await controller.selectObject(addedSilhouette.id);
  await controller.addSource('circle');
  const currentSilhouette = () => findGroup(controller.acceptedView.document.root, addedSilhouette.id)!;
  const cutter = currentSilhouette().children[1]!;
  await controller.edit([
    {
      kind: 'patch-spatial-transform',
      target: cutter.id,
      patch: { frame: { size: 0.04 } },
    },
    {
      kind: 'patch-scalar-aggregate',
      target: addedSilhouette.id,
      patch: { method: 'cut' },
    },
  ]);
  await controller.selectObject(addedSilhouette.id);
  const softness = host!.querySelector<HTMLInputElement>('#explorer-group-softness')!;
  expect(softness).not.toBeNull();

  const read = async (ref: FieldRef, position: readonly [number, number]) => {
    controller.handle({ kind: 'select-output', output: ref, views: [0] });
    controller.setProbes({ point: { view: 0, position: [...position] }, line: null, recording: false });
    controller.clearProbes();
    await expect.poll(() => controller.canCaptureProbes).toBe(true);
    controller.captureProbes();
    await expect
      .poll(() => controller.pointReading.value?.generation)
      .toEqual(controller.committed.value!.generation);
    return controller.pointReading.value!.value!;
  };
  const influence: FieldRef = {
    object: addedSilhouette.id,
    output: 'value',
    derive: [{ op: 'shape-influence' }],
  };
  const atOffOutline = await read(influence, [0.57, 0.5]);
  softness.focus();
  softness.value = '0.02';
  softness.dispatchEvent(new Event('input', { bubbles: true }));
  softness.blur();
  const currentSoftness = () => {
    const aggregate = currentSilhouette().aggregate;
    return aggregate?.kind === 'scalar' ? aggregate.softness : undefined;
  };
  await expect.poll(currentSoftness).toBe(0.02);
  const softer = await read(influence, [0.57, 0.5]),
    rawDepth = await read({ object: addedSilhouette.id, output: 'value' }, [0.57, 0.5]),
    outline = await read(influence, [0.58, 0.5]);
  expect(atOffOutline).toBeGreaterThan(softer);
  expect(rawDepth).toBeCloseTo(0.01, 2);
  expect(outline).toBeCloseTo(0.5, 3);

  await controller.edit([{ kind: 'set-enabled', targets: [cutter.id], enabled: false }]);
  const uncut = await read(influence, [0.5, 0.5]);
  expect(uncut).toBeGreaterThan(0.5);
  controller.undo();
  await expect
    .poll(() => currentSilhouette().children.find((child) => child.id === cutter.id)?.enabled)
    .toBe(true);
  expect(await read(influence, [0.5, 0.5])).toBeLessThan(0.5);

  const snapshot = controller.acceptedView,
    recipe = encodeFieldRecipe(snapshot.document, snapshot.workspace),
    decoded = decodeFieldRecipe(recipe);
  expect(JSON.parse(recipe).version).toBe(3);
  mounted!.dispose();
  mounted = mountMainExplorer(host!, { document: decoded.document, workspace: decoded.workspace });
  await mounted.controller.ready;
  await expect.poll(() => mounted!.controller.available.value).toBe(true);
  const reopened = findGroup(mounted.controller.acceptedView.document.root, addedSilhouette.id)!;
  expect(reopened.aggregate).toMatchObject({ softness: 0.02, method: 'cut' });
  expect(mounted.controller.error.value).toBe('');
});

test('the smooth-union scene draws with Threshold 0 on the outline, so the fill covers the shapes', async () => {
  const controller = await mountShapes();
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  const controls = controller.getDisplayControls(0)!;
  expect(controller.error.value).toBe('');
  expect(controls.threshold).toBe(0);
  expect(controls.statistics.validCount).toBeGreaterThan(0);
  // Circle A is 0.1 deep at its centre; outside is negative, so a fill at 0 covers exactly the shapes.
  expect(controls.statistics.max).toBeGreaterThan(0.09);
  expect(controls.statistics.min).toBeLessThan(0);
});

test('Smooth union opens playing in Browse and its orbit joins, separates, and rejoins the circles', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Smooth union');
  const card = () => host!.querySelector<HTMLButtonElement>('[data-scene-card="shape-union"]');
  await expect.poll(() => card() !== null).toBe(true);
  await page.elementLocator(card()!).click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ kind: 'preset', id: 'shape-union' });
  await expect
    .poll(() => controller.presentedScene(0)?.workspace.viewState.provenance)
    .toMatchObject({
      kind: 'preset',
      id: 'shape-union',
    });
  await expect.poll(() => host!.querySelector('[data-morph]')).toBeNull();
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(true);
  expect(controller.acceptedView.workspace.playback.speed).toBe(1);

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect.poll(() => controller.committed.value?.time).toBe(0);
  const shapes = findGroup(controller.acceptedView.document.root, 'shapes')!,
    children = Object.fromEntries(shapes.children.map((child) => [child.id, child])),
    aggregate = shapes.aggregate;
  expect(children['circle-a']?.frame).toMatchObject({ x: 0.42, y: 0.48 });
  expect(children['circle-b']?.frame).toMatchObject({ x: 0.57, y: 0.5 });
  expect(children['circle-b']?.motion.mode).toBe('orbit');
  expect(aggregate).toMatchObject({ method: 'union', blend: { width: 0.03, profile: 'cubic' } });
  const boxStart = controller.committed.value!.poses.box.frame;
  const circleDistance = () => {
    const poses = controller.committed.value!.poses,
      a = poses['circle-a'].frame,
      b = poses['circle-b'].frame;
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const readMidpoint = async () => {
    const poses = controller.committed.value!.poses,
      a = poses['circle-a'].frame,
      b = poses['circle-b'].frame;
    controller.setProbes({
      point: { view: 0, position: [(a.x + b.x) / 2, (a.y + b.y) / 2] },
      line: null,
      recording: false,
    });
    controller.clearProbes();
    await expect.poll(() => controller.canCaptureProbes).toBe(true);
    controller.captureProbes();
    await expect
      .poll(() => controller.pointReading.value?.generation)
      .toEqual(controller.committed.value!.generation);
    return controller.pointReading.value!.value!;
  };

  expect(circleDistance()).toBeLessThan(0.17);
  expect(await readMidpoint()).toBeGreaterThan(0);
  await page.screenshot({ path: browserScreenshotPath('smooth-union-joined.png'), element: host });

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 10000 }).toBeGreaterThan(1.85);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
  expect(circleDistance()).toBeGreaterThan(0.22);
  expect(await readMidpoint()).toBeLessThan(0);
  await page.screenshot({ path: browserScreenshotPath('smooth-union-separated.png'), element: host });

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 10000 }).toBeGreaterThan(3.85);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(circleDistance()).toBeLessThan(0.17);
  expect(await readMidpoint()).toBeGreaterThan(0);
  expect(controller.committed.value!.poses.box.frame).toEqual(boxStart);
  expect(controller.workspace.value.playback.speed).toBe(1);
  expect(controller.workspace.value.playback.loop ?? 0).toBe(0);
  await page.screenshot({ path: browserScreenshotPath('smooth-union-rejoined.png'), element: host });
  expect(controller.error.value).toBe('');
}, 120_000);

test('the Point Probe and colour scale label exact and composed signed depth', async () => {
  const controller = await mountShapes();
  controller.handle({ kind: 'look-settings', views: [0], changes: { frame: { legend: true } } });
  await expect.poll(() => host!.querySelector('.mc-color-scale')).not.toBeNull();
  await expect.poll(() => host!.querySelector('.mc-scale-name')?.textContent).toContain('approximate');

  controller.handle({ kind: 'select-output', views: [0], output: { object: 'circle-a', output: 'value' } });
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.views[0]?.subject.object)
    .toBe('circle-a');
  await expect.poll(() => host!.querySelector('.mc-scale-name')?.textContent).toContain('exact');

  // A hidden tab's readouts do not follow the frames.
  host!.querySelector<HTMLElement>('[role="tab"][aria-controls$="-panel-xray"]')!.click();
  controller.setProbes({ point: { view: 0, position: [0.42, 0.48] }, line: null, recording: false });
  controller.clearProbes();
  await expect.poll(() => controller.canCaptureProbes).toBe(true);
  controller.captureProbes();
  await expect
    .poll(() => controller.pointReading.value?.generation)
    .toEqual(controller.committed.value!.generation);
  expect(host!.querySelector('.field-probe-section h3')?.textContent).toContain('exact signed depth');
  expect(host!.querySelector('#field-probe-point-reading')?.textContent).toContain('world');
  expect(controller.error.value).toBe('');
});

test('the Group row edits Combine, Blend width, Profile and group Strength, each with Undo', async () => {
  const controller = await mountShapes();
  const aggregate = () => {
    return findGroup(controller.acceptedView.document.root, 'shapes')!.aggregate as Extract<
      FieldAggregate,
      { kind: 'scalar' }
    >;
  };
  const row = Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
    (candidate) => candidate.getAttribute('aria-label') === 'Shapes',
  );
  row!.click();
  await expect.poll(() => host!.querySelector('#explorer-group-combine')).not.toBeNull();
  const combine = host!.querySelector<HTMLSelectElement>('#explorer-group-combine')!;
  expect(Array.from(combine.options).map((option) => option.textContent)).toEqual([
    'Union',
    'Intersection',
    'Cut',
  ]);

  combine.value = 'cut';
  combine.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => aggregate().method).toBe('cut');
  expect(controller.undoLabel).toBe('Combine');
  controller.undo();
  await expect.poll(() => aggregate().method).toBe('union');

  // One focus on the slider is one Undo step, however many values it passes through.
  const width = host!.querySelector<HTMLInputElement>('input[aria-label="Blend width slider"]')!;
  width.focus();
  for (const value of ['0.04', '0.05', '0.06']) {
    width.value = value;
    width.dispatchEvent(new Event('input', { bubbles: true }));
    await expect.poll(() => aggregate().blend?.width).toBe(Number(value));
  }
  width.blur();
  expect(host!.querySelector('#explorer-group-blend-value')?.textContent).toBe('0.060');
  await expect.poll(() => controller.undoLabel).toBe('Blend');
  controller.undo();
  await expect.poll(() => aggregate().blend).toEqual({ width: 0.03, profile: 'cubic' });

  const profile = host!.querySelector<HTMLSelectElement>('#explorer-group-profile')!;
  profile.value = 'circular';
  profile.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => aggregate().blend?.profile).toBe('circular');
  controller.undo();
  await expect.poll(() => aggregate().blend?.profile).toBe('cubic');

  const strength = host!.querySelector<HTMLInputElement>('#explorer-group-strength')!;
  strength.focus();
  strength.value = '2';
  strength.dispatchEvent(new Event('input', { bubbles: true }));
  strength.blur();
  await expect.poll(() => aggregate().gain).toBe(2);
  await expect.poll(() => controller.undoLabel).toBe('Strength');
  controller.undo();
  await expect.poll(() => aggregate().gain).toBe(1);
  expect(controller.error.value).toBe('');
});

test('Add shape group nests inside the selected shape group and leaves the picture drawn', async () => {
  const controller = await mountShapes();
  const buttons = () => Array.from(host!.querySelectorAll('button'));
  const named = (name: string) =>
    buttons().find(
      (button) => button.getAttribute('aria-label') === name || button.textContent?.trim() === name,
    )!;
  // Influence types have no group to go into here.
  expect(named('Charge').disabled).toBe(true);
  expect(named('Add group').disabled).toBe(true);
  expect(named('Circle').disabled).toBe(false);
  named('Add shape group').click();
  await expect
    .poll(() => findGroup(controller.acceptedView.document.root, 'shapes')?.children.length)
    .toBe(4);
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.max ?? 0).toBeGreaterThan(0.09);
  expect(controller.error.value).toBe('');
});

test('Looks that colour by source are unavailable on shape groups, with the reason, instead of drawing an error', async () => {
  const controller = await mountShapes();
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  await showLookSettings();
  await expect.poll(() => shadingControl()).not.toBeNull();
  const item = shadingControl()!.querySelector<HTMLOptionElement>('option[value="source-colors"]')!;
  expect(item.disabled).toBe(true);
  expect(item.title).toContain('Source-color attribution is undefined');
});

for (const [look, from, reason] of [
  ['art-flow', 'charge-dance', 'Source-color attribution is undefined'],
  ['wave-phase', 'waves', 'Wave phase shading needs an enabled wave source'],
] as const) {
  test(`a kept ${look} Look reports unavailable shading on shapes and restores it where it can show`, async () => {
    await page.viewport(1280, 900);
    const initial = initialMainRecipe(from);
    initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
    host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    mounted = mountMainExplorer(host, initial);
    const controller = mounted.controller;
    await controller.ready;
    await expect.poll(() => controller.available.value).toBe(true);
    await showLookSettings();
    controller.handle({ kind: 'keep-look', value: true });
    controller.handle({ kind: 'look', views: [0], id: look });
    await expect.poll(() => controller.workspace.value.viewState.views[0].lookId).toBe(look);
    controller.handle({ kind: 'scene', id: 'shape-union' });
    await expect
      .poll(() => controller.workspace.value.viewState.provenance)
      .toMatchObject({ id: 'shape-union' });
    await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
    await showLookSettings();
    expect(controller.workspace.value.viewState.views[0].lookId).toBe(look);
    expect(controller.error.value).toBe('');
    expect(host.textContent).toContain(reason);
    expect(host.querySelector('[aria-label="Field layer"]')).toBeNull();
    controller.handle({ kind: 'scene', id: from });
    await expect.poll(() => controller.workspace.value.viewState.provenance).toMatchObject({ id: from });
    await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
    await expect.poll(() => shadingControl()).not.toBeNull();
    expect(controller.workspace.value.viewState.views[0].lookId).toBe(look);
    expect(shadingControl()!.value).toBe(look === 'art-flow' ? 'source-colors' : 'wave-phase');
    expect(
      shadingControl()!.querySelector<HTMLOptionElement>(
        `option[value="${look === 'art-flow' ? 'source-colors' : 'wave-phase'}"]`,
      )!.disabled,
    ).toBe(false);
    expect(controller.error.value).toBe('');
  });
}
