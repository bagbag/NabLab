import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { viewWorldToCss } from '../../model/view-transform';
import { FieldSession } from '../../runtime/field-session';
import { openPanel } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const sceneId = 'grid-sound-open-air';

test('open-air sound plays, travels at the authored speed, and restarts from silence', async () => {
  await page.viewport(1440, 900);
  const host = document.createElement('div');
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  const playback = page.getByRole('region', { name: 'Playback' });
  try {
    await controller.ready;
    await applied(controller);
    await page.getByRole('button', { name: 'All scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Sound in open air');
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.provenance)
      .toMatchObject({ id: sceneId });
    await expect.poll(() => controller.presentedScene(0)?.view.camera.zoom).toBe(0.4);
    await expect
      .poll(() =>
        Array.from(host.querySelectorAll('.explorer-scene-callouts li'), (item) => item.textContent),
      )
      .toEqual(['Microphone']);
    expect(controller.acceptedView.workspace.playback.playing).toBe(true);
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await playback.getByRole('button', { name: 'Replay', exact: true }).click();
    await expect.poll(() => controller.committed.value?.time).toBe(0);

    await page.getByRole('button', { name: 'Probe', exact: true }).click();
    await applied(controller);
    const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas"]')!;
    const microphone = { x: 0.625, y: 0.5 };
    const css = viewWorldToCss(controller.presentedScene(0)!.view, microphone);
    const bounds = stage.getBoundingClientRect();
    stage.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 91,
        button: 0,
        clientX: bounds.left + css.x,
        clientY: bounds.top + css.y,
      }),
    );
    await applied(controller);
    const point = controller.acceptedView.workspace.probes.point!;
    expect(point.position[0]).toBeCloseTo(microphone.x, 3);
    expect(point.position[1]).toBeCloseTo(microphone.y, 3);

    openPanel('Measure');
    const recorder = page.getByRole('checkbox', { name: 'Record point', exact: true });
    await expect.element(recorder).toBeVisible();
    const setRecording = async (recording: boolean) => {
      const input = recorder.element() as HTMLInputElement;
      const reachable = () => {
        const { x, y, width, height } = input.getBoundingClientRect();
        return (
          !input.matches(':disabled') && document.elementFromPoint(x + width / 2, y + height / 2) === input
        );
      };
      console.info('SOUND_OPEN_AIR_RECORDER', { recording, reachableBeforeScroll: reachable() });
      // The numeric probes sit inside a scrolling drawer below the field analysis.
      input.scrollIntoView({ block: 'center', behavior: 'instant' });
      await expect.poll(reachable).toBe(true);
      await recorder.click();
      expect(input.checked).toBe(recording);
      expect(controller.workspace.value.probes.recording).toBe(recording);
      await expect
        .poll(() => controller.acceptedView.workspace.probes.recording, { timeout: 5_000 })
        .toBe(recording);
    };
    await setRecording(true);
    await playback.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(5);
    await page.screenshot({ path: browserScreenshotPath('sound-open-air-arrival.png'), element: stage });
    await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(6.25);
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await applied(controller);
    await setRecording(false);
    await expect.poll(() => controller.pointHistory.value.length, { timeout: 5_000 }).toBeGreaterThan(0);
    const recorded = controller.pointHistory.value.flatMap(({ value }) => (value === null ? [] : [value]));
    const envelope = { min: Math.min(...recorded), max: Math.max(...recorded), samples: recorded.length };
    console.info('SOUND_OPEN_AIR_MOUNTED', JSON.stringify(envelope));
    expect(envelope.min).toBeLessThan(-0.02);
    expect(envelope.max).toBeGreaterThan(0.02);
    await playback.getByRole('button', { name: 'Replay', exact: true }).click();
    await expect.poll(() => controller.committed.value?.time).toBe(0);
    await applied(controller);
    expect(await controller.readValueAt(0, point.position)).toBe(0);
    expect(controller.error.value).toBe('');

    // Sample two radii 0.5 m apart in one run. The pulse itself takes time to build, so
    // compare the same leading edge at both points to measure just the flight delay.
    const accepted = controller.acceptedView;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    document.body.append(canvas);
    const session = new FieldSession(canvas, {});
    try {
      await session.ready;
      const { subject, id: view } = accepted.workspace.viewState.views[0];
      let commit = await session.replace(accepted.document, accepted.workspace);
      const traces: [number[], number[]] = [[], []];
      const sampleInterval = 1 / 8;
      for (let i = 0; i < 56; i++) {
        commit = await session.advance(sampleInterval);
        const descriptor = commit.outputs.find(
          ({ descriptor: output }) => output.ref.object === subject.object && output.ref.output === 'value',
        )!.descriptor;
        const reading = await session.observe(
          {
            kind: 'samples',
            view,
            output: descriptor.ref,
            latticeId: descriptor.lattice.id,
            policyRevision: 0,
            geometryRevision: 0,
            points: [
              [0.375, 0.5],
              [0.875, 0.5],
            ],
          },
          commit.generation.document,
        );
        if (reading.kind !== 'samples' || reading.samples.length !== 2) {
          throw Error('Missing pressure samples');
        }
        reading.samples.forEach((sample, index) => {
          expect(sample.nativeValid).toBe(true);
          traces[index].push(sample.components[0]);
        });
      }
      const observations = traces.map((trace) => {
        const min = Math.min(...trace);
        const max = Math.max(...trace);
        const edge = trace.findIndex((value) => Math.abs(value) >= 0.1 * Math.max(-min, max));
        return { min, max, arrival: (edge + 1) * sampleInterval };
      });
      const flight = observations[1].arrival - observations[0].arrival;
      console.info(
        'SOUND_OPEN_AIR',
        JSON.stringify({ observations, flight, milliseconds: (flight * 1000) / 1372 }),
      );
      for (const { min, max } of observations) {
        expect(Math.max(-min, max)).toBeGreaterThan(0.015);
        expect(min).toBeLessThan(-0.005);
        expect(max).toBeGreaterThan(0.005);
      }
      // The finite source and temporal sampling each blur the wavefront. The result should
      // still be within two observation intervals of the two-scene-second flight time.
      expect(Math.abs(flight - 2)).toBeLessThanOrEqual(2 * sampleInterval);
    } finally {
      session.dispose();
      canvas.remove();
    }
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 90_000);
