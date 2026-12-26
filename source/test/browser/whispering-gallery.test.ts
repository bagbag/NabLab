import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { createFieldScene } from '../../model/field-scenes';
import { FieldSession } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const sceneId = 'grid-whispering-gallery';
const wave = { object: `${sceneId}-grid`, output: 'value' } as const;
const mode = 12;
const angles = Array.from({ length: 96 }, (_, index) => (2 * Math.PI * index) / 96);
const ring = (radius: number) =>
  angles.map((angle) => [0.5 + radius * Math.cos(angle), 0.5 + radius * Math.sin(angle)] as const);
const meanSquare = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value * value, 0) / values.length;

test('the finite rim drive leaves a resolved order-12 cavity mode in the native Wave grid', async () => {
  const scene = createFieldScene(sceneId);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  document.body.append(canvas);
  const session = new FieldSession(canvas);
  const started = performance.now();
  try {
    await session.ready;
    await session.replace(scene.document, scene.workspace);
    let commit = await session.restartTime('start');
    const readAt = async (time: number, points: readonly (readonly [number, number])[]) => {
      while (commit.time < time - 1e-8) {
        commit = await session.advance(Math.min(0.5, time - commit.time));
      }
      const descriptor = commit.outputs.find(
        ({ descriptor }) => descriptor.ref.object === wave.object,
      )!.descriptor;
      const reading = await session.observe(
        {
          view: 0,
          kind: 'samples',
          output: wave,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
      if (reading.kind !== 'samples') {
        throw Error('Gallery did not publish native wave samples');
      }
      return reading.samples.map(({ components, nativeValid }) => {
        expect(nativeValid).toBe(true);
        return components[0];
      });
    };
    const launch = [];
    for (const time of [2, 2.5, 3]) {
      const rim = await readAt(time, ring(0.29));
      launch.push({ time, min: Math.min(...rim), max: Math.max(...rim) });
    }
    console.info('GALLERY_SPEED_ONE', JSON.stringify(launch));
    // At Speed 1, three simulation seconds take about three wall seconds. A 0.08 signed excursion
    // covers 5% of Berlin's authored [-0.8, 0.8] range.
    expect(Math.min(...launch.map(({ min }) => min))).toBeLessThan(-0.08);
    expect(Math.max(...launch.map(({ max }) => max))).toBeGreaterThan(0.08);

    const diagnostics: { rim: number; inner: number; target: number; exterior: number }[] = [];
    // After the finite Hann drive has stopped, sample one period in quadrature so a standing wave's temporal
    // node cannot stand in for absent modal energy. The inner ring stays well clear of the annular wall.
    for (const time of [19, 19.13, 19.26, 19.39]) {
      const samples = await readAt(time, [...ring(0.29), ...ring(0.16), [0.94, 0.5]]);
      const rim = samples.slice(0, angles.length);
      const quadrature = (f: (angle: number) => number) =>
        rim.reduce((sum, value, index) => sum + value * f(mode * angles[index]), 0) / angles.length;
      diagnostics.push({
        rim: meanSquare(rim),
        inner: meanSquare(samples.slice(angles.length, 2 * angles.length)),
        target: 2 * (quadrature(Math.cos) ** 2 + quadrature(Math.sin) ** 2),
        exterior: samples.at(-1)! ** 2,
      });
    }
    const sum = (key: keyof (typeof diagnostics)[number]) =>
      diagnostics.reduce((total, value) => total + value[key], 0);
    const physical = {
      rimEnergy: sum('rim') / diagnostics.length,
      rimVsInner: sum('rim') / sum('inner'),
      shareOrder12: sum('target') / sum('rim'),
      exteriorShare: sum('exterior') / sum('rim'),
      elapsedMs: Math.round(performance.now() - started),
    };
    console.info('GALLERY_NATIVE', physical, JSON.stringify(diagnostics));
    expect(physical.rimEnergy).toBeGreaterThan(1e-4);
    expect(physical.rimVsInner).toBeGreaterThan(8);
    expect(physical.shareOrder12).toBeGreaterThan(0.8);
    expect(physical.exteriorShare).toBeLessThan(1e-3);
  } finally {
    await session.dispose();
    canvas.remove();
  }
}, 60_000);

test('the desktop gallery waits for its pulse, sends it again after a setting that restarts it, and waits after Replay', async () => {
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
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Whispering gallery');
    const start = performance.now();
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.provenance)
      .toMatchObject({ id: sceneId });
    expect(controller.acceptedView.workspace.viewState.views[0]?.subject).toEqual(wave);
    expect(controller.acceptedView.workspace.playback.playing).toBe(true);
    expect(controller.outputAvailable({ object: wave.object, output: 'density' })).toBe(true);
    const time = () => controller.committed.value?.time ?? 0,
      highest = () => controller.getQuantityControls(0, wave)?.statistics.max ?? 0;
    await expect.poll(time).toBeGreaterThan(3);
    expect(highest()).toBe(0);
    await page.getByRole('button', { name: 'Send a pulse', exact: true }).click();
    await expect.poll(highest, { timeout: 5_000 }).toBeGreaterThan(0.08);
    controller.handle({ kind: 'restart-time', mode: 'keep' });
    await expect.poll(time, { interval: 20 }).toBeLessThan(1.5);
    await expect.poll(highest, { timeout: 5_000 }).toBeGreaterThan(0.08);
    const launch = controller.committed.value!.time;
    const launchMs = Math.round(performance.now() - start);
    expect(launch).toBeGreaterThan(0);
    expect(launch).toBeLessThan(10);
    await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(19);
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await applied(controller);
    expect(controller.acceptedView.workspace.playback.playing).toBe(false);
    await expect
      .poll(() => controller.getQuantityControls(0, wave)?.statistics.max ?? 0)
      .toBeGreaterThan(0.1);
    const played = controller.committed.value!.time;
    console.info('GALLERY_MOUNTED', {
      launch,
      launchMs,
      played,
      elapsedMs: Math.round(performance.now() - start),
    });
    await page.screenshot({ path: browserScreenshotPath('whispering-gallery.png'), element: host });

    await playback.getByRole('button', { name: 'Replay', exact: true }).click();
    await expect.poll(() => controller.committed.value?.time).toBe(0);
    await applied(controller);
    expect(await controller.readValueAt(0, [0.79, 0.5])).toBe(0);
    await playback.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(time).toBeGreaterThan(3);
    expect(highest()).toBe(0);
    expect(controller.error.value).toBe('');
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 45_000);
