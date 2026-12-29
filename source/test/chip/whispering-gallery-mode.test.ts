import { expect, test } from 'vite-plus/test';

import { createFieldScene } from '../../model/field-scenes';
import { FieldSession } from '../../runtime/field-session';
import { textureCanvas } from './canvas';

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
  const canvas = textureCanvas(96, 96);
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
  }
}, 60_000);
