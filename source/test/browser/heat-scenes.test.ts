import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { layerOf, ribbonSettings } from '../../looks';
import { fieldRefKey } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import type { HeatSceneId } from '../../model/heat-scenes';
import { FieldSession } from '../../runtime/field-session';
import { fixedStepsPerSecond } from '../../runtime/fixed-steps';
import { browserScreenshotPath } from './browser-artifact-path';

type Point = readonly [number, number];

function atCell(x: number, y: number): Point {
  return [x / 128, y / 128];
}

async function inspectHeatScene(
  id: HeatSceneId,
  seconds: number,
  check: (view: {
    temperature(points: readonly Point[]): Promise<number[]>;
    flux(points: readonly Point[]): Promise<Point[]>;
  }) => Promise<Readonly<Record<string, unknown>>>,
) {
  await page.viewport(720, 360);
  const { document: scene, workspace } = createFieldScene(id);
  const panes = document.createElement('div');
  panes.style.cssText = 'display:inline-flex;gap:12px';
  const canvas = document.createElement('canvas');
  const fluxCanvas = document.createElement('canvas');
  canvas.width = fluxCanvas.width = 320;
  canvas.height = fluxCanvas.height = 320;
  panes.append(canvas, fluxCanvas);
  document.body.append(panes);
  const session = new FieldSession(canvas, {});
  const grid = `${id}-grid`;
  const temperature = { object: grid, output: 'value' } as const;
  const flux = { object: grid, kind: 'vector', output: 'named', name: 'flux' } as const;
  try {
    await session.ready;
    await session.replace(scene, workspace);
    await session.attachView(1, fluxCanvas);
    const commit = await session.advance(seconds);
    expect(commit.time).toBeCloseTo(seconds, 6);
    const read = async (output: typeof temperature | typeof flux, points: readonly Point[], view: number) => {
      const published = commit.outputs.find(
        ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(output),
      );
      if (!published) {
        throw Error('Missing native Heat scene output');
      }
      const result = await session.observe(
        {
          view,
          kind: 'samples',
          output,
          latticeId: published.descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
      if (result.kind !== 'samples') {
        throw Error('Missing native Heat scene samples');
      }
      expect(result.samples.every((sample) => sample.nativeValid)).toBe(true);
      return result.samples.map((sample) => sample.components);
    };

    const evidence = await check({
      temperature: async (points) => (await read(temperature, points, 0)).map(([value]) => value),
      flux: (points) => read(flux, points, 1),
    });
    // The first draw seeds the trails. Fill one tail after taking the native observations.
    expect((await session.draw())?.drawErrors).toEqual([]);
    const tail = layerOf(workspace.viewState.views[1].look, 'ribbons')?.tail ?? ribbonSettings.tail.value;
    const warmup = tail / fixedStepsPerSecond;
    const presentation = await session.advance(warmup);
    expect(presentation.time).toBeCloseTo(seconds + warmup, 6);
    const frame = await session.draw();
    expect(frame?.drawErrors).toEqual([]);
    expect(frame?.views.map(({ surface }) => surface).toSorted((a, b) => a - b)).toEqual([0, 1]);
    const bounds = panes.getBoundingClientRect();
    expect(bounds.width).toBe(652);
    expect(bounds.right).toBeLessThanOrEqual(window.innerWidth);
    await page.screenshot({ element: panes, path: browserScreenshotPath(`${id}.png`) });
    console.log('HEAT_GALLERY', JSON.stringify({ id, clock: commit.time, ...evidence }));
    console.log('HEAT_PRESENTATION', JSON.stringify({ id, clock: presentation.time, warmup, tail }));
  } finally {
    session.dispose();
    panes.remove();
  }
}

test('authored Heat-sink fins follow the insulated-tip profile and carry heat away from the base', async () => {
  // Above the slowest fin's transient, while keeping the authored solver and lattice.
  await inspectHeatScene('grid-heat-sink-fins', 23, async ({ temperature, flux }) => {
    const longest = [19, 32, 48, 63, 78, 93];
    const points = longest.map((row) => atCell(64, row));
    const samples = await temperature(points);
    const tipFace = 18.5;
    const m = Math.sqrt(0.25 / 0.012);
    const base = Math.cosh((m * (94 - tipFace)) / 128);
    const errors = samples.map((value, index) => {
      const expected = Math.cosh((m * (longest[index] - tipFace)) / 128) / base;
      return Math.abs(value / expected - 1);
    });
    const maxRelativeError = Math.max(...errors);
    expect(maxRelativeError).toBeLessThan(0.02);

    const [shortTip, longTip, gap] = await temperature([atCell(32, 31), points[0], atCell(40, 64)]);
    expect(shortTip).toBeGreaterThan(longTip);
    expect(gap).toBe(0);
    const [insideFin, outsideFin] = await flux([atCell(64, 80), atCell(40, 80)]);
    expect(Math.abs(insideFin[0])).toBeLessThan(1e-6);
    expect(insideFin[1]).toBeLessThan(-0.02);
    expect(outsideFin).toEqual([0, 0]);
    return { maxRelativeError, shortTip, longTip, insideFin };
  });
}, 45_000);

test('fresh food starts raw in a pan that stays hot', async () => {
  const { document: scene, workspace } = createFieldScene('grid-heat-copper-pan');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    // A paused draw waits for its readings.
    await session.replace(scene, { ...workspace, playback: { ...workspace.playback, playing: false } });
    /** The copper pan's middle and the coldest of its butter after some more seconds. */
    const copper = async (seconds: number) => {
      await session.advance(seconds);
      const pan = (await session.draw())!.views[0].pans![1];
      return { metal: pan.middle, butter: Math.min(...pan.butter) };
    };
    await copper(0.1);
    const cooked = await copper(10);
    expect(cooked.metal).toBeGreaterThan(170);
    expect(cooked.butter).toBeGreaterThan(100);
    session.freshFood();
    const fresh = await copper(0.1);
    expect(fresh.metal).toBeGreaterThan(170);
    expect(fresh.butter).toBeLessThan(32);
    expect((await copper(3)).butter).toBeGreaterThan(70);
  } finally {
    session.dispose();
    canvas.remove();
  }
});

test('the copper pan heats evenly to the known profile while the steel one stays cold at its edge', async () => {
  await page.viewport(720, 360);
  const { document: scene, workspace } = createFieldScene('grid-heat-copper-pan');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    await session.replace(scene, workspace);
    const commit = await session.advance(20);
    const { descriptor } = commit.outputs.find(({ descriptor: { ref } }) => ref.output === 'value')!;
    const [middle, ring, between, edge, steelMiddle, steelRing, steelEdge] = await session
      .observe(
        {
          view: 0,
          kind: 'samples',
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points: [0.84, 0.945, 1.04, 1.13, 0.16, 0.265, 0.45].map((x) => [x, 0.5] as const),
        },
        commit.generation.document,
      )
      .then((result) =>
        result.kind === 'samples' ? result.samples.map(({ components }) => components[0]) : [],
      );
    // Steady heat in a disc that loses it to air at 20: modified Bessel functions from the burner's edge to the rim.
    const share = (temperature: number) => (temperature - 20) / 160;
    expect(ring).toBe(180);
    expect(share(middle)).toBeCloseTo(0.992, 2);
    expect(share(between)).toBeCloseTo(0.938, 2);
    expect(share(edge)).toBeCloseTo(0.915, 2);
    expect(steelRing).toBe(180);
    expect(steelMiddle).toBeLessThan(150);
    expect(steelEdge).toBeLessThan(40);
  } finally {
    session.dispose();
    canvas.remove();
  }
}, 10_000);

test('authored Double glazing carries less than half the single pane flux', async () => {
  await inspectHeatScene('grid-heat-double-glazing', 10, async ({ flux }) => {
    // Compare equal cross-sections along both panes, away from trim and bath faces.
    const xs = [51, 64, 77];
    const single = (await flux(xs.map((x) => atCell(x, 44)))).map(([value]) => value);
    const double = (await flux(xs.map((x) => atCell(x, 88)))).map(([value]) => value);
    expect(Math.min(...single, ...double)).toBeGreaterThan(0);
    expect(Math.max(...single) / Math.min(...single)).toBeLessThan(1.05);
    expect(Math.max(...double) / Math.min(...double)).toBeLessThan(1.05);
    const doubleToSingle = Math.max(...double) / Math.min(...single);
    expect(doubleToSingle).toBeLessThan(0.5);
    return { single, double, doubleToSingle };
  });
}, 40_000);

test('authored Thermal cloak preserves its exterior isotherms and protected core', async () => {
  await inspectHeatScene('grid-heat-thermal-cloak', 5, async ({ temperature }) => {
    const contours = [0.2, 0.4, 0.6, 0.8];
    const exterior = contours.flatMap((level) => {
      const x = 122 - level * (122 - 8);
      // Stay one cell beyond the ring so reconstruction uses exterior values.
      return Array.from({ length: 62 }, (_, index) => index * 2 + 3)
        .filter((y) => Math.hypot(x - 65, y - 65) > 35)
        .map((y) => ({ level, point: atCell(x, y) }));
    });
    const temperatures = await temperature(exterior.map(({ point }) => point));
    // Outside the cloak a uniform gradient turns temperature error directly into displacement in contour spacings.
    const exteriorDeparture = Math.max(
      ...temperatures.map((value, index) => Math.abs(value - exterior[index].level) / 0.2),
    );
    expect(exteriorDeparture).toBeLessThan(0.05);
    const offsets = [-10, -5, 0, 5, 10];
    const points = offsets.flatMap((x) =>
      offsets.filter((y) => Math.hypot(x, y) < 12).map((y) => atCell(65 + x, 65 + y)),
    );
    const core = await temperature(points);
    const coreRange = Math.max(...core) - Math.min(...core);
    const coreDeparture = Math.max(...core.map((value) => Math.abs(value - 0.5)));
    expect(coreRange).toBeLessThan(0.02);
    expect(coreDeparture).toBeLessThan(0.02);
    return { exteriorDeparture, coreRange, coreDeparture };
  });
}, 40_000);
