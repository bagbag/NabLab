import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { createLook, type LookSettings } from '../../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import {
  defaultMainWorkspace,
  validateMainWorkspaceBindings,
  withAddedView,
  withArtContourMode,
  withViewFixedGrid,
  withViewLookChanges,
  withViewSamples,
  type LookChanges,
  type MainWorkspace,
} from '../../model/field-workspace';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { convertSceneDefinition } from '../../model/scene-document';
import { measuredViewRaster } from '../../model/view-transform';
import type { FieldSession, FieldSessionEvent, FieldSessionOutput } from '../../runtime/field-session';
import { createScene } from '../../scenes';
import { applied } from '../fixtures/frame-pump';
import { observeCell, observeSamples, TrackedSession } from '../fixtures/observe';

const sessions: FieldSession[] = [];
let host: HTMLDivElement | undefined, mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  mounted?.dispose();
  host?.remove();
  mounted = host = undefined;
});

function fixture(formula = 'blob', size = 0.2) {
  const preset = createScene('droplets', 17),
    scalar = convertSceneDefinition(preset).root;
  const leaf: FieldObjectDefinition = {
    ...scalarObjectDefaults('moving'),
    kind: 'field',
    gain: 1,
    offset: 0,
    frame: { x: 0.5, y: 0.5, size, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    producer: { kind: 'influence', formula, code: '', softness: 0.2 },
  };
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
  });
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('$document', [
      {
        ...scalarObjectDefaults('$painted'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
      },
      group('$living', [{ ...scalar, children: [leaf] }]),
    ]),
  };
  const look = createLook('color-field', preset);
  const workspace = withViewSamples(
    defaultMainWorkspace(
      { painted: '$painted', living: '$living', scalarAggregate: scalar.id },
      { painted: look, living: look },
    ),
    [0],
    17,
  );
  return { document, workspace };
}
async function setupDrawn(events: FieldSessionEvent[] = [], size = 96) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const session = new TrackedSession(canvas, { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;
  return { session, canvas };
}
async function setup(events: FieldSessionEvent[] = []) {
  return (await setupDrawn(events)).session;
}

// Cell 8, 8 sits at the world centre, so every mild pan and zoom below keeps it on the grid.
const cell = [8, 8] as const;
const views = [
  { x: 0.56, y: 0.47, zoom: 1.2 },
  { x: 0.5, y: 0.5, zoom: 0.25 },
  { x: 0.2, y: 0.9, zoom: 0.6 },
] as const;

for (const fixed of [false, true]) {
  test(`${fixed ? 'fixed' : 'following'} grid: a cell, a sample and the descriptor keep their values through pan, zoom and resize`, async () => {
    const session = await setup(),
      source = fixture(),
      base = withViewFixedGrid(source.workspace, [0], fixed);
    const first = await session.replace(source.document, base, false);
    expect((await session.draw())?.drawErrors).toEqual([]);
    const { ref, lattice } = first.outputs[0].descriptor;
    const before = await observeCell(session, ref, lattice.id, cell, 0.5),
      sample = await observeSamples(session, ref, lattice.id, [[0.43, 0.61]]);
    expect(before.observation.available).toBe(true);
    for (const camera of views) {
      const moved = await session.setWorkspace({ ...base, camera });
      expect((await session.draw())?.drawErrors).toEqual([]);
      expect(moved.outputs[0].descriptor.lattice).toEqual(lattice);
      const cellAfter = await observeCell(session, ref, lattice.id, cell, 0.5);
      expect(cellAfter.observation.corners).toEqual(before.observation.corners);
      expect((await observeSamples(session, ref, lattice.id, [[0.43, 0.61]])).samples).toEqual(
        sample.samples,
      );
    }
    session.resizeView(0, measuredViewRaster(130.5, 70.25, 2));
    const resized = await session.setWorkspace({ ...base, camera: views[0] });
    expect(resized.outputs[0].descriptor.lattice).toEqual(lattice);
    expect((await observeCell(session, ref, lattice.id, cell, 0.5)).observation.corners).toEqual(
      before.observation.corners,
    );
  });
}

test('the following grid reaches past the unit square at zoom 0.25 and the fixed grid stops at it', async () => {
  const session = await setup(),
    source = fixture();
  const first = await session.replace(source.document, source.workspace, false);
  const { ref, lattice } = first.outputs[0].descriptor;
  await session.setWorkspace({ ...source.workspace, camera: { x: 0.5, y: 0.5, zoom: 0.25 } });
  await session.draw();
  const outside = [-3, 4] as const;
  expect((await observeCell(session, ref, lattice.id, outside, 0.5)).observation.available).toBe(true);
  expect((await observeCell(session, ref, lattice.id, [-3000, 4], 0.5)).observation).toMatchObject({
    available: false,
    offScreen: true,
  });
  // Fixed is part of the grid's key, so the fixed grid is its own output with its own lattice.
  const fixed = await session.setWorkspace({
    ...withViewFixedGrid(source.workspace, [0], true),
    camera: { x: 0.5, y: 0.5, zoom: 0.25 },
  });
  await session.draw();
  const { ref: fixedRef, lattice: fixedLattice } = fixed.outputs[0].descriptor;
  expect((await observeCell(session, fixedRef, fixedLattice.id, outside, 0.5)).observation).toMatchObject({
    available: false,
    offScreen: true,
  });
  expect((await observeCell(session, fixedRef, fixedLattice.id, [0, 0], 0.5)).observation.available).toBe(
    true,
  );
});

test('Auto statistics are the same after pan, zoom, resize and the mode toggle', async () => {
  const events: FieldSessionEvent[] = [],
    session = await setup(events),
    source = fixture();
  const observations = () =>
    events.flatMap((event) => (event.kind === 'scalar-controls' ? [event.observation] : []));
  await session.replace(source.document, source.workspace, false);
  await expect.poll(() => observations().length).toBeGreaterThan(0);
  const first = observations().at(-1)!;
  expect(first.statistics.validCount).toBe(64 ** 2);
  // A move alone does not recompute Auto, so each stage steps the still scene to measure it afresh.
  const stages: (() => Promise<unknown>)[] = [
    () => session.setWorkspace({ ...source.workspace, camera: views[1] }),
    () => session.setWorkspace({ ...withViewFixedGrid(source.workspace, [0], true), camera: views[2] }),
    async () => session.resizeView(0, measuredViewRaster(130.5, 70.25, 2)),
    () => session.setWorkspace({ ...source.workspace, camera: views[0] }),
  ];
  for (const stage of stages) {
    await stage();
    const seen = observations().length;
    await session.advance(1 / 60);
    await expect.poll(() => observations().length).toBeGreaterThan(seen);
    expect(observations().at(-1)!.statistics).toEqual(first.statistics);
  }
});

test('views on different densities publish their own grids, each spanning its own surfaces, and a hidden view keeps its grid', async () => {
  const session = await setup(),
    source = fixture(),
    added = withAddedView(source.workspace, 0)!,
    wide = document.createElement('canvas');
  wide.width = 192;
  wide.height = 96;
  const workspace = withViewSamples(added.workspace, [added.id], 33);
  await session.replace(source.document, workspace, false);
  await session.attachView(added.id, wide);
  session.resizeView(0, measuredViewRaster(96, 96, 1));
  session.resizeView(added.id, measuredViewRaster(192, 96, 1));
  const shown = workspace.modes.living.views[0].binding.output;
  const grids = (outputs: readonly FieldSessionOutput[]) =>
    new Map(
      outputs
        .filter(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(shown))
        .map(({ grid, descriptor }) => [grid, descriptor.lattice] as const),
    );
  const split = grids((await session.setWorkspace(workspace)).outputs);
  await session.draw();
  expect([...split.keys()].sort()).toEqual(['17', '33']);
  const narrow = split.get('17')!,
    broad = split.get('33')!;
  // The wide surface shows x up to 1.5 at zoom 1, the square one only up to 1: each grid ends where its own window does.
  const farA = [20, 8] as const,
    farB = [40, 16] as const;
  const reads = async () => ({
    a: (await observeCell(session, shown, narrow.id, farA, 0.5, 'center', 0)).observation,
    b: (await observeCell(session, shown, broad.id, farB, 0.5, 'center', added.id)).observation,
  });
  const seen = await reads();
  expect(seen.a).toMatchObject({ available: false, offScreen: true });
  expect(seen.b.available).toBe(true);
  session.setViewVisible(added.id, false);
  const hidden = grids(
    (await session.setWorkspace({ ...workspace, camera: { x: 0.5, y: 0.5, zoom: 1 } })).outputs,
  );
  expect([...hidden.keys()].sort()).toEqual(['17', '33']);
  expect(hidden.get('33')).toEqual(broad);
  expect(hidden.get('17')).toEqual(narrow);
  await session.draw();
  expect((await reads()).b.available).toBe(true);
});

test('a pan does not run custom code again, upload inputs, or move a custom value', async () => {
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const activated = await session.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: ['moving'],
        patch: { formula: 'custom', customCode: '(x,y,t,s) => Math.random()' },
      },
    ],
    true,
  );
  const { ref, lattice } = activated.outputs[0].descriptor;
  const points = [
    [0.5, 0.5],
    [0.31, 0.77],
  ] as const;
  const before = (await observeSamples(session, ref, lattice.id, points)).samples;
  const before2 = (await observeSamples(session, ref, lattice.id, points)).samples;
  expect(before2).toEqual(before);
  for (const camera of views) {
    const moved = await session.setWorkspace({ ...source.workspace, camera });
    expect(moved.diagnostics.inputUploadBytes).toBe(activated.diagnostics.inputUploadBytes);
    expect((await observeSamples(session, ref, lattice.id, points)).samples).toEqual(before);
  }
});

function lookOf(workspace: MainWorkspace, patch: LookChanges): MainWorkspace {
  return withViewLookChanges(workspace, [0], patch);
}
function overlay(workspace: MainWorkspace, overlays: Partial<LookSettings['overlays']>): MainWorkspace {
  return lookOf(workspace, { overlays });
}
/** The frame as shown. The session's frame reaches the canvas after it acknowledges, so callers poll. */
async function frame(canvas: HTMLCanvasElement) {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
const rgb = (image: ImageData, i: number) =>
  (image.data[i * 4] << 16) | (image.data[i * 4 + 1] << 8) | image.data[i * 4 + 2];
function backgroundOf(image: ImageData) {
  const counts = new Map<number, number>();
  for (let i = 0; i < image.width * image.height; i++) {
    counts.set(rgb(image, i), (counts.get(rgb(image, i)) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}
/** Pixels that are not the background colour inside the half-open box [x0, x1) by [y0, y1). */
function painted(image: ImageData, background: number, x0: number, y0: number, x1: number, y1: number) {
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      count += rgb(image, y * image.width + x) === background ? 0 : 1;
    }
  }
  return count;
}
/** Polls until a frame satisfies `accept`, and returns it. */
async function presented(canvas: HTMLCanvasElement, accept: (image: ImageData) => boolean) {
  let latest!: ImageData;
  await expect.poll(async () => accept((latest = await frame(canvas)))).toBe(true);
  return latest;
}

const window160 = 160,
  band = 4;
const edges = (image: ImageData, background: number) => ({
  left: painted(image, background, 0, 0, band, window160),
  right: painted(image, background, window160 - band, 0, window160, window160),
  top: painted(image, background, 0, 0, window160, band),
  bottom: painted(image, background, 0, window160 - band, window160, window160),
});

// Radial waves fill the plane with rings, so contours and arrows exist wherever the grid does.
async function waveSession() {
  const drawn = await setupDrawn([], window160),
    source = fixture('radialWave', 1);
  const base = withArtContourMode(
    overlay(lookOf(source.workspace, { shading: 'shadingNone' }), { contour: true }),
    [0],
    'marching-squares',
  );
  return { ...drawn, source, base: withViewSamples(base, [0], 33) };
}

test('Marching squares reach all four window edges at zoom 0.25 and stop at the rectangle in fixed mode', async () => {
  const { session, canvas, source, base } = await waveSession();
  const zoomed = { ...base, camera: { x: 0.5, y: 0.5, zoom: 0.25 } };
  await session.replace(source.document, zoomed, false);
  expect((await session.draw())?.drawErrors).toEqual([]);
  let background = 0;
  const following = await presented(canvas, (image) => {
    background = backgroundOf(image);
    const sides = edges(image, background);
    return Object.values(sides).every((count) => count > 0);
  });
  expect(Object.values(edges(following, background)).every((count) => count > 0)).toBe(true);

  await session.setWorkspace(withViewFixedGrid(zoomed, [0], true));
  await session.draw();
  // The fixed rectangle is the unit square, 40 px wide at this zoom, centred in the window.
  const inside = [60, 100] as const;
  const fixed = await presented(
    canvas,
    (image) =>
      painted(image, background, inside[0], inside[0], inside[1], inside[1]) > 0 &&
      painted(image, background, 0, 0, window160, window160) ===
        painted(image, background, inside[0] - 2, inside[0] - 2, inside[1] + 2, inside[1] + 2),
  );
  expect(painted(fixed, background, 0, 0, window160, 55)).toBe(0);
});

test('gradient arrows reach the window corners at zoom 0.25', async () => {
  const { session, canvas, source, base } = await waveSession();
  const arrows = overlay(lookOf(base, { gradient: true }), { contour: false });
  await session.replace(source.document, { ...arrows, camera: { x: 0.5, y: 0.5, zoom: 0.25 } }, false);
  await session.draw();
  // Arrows sit on world positions, so a corner box must hold a whole stride (32px) of the window beyond the scene square.
  const corner = 56;
  await presented(canvas, (image) => {
    const background = backgroundOf(image);
    return [
      [0, 0],
      [window160 - corner, 0],
      [0, window160 - corner],
      [window160 - corner, window160 - corner],
    ].every(([x, y]) => painted(image, background, x, y, x + corner, y + corner) > 0);
  });
});

test('density 1024 at zoom 0.25 draws and the heatmap stays visible under the grid overlay', async () => {
  const { session, canvas } = await setupDrawn([], window160),
    source = fixture();
  const heat = lookOf(overlay(source.workspace, { grid: true }), { shading: 'heatmap' });
  await session.replace(source.document, { ...heat, camera: { x: 0.5, y: 0.5, zoom: 1 } }, false);
  expect((await session.draw())?.drawErrors).toEqual([]);
  const gridColor = (52 << 16) | (65 << 8) | 85;
  const start = await presented(canvas, (image) => painted(image, backgroundOf(image), 0, 0, 160, 160) > 20);
  await session.setWorkspace({
    ...withViewSamples(heat, [0], 1024),
    camera: { x: 0.5, y: 0.5, zoom: 0.25 },
  });
  expect((await session.draw())?.drawErrors).toEqual([]);
  const image = await presented(canvas, (candidate) =>
    candidate.data.some((byte, i) => byte !== start.data[i]),
  );
  const background = backgroundOf(image);
  let lines = 0;
  for (let i = 0; i < window160 * window160; i++) {
    lines += rgb(image, i) === gridColor ? 1 : 0;
  }
  expect(lines).toBeLessThan(window160 * window160 * 0.01);
  expect(painted(image, background, 0, 0, window160, window160)).toBeGreaterThan(20);
});

async function mountApp(workspace: Partial<MainWorkspace>) {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe();
  recipe.workspace = { ...recipe.workspace, playback: { playing: false, speed: 1 }, ...workspace };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  await mounted.controller.ready;
  await applied(mounted!.controller);
  return mounted.controller;
}
const settled = (controller: MainController) => applied(controller);

test('recording keeps its samples through a pan: no reset, no extra sample', async () => {
  const controller = await mountApp({});
  const button = (name: string) =>
    Array.from(host!.querySelectorAll('button')).find((candidate) => candidate.textContent === name)!;
  button('Point probe').click();
  await expect.poll(() => controller.workspace.value.probes.point !== null).toBe(true);
  button('Inspect').click();
  await expect.poll(() => host!.querySelector('#field-probe-record')).not.toBeNull();
  host!.querySelector<HTMLInputElement>('#field-probe-record')!.click();
  await expect.poll(() => controller.acceptedView.workspace.probes.recording).toBe(true);
  const pan = async (dx: number) => {
    const { camera } = controller.workspace.value;
    controller.setWorkspace({ ...controller.workspace.value, camera: { ...camera, x: camera.x + dx } });
    await settled(controller);
  };
  for (let tick = 1; tick <= 3; tick++) {
    button('Step').click();
    await expect.poll(() => controller.committed.value?.generation.update).toBe(tick);
    await pan(0.07);
    await pan(-0.02);
  }
  host!.querySelector<HTMLInputElement>('#field-probe-record')!.click();
  await expect.poll(() => controller.acceptedView.workspace.probes.recording).toBe(false);
  await expect.poll(() => controller.pointHistory.value.length).toBe(3);
  expect(controller.pointHistory.value.map(({ generation }) => generation.update)).toEqual([1, 2, 3]);
});

// A recipe saved before the grid followed the view holds Samples and a cell on that square lattice. Its cell
// index keeps its number and takes the new step: node k sits at k / Samples, and a cell may lie left of or above 0.
for (const [cell, camera] of [
  [[8, 8], { x: 0.5, y: 0.5, zoom: 1 }],
  [[-3, 4], { x: 0.5, y: 0.5, zoom: 0.25 }],
] as const) {
  test(`an old recipe with Samples 17 opens on the inspected cell ${cell.join(', ')}`, async () => {
    const base = withViewSamples(initialMainRecipe().workspace, [0], 17);
    const workspace: MainWorkspace = {
      ...base,
      camera,
      modes: { ...base.modes, living: { ...base.modes.living, inspectedCell: { view: 0, cell } } },
    };
    validateMainWorkspaceBindings(initialMainRecipe().document, workspace);
    const controller = await mountApp(workspace);
    await expect.poll(() => controller.cell.value?.cell).toEqual(cell);
    const inspected = controller.cell.value!;
    expect(inspected.observation.available).toBe(true);
    const lattice = controller.committed.value!.outputs.find(
      ({ descriptor }) => descriptor.lattice.id === inspected.latticeId,
    )!.descriptor.lattice;
    expect(lattice.h).toBe(1 / 17);
    expect(controller.workspace.value.modes.living.inspectedCell?.cell).toEqual(cell);
  });
}

function inspecting(
  cell: readonly [number, number],
  camera: MainWorkspace['camera'],
  active: 'living' | 'painted',
) {
  const base = initialMainRecipe().workspace,
    mode = base.modes[active];
  return {
    camera,
    tool: 'inspect' as const,
    experiments: { ...base.experiments, active },
    modes: { ...base.modes, [active]: { ...mode, inspectedCell: { view: 0, cell } } },
  };
}

test('a paused inspector follows the camera: a cell panned into view reads, one panned out is off-screen', async () => {
  const cell = [200, 200] as const;
  // Cell 200 sits at world 3.17: off the grid at zoom 1 around the centre, on it once the camera moves there.
  const controller = await mountApp(inspecting(cell, { x: 0.5, y: 0.5, zoom: 1 }, 'living'));
  await expect.poll(() => controller.cell.value?.observation.offScreen).toBe(true);
  const move = (x: number) =>
    controller.setWorkspace({ ...controller.workspace.value, camera: { x, y: x, zoom: 1 } });
  move(3.17);
  await expect.poll(() => controller.cell.value?.observation).toMatchObject({ available: true });
  expect(controller.cell.value!.observation.offScreen).toBeUndefined();
  move(0.5);
  await expect.poll(() => controller.cell.value?.observation.offScreen).toBe(true);
});

test('the inspector says so when the cell has no value, instead of printing undefined', async () => {
  const controller = await mountApp(inspecting([-5, 3], { x: 0.5, y: 0.5, zoom: 0.25 }, 'painted'));
  await expect.poll(() => controller.cell.value?.cell).toEqual([-5, 3]);
  const text = () => host!.querySelector('[aria-label="Cell inspector"]')!.textContent!;
  await expect.poll(text).toContain('Cell -5, 3');
  expect(text()).not.toContain('undefined');
  expect(text()).toContain('no value');
});
