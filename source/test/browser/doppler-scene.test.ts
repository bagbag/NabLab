import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { openSpaceSpeed } from '../../model/emitter';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { FieldSession } from '../../runtime/field-session';
import { browserScreenshotPath } from './browser-artifact-path';

const sceneId = 'wave-doppler';
let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function freezeEmitter(
  node: FieldObjectDefinition,
  position: Readonly<{ x: number; y: number }>,
): FieldObjectDefinition {
  if (node.kind === 'complex-field' && node.id === 'moving-emitter') {
    return { ...node, frame: { ...node.frame, ...position }, motion: { mode: 'still' as const } };
  }
  if (node.kind === 'group') {
    return { ...node, children: node.children.map((child) => freezeEmitter(child, position)) };
  }
  return node;
}

function crestSpacing(values: readonly number[], distances: readonly number[]): number {
  const maximum = Math.max(...values),
    peaks: number[] = [];
  for (let i = 1; i < values.length - 1; i++) {
    if (values[i]! > maximum * 0.15 && values[i]! > values[i - 1]! && values[i]! >= values[i + 1]!) {
      peaks.push(distances[i]!);
    }
  }
  const gaps = peaks.slice(1).map((peak, i) => peak - peaks[i]!);
  if (gaps.length < 1) {
    throw Error(`Too few positive native crests to measure: ${peaks.length}`);
  }
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)]!;
}

test('ordinary Browse shows subsonic Doppler compression and stretching in the native signed field', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Doppler effect');
  const card = () => host!.querySelector<HTMLButtonElement>(`[data-scene-card="${sceneId}"]`);
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({
      id: sceneId,
    });
  await expect.poll(() => host!.querySelector('[data-morph]')).toBeNull();
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 20_000 }).toBeGreaterThan(2.2);
  expect(controller.acceptedView.workspace.playback).toMatchObject({ playing: true, speed: 1 });

  const playback = page.getByRole('region', { name: 'Playback' });
  // The source slows down where it turns round, so pause while it passes at speed.
  await expect
    .poll(
      () => {
        const { velocity } = controller.committed.value!.poses['moving-emitter']!;
        return Math.hypot(velocity.x, velocity.y);
      },
      { timeout: 20_000, interval: 16 },
    )
    .toBeGreaterThan(0.1);
  await playback.getByRole('button', { name: 'Pause', exact: true }).click();
  const targetTime = controller.committed.value!.time,
    stage = host!.querySelector<HTMLElement>('[aria-label="Field canvas"]');
  expect(targetTime).toBeGreaterThan(2.2);
  expect(controller.error.value).toBe('');
  if (!stage) {
    throw Error('Expected the mounted Doppler field canvas');
  }
  await page.screenshot({ path: browserScreenshotPath('doppler-scene-settled.png'), element: stage });

  const accepted = controller.acceptedView,
    movingCanvas = document.createElement('canvas'),
    frozenCanvas = document.createElement('canvas');
  movingCanvas.width = movingCanvas.height = frozenCanvas.width = frozenCanvas.height = 32;
  const movingSession = new FieldSession(movingCanvas, {}),
    frozenSession = new FieldSession(frozenCanvas, {});
  try {
    await Promise.all([movingSession.ready, frozenSession.ready]);
    let moving = await movingSession.replace(accepted.document, accepted.workspace),
      currentTime = moving.time,
      maxSpeed = 0;
    while (currentTime < targetTime - 1e-8) {
      moving = await movingSession.advance(Math.min(1 / 60, targetTime - currentTime));
      currentTime = moving.time;
      const { velocity } = moving.poses['moving-emitter']!;
      maxSpeed = Math.max(maxSpeed, Math.hypot(velocity.x, velocity.y));
    }
    const pose = moving.poses['moving-emitter']!;
    expect(maxSpeed).toBeLessThan(0.125);
    expect(Math.hypot(pose.velocity.x, pose.velocity.y)).toBeGreaterThan(0.06);
    expect(currentTime).toBeCloseTo(targetTime, 2);

    const frozenDocument: FieldDocument = {
      ...accepted.document,
      root: freezeEmitter(accepted.document.root, pose.frame) as FieldDocument['root'],
    };
    let frozen = await frozenSession.replace(frozenDocument, accepted.workspace);
    let frozenTime = frozen.time;
    while (frozenTime < targetTime - 1e-8) {
      frozen = await frozenSession.advance(Math.min(1 / 60, targetTime - frozenTime));
      frozenTime = frozen.time;
    }

    const subject = accepted.workspace.viewState.views[0]!.subject,
      output = moving.outputs.find(
        ({ descriptor }) =>
          descriptor.ref.object === subject.object && descriptor.ref.output === subject.output,
      )?.descriptor;
    if (!output) {
      throw Error('Missing native signed emitter output');
    }
    const speed = Math.hypot(pose.velocity.x, pose.velocity.y),
      forward = { x: pose.velocity.x / speed, y: pose.velocity.y / speed },
      distances = Array.from({ length: 340 }, (_, i) => 0.035 + i * 0.001),
      points = [1, -1].flatMap((direction) =>
        distances.map(
          (distance) =>
            [
              pose.frame.x + direction * forward.x * distance,
              pose.frame.y + direction * forward.y * distance,
            ] as const,
        ),
      );
    const observe = async (
      session: FieldSession,
      commit: typeof moving,
      doc: FieldDocument,
    ): Promise<number[]> => {
      const sessionOutput = commit.outputs.find(
        ({ descriptor }) =>
          descriptor.ref.object === subject.object && descriptor.ref.output === subject.output,
      )?.descriptor;
      if (!sessionOutput) {
        throw Error(`Missing native signed emitter output in ${doc.root.id}`);
      }
      const reading = await session.observe(
        {
          kind: 'samples',
          view: 0,
          output: sessionOutput.ref,
          latticeId: sessionOutput.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
      if (
        reading.kind !== 'samples' ||
        reading.time !== targetTime ||
        reading.samples.some((sample) => !sample.nativeValid)
      ) {
        throw Error(`Native signed-field samples were unavailable in ${doc.root.id}`);
      }
      return reading.samples.map(({ components }) => components[0]!);
    };
    const [movingValues, frozenValues] = await Promise.all([
      observe(movingSession, moving, accepted.document),
      observe(frozenSession, frozen, frozenDocument),
    ]);
    const count = distances.length,
      movingAhead = crestSpacing(movingValues.slice(0, count), distances),
      movingBehind = crestSpacing(movingValues.slice(count), distances),
      frozenAhead = crestSpacing(frozenValues.slice(0, count), distances),
      frozenBehind = crestSpacing(frozenValues.slice(count), distances),
      expectedOpenWavelength = 0.06;
    console.info(
      'DOPPLER_SCENE',
      JSON.stringify({
        time: targetTime,
        maxSpeed,
        waveSpeed: openSpaceSpeed,
        wavelength: expectedOpenWavelength,
        movingAheadSpacing: movingAhead,
        movingBehindSpacing: movingBehind,
        frozenAheadSpacing: frozenAhead,
        frozenBehindSpacing: frozenBehind,
      }),
    );
    expect(frozenAhead).toBeCloseTo(expectedOpenWavelength, 2);
    expect(frozenBehind).toBeCloseTo(expectedOpenWavelength, 2);
    expect(movingAhead).toBeLessThan(frozenAhead * 0.85);
    expect(movingBehind).toBeGreaterThan(frozenBehind * 1.15);
    expect(movingBehind).toBeGreaterThan(movingAhead * 1.5);
  } finally {
    movingSession.dispose();
    frozenSession.dispose();
  }
});
