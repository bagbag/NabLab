import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { contourColorDefault, layerOf } from '../../looks';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

async function contourPixels(element: HTMLCanvasElement, filename: string) {
  const shot = await page.screenshot({ element, base64: true, path: browserScreenshotPath(filename) });
  const image = new Image();
  image.src = `data:image/png;base64,${shot.base64}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  // Keep the visible field away from the playback strip and diagnostic overlays.
  const width = Math.floor(canvas.width * 0.8);
  const height = Math.floor(canvas.height * 0.58);
  const { data } = context.getImageData(
    Math.floor(canvas.width * 0.1),
    Math.floor(canvas.height * 0.18),
    width,
    height,
  );
  const teal = [1, 3, 5].map((index) => parseInt(contourColorDefault.slice(index, index + 2), 16));
  const mask = new Uint8Array(width * height);
  for (let pixel = 0; pixel < mask.length; pixel++) {
    mask[pixel] = teal.every((channel, index) => Math.abs(channel - data[4 * pixel + index]) < 18) ? 1 : 0;
  }
  return mask;
}

test('Field lines opens playing and the orbit bends the rendered contours around fixed wires', async () => {
  await page.viewport(1440, 900);
  const host = document.createElement('div');
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  const playback = page.getByRole('region', { name: 'Playback' });
  try {
    await controller.ready;
    await applied(controller);
    await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Field lines');
    await page
      .elementLocator(host.querySelector<HTMLButtonElement>('[data-scene-card="field-lines"]')!)
      .click();
    const openedAt = performance.now();
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    const presented = () => {
      const current = controller.presentedScene(0);
      const provenance = current?.workspace.viewState.provenance;
      return provenance?.kind === 'preset' && provenance.id === 'field-lines' ? current : undefined;
    };
    await expect.poll(() => presented()?.commit.time ?? 0).toBeGreaterThan(0.2);
    const openedMs = Math.round(performance.now() - openedAt);
    const initial = presented()!;
    expect(initial.workspace.playback).toMatchObject({ playing: true, speed: 1 });
    expect(layerOf(initial.workspace.viewState.views[0]!.look, 'contours')?.levels).toBeDefined();
    await expect
      .poll(() => host.querySelector('.explorer-morph')?.hasAttribute('data-morph') ?? false)
      .toBe(false);

    const pause = async () => {
      await playback.getByRole('button', { name: 'Pause', exact: true }).click();
      await applied(controller);
      await expect.poll(() => presented()?.workspace.playback.playing).toBe(false);
      await expect.poll(() => presented()?.commit.time).toBe(controller.committed.value!.time);
      return presented()!;
    };
    const canvas = host.querySelector<HTMLCanvasElement>('.explorer-field-canvas')!;
    const first = await pause();
    const firstMask = await contourPixels(canvas, 'field-lines-first.png');
    await playback.getByRole('button', { name: 'Play', exact: true }).click();
    await expect
      .poll(() => presented()?.commit.time ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(first.commit.time + 1.8);
    const later = await pause();
    const laterMask = await contourPixels(canvas, 'field-lines-later.png');
    const beforeDipole = first.commit.poses['source-3']!;
    const afterDipole = later.commit.poses['source-3']!;
    expect(beforeDipole.orbit).toBeDefined();
    expect(afterDipole.orbit).toBeDefined();
    const distance = Math.hypot(
      afterDipole.frame.x - beforeDipole.frame.x,
      afterDipole.frame.y - beforeDipole.frame.y,
    );
    expect(distance).toBeGreaterThan(0.25);
    for (const id of ['source-1', 'source-2']) {
      expect(later.commit.poses[id]?.frame).toBeDefined();
      expect(later.commit.poses[id]?.frame).toEqual(first.commit.poses[id]?.frame);
    }
    expect(laterMask).toHaveLength(firstMask.length);
    let lost = 0;
    let gained = 0;
    for (let pixel = 0; pixel < firstMask.length; pixel++) {
      lost += firstMask[pixel] === 1 && laterMask[pixel] === 0 ? 1 : 0;
      gained += firstMask[pixel] === 0 && laterMask[pixel] === 1 ? 1 : 0;
    }
    console.info('FIELD_LINES_PHASES', {
      openedMs,
      first: first.commit.time,
      later: later.commit.time,
      distance,
      lost,
      gained,
    });
    expect(lost).toBeGreaterThan(100);
    expect(gained).toBeGreaterThan(100);
    expect(controller.error.value).toBe('');
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 25_000);
