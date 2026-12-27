import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf, layerOf, resolve } from '../../looks';
import { sameFieldGeneration } from '../../model/field-generation';
import {
  photonicCrystalBendReceiver as bendReceiver,
  photonicCrystalPeriod as period,
  photonicCrystalReceiverX as receiverX,
  photonicCrystalSceneIds,
  type PhotonicCrystalSceneId,
} from '../../model/photonic-crystal-scene';
import { clearEdges, viewWorldToCss, type ViewTransform } from '../../model/view-transform';
import { openPanel } from '../fixtures/explorer-shell';
import { browserScreenshotPath } from './browser-artifact-path';

type Strip = Readonly<{ x: number; y0: number; y1: number }>;
type Region = Readonly<{ x0: number; x1: number; y0: number; y1: number }>;
const box = (x: number, y: number, dx: number, dy: number): Region => ({
  x0: x - dx * period,
  x1: x + dx * period,
  y0: y - dy * period,
  y1: y + dy * period,
});
const receiver: Strip = { x: receiverX, y0: 0.5 - 4.5 * period, y1: 0.5 + 4.5 * period };
const incident: Strip = { x: 0.5 - 4.5 * period, y0: 0.5 - 4.5 * period, y1: 0.5 - 1.5 * period };

async function stageImage(stage: HTMLElement, name: string) {
  const shot = await page.screenshot({ element: stage, base64: true, path: browserScreenshotPath(name) });
  const image = new Image();
  image.src = `data:image/png;base64,${shot.base64}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return { image, context };
}

function readLuma(
  { image, context }: Awaited<ReturnType<typeof stageImage>>,
  view: ViewTransform,
  region: Region,
) {
  const a = viewWorldToCss(view, { x: region.x0, y: region.y0 });
  const b = viewWorldToCss(view, { x: region.x1, y: region.y1 });
  const { cssWidth, cssHeight } = view.raster;
  const clear = clearEdges(view.raster);
  expect(a.x).toBeGreaterThan(clear.left);
  expect(a.y).toBeGreaterThan(clear.top);
  expect(b.x).toBeLessThan(clear.right);
  expect(b.y).toBeLessThan(clear.bottom);
  const sx = image.width / cssWidth;
  const sy = image.height / cssHeight;
  const left = Math.ceil(a.x * sx);
  const top = Math.ceil(a.y * sy);
  const width = Math.floor(b.x * sx) - left;
  const height = Math.floor(b.y * sy) - top;
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(12);
  const { data } = context.getImageData(left, top, width, height);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    total += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  }
  return total / (width * height);
}

async function strength(stage: HTMLElement, view: ViewTransform, strip: Strip, name: string) {
  return readLuma(await stageImage(stage, name), view, {
    ...strip,
    x0: strip.x - 0.25 * period,
    x1: strip.x + 0.25 * period,
  });
}

async function openCrystal(host: HTMLElement, controller: MainController, id: PhotonicCrystalSceneId) {
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Photonic crystal');
  const card = () => host.querySelector<HTMLButtonElement>(`[data-scene-card="${id}"]`);
  await expect.poll(() => card() !== null).toBe(true);
  await page.elementLocator(card()!).click();
  const previousDocument = controller.committed.value?.generation.document;
  const openedAt = performance.now();
  const frames: { at: number; time: number }[] = [];
  let zero: number | undefined;
  const stopCommit = controller.committed.subscribe((commit) => {
    const provenance = controller.acceptedView.workspace.viewState.provenance;
    if (
      commit?.time === 0 &&
      commit.generation.document !== previousDocument &&
      provenance.kind === 'preset' &&
      provenance.id === id
    ) {
      zero ??= performance.now();
    }
  });
  const pane = () => {
    const current = controller.presentedScene(0);
    const provenance = current?.workspace.viewState.provenance;
    return current &&
      provenance?.kind === 'preset' &&
      provenance.id === id &&
      !host.querySelector('[data-morph]') &&
      sameFieldGeneration(current.commit.generation, current.submitted.generation)
      ? current
      : undefined;
  };
  let previous: ReturnType<typeof pane>;
  const stopPresent = controller.presentedScenes.subscribe(() => {
    const current = pane();
    if (current && current !== previous) {
      frames.push({ at: performance.now(), time: current.commit.time });
      previous = current;
    }
  });
  try {
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect.poll(() => zero, { timeout: 15_000 }).toBeDefined();
    await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
    await expect
      .poll(() => pane()?.commit.time, { interval: 50, timeout: 20_000 })
      .toBeGreaterThanOrEqual(10);
    const early = pane()!;
    const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]')!;
    const name = id === photonicCrystalSceneIds.pass ? 'pass' : 'stop';
    const earlyLight = await strength(stage, early.view, incident, `crystal-${name}-incident.png`);
    const earlyAt = performance.now();
    expect(earlyLight).toBeGreaterThanOrEqual(2);
    await expect
      .poll(() => pane()?.commit.time, { interval: 45, timeout: 24_000 })
      .toBeGreaterThanOrEqual(36);
    const target = frames.find(({ time }) => time >= 36)!;
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect.poll(() => pane()?.workspace.playback.playing).toBe(false);
    const current = pane()!;
    expect(current.commit.time).toBeLessThanOrEqual(42);
    expect(current.workspace.playback).toEqual({ playing: false, speed: 4 });
    expect(controller.startedAgain.value).toBeUndefined();
    expect(current.view.camera).toEqual({ x: 0.5, y: 0.5, zoom: 0.25 });
    const { look, subject } = current.workspace.viewState.views[0];
    expect(resolve(subject, layerOf(look, 'field')?.quantity)?.ref).toEqual({
      object: subject.object,
      output: 'density',
    });
    expect(current.submitted.output).toEqual(subject);
    expect(colorScaleOf(look)).toMatchObject({
      palette: 'magma',
      colorRange: 'fixed',
      fixedBounds: { min: 0, max: 1.4567763805389404 },
    });
    const luma = await strength(stage, current.view, receiver, `crystal-${name}-receiver.png`);
    openPanel('Physics');
    const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
    await expect.element(overview.getByText(/the rods/)).toBeVisible();
    const labels = page.getByRole('list', { name: 'Scene callouts' });
    await expect
      .poll(() => Array.from(labels.element().querySelectorAll('li'), (item) => item.textContent))
      .toEqual(['Launch', 'Crystal slab', 'Receiver']);
    for (const label of ['Launch', 'Crystal slab', 'Receiver']) {
      await expect.element(labels.getByText(label, { exact: true })).toBeVisible();
    }
    await page.screenshot({ path: browserScreenshotPath(`crystal-${name}-desktop.png`) });
    const recent = frames.filter(({ at }) => at >= target.at - 3000 && at <= target.at);
    const gaps = recent
      .slice(1)
      .map(({ at }, i) => at - recent[i].at)
      .toSorted((a, b) => a - b);
    console.info(
      'CRYSTAL_PACKET_DESKTOP',
      JSON.stringify({
        id,
        earlyLight,
        earlyTime: early.commit.time,
        captureTime: current.commit.time,
        luma,
        openToZeroMs: zero! - openedAt,
        openToSampledIlluminationMs: earlyAt - openedAt,
        zeroTo36Ms: target.at - zero!,
        openTo36Ms: target.at - openedAt,
        medianFps: 1000 / gaps[Math.floor(gaps.length / 2)],
        sceneRate: (1000 * (recent.at(-1)!.time - recent[0].time)) / (recent.at(-1)!.at - recent[0].at),
        reachedSpeed: controller.reachedSpeed.value,
      }),
    );
    expect(target.at - zero!).toBeLessThan(24_000);
    return { luma, time: current.commit.time, stage, view: current.view };
  } finally {
    stopCommit();
    stopPresent();
  }
}

test(
  'desktop Browse compares and replays the two finite photonic-crystal packets',
  { timeout: 140_000 },
  async () => {
    await page.viewport(1440, 900);
    const host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    const mounted = mountMainExplorer(host, initialMainRecipe());
    try {
      const { controller } = mounted;
      await controller.ready;
      await expect.poll(() => controller.available.value).toBe(true);
      const stop = await openCrystal(host, controller, photonicCrystalSceneIds.stop);
      const pass = await openCrystal(host, controller, photonicCrystalSceneIds.pass);
      expect(pass.luma - stop.luma).toBeGreaterThanOrEqual(16);
      expect(pass.luma).toBeGreaterThanOrEqual(1.5 * stop.luma);
      const original = controller.acceptedView.document;
      await page.getByRole('button', { name: 'Replay', exact: true }).click();
      await expect.poll(() => controller.presentedScene(0)?.commit.time).toBe(0);
      expect(controller.acceptedView.document).toEqual(original);
      const rest = await strength(pass.stage, pass.view, receiver, 'crystal-pass-restart-zero.png');
      expect(rest).toBeLessThan(pass.luma - 16);
      await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await expect
        .poll(() => controller.presentedScene(0)?.commit.time, { interval: 45, timeout: 24_000 })
        .toBeGreaterThanOrEqual(36);
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await expect.poll(() => controller.presentedScene(0)?.workspace.playback.playing).toBe(false);
      const replay = controller.presentedScene(0)!;
      expect(replay.commit.time).toBeLessThanOrEqual(42);
      const luma = await strength(pass.stage, replay.view, receiver, 'crystal-pass-replay.png');
      console.info(
        'CRYSTAL_PACKET_REPLAY',
        JSON.stringify({
          rest,
          originalTime: pass.time,
          replayTime: replay.commit.time,
          luma,
        }),
      );
      expect(luma - rest).toBeGreaterThanOrEqual(16);
      expect(luma - stop.luma).toBeGreaterThanOrEqual(16);
      expect(luma).toBeGreaterThanOrEqual(1.5 * stop.luma);
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
);

test('desktop Browse plays and replays the photonic-crystal bend', { timeout: 80_000 }, async () => {
  await page.viewport(1440, 900);
  const host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  try {
    await controller.ready;
    await expect.poll(() => controller.available.value).toBe(true);
    await page.getByRole('button', { name: 'All scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Photonic crystal');
    const id = photonicCrystalSceneIds.bend;
    const card = () => host.querySelector<HTMLButtonElement>(`[data-scene-card="${id}"]`);
    await expect.poll(() => card() !== null).toBe(true);
    await page.elementLocator(card()!).click();

    const openedAt = performance.now();
    let zeroTime: number | undefined;
    const frames: { at: number; time: number }[] = [];
    const pane = () => {
      const current = controller.presentedScene(0);
      const provenance = current?.workspace.viewState.provenance;
      return provenance?.kind === 'preset' &&
        provenance.id === id &&
        current &&
        !host.querySelector('[data-morph]') &&
        sameFieldGeneration(current.commit.generation, current.submitted.generation)
        ? current
        : undefined;
    };
    let previous: ReturnType<typeof pane>;
    const stopPresentation = controller.presentedScenes.subscribe(() => {
      const current = pane();
      if (current && current !== previous) {
        frames.push({ at: performance.now(), time: current.commit.time });
        previous = current;
      }
    });
    const stopCommit = controller.committed.subscribe((current) => {
      const provenance = controller.acceptedView.workspace.viewState.provenance;
      if (current?.time === 0 && provenance.kind === 'preset' && provenance.id === id) {
        zeroTime ??= performance.now();
      }
    });
    try {
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(() => zeroTime, { timeout: 15_000 }).toBeDefined();
      await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
      await expect
        .poll(() => pane()?.commit.time, { interval: 50, timeout: 20_000 })
        .toBeGreaterThanOrEqual(12);
      const early = pane()!;
      const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]')!;
      const launch = box(0.5 - 4.5 * period, 0.5, 0.25, 0.75);
      const exit = box(bendReceiver.x, bendReceiver.y, 0.75, 0.25);
      const unused = box(0.5 + 4.5 * period, 0.5, 0.25, 0.75);
      const earlyLuma = readLuma(await stageImage(stage, 'crystal-bend-launch.png'), early.view, launch);
      expect(earlyLuma).toBeGreaterThanOrEqual(16);

      const peak = async () => {
        await expect
          .poll(() => pane()?.commit.time, { interval: 45, timeout: 25_000 })
          .toBeGreaterThanOrEqual(40);
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        await expect.poll(() => pane()?.workspace.playback.playing).toBe(false);
        const settled = pane()!;
        expect(settled.commit.time).toBeLessThanOrEqual(46);
        return settled;
      };
      const compare = async (view: ViewTransform, name: string) => {
        const image = await stageImage(stage, name);
        const receiving = readLuma(image, view, exit);
        const unusedLight = readLuma(image, view, unused);
        expect(receiving - unusedLight).toBeGreaterThanOrEqual(16);
        expect(receiving).toBeGreaterThanOrEqual(1.5 * unusedLight);
        return { receiving, unusedLight };
      };

      const initial = await peak();
      const target = frames.find(({ time }) => time >= 40)!;
      expect(target.at - zeroTime!).toBeLessThan(25_000);
      expect(initial.workspace.playback).toEqual({ playing: false, speed: 4 });
      expect(initial.view.camera).toEqual({ x: 0.5, y: 0.5, zoom: 0.25 });
      const { look, subject } = initial.workspace.viewState.views[0];
      expect(resolve(subject, layerOf(look, 'field')?.quantity)?.ref).toEqual({
        object: subject.object,
        output: 'density',
      });
      expect(colorScaleOf(look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
        fixedBounds: { min: 0, max: 0.12 },
      });
      expect(controller.startedAgain.value).toBeUndefined();
      openPanel('Physics');
      const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
      await expect.element(overview.getByText(/the rods/)).toBeVisible();
      const labels = page.getByRole('list', { name: 'Scene callouts' });
      for (const label of ['Launch', 'Bend', 'Receiver']) {
        await expect.element(labels.getByText(label, { exact: true })).toBeVisible();
      }
      const visible = await compare(pane()!.view, 'crystal-bend-peak.png');
      const original = controller.acceptedView.document;
      const recent = frames.filter(({ at }) => at >= target.at - 3000 && at <= target.at);
      const gaps = recent
        .slice(1)
        .map(({ at }, i) => at - recent[i].at)
        .toSorted((a, b) => a - b);

      await page.getByRole('button', { name: 'Replay', exact: true }).click();
      await expect.poll(() => pane()?.commit.time).toBe(0);
      expect(controller.acceptedView.document).toEqual(original);
      const stopped = pane()!;
      const rest = readLuma(await stageImage(stage, 'crystal-bend-rest.png'), stopped.view, exit);
      expect(visible.receiving - rest).toBeGreaterThanOrEqual(16);
      await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      const replay = await peak();
      const replayLuma = await compare(replay.view, 'crystal-bend-replay.png');
      expect(replayLuma.receiving - rest).toBeGreaterThanOrEqual(16);
      console.info(
        'CRYSTAL_BEND_DESKTOP',
        JSON.stringify({
          earlyTime: early.commit.time,
          earlyLuma,
          peakTime: initial.commit.time,
          visible,
          rest,
          replayTime: replay.commit.time,
          replayLuma,
          openToZeroMs: zeroTime! - openedAt,
          openToPeakMs: target.at - openedAt,
          medianFps: 1000 / gaps[Math.floor(gaps.length / 2)],
          sceneRate: (1000 * (recent.at(-1)!.time - recent[0].time)) / (recent.at(-1)!.at - recent[0].at),
        }),
      );
    } finally {
      stopCommit();
      stopPresentation();
    }
  } finally {
    mounted.dispose();
    host.remove();
  }
});
