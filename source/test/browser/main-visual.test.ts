import { effect } from '@preact/signals';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition, ScalarFieldObject } from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import { scalarChannelKey } from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function nodes(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(nodes) : [])];
}

function namedButton(name: string): HTMLButtonElement {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}

function labelSelect(name: string): HTMLSelectElement {
  const label = Array.from(host!.querySelectorAll('label')).find((candidate) =>
    candidate.textContent?.startsWith(name),
  );
  const select = label?.querySelector('select');
  if (!select) {
    throw Error(`Missing select '${name}'`);
  }
  return select;
}

async function mount(sceneId = 'droplets') {
  const initial = initialMainRecipe(sceneId);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted.controller);
  expect(mounted.controller.error.value).toBe('');
  return mounted.controller;
}

async function captureMountedRoot(name: string) {
  const root = host!.querySelector<HTMLElement>('.main-explorer')!;
  const width = window.innerWidth;
  const height = Math.ceil(root.getBoundingClientRect().height);
  await page.viewport(width, height);
  await expect.poll(() => window.innerHeight).toBe(height);
  expect(window.innerWidth).toBe(width);
  expect(root.getBoundingClientRect().width).toBeLessThanOrEqual(width);
  await page.screenshot({
    path: browserScreenshotPath(`${name}.png`),
    element: root,
  });
}

test('mounted main presentation captures its full root at desktop and narrow viewport widths', async () => {
  await page.viewport(1280, 900);
  const scalarController = await mount();
  expect(scalarController.workspace.value.modes.living.provenance).toMatchObject({
    kind: 'preset',
    id: 'droplets',
  });
  namedButton('Edit').click();
  await expect.poll(() => scalarController.workspace.value.tool).toBe('edit');
  const scalar = nodes(scalarController.document.value.root).find(
    (node): node is ScalarFieldObject => node.kind === 'field' && node.producer.kind === 'influence',
  );
  expect(scalar).toBeDefined();
  const sourceLabel = Array.from(host!.querySelectorAll('.explorer-source-row label')).find(
    (label) => label.textContent?.trim() === scalar!.name,
  );
  expect(sourceLabel).toBeDefined();
  sourceLabel!.querySelector('input')!.click();
  await expect.poll(() => scalarController.workspace.value.selection).toEqual([scalar!.id]);
  await expect.poll(() => host!.querySelector('.explorer-scalar-editor')).not.toBeNull();
  await expect
    .poll(() => host!.querySelector<HTMLCanvasElement>('.explorer-stage canvas')?.width)
    .toBeGreaterThan(0);

  await captureMountedRoot('main-visual-scalar-droplets-desktop');

  await page.viewport(390, 844);
  await expect.poll(() => host!.getBoundingClientRect().width).toBeLessThan(500);
  await captureMountedRoot('main-visual-scalar-droplets-narrow');

  const scalarMount = mounted;
  const scalarHost = host;
  if (!scalarMount || !scalarHost) {
    throw new Error('Expected the mounted scalar main fixture before replacement');
  }
  scalarMount.dispose();
  scalarHost.remove();
  mounted = undefined;
  host = undefined;

  await page.viewport(1280, 900);
  const orbitalController = await mount('orbital-superposition');
  namedButton('Edit').click();
  await expect.poll(() => orbitalController.workspace.value.tool).toBe('edit');
  await expect
    .poll(() =>
      host!.querySelector('.field-family-editors [aria-label="Computed orbital normalization status"]'),
    )
    .not.toBeNull();

  const preview = labelSelect('Show');
  const densityOption = Array.from(preview.options).find((option) =>
    option.textContent?.includes('Orbital probability density'),
  );
  expect(densityOption).toBeDefined();
  const previousOutput = fieldRefKey(orbitalController.workspace.value.modes.living.views[0].subject);
  preview.value = densityOption!.value;
  preview.dispatchEvent(new Event('change', { bubbles: true }));
  // Resolves when the session presents the new output; the test timeout bounds a hung pipeline compile.
  await new Promise<void>((resolve) => {
    const stop = effect(() => {
      const wanted = fieldRefKey(orbitalController.workspace.value.modes.living.views[0].subject);
      const presented = orbitalController.presentedScene(0)?.submitted.output;
      if (wanted !== previousOutput && presented && fieldRefKey(presented) === wanted) {
        queueMicrotask(() => {
          stop();
          resolve();
        });
      }
    });
  });
  // The canvas shows a submitted frame only after the next frame boundary.
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const densityRef = orbitalController.workspace.value.modes.living.views[0].subject;
  expect(kindOf(densityRef)).toBe('scalar');
  const densityStatistics = () => {
    const capture = orbitalController.effectiveControls.value.get(scalarChannelKey('living', 0, densityRef));
    const current = orbitalController.committed.value!;
    return capture &&
      capture.identity.generation.session === current.generation.session &&
      capture.identity.generation.document === current.generation.document &&
      capture.identity.generation.update === current.generation.update
      ? capture.statistics
      : undefined;
  };
  await expect.poll(() => densityStatistics()?.available).toBe(true);
  const densityAtStart = densityStatistics()!;
  const startTime = orbitalController.committed.value!.time;
  expect(densityAtStart.validCount).toBeGreaterThan(0);
  expect(orbitalController.error.value).toBe('');
  await expect
    .poll(() => host!.querySelector<HTMLCanvasElement>('.explorer-stage canvas')?.width)
    .toBeGreaterThan(0);
  await captureMountedRoot('main-visual-orbital-density-start');

  let steppedTicks = 0;
  const targetTicks = Math.round((2 - startTime) * 60);
  while (steppedTicks < targetTicks) {
    const batch = Math.min(6, targetTicks - steppedTicks);
    for (let step = 0; step < batch; step++) {
      namedButton('Step').click();
    }
    steppedTicks += batch;
    await expect
      .poll(() => orbitalController.committed.value?.time)
      .toBeCloseTo(startTime + steppedTicks / 60, 7);
    await applied(orbitalController);
  }
  expect(orbitalController.committed.value?.time).toBeCloseTo(2, 7);
  expect(orbitalController.error.value).toBe('');
  await expect.poll(() => densityStatistics()?.available).toBe(true);
  expect(densityStatistics()!.validCount).toBeGreaterThan(0);
  expect([densityStatistics()!.min, densityStatistics()!.max]).not.toEqual([
    densityAtStart.min,
    densityAtStart.max,
  ]);
  await captureMountedRoot('main-visual-orbital-density-t2');
}, 60_000);
