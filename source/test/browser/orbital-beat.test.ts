import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { layerOf, scaleOf } from '../../looks';
import { orbitalNormalizationStatus } from '../../model/complex-field';
import type { FieldObjectDefinition } from '../../model/field-document';
import { kindOf } from '../../model/quantity';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const nodes = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
  node,
  ...(node.kind === 'group' ? node.children.flatMap(nodes) : []),
];

async function canvasFrame() {
  const screenshot = await page.screenshot({
    element: host!.querySelector('canvas')!,
    base64: true,
    save: false,
  });
  const image = new Image();
  image.src = `data:image/png;base64,${screenshot}`;
  await image.decode();
  const scratch = document.createElement('canvas');
  scratch.width = image.width;
  scratch.height = image.height;
  const context = scratch.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

function meanDifference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i]! - b[i]!);
  }
  return sum / a.length;
}

test('The electron cloud opens from Browse and reshapes its native density during playback', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;

  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Electron cloud of an atom');
  const card = () => host!.querySelector<HTMLButtonElement>('[data-scene-card="orbital-beat"]');
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await page.elementLocator(card()!).click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ kind: 'preset', id: 'orbital-beat' });
  const generation = controller.acceptedView.commit!.generation;
  const { document: documentGeneration, session: sessionGeneration } = generation;
  await expect.poll(() => controller.committed.value?.generation.document).toBe(documentGeneration);
  await expect
    .poll(() => host!.querySelector('.explorer-morph')?.hasAttribute('data-morph') ?? false)
    .toBe(false);
  await expect.poll(() => controller.error.value).toBe('');

  const view = controller.acceptedView.workspace.viewState.views[0]!;
  expect(controller.acceptedView.workspace.playback).toMatchObject({ playing: true, speed: 1 });
  expect(kindOf(view.subject)).toBe('complex');
  const field = layerOf(view.look, 'field');
  expect(field).toMatchObject({ draw: 'cyclic', quantity: { from: 'view', derive: [{ op: 'phase' }] } });
  expect(scaleOf(view.look, field!.quantity)?.weightFit).not.toBe(false);

  const orbital = nodes(controller.acceptedView.document.root).find(
    (node) => node.kind === 'complex-field' && node.producer.kind === 'orbital',
  );
  if (orbital?.kind !== 'complex-field' || orbital.producer.kind !== 'orbital') {
    throw new Error('The electron cloud did not load its native orbital field');
  }
  const producer = orbital.producer;
  expect(producer.terms.map(({ n, l, m }) => [n, l, m])).toEqual([
    [2, 1, 1],
    [3, 2, 2],
    [4, 3, 3],
  ]);
  expect(orbitalNormalizationStatus(producer)).toBe('normalized');
  expect(
    producer.terms.reduce((norm, { coefficient: [real, imaginary] }) => norm + real ** 2 + imaginary ** 2, 0),
  ).toBeCloseTo(1, 14);
  expect(producer.slice.bohrPerLocalUnit).toBe(64);
  expect(producer.modelTimeRate).toBe(24);

  const density = {
    object: view.subject.object,
    output: 'amplitude',
    derive: [{ op: 'density' }],
  } as const;
  const densityFrame = () => {
    const controls = controller.getQuantityControls(view.id, density);
    return controls &&
      controls.identity.generation.session === sessionGeneration &&
      controls.identity.generation.document === documentGeneration
      ? controls
      : undefined;
  };
  await expect.poll(() => densityFrame()?.statistics.available).toBe(true);
  const startFrame = densityFrame()!;
  const startTime = startFrame.identity.time;
  const startDensity = startFrame.statistics;
  const browserName = navigator.userAgent.includes('Firefox') ? 'firefox' : 'chromium';
  await page.screenshot({ path: browserScreenshotPath(`orbital-beat-${browserName}-start.png`) });
  const startPicture = await canvasFrame();

  await expect
    .poll(() => densityFrame()?.identity.time ?? 0, { timeout: 15_000 })
    .toBeGreaterThan(startTime + 3);
  const laterFrame = densityFrame()!;
  const laterDensity = laterFrame.statistics;
  await page.screenshot({ path: browserScreenshotPath(`orbital-beat-${browserName}-later.png`) });
  const laterPicture = await canvasFrame();

  expect(startDensity.validCount).toBeGreaterThan(0);
  expect(laterDensity.validCount).toBeGreaterThan(0);
  const densityChange = Math.max(
    Math.abs(laterDensity.min! - startDensity.min!),
    Math.abs(laterDensity.max! - startDensity.max!),
  );
  expect(densityChange).toBeGreaterThan(1e-6);
  expect(meanDifference(startPicture, laterPicture)).toBeGreaterThan(0.2);
  expect(controller.error.value).toBe('');
}, 60_000);
