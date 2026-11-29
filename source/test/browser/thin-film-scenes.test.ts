import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { identityCompositionFrame } from '../../composition';
import { colorScaleOf } from '../../looks';
import type { FieldDocument, GridFieldObject } from '../../model/field-document';
import { createFieldScene, type FieldScene } from '../../model/field-scenes';
import { viewQuantities } from '../../model/field-workspace';
import { gridBandCells, gridCellAxes, gridLattice, waveSpeed } from '../../model/grid-field';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const bareId = 'grid-thin-film-bare';
const coatedId = 'grid-thin-film-coated';
const indexId = 'thin-film-index';
const probeColumns = [160, 168, 176, 184];
const probeRows = [159, 175, 191, 207, 223];
const capturePeriods = [11.25, 12.75];
const filmCells = 7;
type Phasor = readonly [number, number];
type Point = readonly [number, number];

function gridOf(scene: FieldScene): GridFieldObject {
  const grid = scene.document.root.children.find((object) => object.kind === 'grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected an authored Wave grid');
  }
  return grid;
}

function withoutIndex(scene: FieldScene): FieldDocument {
  const grid = gridOf(scene);
  const { index, ...inputs } = grid.grid.inputs;
  if (index?.object !== indexId) {
    throw Error('Expected the authored glass index binding');
  }
  return {
    ...scene.document,
    root: {
      ...scene.document.root,
      children: scene.document.root.children.map((object) =>
        object === grid ? { ...grid, grid: { ...grid.grid, inputs } } : object,
      ),
    },
  };
}

async function samples(
  session: FieldSession,
  commit: FieldSessionCommit,
  object: string,
  output: 'amplitude' | 'value',
  points: readonly Point[],
) {
  const descriptor = commit.outputs.find(
    ({ descriptor: candidate }) => candidate.ref.object === object && candidate.ref.output === output,
  )?.descriptor;
  if (!descriptor) {
    throw Error(`Expected ${output} for ${object}`);
  }
  const reading = await session.observe(
    {
      kind: 'samples',
      view: 0,
      ...(output === 'value' && { source: 'drawn' }),
      output: descriptor.ref,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points,
    },
    commit.generation.document,
  );
  if (
    reading.kind !== 'samples' ||
    reading.samples.length !== points.length ||
    reading.samples.some((sample) => !sample.nativeValid || !sample.components.every(Number.isFinite))
  ) {
    throw Error(`Expected ${points.length} native ${output} samples for ${object}`);
  }
  return reading.samples.map(({ components }) => components);
}

async function capture(session: FieldSession, scene: FieldScene, air = false) {
  const grid = gridOf(scene);
  const emitters = scene.document.root.children.find(
    (object) => object.id === grid.grid.inputs.emitters?.object,
  );
  const first = emitters?.kind === 'group' ? emitters.children[0] : undefined;
  if (first?.kind !== 'complex-field' || first.producer.kind !== 'emitter') {
    throw Error('Expected the authored steady aperture');
  }
  const wavelength = waveSpeed / first.producer.frequency;
  expect(grid.grid.size * wavelength).toBeGreaterThanOrEqual(32);
  expect(grid.grid.units).toBe('scaled');
  const point = (column: number, row: number): Point => {
    const { origin, column: horizontal, row: vertical } = axes;
    return [
      origin.x + horizontal.x * column + vertical.x * row,
      origin.y + horizontal.y * column + vertical.y * row,
    ];
  };
  const axes = gridCellAxes(grid, identityCompositionFrame);
  const points = probeRows.flatMap((row) => probeColumns.map((column) => point(column, row)));
  const { nx } = gridLattice(grid.grid, grid.frame);
  const band = gridBandCells(grid.grid, wavelength);
  const authoredIndex = [223, ...Array.from({ length: filmCells + 1 }, (_, k) => 224 + k), nx + band - 1].map(
    (column) => point(column, 191),
  );
  const view = {
    ...scene.workspace.viewState.views[0],
    ...viewQuantities({ object: grid.id, output: 'amplitude' }),
  };
  const workspace = { ...scene.workspace, viewState: { ...scene.workspace.viewState, views: [view] } };
  let commit = await session.replace(air ? withoutIndex(scene) : scene.document, workspace, false);
  let elapsed = 0;
  const frames = [];
  for (const periods of capturePeriods) {
    const target = periods / first.producer.frequency;
    while (target - elapsed > 1e-8) {
      const step = Math.min(target - elapsed, 0.25);
      commit = await session.advance(step);
      elapsed += step;
    }
    expect(commit.time).toBeCloseTo(target, 7);
    const phasors = await samples(session, commit, grid.id, 'amplitude', points);
    const index = air
      ? []
      : (await samples(session, commit, indexId, 'value', authoredIndex)).map(
          (components) => 1 + components[0],
        );
    frames.push({
      time: commit.time,
      phasors: phasors.map(([real, imaginary]): Phasor => [real, imaginary]),
      index,
    });
  }
  return frames;
}

const power = ([real, imaginary]: Phasor) => real * real + imaginary * imaginary;

function incidentSlope(phasors: readonly Phasor[]) {
  let real = 0;
  let imaginary = 0;
  for (let row = 0; row < probeRows.length; row++) {
    for (let column = 0; column + 1 < probeColumns.length; column++) {
      const at = row * probeColumns.length + column;
      const [a, b] = phasors[at];
      const [c, d] = phasors[at + 1];
      real += a * c + b * d;
      imaginary += a * d - b * c;
    }
  }
  return Math.atan2(imaginary, real);
}

function directionalPower(phasors: readonly Phasor[], quarterTurn: number) {
  let total = 0;
  for (let row = 0; row < probeRows.length; row++) {
    let real = 0;
    let imaginary = 0;
    for (let column = 0; column < probeColumns.length; column++) {
      const [a, b] = phasors[row * probeColumns.length + column];
      const angle = column * quarterTurn;
      real += a * Math.cos(angle) + b * Math.sin(angle);
      imaginary += b * Math.cos(angle) - a * Math.sin(angle);
    }
    total += power([real / probeColumns.length, imaginary / probeColumns.length]);
  }
  return total / probeRows.length;
}

function reflectedPower(air: readonly Phasor[], glass: readonly Phasor[], quarterTurn: number) {
  const residual = glass.map(([a, b], k): Phasor => [a - air[k][0], b - air[k][1]]);
  return {
    backward: directionalPower(residual, -quarterTurn),
    forward: directionalPower(residual, quarterTurn),
  };
}

test('thin-film presets sample a physical quarter-wave coating and suppress upstream reflection', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    const bareScene = createFieldScene(bareId);
    const coatedScene = createFieldScene(coatedId);
    const air = await capture(session, bareScene, true);
    const bare = await capture(session, bareScene);
    const coated = await capture(session, coatedScene);
    const rows = capturePeriods.map((periods, k) => {
      const incident = air[k].phasors;
      const slope = incidentSlope(incident);
      // The no-glass run establishes the phasor convention. Four λ/4 samples separate both propagation directions.
      const quarterTurn = (Math.sign(slope) * Math.PI) / 2;
      const uncoated = reflectedPower(incident, bare[k].phasors, quarterTurn);
      const film = reflectedPower(incident, coated[k].phasors, quarterTurn);
      return {
        periods,
        slope,
        uncoated,
        film,
        coatedOfBare: film.backward / uncoated.backward,
        bareOfIncident: uncoated.backward / directionalPower(incident, quarterTurn),
        raw: { air: air[k], bare: bare[k], coated: coated[k] },
      };
    });
    console.log('THIN_FILM_REFLECTION', JSON.stringify(rows));
    for (const row of rows) {
      expect(row.raw.bare.time).toBe(row.raw.air.time);
      expect(row.raw.coated.time).toBe(row.raw.air.time);
      expect(row.raw.bare.index[0]).toBeCloseTo(1, 4);
      for (const index of row.raw.bare.index.slice(1)) {
        expect(index).toBeCloseTo(1.5, 4);
      }
      expect(row.raw.coated.index[0]).toBeCloseTo(1, 4);
      for (const index of row.raw.coated.index.slice(1, filmCells + 1)) {
        expect(index).toBeCloseTo(Math.sqrt(1.5), 4);
      }
      for (const index of row.raw.coated.index.slice(filmCells + 1)) {
        expect(index).toBeCloseTo(1.5, 4);
      }
      expect(Math.abs(Math.abs(row.slope) - Math.PI / 2)).toBeLessThan(Math.PI / 4);
      expect(row.uncoated.backward).toBeGreaterThan(row.uncoated.forward);
      expect(row.coatedOfBare).toBeLessThan(0.25);
    }
  } finally {
    session.dispose();
    canvas.remove();
  }
}, 90_000);

test('the desktop picker opens bare and coated thin film on the same color scale and plays the wave', async () => {
  await page.viewport(1280, 900);
  const host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe());
  const { controller } = mounted;
  try {
    await controller.ready;
    await expect.poll(() => controller.available.value).toBe(true);
    const readings = [];
    for (const [id, name] of [
      [bareId, 'Bare glass'],
      [coatedId, 'Coated glass'],
    ]) {
      await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
      const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill(`Thin film ${name}`);
      const card = () => host.querySelector<HTMLButtonElement>(`[data-scene-card="${id}"]`);
      const preview = () => host.querySelector<HTMLImageElement>('.scene-browser-preview img');
      await expect.poll(() => card() !== null).toBe(true);
      await page.elementLocator(card()!).click();
      await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
      await expect.poll(() => preview()?.naturalWidth).toBe(192);
      await page.screenshot({ element: preview()!, path: browserScreenshotPath(`${id}-browse.png`) });
      const started = performance.now();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });
      await expect
        .poll(() => controller.committed.value?.time ?? 0, { timeout: 30_000 })
        .toBeGreaterThan(4.5);
      readings.push({
        id,
        time: controller.committed.value?.time,
        elapsedMs: performance.now() - started,
        fps: controller.fps.value,
        reachedSpeed: controller.reachedSpeed.value,
        drawMs: controller.drawMs.value,
        camera: controller.presentedScene(0)?.view.camera,
      });
      controller.handle({ kind: 'playing', value: false });
      await applied(controller);
      const accepted = controller.acceptedView.workspace.viewState.views[0];
      expect(accepted.subject).toEqual({ object: `${id}-grid`, output: 'density' });
      expect(colorScaleOf(accepted.look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
        fixedBounds: { min: 0, max: 0.12 },
      });
      expect(controller.error.value).toBe('');
      const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]');
      if (!stage) {
        throw Error('Expected the mounted thin-film stage');
      }
      await page.screenshot({ element: stage, path: browserScreenshotPath(`${id}-settled.png`) });
      if (id === bareId) {
        controller.handle({ kind: 'playing', value: true });
        await applied(controller);
      }
    }
    console.log('THIN_FILM_PLAYBACK', JSON.stringify(readings));
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 90_000);
