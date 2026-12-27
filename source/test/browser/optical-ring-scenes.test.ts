import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf, layerOf } from '../../looks';
import { drivingEmitters, sceneGrids, type FieldDocument } from '../../model/field-document';
import { sameFieldGeneration } from '../../model/field-generation';
import type { FieldRef } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import { gridBandCells, gridEmitterWavelength, gridLattice } from '../../model/grid-field';
import { opticalRingSceneIds, type OpticalRingSceneId } from '../../model/optical-ring-scene';
import { clearEdges, viewWorldToCss } from '../../model/view-transform';
import { FIELD_GPU_SAMPLE_ABI } from '../../runtime/field-gpu-layout';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { openPanel } from '../fixtures/explorer-shell';
import { browserScreenshotPath } from './browser-artifact-path';

const cases = [
  { id: opticalRingSceneIds.drop, name: 'Drop', carrier: 3.072, text: 'comes out of the lower exit' },
  { id: opticalRingSceneIds.through, name: 'Through', carrier: 3.104, text: 'runs on to the upper exit' },
] as const;
const h = 1 / 320;
const rows = 65;
type Point = readonly [number, number];
const cuts = [
  { port: 'through', column: 211, row: -120, outward: 1 },
  { port: 'drop', column: -211, row: 120, outward: -1 },
  { port: 'unused', column: 211, row: 120, outward: 1 },
] as const;
const points = cuts.flatMap(({ column, row }) =>
  Array.from({ length: rows }, (_, i) =>
    [-1, 0, 1].map((dx): Point => [0.5 + (column + dx) * h, 0.5 + (row + i - 32) * h]),
  ).flat(),
);

function admitted(document: FieldDocument, carrier: number) {
  const [{ node: grid, running }] = sceneGrids(document);
  const emitters = drivingEmitters(document.root, grid.grid.inputs.emitters?.object);
  expect(running && grid.grid.solver === 'wave').toBe(true);
  expect(grid.grid.size).toBe(320);
  expect(emitters).toHaveLength(25);
  expect(
    emitters.every(({ producer }) => producer.frequency === carrier && producer.waveform.kind === 'steady'),
  ).toBe(true);
  expect(grid.grid.reference).toBe(emitters[12].id);
  const { nx, ny } = gridLattice(grid.grid, grid.frame);
  const band = gridBandCells(grid.grid, gridEmitterWavelength(emitters.map(({ producer }) => producer)));
  expect([nx, ny, band]).toEqual([640, 384, 57]);
  return grid;
}

async function observe(
  session: FieldSession,
  commit: FieldSessionCommit,
  ref: FieldRef,
  at: readonly Point[],
  moving = false,
) {
  const output = commit.outputs.find(
    ({ descriptor }) => descriptor.ref.object === ref.object && descriptor.ref.output === ref.output,
  );
  if (!output || output.phaseless) {
    throw Error(`Missing native ${ref.output}`);
  }
  const latticeId = output.descriptor.lattice.id;
  const reading = await session.observe(
    {
      kind: 'samples',
      view: 0,
      output: ref,
      latticeId,
      policyRevision: 0,
      geometryRevision: 0,
      points: at,
      ...(moving && { source: 'drawn' as const }),
    },
    commit.generation.document,
  );
  const kind = moving ? FIELD_GPU_SAMPLE_ABI.scalarKind : FIELD_GPU_SAMPLE_ABI.complexKind;
  if (
    reading.kind !== 'samples' ||
    reading.latticeId !== latticeId ||
    reading.generation.document !== commit.generation.document ||
    reading.output.object !== ref.object ||
    reading.output.output !== ref.output ||
    (!moving &&
      (!sameFieldGeneration(reading.generation, commit.generation) || reading.time !== commit.time)) ||
    reading.samples.length !== at.length ||
    reading.samples.some(
      (sample) => !sample.nativeValid || sample.kind !== kind || !sample.components.every(Number.isFinite),
    )
  ) {
    throw Error(`Missing accepted native ${ref.output} samples`);
  }
  return reading;
}

function powers(samples: readonly Point[], carrier: number) {
  return cuts.map(({ port, outward }, index) => {
    let sum = 0;
    let phaseReal = 0;
    let phaseImaginary = 0;
    for (let row = 0; row < rows; row++) {
      const at = (index * rows + row) * 3;
      const [left, center, right] = samples.slice(at, at + 3);
      const weight = row === 0 || row === rows - 1 ? 0.5 : 1;
      sum += weight * (center[0] * (right[1] - left[1]) - center[1] * (right[0] - left[0]));
      phaseReal += weight * (left[0] * right[0] + left[1] * right[1]);
      phaseImaginary += weight * (left[0] * right[1] - left[1] * right[0]);
    }
    return {
      port,
      flux: 0.5 * Math.PI * carrier * outward * sum,
      phase: Math.atan2(phaseImaginary, phaseReal),
    };
  });
}

function straightDocument(id: OpticalRingSceneId) {
  const { document, workspace } = createFieldScene(id);
  const children = document.root.children.map((object) =>
    object.id === 'ring-index' && object.kind === 'group'
      ? {
          ...object,
          children: object.children.map((child) =>
            child.id === 'guides' && child.kind === 'group'
              ? {
                  ...child,
                  children: child.children.filter(({ id: guideId }) => guideId !== 'racetrack'),
                }
              : child,
          ),
        }
      : object,
  );
  return { document: { ...document, root: { ...document.root, children } }, workspace };
}

async function references() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  document.body.append(canvas);
  const halted: string[] = [];
  const session = new FieldSession(canvas, {
    onEvent: (event) => {
      if (event.kind === 'grid-halted') {
        halted.push(event.id);
      }
    },
  });
  try {
    await session.ready;
    const baselines = new Map<OpticalRingSceneId, number>();
    for (const { id, carrier } of cases) {
      const scene = straightDocument(id);
      const grid = admitted(scene.document, carrier);
      const amplitude = { object: grid.id, output: 'amplitude' } as const;
      let commit = await session.replace(scene.document, scene.workspace);
      const reference = [];
      for (const time of [16, 20, 24]) {
        while (commit.time < time) {
          commit = await session.advance(Math.min(0.5, time - commit.time));
        }
        const { samples } = await observe(session, commit, amplitude, points);
        reference.push(
          powers(
            samples.map(({ components }) => components),
            carrier,
          ),
        );
      }
      const through = reference.map((ports) => ports[0].flux);
      const mean = through.reduce((sum, flux) => sum + flux, 0) / through.length;
      expect(through.every((flux) => flux > 0)).toBe(true);
      expect(Math.max(...through) - Math.min(...through)).toBeLessThanOrEqual(0.03 * mean);
      expect(
        reference.every(
          ([thru, drop, unused]) =>
            thru.phase > 0 && Math.max(Math.abs(drop.flux), Math.abs(unused.flux)) <= 0.02 * mean,
        ),
      ).toBe(true);
      baselines.set(id, mean);
      console.info('OPTICAL_RING_REFERENCE', JSON.stringify({ carrier, reference, mean }));
    }
    expect(halted).toEqual([]);
    return baselines;
  } finally {
    session.dispose();
    canvas.remove();
  }
}

async function mountedRing(
  host: HTMLElement,
  controller: MainController,
  ring: (typeof cases)[number],
  baseline: number,
) {
  const { id, name, carrier, text } = ring;
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Ring resonator');
  const card = () => browser.element().querySelector<HTMLButtonElement>(`[data-scene-card="${id}"]`);
  await expect.poll(() => !!card()).toBe(true);
  await page.elementLocator(card()!).click();
  await expect.poll(() => browser.element().textContent).toContain(text);

  const session = (controller as unknown as { session: FieldSession }).session;
  const previousDocument = controller.committed.value?.generation.document;
  const openedAt = performance.now();
  let zero: { at: number; generation: FieldSessionCommit['generation']; grid: string } | undefined;
  const submitted: {
    at: number;
    time: number;
    generation: FieldSessionCommit['generation'];
    morphing: boolean;
  }[] = [];
  const isMorphing = () => host.querySelector('[data-morph]') !== null;
  const stopCommit = controller.committed.subscribe((commit) => {
    const { viewState } = controller.acceptedView.workspace;
    const { provenance, views } = viewState;
    if (
      commit &&
      commit.time === 0 &&
      commit.generation.document !== previousDocument &&
      provenance.kind === 'preset' &&
      provenance.id === id
    ) {
      zero ??= { at: performance.now(), generation: commit.generation, grid: views[0].subject.object };
    }
  });
  let lastPane: ReturnType<MainController['presentedScene']>;
  const stopPresented = controller.presentedScenes.subscribe((presented) => {
    const pane = presented.get(0);
    if (pane === lastPane) {
      return;
    }
    lastPane = pane;
    const provenance = pane?.workspace.viewState.provenance;
    if (
      zero &&
      pane &&
      provenance?.kind === 'preset' &&
      provenance.id === id &&
      pane.commit.generation.session === zero.generation.session &&
      pane.commit.generation.document >= zero.generation.document &&
      pane.submitted.output.object === zero.grid &&
      pane.submitted.output.output === 'amplitude' &&
      sameFieldGeneration(pane.submitted.generation, pane.commit.generation)
    ) {
      // Normal scene morph can edit the destination before its first submitted frame.
      submitted.push({
        at: performance.now(),
        time: pane.commit.time,
        generation: pane.submitted.generation,
        morphing: isMorphing(),
      });
    }
  });
  try {
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect.poll(() => zero, { timeout: 20_000 }).toBeTruthy();
    await expect
      .poll(() => submitted.some(({ time, morphing }) => time >= 4 && !morphing), { timeout: 25_000 })
      .toBe(true);
    const early = controller.acceptedView;
    const grid = admitted(early.document, carrier);
    const density = { object: grid.id, output: 'density' } as const;
    const earlyRead = await observe(session, early.commit!, density, [[0.0625, 0.125]], true);
    const earlyTime = earlyRead.time;
    await expect
      .poll(() => submitted.some(({ time, morphing }) => time >= earlyTime && !morphing))
      .toBe(true);
    const earlyPresented = submitted.find(({ time, morphing }) => time >= earlyTime && !morphing)!;
    const earlyLight = earlyRead.samples[0].components[0];
    expect(earlyLight).toBeGreaterThan(0.005);
    const guidance = () => host.textContent;
    expect(guidance()).toContain(text);

    await expect
      .poll(() => submitted.find(({ time, morphing }) => time >= 131 && !morphing), {
        interval: 30,
        timeout: 65_000,
      })
      .toBeTruthy();
    const target = submitted.find(({ time, morphing }) => time >= 131 && !morphing)!;
    const late = submitted.filter(({ at }) => at >= target.at - 3000 && at <= target.at);
    const deltas = late
      .slice(1)
      .map(({ at }, i) => at - late[i].at)
      .toSorted((a, b) => a - b);
    const median = deltas[Math.floor(deltas.length / 2)];
    const pausedAt = performance.now();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect
      .poll(() => {
        const pane = controller.presentedScene(0);
        const now = controller.acceptedView;
        return (
          !!pane &&
          !!now.commit &&
          !now.workspace.playback.playing &&
          pane.commit.time >= 131 &&
          sameFieldGeneration(pane.submitted.generation, now.commit.generation)
        );
      })
      .toBe(true);
    const pause = performance.now();
    const pane = controller.presentedScene(0)!;
    expect(controller.startedAgain.value).toBeUndefined();
    expect(pane.workspace.playback.speed).toBe(12);
    expect(pane.workspace.playback.loop).toBeUndefined();
    const shown = pane.workspace.viewState.views[0];
    const amplitude = { object: grid.id, output: 'amplitude' } as const;
    expect(shown.subject).toEqual(amplitude);
    expect(layerOf(shown.look, 'field')?.quantity).toEqual(density);
    expect(colorScaleOf(shown.look)).toMatchObject({
      colorRange: 'fixed',
      fixedBounds: { min: 0, max: 0.18 },
    });
    expect(pane.view.camera).toEqual({ x: 0.48, y: 0.5, zoom: 0.5 });
    expect(pane.document.callouts?.map((callout) => callout.text)).toEqual([
      'Light goes in',
      'Upper exit',
      'Lower exit',
    ]);
    const renderedCallouts = page.getByRole('list', { name: 'Scene callouts' });
    await expect
      .poll(() => Array.from(renderedCallouts.element().querySelectorAll('li'), (node) => node.textContent))
      .toEqual(['Light goes in', 'Upper exit', 'Lower exit']);
    for (const { anchor } of pane.document.callouts ?? []) {
      if (anchor.kind !== 'world') {
        throw Error('Expected fixed ring callout anchors');
      }
      const { x, y } = viewWorldToCss(pane.view, anchor.point);
      const clear = clearEdges(pane.view.raster);
      expect(x).toBeGreaterThan(clear.left);
      expect(x).toBeLessThan(clear.right);
      expect(y).toBeGreaterThan(clear.top);
      expect(y).toBeLessThan(clear.bottom);
    }
    openPanel('Measure');
    const threshold = page.getByRole('region', { name: 'Threshold', exact: true });
    await expect
      .element(threshold.getByRole('spinbutton', { name: 'Threshold', exact: true }))
      .toHaveAttribute('aria-invalid', 'false');
    const paused = await observe(session, pane.commit, amplitude, points);
    const [through, drop, unused] = powers(
      paused.samples.map(({ components }) => components),
      carrier,
    );
    const normalized = {
      through: through.flux / baseline,
      drop: drop.flux / baseline,
      unused: unused.flux / baseline,
    };
    await page.screenshot({ path: browserScreenshotPath(`optical-ring-${name.toLowerCase()}-paused.png`) });
    console.info(
      'OPTICAL_RING_DESKTOP',
      JSON.stringify({
        id,
        carrier,
        baseline,
        pausedTime: pane.commit.time,
        normalized,
        through,
        drop,
        unused,
        acceptedZeroGeneration: zero!.generation,
        firstSubmittedGeneration: submitted[0].generation,
        pausedGeneration: pane.submitted.generation,
        fromOpenToAcceptedZeroMs: zero!.at - openedAt,
        fromOpenToFirstPresentationMs: submitted[0].at - openedAt,
        fromOpenToFirstUncoveredPresentationMs: submitted.find(({ morphing }) => !morphing)!.at - openedAt,
        fromOpenToSampledIlluminationMs: earlyPresented.at - openedAt,
        earlyTime,
        earlyLight,
        acceptedZeroTo131Ms: target.at - zero!.at,
        fromOpenToPresented131Ms: target.at - openedAt,
        fromOpenToPausedMs: pause - openedAt,
        pausedInteractionMs: pause - pausedAt,
        renderedSamples: late.length,
        medianCadenceFps: Number.isFinite(median) && median > 0 ? 1000 / median : null,
        sceneTimeRate:
          late.length > 1
            ? (1000 * (late.at(-1)!.time - late[0].time)) / (late.at(-1)!.at - late[0].at)
            : null,
        raster: pane.view.raster,
        agent: navigator.userAgent,
        engineFps: controller.fps.value,
        reachedSpeed: controller.reachedSpeed.value,
        renderMs: controller.drawMs.value,
      }),
    );
    expect(through.phase).toBeGreaterThan(0);
    expect(normalized.through).toBeGreaterThan(0);
    expect(normalized.drop).toBeGreaterThanOrEqual(0);
    expect(Math.abs(normalized.unused)).toBeLessThanOrEqual(0.1);
    expect(normalized.through + normalized.drop + normalized.unused).toBeLessThanOrEqual(1.1);
    if (name === 'Drop') {
      expect(drop.phase).toBeLessThan(0);
      expect(normalized.drop).toBeGreaterThanOrEqual(0.25);
      expect(normalized.through).toBeLessThanOrEqual(0.6);
    } else {
      expect(normalized.drop).toBeLessThanOrEqual(0.05);
      expect(normalized.through).toBeGreaterThanOrEqual(0.8);
    }
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await expect.poll(() => controller.acceptedView.commit?.time).toBe(0);
    const restarted = controller.acceptedView;
    admitted(restarted.document, carrier);
    const rest = await observe(session, restarted.commit!, amplitude, [points[0]]);
    expect(rest.samples[0].components).toEqual([0, 0]);
    // The scene fills the window and cannot move aside: an open drawer would cover the next ring's right exit.
    await page.getByRole('button', { name: 'Hide panel', exact: true }).click();
  } catch (error) {
    console.info(
      'OPTICAL_RING_DESKTOP_PROGRESS',
      JSON.stringify({
        id,
        elapsedMs: performance.now() - openedAt,
        acceptedZero: zero ?? null,
        lastSubmitted: submitted.at(-1) ?? null,
        acceptedTime: controller.committed.value?.time,
        acceptedGeneration: controller.committed.value?.generation,
        lastPane: lastPane && {
          time: lastPane.commit.time,
          generation: lastPane.commit.generation,
          stamp: lastPane.submitted.generation,
          output: lastPane.submitted.output,
          provenance: lastPane.workspace.viewState.provenance,
        },
        renderedSamples: submitted.length,
        reachedSpeed: controller.reachedSpeed.value,
        fps: controller.fps.value,
        status: controller.status.value,
        error: controller.error.value,
        halted: controller.startedAgain.value?.id,
      }),
    );
    await page
      .screenshot({ path: browserScreenshotPath(`optical-ring-${name.toLowerCase()}-progress.png`) })
      .catch(() => undefined);
    throw error;
  } finally {
    stopCommit();
    stopPresented();
  }
}

test(
  'desktop Browse compares the two independently launched optical ring carriers',
  { timeout: 210_000 },
  async () => {
    await page.viewport(1440, 900);
    const baselines = await references();
    const host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    const mounted = mountMainExplorer(host, initialMainRecipe());
    try {
      await mounted.controller.ready;
      await expect.poll(() => mounted.controller.available.value).toBe(true);
      for (const ring of cases) {
        await mountedRing(host, mounted.controller, ring, baselines.get(ring.id)!);
      }
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
);
