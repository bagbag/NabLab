import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { layerOf } from '../../looks';
import type { FieldObjectDefinition } from '../../model/field-document';
import { browserScreenshotPath } from './browser-artifact-path';

const sceneId = 'flow-curl-currents';
let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

function leaves(nodes: readonly FieldObjectDefinition[]): FieldObjectDefinition[] {
  return nodes.flatMap((node) => (node.kind === 'group' ? leaves(node.children) : [node]));
}

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('Browse opens Curl currents and its native ribbons move through seeded eddies in Play', async () => {
  await page.viewport(1440, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Curl currents');
  const card = () => host!.querySelector<HTMLButtonElement>(`[data-scene-card="${sceneId}"]`),
    preview = () => host!.querySelector<HTMLImageElement>('.scene-browser-preview img');
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await expect.poll(() => preview()?.naturalWidth ?? 0).toBe(192);
  await expect.poll(() => preview()?.naturalHeight ?? 0).toBe(128);
  await page.screenshot({ path: browserScreenshotPath('curl-currents-browse.png'), element: preview()! });

  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: sceneId });
  const provenance = controller.acceptedView.workspace.viewState.provenance;
  expect(provenance.kind).toBe('preset');
  if (provenance.kind !== 'preset') {
    throw Error('expected Curl currents to open as a seeded preset');
  }
  const velocity = leaves(controller.acceptedView.document.root.children).find(
      (child) => child.kind === 'vector-field',
    ),
    view = controller.acceptedView.workspace.viewState.views[0],
    direction = layerOf(view.look, 'field');
  expect(velocity?.producer).toMatchObject({ kind: 'velocity', kernel: 'curl', seed: provenance.seed });
  expect(view.subject).toMatchObject({ object: velocity?.id, output: 'velocity' });
  expect(direction?.quantity).toMatchObject({ derive: [{ op: 'direction' }] });
  expect(layerOf(view.look, 'ribbons')).toBeDefined();

  const playback = page.getByRole('region', { name: 'Playback' });
  if (controller.workspace.value.playback.playing) {
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
  }
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  const canvas = host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!;
  await expect.poll(() => canvas.width > 0 && canvas.height > 0).toBe(true);
  const firstFrame = canvas.toDataURL(),
    start = controller.committed.value?.time ?? 0;
  await playback.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(true);
  await expect
    .poll(() => controller.committed.value?.time ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(start + 1);
  expect(controller.error.value).toBe('');
  expect(canvas.toDataURL()).not.toBe(firstFrame);
  await page.screenshot({
    path: browserScreenshotPath('curl-currents-playing.png'),
    element: host!.querySelector('.explorer-stage')!,
  });
});
