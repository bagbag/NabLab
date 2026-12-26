import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldDocument } from '../../model/field-document';
import type { MainWorkspace } from '../../model/field-workspace';
import { FieldSession } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

async function matchedSignals(sceneDocument: FieldDocument, workspace: MainWorkspace) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    const { subject, id: view } = workspace.viewState.views[0];
    await session.replace(sceneDocument, workspace);
    let commit = await session.restartTime('start');
    async function meanAt(time: number, points: readonly (readonly [number, number])[]) {
      while (commit.time < time) {
        commit = await session.advance(0.25);
      }
      expect(commit.time).toBe(time);
      const descriptor = commit.outputs.find(
        ({ descriptor: candidate }) =>
          candidate.ref.object === subject.object && candidate.ref.output === 'density',
      )?.descriptor;
      if (!descriptor) {
        throw Error('Missing Wave mean-square output');
      }
      const reading = await session.observe(
        {
          kind: 'samples',
          view,
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
      if (reading.kind !== 'samples' || reading.samples.length !== points.length) {
        throw Error('Missing Wave mean-square samples');
      }
      return (
        reading.samples.reduce((sum, sample) => {
          if (!sample.nativeValid || !Number.isFinite(sample.components[0])) {
            throw Error('Invalid Wave mean-square sample');
          }
          return sum + sample.components[0];
        }, 0) / points.length
      );
    }
    // The beam center just ahead of the launch aperture, before the reflected pulse returns.
    const incident = await meanAt(1.25, [[0.3574, 0.3663]]);
    const receiver = await meanAt(
      5.75,
      Array.from({ length: 113 }, (_, index) => [0.74, 0.48 + index * 0.005] as const),
    );
    expect(incident).toBeGreaterThan(0);
    return { incident, receiver };
  } finally {
    session.dispose();
    canvas.remove();
  }
}

test('the prism gap presets replay the pulse and the narrower gap passes more signal', async () => {
  await page.viewport(1280, 900);
  const host = document.createElement('div');
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  try {
    await controller.ready;
    await applied(controller);
    const readings = [];
    for (const gap of ['narrow', 'wide']) {
      const id = `grid-prism-gap-${gap}`;
      await page.getByRole('button', { name: 'All scenes', exact: true }).click();
      const browser = page.getByRole('dialog', { name: 'Scene browser' });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill(`Prism tunneling ${gap}`);
      const cards = () => browser.element().querySelectorAll<HTMLButtonElement>(`[data-scene-card="${id}"]`);
      await expect.poll(() => cards().length).toBe(1);
      await page.elementLocator(cards()[0]).click();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });

      const started = performance.now();
      const startTime = controller.committed.value?.time ?? 0;
      await expect
        .poll(() => controller.committed.value?.time ?? 0, { interval: 20, timeout: 45_000 })
        .toBeGreaterThanOrEqual(5.5);
      const playback = {
        startTime,
        playbackMs: performance.now() - started,
        fps: controller.fps.value,
        reachedSpeed: controller.reachedSpeed.value,
        updateMs: controller.updateMs.value,
        renderMs: controller.drawMs.value,
        stages: controller.stageMs.value,
        readback: controller.lastReadback.value,
      };
      controller.handle({ kind: 'playing', value: false });
      await applied(controller);

      const accepted = controller.acceptedView;
      expect(accepted.workspace.viewState.views[0].subject).toEqual({
        object: `${id}-grid`,
        output: 'density',
      });
      const stage = host.querySelector<HTMLElement>('.explorer-stage')!;
      await page.screenshot({ path: browserScreenshotPath(`prism-gap-${gap}.png`), element: stage });
      const frameTime = controller.committed.value!.time;
      await page.getByRole('button', { name: 'Replay', exact: true }).click();
      await expect.poll(() => controller.committed.value?.time).toBe(0);
      const signals = await matchedSignals(accepted.document, accepted.workspace);
      readings.push({ gap, frameTime, ...playback, ...signals });
    }
    const [narrow, wide] = readings;
    console.info('PRISM_GAP_SCENES', JSON.stringify(readings));
    const incidentRatio = narrow.incident / wide.incident;
    expect(incidentRatio).toBeGreaterThan(2 / 3);
    expect(incidentRatio).toBeLessThan(1.5);
    expect(narrow.receiver / narrow.incident).toBeGreaterThan(10 * (wide.receiver / wide.incident));
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 120_000);
