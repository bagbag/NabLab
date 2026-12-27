import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf, layerOf, patchLook, resolve } from '../../looks';
import { sameFieldGeneration } from '../../model/field-generation';
import {
  photonicCrystalBendReceiver as bendReceiver,
  photonicCrystalPeriod as period,
  photonicCrystalReceiverX as receiverX,
  photonicCrystalSceneIds,
  type PhotonicCrystalSceneId,
} from '../../model/photonic-crystal-scene';
import { clearEdges, viewWorldToCss } from '../../model/view-transform';
import type { FieldSession } from '../../runtime/field-session';
import { openPanel } from '../fixtures/explorer-shell';
import { browserScreenshotPath } from './browser-artifact-path';

type Region = Readonly<{ x0: number; x1: number; y0: number; y1: number }>;
const box = (x: number, y: number, dx: number, dy: number): Region => ({
  x0: x - dx * period,
  x1: x + dx * period,
  y0: y - dy * period,
  y1: y + dy * period,
});
const receiver = box(receiverX, 0.5, 0.25, 4.5);
const incident = box(0.5 - 4.5 * period, 0.5 - 3 * period, 0.25, 1.5);

/** The mean light over a region: the picture shows a swinging wave, whose brightness hangs on the moment. */
async function lightIn(controller: MainController, { x0, x1, y0, y1 }: Region) {
  const { session } = controller as unknown as { session: FieldSession };
  const { commit, view } = controller.presentedScene(0)!;
  const clear = clearEdges(view.raster);
  for (const { x, y } of [viewWorldToCss(view, { x: x0, y: y0 }), viewWorldToCss(view, { x: x1, y: y1 })]) {
    expect(x).toBeGreaterThan(clear.left);
    expect(x).toBeLessThan(clear.right);
    expect(y).toBeGreaterThan(clear.top);
    expect(y).toBeLessThan(clear.bottom);
  }
  const output = commit.outputs.find(({ descriptor }) => descriptor.ref.output === 'density')?.descriptor;
  if (!output) {
    throw Error('Missing the light of the crystal grid');
  }
  const steps = Array.from({ length: 9 }, (_, i) => i / 8);
  const reading = await session.observe(
    {
      kind: 'samples',
      view: 0,
      source: 'drawn',
      output: output.ref,
      latticeId: output.lattice.id,
      policyRevision: controller.getQuantityControls(0, output.ref)?.identity.policyRevision ?? 0,
      geometryRevision: 0,
      points: steps.flatMap((v) => steps.map((u) => [x0 + u * (x1 - x0), y0 + v * (y1 - y0)] as const)),
    },
    commit.generation.document,
  );
  if (reading.kind !== 'samples' || reading.samples.some(({ nativeValid }) => !nativeValid)) {
    throw Error('Missing light samples');
  }
  return reading.samples.reduce((sum, { components }) => sum + components[0], 0) / reading.samples.length;
}

/** The view draws the swinging wave only; an Analysis layer has the grid publish its mean light as a drawn reading. */
async function readLight(controller: MainController) {
  const settled = () => !document.querySelector('[data-morph]');
  await expect.poll(settled).toBe(true);
  // The accepted view can still be on its way to the scene's camera.
  const workspace = controller.workspace.value;
  const [view] = workspace.viewState.views;
  const quantity = { object: view.subject.object, output: 'density' } as const;
  const look = patchLook(view.look, { layers: { analysis: { quantity, points: true, hidden: undefined } } });
  controller.setWorkspace({
    ...workspace,
    viewState: { ...workspace.viewState, views: [{ ...view, look }] },
  });
  await expect
    .poll(() => controller.presentedScene(0)?.commit.outputs.map(({ descriptor }) => descriptor.ref.output))
    .toContain('density');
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
    await readLight(controller);
    await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
    await expect
      .poll(() => pane()?.commit.time, { interval: 50, timeout: 20_000 })
      .toBeGreaterThanOrEqual(10);
    const early = pane()!;
    const name = id === photonicCrystalSceneIds.pass ? 'pass' : 'stop';
    const earlyLight = await lightIn(controller, incident);
    const earlyAt = performance.now();
    expect(earlyLight).toBeGreaterThan(0.05);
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
      output: 'value',
    });
    expect(current.submitted.output).toEqual(subject);
    expect(colorScaleOf(look)).toMatchObject({
      palette: 'magma',
      colorRange: 'fixed',
      fixedBounds: { max: 1.9 },
    });
    const light = await lightIn(controller, receiver);
    openPanel('Physics');
    const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
    await expect.element(overview.getByText(/the rods/)).toBeVisible();
    const labels = page.getByRole('list', { name: 'Scene callouts' });
    await expect
      .poll(() => Array.from(labels.element().querySelectorAll('li'), (item) => item.textContent))
      .toEqual(['Light goes in', 'Glass rods', 'Behind the rods']);
    for (const label of ['Light goes in', 'Glass rods', 'Behind the rods']) {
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
        light,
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
    return { light, time: current.commit.time };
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
      expect(pass.light).toBeGreaterThan(0.2);
      expect(stop.light).toBeLessThan(0.02);
      const original = controller.acceptedView.document;
      await page.getByRole('button', { name: 'Replay', exact: true }).click();
      await expect.poll(() => controller.presentedScene(0)?.commit.time).toBe(0);
      expect(controller.acceptedView.document).toEqual(original);
      expect(await lightIn(controller, receiver)).toBe(0);
      await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await expect
        .poll(() => controller.presentedScene(0)?.commit.time, { interval: 45, timeout: 24_000 })
        .toBeGreaterThanOrEqual(36);
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await expect.poll(() => controller.presentedScene(0)?.workspace.playback.playing).toBe(false);
      const replay = controller.presentedScene(0)!;
      expect(replay.commit.time).toBeLessThanOrEqual(42);
      const light = await lightIn(controller, receiver);
      console.info(
        'CRYSTAL_PACKET_REPLAY',
        JSON.stringify({ originalTime: pass.time, replayTime: replay.commit.time, light }),
      );
      expect(light).toBeGreaterThan(0.2);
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
      await readLight(controller);
      await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
      await expect
        .poll(() => pane()?.commit.time, { interval: 50, timeout: 20_000 })
        .toBeGreaterThanOrEqual(12);
      const early = pane()!;
      const launch = box(0.5 - 4.5 * period, 0.5, 0.25, 0.75);
      const exit = box(bendReceiver.x, bendReceiver.y, 0.75, 0.25);
      const unused = box(0.5 + 4.5 * period, 0.5, 0.25, 0.75);
      const earlyLight = await lightIn(controller, launch);
      expect(earlyLight).toBeGreaterThan(0.015);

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
      const compare = async () => {
        const receiving = await lightIn(controller, exit);
        const unusedLight = await lightIn(controller, unused);
        expect(receiving).toBeGreaterThan(0.2);
        expect(unusedLight).toBeLessThan(0.02);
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
        output: 'value',
      });
      expect(colorScaleOf(look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
        fixedBounds: { max: 1.25 },
      });
      expect(controller.startedAgain.value).toBeUndefined();
      openPanel('Physics');
      const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
      await expect.element(overview.getByText(/the rods/)).toBeVisible();
      const labels = page.getByRole('list', { name: 'Scene callouts' });
      for (const label of ['Light goes in', 'Bend', 'Light comes out']) {
        await expect.element(labels.getByText(label, { exact: true })).toBeVisible();
      }
      const visible = await compare();
      await page.screenshot({ path: browserScreenshotPath('crystal-bend-desktop.png') });
      const original = controller.acceptedView.document;
      const recent = frames.filter(({ at }) => at >= target.at - 3000 && at <= target.at);
      const gaps = recent
        .slice(1)
        .map(({ at }, i) => at - recent[i].at)
        .toSorted((a, b) => a - b);

      await page.getByRole('button', { name: 'Replay', exact: true }).click();
      await expect.poll(() => pane()?.commit.time).toBe(0);
      expect(controller.acceptedView.document).toEqual(original);
      expect(await lightIn(controller, exit)).toBe(0);
      await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      const replay = await peak();
      const replayLight = await compare();
      console.info(
        'CRYSTAL_BEND_DESKTOP',
        JSON.stringify({
          earlyTime: early.commit.time,
          earlyLight,
          peakTime: initial.commit.time,
          visible,
          replayTime: replay.commit.time,
          replayLight,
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
