import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { identityCompositionFrame } from '../../composition';
import { colorScaleOf, layerOf, resolve } from '../../looks';
import { validateFieldDocument, type FieldDocument, type GridFieldObject } from '../../model/field-document';
import { applyFieldEdits } from '../../model/field-edits';
import { createFieldScene } from '../../model/field-scenes';
import { gridBandCells, gridCellAxes, gridLattice, waveSpeed } from '../../model/grid-field';
import {
  machZehnderPhaseSwitch,
  machZehnderPhaseSwitchIds,
  machZehnderPhaseSwitchSceneId,
} from '../../model/mach-zehnder-phase-switch';
import { viewWorldToCss, type ViewTransform } from '../../model/view-transform';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const id = 'grid-mach-zehnder';
const phasePlateId = 'mach-zehnder-phase-plate';
const indexId = 'mach-zehnder-index';
const wavelength = 0.1;
const period = wavelength / waveSpeed;
const capturePeriods = [25.5, 27] as const;
type Placement = 'incident-reference' | 'parked' | 'inserted';
type Point = readonly [number, number];
type Phasor = Point;
type IndexProbe = readonly [label: string, point: Point, expectedIndex: number];

function gridOf(document: FieldDocument): GridFieldObject {
  const grid = document.root.children.find((object) => object.kind === 'grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the authored interferometer grid');
  }
  return grid;
}

function phasePlate(document: FieldDocument) {
  const plate = validateFieldDocument(document).get(phasePlateId);
  if (plate?.kind !== 'field' || plate.producer.kind !== 'shape') {
    throw Error('Expected the authored movable phase box');
  }
  return plate;
}

function opticalPoint(grid: GridFieldObject, x: number, y: number): Point {
  const axes = gridCellAxes(grid, identityCompositionFrame);
  const { ny } = gridLattice(grid.grid, grid.frame);
  const col = x * wavelength * grid.grid.size;
  const row = ny - 1 - y * wavelength * grid.grid.size;
  return [
    axes.origin.x + col * axes.column.x + row * axes.row.x,
    axes.origin.y + col * axes.column.y + row * axes.row.y,
  ];
}

function endpoint(document: FieldDocument, placement: Placement): FieldDocument {
  const grid = gridOf(document);
  if (placement === 'inserted') {
    const [, y] = opticalPoint(grid, 8.5, 8);
    return applyFieldEdits(document, [
      { kind: 'patch-spatial-transform', target: phasePlateId, patch: { frame: { y } } },
    ]).document;
  }
  if (placement === 'incident-reference') {
    const emitters = grid.grid.inputs.emitters;
    return {
      ...document,
      root: {
        ...document.root,
        children: document.root.children.map((object) =>
          object.id === grid.id ? { ...grid, grid: { ...grid.grid, inputs: { emitters } } } : object,
        ),
      },
    };
  }
  return document;
}

async function observe(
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
    throw Error(`Missing native ${object} ${output}`);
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
    throw Error(`Expected valid native ${object} ${output} samples`);
  }
  expect(reading.generation).toMatchObject({
    session: commit.generation.session,
    document: commit.generation.document,
  });
  expect(reading.time).toBeGreaterThanOrEqual(commit.time);
  return reading;
}

const transverse = Array.from({ length: 33 }, (_, i) => (i - 16) / 8);
const longitudinal = [-3 / 8, -1 / 8, 1 / 8, 3 / 8];
const pointsPerCut = transverse.length * longitudinal.length;

function cuts(grid: GridFieldObject) {
  const eastCut = (x: number, y: number) =>
    transverse.flatMap((cross) => longitudinal.map((along) => opticalPoint(grid, x + along, y + cross)));
  return {
    incident: eastCut(2.5, 8),
    right: eastCut(15.5, 16),
    upper: transverse.flatMap((cross) =>
      longitudinal.map((along) => opticalPoint(grid, 12.5 + cross, 19 + along)),
    ),
  };
}

function indexProbes(grid: GridFieldObject, placement: 'parked' | 'inserted'): readonly IndexProbe[] {
  const point = (x: number, y: number) => opticalPoint(grid, x, y);
  const sourceChecks: IndexProbe[] = Array.from({ length: 11 }, (_, i) => [
    `emitter ${i}`,
    point(1.5, 8 + 0.5 * (i - 5)),
    1,
  ]);
  const splitterChecks: IndexProbe[] = [
    [4.5, 8],
    [12.5, 16],
  ].flatMap(([x, y], plate) =>
    Array.from({ length: 9 }, (_, i): IndexProbe => {
      const j = i - 4;
      return [`splitter ${plate + 1} diagonal row ${j}`, point(x + j / 32, y), Math.abs(j) <= 3 ? 1.84 : 1];
    }),
  );
  const plateChecks: IndexProbe[] = [8, 2.5].flatMap((y) =>
    Array.from({ length: 35 }, (_, i): IndexProbe => {
      const dx = i - 17;
      const present = y === (placement === 'inserted' ? 8 : 2.5);
      const index = !present || Math.abs(dx) > 16 ? 1 : Math.abs(dx) === 16 ? 1.25 : 1.5;
      return [`phase y=${y} axial row ${dx}`, point(8.5 + dx / 32, y), index];
    }),
  );
  return [...sourceChecks, ...splitterChecks, ...plateChecks];
}

function incidentDirection(incident: readonly Phasor[]) {
  let real = 0;
  let imaginary = 0;
  for (let cross = 0; cross < transverse.length; cross++) {
    for (let i = 0; i < longitudinal.length - 1; i++) {
      const at = cross * longitudinal.length + i;
      const [a, b] = incident[at];
      const [c, d] = incident[at + 1];
      real += a * c + b * d;
      imaginary += a * d - b * c;
    }
  }
  return Math.atan2(imaginary, real);
}

function directionalPower(phasors: readonly Phasor[], quarterTurn: number) {
  let sum = 0;
  for (let cross = 0; cross < transverse.length; cross++) {
    let real = 0;
    let imaginary = 0;
    for (let i = 0; i < longitudinal.length; i++) {
      const [a, b] = phasors[cross * longitudinal.length + i];
      const phase = quarterTurn * i;
      real += a * Math.cos(phase) + b * Math.sin(phase);
      imaginary += b * Math.cos(phase) - a * Math.sin(phase);
    }
    const weight = cross === 0 || cross === transverse.length - 1 ? 0.5 : 1;
    sum += (weight * (real * real + imaginary * imaginary)) / longitudinal.length ** 2;
  }
  return (sum * wavelength) / 8;
}

async function nativePorts(session: FieldSession, commit: FieldSessionCommit, grid: GridFieldObject) {
  const { right, upper } = cuts(grid);
  const native = await observe(session, commit, grid.id, 'amplitude', [...right, ...upper]);
  const phasors = native.samples.map(({ components: [a, b] }): Phasor => [a, b]);
  return { time: native.time, right: phasors.slice(0, pointsPerCut), upper: phasors.slice(pointsPerCut) };
}

type PortSample = Awaited<ReturnType<typeof nativePorts>>;

function powers(frame: PortSample, turn: number) {
  const right = directionalPower(frame.right, turn);
  const upper = directionalPower(frame.upper, turn);
  const total = right + upper;
  return {
    right,
    upper,
    total,
    rightShare: right / total,
    upperShare: upper / total,
    rightBackward: directionalPower(frame.right, -turn),
    upperBackward: directionalPower(frame.upper, -turn),
  };
}

async function atRest(session: FieldSession, placement: Placement) {
  const scene = createFieldScene(id);
  const source = endpoint(scene.document, placement);
  const grid = gridOf(source);
  expect(grid.grid.size * wavelength).toBe(32);
  expect(grid.grid.units).toBe('scaled');
  expect(gridBandCells(grid.grid, wavelength)).toBe(64);
  let commit = await session.replace(source, scene.workspace, false);
  if (placement !== 'incident-reference') {
    const probes = indexProbes(grid, placement);
    const result = await observe(
      session,
      commit,
      indexId,
      'value',
      probes.map(([, point]) => point),
    );
    const samples = probes.map(([label, , expected], i) => ({
      label,
      expected,
      index: 1 + result.samples[i].components[0],
    }));
    console.log('MACH_ZEHNDER_INDEX', JSON.stringify({ placement, samples }));
    for (const { label, index, expected } of samples) {
      expect(index, label).toBeCloseTo(expected, 3);
    }
  }
  let elapsed = 0;
  const frames = [];
  for (const periods of capturePeriods) {
    const target = periods * period;
    while (target - elapsed > 1e-8) {
      const step = Math.min(target - elapsed, 0.5);
      commit = await session.advance(step);
      elapsed += step;
    }
    expect(commit.time).toBeCloseTo(target, 7);
    if (placement === 'incident-reference') {
      const reading = await observe(session, commit, grid.id, 'amplitude', cuts(grid).incident);
      frames.push({
        time: reading.time,
        incident: reading.samples.map(({ components: [a, b] }): Phasor => [a, b]),
      });
    } else {
      frames.push(await nativePorts(session, commit, grid));
    }
  }
  return frames;
}

function dragPlate(host: HTMLElement, controller: MainController, to: Point) {
  const stage = host.querySelector<HTMLElement>('[aria-label^="Field canvas"]');
  const view = controller.presentedScene(0)?.view;
  if (!stage || !view) {
    throw Error('Expected the mounted interferometer pane');
  }
  const moved = phasePlate(controller.acceptedView.document);
  const from = viewWorldToCss(view, moved.frame);
  const target = viewWorldToCss(view, { x: to[0], y: to[1] });
  const bounds = stage.getBoundingClientRect();
  const point = (kind: string, css: { x: number; y: number }) =>
    stage.dispatchEvent(
      new PointerEvent(kind, {
        bubbles: true,
        pointerId: 67,
        button: 0,
        clientX: bounds.left + css.x,
        clientY: bounds.top + css.y,
      }),
    );
  point('pointerdown', from);
  point('pointermove', target);
  point('pointerup', target);
}

test(
  'the desktop Mach–Zehnder plate can be dragged live from right-bright to upper-bright',
  { timeout: 120_000 },
  async () => {
    await page.viewport(1280, 900);
    const host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    const mounted = mountMainExplorer(host, initialMainRecipe());
    const { controller } = mounted;
    try {
      await controller.ready;
      await expect.poll(() => controller.available.value).toBe(true);
      await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
      const browser = page.getByRole('dialog', { name: 'Scene browser' });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Mach–Zehnder');
      const card = () => host.querySelector<HTMLButtonElement>(`[data-scene-card="${id}"]`);
      const preview = () => host.querySelector<HTMLImageElement>('.scene-browser-preview img');
      await expect.poll(() => card() !== null).toBe(true);
      await page.elementLocator(card()!).click();
      await expect.poll(() => preview()?.naturalWidth, { timeout: 8_000 }).toBe(192);
      await page.screenshot({ element: preview()!, path: browserScreenshotPath('mach-zehnder-browse.png') });
      const launchWall = performance.now();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });

      const acceptedTime = () => controller.acceptedView.commit?.time ?? 0;
      await expect
        .poll(acceptedTime, { interval: 70, timeout: 40_000 })
        .toBeGreaterThanOrEqual(capturePeriods[0] * period);
      const { session } = controller as unknown as { session: FieldSession };
      const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]');
      const mountedView = controller.presentedScene(0)?.view;
      if (!stage || !mountedView) {
        throw Error('Expected the presented interferometer');
      }
      const source = controller.acceptedView.document;
      const grid = gridOf(source);
      const shown = controller.acceptedView.workspace.viewState.views[0];
      expect(shown.subject).toEqual({ object: grid.id, output: 'amplitude' });
      expect(layerOf(shown.look, 'field')?.quantity).toEqual({ object: grid.id, output: 'density' });
      expect(colorScaleOf(shown.look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
        fixedBounds: { min: 0, max: 0.16 },
      });
      expect(source.callouts?.map(({ text }) => text)).toEqual([
        'Phase plate',
        'Right output',
        'Upper output',
      ]);
      expect(mountedView.camera).toEqual({ x: 0.5, y: 0.5, zoom: 0.38 });
      const { raster } = mountedView;
      expect(raster.insetRight).toBeGreaterThan(0);
      for (const position of [
        [15.5, 16],
        [12.5, 19],
        [8.5, 2.5],
      ] as const) {
        const [x, y] = opticalPoint(grid, position[0], position[1]);
        const css = viewWorldToCss(mountedView, { x, y });
        expect(css.x).toBeGreaterThan(0);
        expect(css.x).toBeLessThan(raster.cssWidth - (raster.insetRight ?? 0));
        expect(css.y).toBeGreaterThan(0);
        expect(css.y).toBeLessThan(raster.cssHeight);
      }

      const arrivedWall = performance.now();
      const parkedReading = await nativePorts(session, controller.acceptedView.commit!, grid);
      const slope = incidentDirection(parkedReading.right);
      const turn = (Math.sign(slope) * Math.PI) / 2;
      expect(Math.abs(Math.abs(slope) - Math.PI / 2)).toBeLessThan(Math.PI / 4);
      const before = powers(parkedReading, turn);
      expect(before.rightShare).toBeGreaterThan(0.7);
      await page.screenshot({ element: stage, path: browserScreenshotPath('mach-zehnder-parked.png') });

      const edit = Array.from(host.querySelectorAll('button')).find(
        ({ textContent }) => textContent === 'Edit',
      );
      if (!edit) {
        throw Error('Expected the normal Edit tool');
      }
      await page.elementLocator(edit).click();
      await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
      await expect.poll(() => host.querySelector('[data-handle-grip="move"]') !== null).toBe(true);
      expect(controller.acceptedView.workspace.selection).toEqual([phasePlateId]);
      const inserted = opticalPoint(grid, 8.5, 8);
      const startedDrag = performance.now();
      let mostRecent = acceptedTime();
      let wentBackward = false;
      const stopWatching = controller.committed.subscribe((commit) => {
        if (commit) {
          wentBackward ||= commit.time < mostRecent - 1e-8;
          mostRecent = commit.time;
        }
      });
      try {
        dragPlate(host, controller, inserted);
        await expect
          .poll(() => phasePlate(controller.acceptedView.document).frame.y)
          .toBeCloseTo(inserted[1], 2);
        await applied(controller);
        const acceptedDragWall = performance.now();
        const acceptedDragTime = acceptedTime();
        expect(acceptedDragTime).toBeGreaterThanOrEqual(parkedReading.time);
        expect(phasePlate(controller.acceptedView.document).frame.x).toBeCloseTo(inserted[0], 2);
        expect(controller.acceptedView.workspace.playback.playing).toBe(true);
        const responses = [];
        for (const delay of [6.4, 8]) {
          await expect
            .poll(acceptedTime, { interval: 70, timeout: 35_000 })
            .toBeGreaterThanOrEqual(acceptedDragTime + delay);
          const result = await nativePorts(session, controller.acceptedView.commit!, grid);
          responses.push({
            requestedDelay: delay,
            stamp: result.time,
            sceneDelay: result.time - acceptedDragTime,
            elapsedWallMs: performance.now() - acceptedDragWall,
            power: powers(result, turn),
            raw: result,
          });
        }
        console.log(
          'MACH_ZEHNDER_LIVE',
          JSON.stringify({
            startupWallMs: arrivedWall - launchWall,
            dragCommitWallMs: acceptedDragWall - startedDrag,
            acceptedDragTime,
            wentBackward,
            parked: { time: parkedReading.time, power: before, raw: parkedReading },
            responses,
          }),
        );
        expect(wentBackward).toBe(false);
        expect(controller.acceptedView.workspace.playback.playing).toBe(true);
        expect(responses.at(-1)?.power.upperShare).toBeGreaterThan(0.7);
        expect(controller.error.value).toBe('');
        await page.screenshot({ element: stage, path: browserScreenshotPath('mach-zehnder-inserted.png') });
      } finally {
        stopWatching();
      }
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
);

test(
  'the authored Mach–Zehnder swaps its fixed port powers at both settled captures',
  { timeout: 120_000 },
  async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    document.body.append(canvas);
    const session = new FieldSession(canvas, {});
    try {
      await session.ready;
      const parked = await atRest(session, 'parked');
      const inserted = await atRest(session, 'inserted');
      const incident = await atRest(session, 'incident-reference');
      const records = capturePeriods.map((periods, i) => {
        const before = parked[i];
        const after = inserted[i];
        const input = incident[i];
        if (!('right' in before) || !('right' in after) || !('incident' in input)) {
          throw Error('Expected the two ports and their matched incident reference');
        }
        expect(before.time).toBeCloseTo(input.time, 7);
        expect(after.time).toBeCloseTo(input.time, 7);
        const slope = incidentDirection(input.incident);
        const turn = (Math.sign(slope) * Math.PI) / 2;
        return {
          periods,
          slope,
          incidentPower: directionalPower(input.incident, turn),
          parked: powers(before, turn),
          inserted: powers(after, turn),
          raw: { incident: input, parked: before, inserted: after },
        };
      });
      console.log('MACH_ZEHNDER_POWER', JSON.stringify(records));
      for (const { slope, incidentPower, parked: before, inserted: after } of records) {
        expect(Math.abs(Math.abs(slope) - Math.PI / 2)).toBeLessThan(Math.PI / 4);
        expect(incidentPower).toBeGreaterThan(0);
        expect(before.rightShare).toBeGreaterThan(0.7);
        expect(after.upperShare).toBeGreaterThan(0.7);
        expect(before.total / incidentPower).toBeGreaterThanOrEqual(0.5);
        expect(after.total / incidentPower).toBeGreaterThanOrEqual(0.5);
        expect(Math.abs(after.total / before.total - 1)).toBeLessThanOrEqual(0.25);
      }
    } finally {
      session.dispose();
      canvas.remove();
    }
  },
);

async function readExitImage(stage: HTMLElement, view: ViewTransform, grid: GridFieldObject, path: string) {
  const screenshot = await page.screenshot({
    element: stage,
    path: browserScreenshotPath(path),
    base64: true,
  });
  const image = new Image();
  image.src = `data:image/png;base64,${screenshot.base64}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const { cssWidth, cssHeight, insetRight = 0 } = view.raster;
  const css = (x: number, y: number) => {
    const [wx, wy] = opticalPoint(grid, x, y);
    return viewWorldToCss(view, { x: wx, y: wy });
  };
  const sample = (x0: number, x1: number, y0: number, y1: number) => {
    const topLeft = css(x0, y1);
    const bottomRight = css(x1, y0);
    expect(topLeft.x).toBeGreaterThan(0);
    expect(topLeft.y).toBeGreaterThan(0);
    expect(bottomRight.x).toBeLessThan(cssWidth - insetRight);
    expect(bottomRight.y).toBeLessThan(cssHeight);
    const left = Math.ceil((topLeft.x * image.width) / cssWidth);
    const top = Math.ceil((topLeft.y * image.height) / cssHeight);
    const width = Math.floor((bottomRight.x * image.width) / cssWidth) - left;
    const height = Math.floor((bottomRight.y * image.height) / cssHeight) - top;
    expect(width).toBeGreaterThanOrEqual(12);
    expect(height).toBeGreaterThanOrEqual(12);
    const { data } = context.getImageData(left, top, width, height);
    let luma = 0;
    for (let i = 0; i < data.length; i += 4) {
      luma += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    return { meanLuma: luma / (width * height), points: { left, top, width, height } };
  };
  // Match the directional port centers, with equal rotated strips clear of the label boxes.
  return {
    right: sample(15.25, 15.75, 14.5, 17.5),
    upper: sample(11, 14, 18.75, 19.25),
  };
}

test(
  'the desktop phase-switch Mach–Zehnder routes both coherent states and undoes one click',
  { timeout: 120_000 },
  async () => {
    await page.viewport(1440, 900);
    const host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    const starting = initialMainRecipe();
    starting.document = {
      ...starting.document,
      root: { ...starting.document.root, id: machZehnderPhaseSwitchIds.grid },
    };
    const mounted = mountMainExplorer(host, starting);
    const { controller } = mounted;
    try {
      await controller.ready;
      await expect.poll(() => controller.available.value).toBe(true);
      await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
      const browser = page.getByRole('dialog', { name: 'Scene browser' });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Mach–Zehnder');
      const card = () =>
        host.querySelector<HTMLButtonElement>(`[data-scene-card="${machZehnderPhaseSwitchSceneId}"]`);
      await expect.poll(() => card() !== null).toBe(true);
      await page.elementLocator(card()!).click();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect
        .poll(() => controller.acceptedView.workspace.viewState.provenance)
        .toMatchObject({
          id: machZehnderPhaseSwitchSceneId,
        });
      await page.getByRole('tab', { name: 'Scene', exact: true }).click();
      const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
      await expect.element(overview.getByText(/Switch South phase/)).toBeVisible();
      const switchPhase = page.getByRole('button', { name: 'Oppose south input phase' });
      await expect.element(switchPhase).toHaveAttribute('aria-pressed', 'false');
      const { session } = controller as unknown as { session: FieldSession };
      const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]');
      if (!stage) {
        throw Error('Expected the mounted stage');
      }
      const time = () => controller.acceptedView.commit?.time ?? 0;
      await expect
        .poll(time, { interval: 70, timeout: 35_000 })
        .toBeGreaterThanOrEqual(capturePeriods[1] * period);
      const view = controller.presentedScene(0)?.view;
      if (!view) {
        throw Error('Expected the accepted phase switch view');
      }
      expect(view.raster).toMatchObject({ cssWidth: 1440, cssHeight: 900 });
      expect(view.camera).toEqual({ x: 0.5, y: 0.5, zoom: 0.34 });
      const { look, subject } = controller.acceptedView.workspace.viewState.views[0];
      expect(subject.object).not.toBe(machZehnderPhaseSwitchIds.grid);
      expect(resolve(subject, layerOf(look, 'field')?.quantity)?.ref).toEqual({
        object: subject.object,
        output: 'density',
      });
      expect(colorScaleOf(look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
        fixedBounds: { min: 0.06, max: 0.28 },
      });
      expect(controller.canUndo).toBe(false);
      const opening = controller.acceptedView.document;
      const grid = gridOf(opening);
      const before = await nativePorts(session, controller.acceptedView.commit!, grid);
      const slope = incidentDirection(before.upper);
      const turn = (Math.sign(slope) * Math.PI) / 2;
      const beforePower = powers(before, turn);
      const beforeImage = await readExitImage(stage, view, grid, 'mzi-phase-zero.png');

      let clock = time();
      let wentBackward = false;
      const stopWatching = controller.committed.subscribe((commit) => {
        if (commit) {
          wentBackward ||= commit.time < clock - 1e-8;
          clock = commit.time;
        }
      });
      try {
        await switchPhase.click();
        await expect.element(switchPhase).toHaveAttribute('aria-pressed', 'true');
        const switchedAt = time();
        const edited = controller.acceptedView.document;
        expect(machZehnderPhaseSwitch(edited)?.opposed).toBe(true);
        expect(phasePlate(edited)).toEqual(phasePlate(opening));
        expect(controller.canUndo).toBe(true);
        // The source version cross-fades, then the changed wave travels through the same optical arms.
        await expect.poll(time, { interval: 70, timeout: 40_000 }).toBeGreaterThanOrEqual(switchedAt + 11);
        const after = await nativePorts(session, controller.acceptedView.commit!, grid);
        const afterPower = powers(after, turn);
        expect(controller.presentedScene(0)?.view).toEqual(view);
        const afterImage = await readExitImage(stage, view, grid, 'mzi-phase-pi.png');
        console.log(
          'MACH_ZEHNDER_PHASE_SWITCH_MOUNTED',
          JSON.stringify({
            slope,
            switchedAt,
            beforeTime: before.time,
            afterTime: after.time,
            beforePower,
            afterPower,
            beforeImage,
            afterImage,
          }),
        );

        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect.element(switchPhase).toHaveAttribute('aria-pressed', 'false');
        expect(controller.acceptedView.document).toEqual(opening);
        expect(controller.canUndo).toBe(false);
        expect(controller.canRedo).toBe(true);
        expect(wentBackward).toBe(false);
        expect(controller.acceptedView.workspace.playback.playing).toBe(true);
        expect(controller.acceptedView.workspace.viewState.views[0].look).toEqual(look);
        expect(controller.error.value).toBe('');

        expect(Math.abs(Math.abs(slope) - Math.PI / 2)).toBeLessThan(Math.PI / 4);
        expect(beforePower.upperShare).toBeGreaterThanOrEqual(0.9);
        expect(afterPower.rightShare).toBeGreaterThanOrEqual(0.9);
        expect(
          Math.min(beforePower.total, afterPower.total) / Math.max(beforePower.total, afterPower.total),
        ).toBeGreaterThanOrEqual(0.8);
        expect(beforeImage.upper.meanLuma).toBeGreaterThanOrEqual(16);
        expect(afterImage.right.meanLuma).toBeGreaterThanOrEqual(16);
        expect(beforeImage.upper.meanLuma / beforeImage.right.meanLuma).toBeGreaterThanOrEqual(1.5);
        expect(afterImage.right.meanLuma / afterImage.upper.meanLuma).toBeGreaterThanOrEqual(1.5);
        await controller.edit([
          { kind: 'set-enabled', targets: [machZehnderPhaseSwitchIds.south], enabled: false },
        ]);
        await expect.element(switchPhase).not.toBeInTheDocument();
      } finally {
        stopWatching();
      }
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
);
