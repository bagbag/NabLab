import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { drivingEmitters, sceneGrids, type FieldDocument } from '../../model/field-document';
import type { FieldObjectDefinition } from '../../model/field-document';
import { gridEmitterWavelength } from '../../model/grid-field';
import { FieldSession } from '../../runtime/field-session';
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

function freezeBinary(document: FieldDocument): FieldDocument {
  const freeze = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind !== 'group') {
      return node.id === 'primary' || node.id === 'companion'
        ? { ...node, initialVelocity: { x: 0, y: 0 }, motion: { mode: 'still' } }
        : node;
    }
    return {
      ...node,
      children: node.children.map(freeze),
      ...(node.id === 'lens-binary-index' && { memberMotion: { mode: 'still' as const } }),
    };
  };
  return { ...document, root: freeze(document.root) as FieldDocument['root'] };
}

function downstreamPoints() {
  return Array.from({ length: 15 }, (_, row) =>
    Array.from(
      { length: 18 },
      (_, column) => [0.66 + (column / 17) * 0.28, 0.32 + (row / 14) * 0.36] as const,
    ),
  ).flat();
}

async function observeDownstream(
  session: FieldSession,
  commit: Awaited<ReturnType<FieldSession['replace']>>,
) {
  const descriptor = commit.outputs.find(
    ({ descriptor }) =>
      descriptor.ref.object === 'grid-lensing-binary-grid' && descriptor.ref.output === 'density',
  )?.descriptor;
  if (!descriptor) {
    throw Error('Missing native Wave mean-square output');
  }
  const reading = await session.observe(
    {
      kind: 'samples',
      view: 0,
      output: descriptor.ref,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points: downstreamPoints(),
    },
    commit.generation.document,
  );
  if (
    reading.kind !== 'samples' ||
    reading.generation.document !== commit.generation.document ||
    reading.time !== commit.time ||
    reading.samples.length !== downstreamPoints().length ||
    reading.samples.some((sample) => !sample.nativeValid || !sample.components.every(Number.isFinite))
  ) {
    throw Error('The downstream reading was not from the accepted native Wave frame');
  }
  return reading.samples.map(({ components }) => components[0]!);
}

test('Lensing binary opens from Browse and its orbit changes downstream mean-square intensity', async () => {
  await page.viewport(1280, 900);
  const sceneHost = document.createElement('div');
  host = sceneHost;
  sceneHost.style.width = '100%';
  document.body.append(sceneHost);
  mounted = mountMainExplorer(sceneHost, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;

  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Lensing binary optical analogy');
  const card = () => sceneHost.querySelector<HTMLButtonElement>('[data-scene-card="grid-lensing-binary"]');
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await page.elementLocator(card()!).click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ kind: 'preset', id: 'grid-lensing-binary' });
  await expect
    .poll(() => sceneHost.querySelector('.explorer-morph')?.hasAttribute('data-morph') ?? false)
    .toBe(false);
  await expect.poll(() => controller.error.value).toBe('');

  const accepted = controller.acceptedView,
    sceneDocument = accepted.document,
    workspace = accepted.workspace,
    [{ node: grid, running }] = sceneGrids(sceneDocument),
    index = nodes(sceneDocument.root).find((node) => node.id === 'lens-binary-index'),
    emitterGroup = nodes(sceneDocument.root).find((node) => node.id === 'grid-lensing-binary-emitters'),
    emitters = drivingEmitters(
      sceneDocument.root,
      grid.kind === 'grid' ? grid.grid.inputs.emitters!.object : '',
    );
  expect(running).toBe(true);
  expect(grid.kind).toBe('grid');
  if (grid.kind !== 'grid' || index?.kind !== 'group') {
    throw Error('Lensing binary did not open a native Wave grid and scalar index');
  }
  expect(grid.grid.solver).toBe('wave');
  expect(grid.grid.size).toBe(320);
  expect(grid.grid.extent).toEqual({ width: 1, height: 1 });
  expect(grid.grid.inputs.index?.object).toBe(index.id);
  if (index.aggregate?.kind !== 'scalar') {
    throw Error('The binary Index group must have scalar aggregation');
  }
  expect(index.aggregate).toMatchObject({ kind: 'scalar', method: 'sum', offset: 0 });
  expect(index.aggregate?.gain).toBeCloseTo(-0.4, 3);
  expect(index.memberMotion.mode).toBe('gravity');
  expect(
    index.children.map((child) => [
      child.id,
      child.kind,
      child.kind === 'field' ? child.gain : undefined,
      child.frame.size,
    ]),
  ).toEqual([
    ['primary', 'field', 1, 0.03],
    ['companion', 'field', 0.6, 0.025],
  ]);
  expect(emitters).toHaveLength(18);
  expect(
    emitters.every(({ producer }) => producer.frequency === 5 && producer.waveform.kind === 'steady'),
  ).toBe(true);
  expect(gridEmitterWavelength(emitters.map(({ producer }) => producer))).toBeCloseTo(0.05, 12);
  expect(grid.grid.size * gridEmitterWavelength(emitters.map(({ producer }) => producer))).toBe(16);
  expect(emitterGroup?.kind === 'group' ? emitterGroup.appearance : undefined).toBe('emitter-bar');
  expect(workspace.playback).toMatchObject({ playing: true, speed: 1 });
  expect(sceneHost.querySelector('.explorer-title-scene')?.textContent).toContain('optical analogy');

  const browserName = navigator.userAgent.includes('Firefox') ? 'firefox' : 'chromium',
    start = controller.committed.value!,
    orbitFrames = new Map<number, Readonly<{ time: number; x: number; y: number }>>();
  let lastOrbitUpdate = -1;
  const recordOrbitFrame = () => {
    const frame = controller.committed.value;
    if (frame && frame.generation.update !== lastOrbitUpdate) {
      lastOrbitUpdate = frame.generation.update;
      orbitFrames.set(lastOrbitUpdate, {
        time: frame.time,
        x: frame.poses.primary.frame.x,
        y: frame.poses.primary.frame.y,
      });
    }
    return frame?.time ?? 0;
  };
  recordOrbitFrame();
  await page.screenshot({ path: browserScreenshotPath(`lensing-binary-${browserName}-start.png`) });
  const initialPose = start.poses.primary.frame;
  await expect.poll(recordOrbitFrame, { interval: 8, timeout: 40_000 }).toBeGreaterThan(start.time + 6.2);
  const later = controller.committed.value!;
  expect(controller.acceptedView.workspace.viewState.provenance).toMatchObject({
    kind: 'preset',
    id: 'grid-lensing-binary',
  });
  await page.screenshot({ path: browserScreenshotPath(`lensing-binary-${browserName}-later.png`) });
  const orbitDistance = Math.hypot(
    later.poses.primary.frame.x - initialPose.x,
    later.poses.primary.frame.y - initialPose.y,
  );
  expect(orbitDistance).toBeGreaterThan(0.04);
  const track = [...orbitFrames.entries()],
    maxObservedFrameStep = Math.max(
      ...track.slice(1).map(([update, frame], offset) => {
        const [previousUpdate, previousFrame] = track[offset]!;
        return (
          Math.hypot(frame.x - previousFrame.x, frame.y - previousFrame.y) /
          Math.max(1, update - previousUpdate)
        );
      }),
    );
  expect(track.length).toBeGreaterThan(20);
  expect(
    maxObservedFrameStep,
    'Gravity must move the optical material by less than a quarter core per accepted frame',
  ).toBeLessThan(0.006);

  controller.handle({ kind: 'playing', value: false });
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  const acceptedTime = controller.committed.value!.time,
    comparisonWorkspace = { ...workspace, playback: { ...workspace.playback, playing: false } },
    movingSession = new FieldSession(globalThis.document.createElement('canvas')),
    frozenSession = new FieldSession(globalThis.document.createElement('canvas'));
  try {
    await Promise.all([movingSession.ready, frozenSession.ready]);
    let [moving, frozen] = await Promise.all([
      movingSession.replace(sceneDocument, comparisonWorkspace),
      frozenSession.replace(freezeBinary(sceneDocument), comparisonWorkspace),
    ]);
    while (moving.time < acceptedTime) {
      const seconds = Math.min(1 / 60, acceptedTime - moving.time),
        next = await Promise.all([movingSession.advance(seconds), frozenSession.advance(seconds)]);
      [moving, frozen] = next;
    }
    expect(frozen.time).toBeCloseTo(moving.time, 10);
    expect(moving.time).toBeCloseTo(acceptedTime, 6);
    const movingValues = await observeDownstream(movingSession, moving),
      frozenValues = await observeDownstream(frozenSession, frozen),
      indexView = {
        ...comparisonWorkspace,
        viewState: {
          ...comparisonWorkspace.viewState,
          views: comparisonWorkspace.viewState.views.map((view) =>
            view.id === comparisonWorkspace.viewState.views[0]!.id
              ? { ...view, subject: { object: index.id, output: 'value' as const } }
              : view,
          ),
        },
      },
      indexWorkspace = await movingSession.setWorkspace(indexView),
      indexOutput = indexWorkspace.outputs.find(
        ({ descriptor }) => descriptor.ref.object === index.id && descriptor.ref.output === 'value',
      )?.descriptor;
    if (!indexOutput) {
      throw Error('The authored Index group was not available as a native scalar output');
    }
    const indexReading = await movingSession.observe(
      {
        kind: 'samples',
        view: 0,
        output: indexOutput.ref,
        latticeId: indexOutput.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [
          [moving.poses.primary.frame.x, moving.poses.primary.frame.y],
          [0.05, 0.05],
        ],
      },
      indexWorkspace.generation.document,
    );
    if (
      indexReading.kind !== 'samples' ||
      indexReading.time !== moving.time ||
      indexReading.samples.some((sample) => !sample.nativeValid)
    ) {
      throw Error('The native Index samples were unavailable');
    }
    const [nearIndexExcess, farIndexExcess] = indexReading.samples.map(({ components }) => components[0]!);
    expect(nearIndexExcess).toBeGreaterThan(0);
    expect(nearIndexExcess).toBeGreaterThan(farIndexExcess + 0.1);
    const localNodesPerWavelength = (grid.grid.size * 0.05) / (1 + nearIndexExcess);
    expect(localNodesPerWavelength).toBeGreaterThanOrEqual(8);

    const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length,
      movingMean = mean(movingValues),
      frozenMean = mean(frozenValues),
      meanDifference = Math.abs(movingMean - frozenMean),
      pointDifference = mean(movingValues.map((value, index) => Math.abs(value - frozenValues[index]!)));
    expect(movingMean).toBeGreaterThan(0);
    expect(movingMean, 'The downstream region must contain arrived Wave intensity').toBeGreaterThan(1e-3);
    expect(frozenMean).toBeGreaterThan(0);
    expect(
      meanDifference,
      'Downstream mean-square average must differ from frozen-well control',
    ).toBeGreaterThan(0.05 * frozenMean);
    expect(
      pointDifference / frozenMean,
      'Downstream density distribution must move beyond launch interference',
    ).toBeGreaterThan(0.1);
    console.info(
      'LENSING_BINARY',
      JSON.stringify({
        time: moving.time,
        orbitDistance,
        maxObservedFrameStep,
        wavelength: 0.05,
        frequency: 5,
        nodesPerWavelength: 16,
        localNodesPerWavelength,
        resolution: '320 nodes/unit; 320×320 extent 1×1',
        downstream: 'x=0.66…0.94, y=0.32…0.68, 270 native samples',
        sampledIndexExcessAtPrimary: nearIndexExcess,
        sampledIndexExcessFar: farIndexExcess,
        movingMeanSquare: movingMean,
        frozenMeanSquare: frozenMean,
        meanDifference,
        meanAbsolutePointDifference: pointDifference,
      }),
    );
    expect(controller.error.value).toBe('');
  } finally {
    movingSession.dispose();
    frozenSession.dispose();
  }
}, 90_000);
