import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { nativeWaveInfluenceIds } from '../fields/native-influence';
import { patchLook, type LookPatch } from '../looks';
import { DEFAULT_ANALYSIS_CELL_BUDGET } from '../model/analysis-lattice';
import { defaultSliceRate } from '../model/field-document';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { viewQuantities, withViewLookChanges, withViewSamples } from '../model/field-workspace';
import { kindOf } from '../model/quantity';
import {
  FieldSession,
  phaselessFieldSessionOutputFor,
  type FieldSessionOutput,
} from '../runtime/field-session';
import { advanceSpatialState, drawnPoses, type SpatialRuntimeState } from '../runtime/spatial-state';
import { customSupervisors, presentationCanvas } from './fixtures/session-host';

const render = vi.hoisted(() => ({
  gate: undefined as Promise<void> | undefined,
  layouts: [] as unknown[],
  presented: [] as string[],
  stages: [] as { surface: number; root: unknown; request: any }[],
  events: [] as string[],
  viewsCreated: 0,
  failMix: false,
  parameters: { kind: 'parameters' },
  input: { kind: 'input' },
  lost: undefined as unknown as {
    promise: Promise<{ message: string }>;
    resolve: (info: { message: string }) => void;
  },
}));
function lostDevice() {
  let resolve!: (info: { message: string }) => void;
  const promise = new Promise<{ message: string }>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
render.lost = lostDevice();
vi.mock('../runtime/custom-supervisor', async () =>
  (await import('./fixtures/session-host')).mockCustomSupervisorModule(),
);
vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule({
    // A getter, so each session's context reads the current test's device-lost promise.
    get device() {
      return { gpu: { lost: render.lost.promise } } as never;
    },
  }),
);
vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    const spans = new Map<number, unknown>();
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      async evaluate() {
        render.events.push('field-evaluate');
        spans.clear();
      },
      parameters() {
        return render.parameters;
      },
      output(rootIndex: number) {
        let span = spans.get(rootIndex);
        if (!span) {
          span = { rootIndex, sampleOffset: rootIndex * 4 };
          spans.set(rootIndex, span);
        }
        return span;
      },
      dispose() {},
    };
  },
}));
vi.mock('../runtime/field-webgpu-queries', async () => {
  const { scalarFrameMock } = await import('./fixtures/scalar-frame-mock');
  return {
    validateScalarFrameConfig: () => undefined,
    createFieldWebGpuQueries: async () => scalarFrameMock(render.events),
  };
});

vi.mock('../runtime/field-webgpu-view', () => ({
  createFieldWebGpuView: async () => {
    const surface = render.viewsCreated++;
    return {
      async render(root: unknown, request: any, _acquireTarget: () => unknown, afterSubmit?: () => void) {
        await render.gate;
        if (request.look.shading === 'mix' && render.failMix) {
          throw Error('Injected Source colors view failure');
        }
        if (request.look.shading === 'mix' && !request.analyticDisplay) {
          throw Error('Source colors are not materialized');
        }
        if (
          request.look.shading === 'mix' &&
          request.analyticDisplay?.preparation.scalarDiagnostics?.eligible === false
        ) {
          throw Error(request.analyticDisplay.preparation.scalarDiagnostics.reason);
        }
        render.stages.push({ surface, root, request });
        render.events.push('view-render');
        render.presented.push(request.look.shading);
        afterSubmit?.();
      },
      dispose() {},
    };
  },
}));
vi.mock('../runtime/field-webgpu-inputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/field-webgpu-inputs')>()),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    upload(layout: unknown) {
      render.layouts.push(layout);
      render.events.push('input-upload');
    },
    buffer() {
      return render.input;
    },
    dispose() {},
  }),
}));

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));
function open(canvas = presentationCanvas()) {
  const session = new FieldSession(canvas);
  sessions.push(session);
  return session;
}
async function setup(recipe = initialMainRecipe()) {
  render.gate = undefined;
  render.layouts.length = 0;
  render.presented.length = 0;
  render.stages.length = 0;
  render.events.length = 0;
  render.viewsCreated = 0;
  render.failMix = false;
  render.lost = lostDevice();
  const session = open();
  await session.ready;
  const initial = {
    ...recipe,
    workspace: withViewSamples(recipe.workspace, [0], 17),
  };
  const loaded = await session.replace(initial.document, initial.workspace, false);
  await session.draw();
  return { ...initial, session, loaded, generation: loaded.generation };
}

function findObject(root: FieldObjectDefinition, id: string): FieldObjectDefinition {
  if (root.id === id) {
    return root;
  }
  if (root.kind === 'group') {
    for (const child of root.children) {
      try {
        return findObject(child, id);
      } catch {
        // Continue searching this ordered branch.
      }
    }
  }
  throw Error(`Missing session fixture object '${id}'`);
}

function movingRecipe(): {
  document: FieldDocument;
  workspace: ReturnType<typeof initialMainRecipe>['workspace'];
} {
  const initial = initialMainRecipe(),
    id = initial.workspace.experiments.scalarAggregate;
  if (!id) {
    throw Error('Session fixture requires a scalar aggregate');
  }
  const replace = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.id === id) {
      return {
        ...node,
        motion: { mode: 'wander' },
        initialVelocity: { x: 0.02, y: -0.01 },
        wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.22, rate: 0.8 },
      };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(replace) } : node;
  };
  return {
    ...initial,
    document: { ...initial.document, root: replace(initial.document.root) as FieldGroupDefinition },
  };
}

test('a command arriving during asynchronous drawing is retained and runs once', async () => {
  const { session } = await setup();
  let release!: () => void;
  render.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  session.resizeView(0, { cssWidth: 200, cssHeight: 200, width: 200, height: 200 });
  const drawing = session.draw();
  const advancing = session.advance(1 / 60);
  let settled = false;
  void advancing.then(() => (settled = true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(settled).toBe(false);
  release();
  await drawing;
  const result = await advancing;
  expect(result.time).toBe(1 / 60);
  expect(result.generation.update).toBe(1);
});

test('an explicit no-op spatial target is rejected against the edit command workspace before replay', async () => {
  const initial = await setup(),
    targetId = initial.workspace.experiments.scalarAggregate!;
  const target = findObject(initial.document.root, targetId);
  const paintedWorkspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' as const },
    selection: [],
  };
  await expect(
    initial.session.edit(
      [{ kind: 'patch-spatial-transform', target: targetId, patch: { frame: { x: target.frame.x } } }],
      false,
      paintedWorkspace,
      undefined,
      'restart-affected',
    ),
  ).rejects.toThrow(`Spatial target '${targetId}' is outside active 'painted'`);

  const advanced = await initial.session.advance(1 / 60);
  expect(advanced.generation).toMatchObject({ document: initial.generation.document, update: 1 });
  expect(advanced.time).toBe(1 / 60);
});

test('replacement grants accept exact custom bytes and reject mismatches', async () => {
  const initial = await setup();
  const fields: FieldObjectDefinition[] = [];
  const collectFields = (node: FieldObjectDefinition): void => {
    if (node.kind === 'field') {
      fields.push(node);
      return;
    }
    if (node.kind === 'group') {
      node.children.forEach(collectFields);
    }
  };
  collectFields(findObject(initial.document.root, initial.workspace.experiments.living));
  const [approvedId, unreviewedId] = fields.map(({ id }) => id);
  if (!approvedId || !unreviewedId) {
    throw Error('Session fixture needs two Living fields');
  }
  const reviewed = applyFieldEdits(initial.document, [
    {
      kind: 'patch-scalar-influence',
      targets: [approvedId],
      patch: { formula: 'custom', customCode: '(x, y, t) => 0.25' },
    },
    {
      kind: 'patch-scalar-influence',
      targets: [unreviewedId],
      patch: { formula: 'custom', customCode: '(x, y, t) => 0.75' },
    },
  ]).document;
  const paintedWorkspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' as const },
  };
  const accepted = await initial.session.replace(reviewed, paintedWorkspace, false, [
    { id: approvedId, code: '(x, y, t) => 0.25' },
  ]);

  await expect(initial.session.setWorkspace(initial.workspace)).rejects.toThrow(
    'requires explicit activation',
  );

  const changed = applyFieldEdits(reviewed, [
    {
      kind: 'patch-scalar-influence',
      targets: [approvedId],
      patch: { customCode: '(x, y, t) => 0.75' },
    },
  ]).document;
  await expect(
    initial.session.replace(changed, paintedWorkspace, false, [
      { id: approvedId, code: '(x, y, t) => 0.25' },
    ]),
  ).rejects.toThrow(`does not match replacement '${approvedId}'`);
  // Both refusals left the accepted scene in place.
  expect((await initial.session.setWorkspace(paintedWorkspace)).generation).toEqual(accepted.generation);
});

test('spatial edit continues motion, replays at the retained tick, and rejects an invalid edit', async () => {
  const initial = await setup(movingRecipe()),
    targetId = initial.workspace.experiments.scalarAggregate!,
    authored = findObject(initial.document.root, targetId),
    { session } = initial;
  let evolved = initial.loaded;
  for (let step = 0; step < 90; step++) {
    evolved = await session.advance(1 / 60);
  }
  expect(evolved.time).toBeCloseTo(1.5, 9);
  const endpoint = authored.frame.x + 0.04;
  const wanderEndpoint = authored.wander!.cx + 0.04;
  const moved = await session.edit([
    {
      kind: 'patch-spatial-transform',
      target: targetId,
      patch: { frame: { x: endpoint }, wanderCenter: { cx: wanderEndpoint, cy: authored.wander!.cy } },
    },
  ]);
  expect(moved.generation.update).toBe(90);
  expect(moved.time).toBe(evolved.time);
  // The edit applies to the stepped pose; the commit before it drew one slice behind, so it snaps forward by at most
  // a slice of motion.
  expect(
    Math.abs(
      moved.poses[targetId].frame.x - (evolved.poses[targetId].frame.x + (endpoint - authored.frame.x)),
    ),
  ).toBeLessThanOrEqual(Math.abs(evolved.poses[targetId].velocity.x) / defaultSliceRate + 1e-12);
  expect(moved.poses[targetId].velocity).toEqual(evolved.poses[targetId].velocity);

  const replayed = await session.edit(
    [
      {
        kind: 'patch-spatial-transform',
        target: targetId,
        patch: {
          frame: { x: authored.frame.x },
          wanderCenter: { cx: authored.wander!.cx, cy: authored.wander!.cy },
        },
      },
    ],
    false,
    undefined,
    undefined,
    'restart-affected',
  );
  expect(replayed.generation.update).toBe(90);
  expect(replayed.time).toBe(evolved.time);
  expect(replayed.poses[targetId].frame).toEqual(authored.frame);
  expect(replayed.poses[targetId].velocity).toEqual(authored.initialVelocity);
  expect(replayed.poses[targetId].motionEpochTime).toBeCloseTo(1.5, 9);

  const replayState: SpatialRuntimeState = {
    update: replayed.generation.update,
    time: replayed.time,
    poses: replayed.poses,
  };
  const expectedNext = advanceSpatialState(
    initial.document.root as never,
    replayState,
    1 / 60,
    defaultSliceRate,
    undefined,
    initial.workspace.experiments.living,
  );
  await expect(
    session.edit([
      {
        kind: 'patch-spatial-transform',
        target: targetId,
        patch: { wanderCenter: { cx: 0.95, cy: authored.wander!.cy } },
      },
    ]),
  ).rejects.toThrow();

  const advanced = await session.advance(1 / 60);
  expect(advanced.generation.document).toBe(replayed.generation.document);
  expect(advanced.generation.update).toBe(91);
  expect(advanced.time).toBeCloseTo(91 / 60, 9);
  // The commit draws one slice behind the stepped poses it replays from: frames agree to a slice of motion.
  const expectedDrawn = drawnPoses(expectedNext);
  expect(Object.keys(advanced.poses)).toEqual(Object.keys(expectedDrawn));
  for (const [id, pose] of Object.entries(expectedDrawn)) {
    const slice = 1 / defaultSliceRate;
    expect(Math.abs(advanced.poses[id].frame.x - pose.frame.x), id).toBeLessThanOrEqual(
      Math.abs(pose.velocity.x) * slice + 1e-12,
    );
    expect(Math.abs(advanced.poses[id].frame.y - pose.frame.y), id).toBeLessThanOrEqual(
      Math.abs(pose.velocity.y) * slice + 1e-12,
    );
    expect(advanced.poses[id].velocity, id).toEqual(pose.velocity);
  }
});

test('a display media-query change draws a paused scene once, and dispose removes the listeners', async () => {
  const byQuery = new Map<string, Set<() => void>>();
  vi.stubGlobal('matchMedia', (query: string) => {
    const listeners = byQuery.get(query) ?? new Set<() => void>();
    byQuery.set(query, listeners);
    return {
      matches: false,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
  });
  try {
    const { session } = await setup();
    expect([...byQuery.keys()].sort()).toEqual(['(color-gamut: p3)', '(dynamic-range: high)']);
    expect([...byQuery.values()].map((listeners) => listeners.size)).toEqual([1, 1]);
    expect(await session.draw()).toBeUndefined();
    for (const listeners of byQuery.values()) {
      [...listeners].forEach((listener) => listener());
      expect((await session.draw())?.views).toHaveLength(1);
      expect(await session.draw()).toBeUndefined();
    }
    session.dispose();
    expect([...byQuery.values()].map((listeners) => listeners.size)).toEqual([0, 0]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('second view attachment waits for the frame being drawn rather than rejecting the canvas', async () => {
  const { session } = await setup();
  await session.advance(1 / 60);
  let release!: () => void;
  render.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const advancing = session.draw();
  const attaching = session.attachView(1, presentationCanvas());
  let attached = false;
  void attaching.then(() => (attached = true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(attached).toBe(false);
  release();
  await advancing;
  await attaching;
  expect(render.viewsCreated).toBe(2);
});

test('HDR in a browser without a float16 canvas keeps the 8-bit views and reports it unavailable', async () => {
  render.viewsCreated = 0;
  render.lost = lostDevice();
  const events: unknown[] = [];
  const session = new FieldSession(presentationCanvas(), {
    onEvent: (event) => event.kind === 'output' && events.push(event.output),
  });
  sessions.push(session);
  await session.ready;
  session.setDisplay({
    hdr: true,
    headroom: 2,
    analysisCells: DEFAULT_ANALYSIS_CELL_BUDGET,
    supersampling: 1,
    morphSeconds: 0,
  });
  await session.draw();
  const sdr = { format: 'rgba8unorm', colorSpace: 'srgb', toneMapping: 'standard' };
  expect(events).toEqual([
    { requested: 'sdr', ...sdr },
    { requested: 'hdr', unavailable: 'float16-canvas', ...sdr },
  ]);
  expect(render.viewsCreated).toBe(1);
});

test('a failed Source colors draw is a draw error on the accepted workspace, not a rejection', async () => {
  const initial = await setup();
  render.failMix = true;
  const workspace = withViewLookChanges(initial.workspace, [0], {
    layers: { field: { draw: 'source-colors' } },
  });
  const failed = await initial.session.setWorkspace(workspace);
  expect(failed.generation).toEqual(initial.generation);
  expect((await initial.session.draw())?.drawErrors).toEqual([
    expect.objectContaining({ message: expect.stringContaining('Injected Source colors view failure') }),
  ]);
  render.failMix = false;
  const advanced = await initial.session.advance(1 / 60);
  expect((await initial.session.draw())?.drawErrors).toEqual([]);
  expect(advanced.time).toBe(1 / 60);
});

test('Painted cannot advance the shared simulation clock', async () => {
  const initial = await setup();
  const workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' as const },
  };
  await initial.session.setWorkspace(workspace);
  expect(render.layouts[0]).toMatchObject({ bindings: [], regions: [], byteLength: 4 });
  expect(render.layouts.at(-1)).toMatchObject({
    byteLength: 16,
    regions: [expect.objectContaining({ id: '$painted', kind: 'painted', samples: 2, values: [1, 0, 0, 1] })],
  });
  await expect(initial.session.advance(1 / 60)).rejects.toThrow(/Painted.*clock/);
});

test('every scalar Look routes through art with the parameter loan', async () => {
  const initial = await setup();
  const fields: Extract<FieldObjectDefinition, { kind: 'field' }>[] = [];
  const visit = (node: FieldObjectDefinition): void => {
    if (node.kind === 'field') {
      fields.push(node);
    } else if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(findObject(initial.document.root, initial.workspace.experiments.living));
  const living = initial.workspace.modes.living;
  const quantities = viewQuantities({ object: fields[0].id, output: 'value' });
  const shadings: Record<string, LookPatch> = {
    heatmap: { layers: { field: { draw: 'palette' } } },
    solid: { layers: { field: { draw: 'threshold-fill' } } },
    shadingNone: { layers: { field: null } },
    direction: {
      layers: {
        field: {
          draw: 'cyclic',
          quantity: { from: 'view', derive: [{ op: 'gradient' }, { op: 'direction' }] },
        },
      },
    },
  };
  for (const [shading, patch] of Object.entries(shadings)) {
    render.stages.length = 0;
    const workspace = withViewLookChanges(
      {
        ...initial.workspace,
        modes: {
          ...initial.workspace.modes,
          living: { ...living, views: [{ ...living.views[0], ...quantities }] },
        },
      },
      [0],
      patch,
    );
    await initial.session.setWorkspace(workspace);
    await initial.session.draw();
    expect(render.stages.length).toBeGreaterThan(0);
    for (const { request } of render.stages) {
      expect(request.look.shading).toBe(shading);
      expect(request.analyticDisplay).toBeDefined();
    }
  }
});

test.each(['field-vortex', 'orbital-superposition'])('%s routes its view through art', async (scene) => {
  await setup(initialMainRecipe(scene));
  expect(render.stages.length).toBeGreaterThan(0);
  for (const { request } of render.stages) {
    expect(request.analyticDisplay).toBeDefined();
  }
});

test('only Living ribbons starting at sources request enabled source positions', async () => {
  const initial = await setup(initialMainRecipe('charge-dance', 17));
  const enabled: string[] = [];
  const visit = (node: FieldObjectDefinition) => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else if (node.enabled) {
      enabled.push(node.id);
    }
  };
  visit(findObject(initial.document.root, initial.workspace.experiments.living));
  expect(enabled.length).toBeGreaterThan(1);
  const views = initial.workspace.modes.living.views.map(({ id }) => id);
  render.stages.length = 0;
  await initial.session.setWorkspace(
    withViewLookChanges(initial.workspace, views, {
      layers: { ribbons: { hidden: undefined, start: 'random' } },
    }),
  );
  await initial.session.draw();
  expect(render.stages.length).toBeGreaterThan(0);
  for (const { request } of render.stages) {
    expect(request.sources).toBeUndefined();
  }
  render.stages.length = 0;
  await initial.session.setWorkspace(
    withViewLookChanges(initial.workspace, views, {
      layers: { ribbons: { hidden: undefined, start: 'sources' } },
    }),
  );
  await initial.session.draw();
  expect(render.stages.length).toBeGreaterThan(0);
  for (const { request } of render.stages) {
    expect(request.sources).toHaveLength(enabled.length);
    for (const position of request.sources) {
      expect(position.every(Number.isFinite)).toBe(true);
    }
  }
  render.stages.length = 0;
  await initial.session.setWorkspace({
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' },
  });
  await initial.session.draw();
  expect(render.stages.length).toBeGreaterThan(0);
  for (const { request } of render.stages) {
    expect(request.sources).toBeUndefined();
  }
});

test('Source colors draws both views with the field parameter and input loans', async () => {
  const initial = await setup();
  const fields: Extract<FieldObjectDefinition, { kind: 'field' }>[] = [];
  const visit = (node: FieldObjectDefinition): void => {
    if (node.kind === 'field') {
      fields.push(node);
    } else if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(findObject(initial.document.root, initial.workspace.experiments.living));
  const [primarySource, comparisonSource] = fields;
  if (!primarySource || !comparisonSource) {
    throw Error('Source-color fixture needs two scalar sources');
  }
  await initial.session.attachView(1, presentationCanvas());
  expect(render.viewsCreated).toBe(2);
  // Attaching queues a redraw ahead of this barrier; let it finish before counting renders.
  await initial.session.setWorkspace(initial.workspace);
  render.stages.length = 0;
  render.events.length = 0;

  const primary = viewQuantities({ object: primarySource.id, output: 'value' }),
    comparison = viewQuantities({ object: comparisonSource.id, output: 'value' }),
    living = initial.workspace.modes.living,
    mix = patchLook(living.views[0].look, { layers: { field: { draw: 'source-colors' } } }),
    workspace = {
      ...initial.workspace,
      modes: {
        ...initial.workspace.modes,
        living: {
          ...living,
          views: [
            { ...living.views[0], ...primary, look: mix },
            { ...living.views[0], id: 1, ...comparison, look: mix },
          ],
        },
      },
    };
  const first = await initial.session.setWorkspace(workspace);
  expect((await initial.session.draw())?.drawErrors).toEqual([]);
  expect(first.generation).toEqual(initial.generation);
  const availability = first.outputs.map(({ descriptor, appearanceAvailability }) => [
    descriptor.ref.object,
    appearanceAvailability,
  ]);
  expect(availability).toEqual([
    [primary.subject.object, { sourceColors: null, wavePhase: expect.any(String) }],
    [comparison.subject.object, { sourceColors: null, wavePhase: expect.any(String) }],
  ]);
  const views = [...render.stages];
  expect(views.map(({ surface }) => surface)).toEqual([0, 1]);
  for (const { root, request } of views) {
    const analytic = request.analyticDisplay;
    expect(analytic.root).toBe(root);
    expect(analytic.parameters).toBe(render.parameters);
    expect(analytic.inputs).toBe(render.input);
    expect(analytic.sources).toHaveLength(1);
    expect(analytic.sources[0].id).toBe(request.output.object);
  }
  expect(views.map(({ request }) => request.analyticDisplay.sources[0].id)).toEqual([
    primarySource.id,
    comparisonSource.id,
  ]);

  render.stages.length = 0;
  render.events.length = 0;
  const accepted = await initial.session.setWorkspace(
    withViewLookChanges(workspace, [0, 1], { layers: { field: { mixMode: 'screen' } } }),
  );
  expect(accepted.generation).toEqual(initial.generation);
  expect(
    accepted.outputs.map(({ descriptor, appearanceAvailability }) => [
      descriptor.ref.object,
      appearanceAvailability,
    ]),
  ).toEqual(availability);
  expect(render.events).not.toContain('field-evaluate');
  expect(render.events).not.toContain('input-upload');
  for (const { root, request } of render.stages) {
    expect(request.analyticDisplay.root).toBe(root);
    expect(request.analyticDisplay.parameters).toBe(render.parameters);
    expect(request.analyticDisplay.inputs).toBe(render.input);
  }

  render.stages.length = 0;
  render.events.length = 0;
  const phase = await initial.session.setWorkspace(
    withViewLookChanges(workspace, [0, 1], { layers: { field: { draw: 'wave-phase' } } }),
  );
  expect(phase.generation).toEqual(initial.generation);
  expect((await initial.session.draw())?.drawErrors).toEqual([]);
  expect(render.events).not.toContain('field-evaluate');
  expect(render.stages).toHaveLength(2);
  for (const { root, request } of render.stages) {
    // Wave phase is unavailable on this scene (see availability above): the view draws the plain field.
    expect(request.look.shading).toBe('heatmap');
    expect(request.analyticDisplay.root).toBe(root);
    expect(request.analyticDisplay.parameters).toBe(render.parameters);
    expect(request.analyticDisplay.inputs).toBe(render.input);
  }
});

test('phase analytic payload maps selected native wave leaves and ancestor gain words', async () => {
  const initial = await setup(initialMainRecipe('standing-waves')),
    workspace = withViewLookChanges(initial.workspace, [0], { layers: { field: { draw: 'wave-phase' } } });
  const response = await initial.session.setWorkspace(workspace);
  await initial.session.draw();
  expect(response.outputs[0].appearanceAvailability).toEqual({ sourceColors: null, wavePhase: null });
  const phaseView = render.stages.find(({ request }) => request.look.shading === 'phase');
  expect(phaseView).toBeDefined();
  const analytic = phaseView?.request.analyticDisplay,
    diagnostics = analytic?.wavePhaseDiagnostics;
  expect(diagnostics?.eligible).toBe(true);
  expect(diagnostics?.members.length).toBeGreaterThan(0);
  for (const member of diagnostics?.members ?? []) {
    const leaf = analytic.preparation.leaves[member.leafIndex];
    expect(leaf).toMatchObject({ object: member.object, kind: 'native-scalar' });
    expect(nativeWaveInfluenceIds).toContain(leaf.nativeFormula);
    for (const word of member.groupGainWords) {
      expect(Number.isInteger(word)).toBe(true);
      expect(word).toBeGreaterThanOrEqual(0);
      expect(word).toBeLessThan(analytic.preparation.params.length);
    }
  }
});

test('appearance availability gives explicit projected complex rejection reasons', async () => {
  const initial = await setup(initialMainRecipe('orbital-superposition'));
  const outputs = initial.loaded.outputs,
    complex = outputs.find(({ descriptor }) => kindOf(descriptor.ref) === 'complex'),
    projected = outputs.find(
      ({ descriptor }) =>
        kindOf(descriptor.ref) === 'scalar' && descriptor.reconstruction.kind === 'after-reconstruction',
    );
  expect(complex?.appearanceAvailability).toEqual({
    sourceColors: 'Source colors require an eligible native scalar influence root.',
    wavePhase: 'Wave phase shading requires a native scalar influence field.',
  });
  expect(projected?.appearanceAvailability).toEqual({
    sourceColors: 'Source colors require an eligible native scalar influence root.',
    wavePhase: 'Wave phase shading requires a native scalar influence field.',
  });

  const aggregate = initial.workspace.experiments.scalarAggregate;
  if (!aggregate) {
    throw Error('Orbital fixture needs a scalar aggregate');
  }
  const aggregateWorkspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: {
        ...initial.workspace.modes.living,
        views: [
          {
            ...initial.workspace.modes.living.views[0],
            ...viewQuantities({ object: aggregate, output: 'value' }),
          },
        ],
      },
    },
  };
  const aggregateResult = await initial.session.setWorkspace(aggregateWorkspace);
  const aggregateOutput = aggregateResult.outputs.find(
    ({ descriptor }) => descriptor.ref.object === aggregate,
  );
  expect(aggregateOutput?.appearanceAvailability?.sourceColors).toMatch(
    /Source-color attribution is undefined.*coherent-amplitude/,
  );
});

test('appearance availability gives explicit vector rejection reasons', async () => {
  const initial = await setup(initialMainRecipe('field-vortex'));
  const vector = initial.loaded.outputs.find(({ descriptor }) => kindOf(descriptor.ref) === 'vector');
  expect(vector?.appearanceAvailability).toEqual({
    sourceColors: 'Source colors require an eligible native scalar influence root.',
    wavePhase: 'Wave phase shading requires a native scalar influence field.',
  });
});

// Ported from the retired facade tests: the one 120 s deadline and the two failure paths that outlive the session.
test('a GPU promise that never settles fails the session at the one 120 s deadline', async () => {
  const { session } = await setup();
  await session.advance(1 / 60);
  vi.useFakeTimers();
  try {
    render.gate = new Promise<void>(() => undefined);
    const outcome = session.draw().then(
      () => 'resolved',
      (error: Error & { code?: string }) => error.code,
    );
    await vi.advanceTimersByTimeAsync(119999);
    const queued = session.advance(1 / 60).catch((error: Error & { code?: string }) => error.code);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe('execution');
    expect(await queued).toBe('execution');
    await expect(session.advance(1 / 60)).rejects.toMatchObject({ code: 'execution' });
  } finally {
    vi.useRealTimers();
  }
});

test('a slow operation that finishes before the deadline resolves, and one queued behind it gets its own', async () => {
  const { session } = await setup();
  await session.advance(1 / 60);
  vi.useFakeTimers();
  try {
    let release!: () => void;
    render.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = session.draw(),
      behind = session.advance(1 / 60);
    await vi.advanceTimersByTimeAsync(100000);
    release();
    expect((await slow)?.drawErrors).toEqual([]);
    expect((await behind).generation.update).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

test('context loss rejects pending work and retires the custom supervisor', async () => {
  const events: string[] = [];
  const recipe = initialMainRecipe();
  render.lost = lostDevice();
  const session = new FieldSession(presentationCanvas(), { onEvent: (event) => events.push(event.kind) });
  sessions.push(session);
  await session.ready;
  await session.replace(recipe.document, withViewSamples(recipe.workspace, [0], 17), false);
  const supervisor = customSupervisors.at(-1)!;
  await session.advance(1 / 60);
  render.gate = new Promise<void>(() => undefined);
  const pending = session.draw().catch((error: Error & { code?: string }) => error.code);
  const queued = session.advance(1 / 60).catch((error: Error & { code?: string }) => error.code);
  await new Promise((resolve) => setTimeout(resolve, 20));
  render.lost.resolve({ message: 'device lost' });
  expect(await pending).toBe('context-lost');
  expect(await queued).toBe('context-lost');
  await expect(session.advance(1 / 60)).rejects.toMatchObject({ code: 'context-lost' });
  expect(events.slice(-2)).toEqual(['context-lost', 'error']);
  expect(supervisor.disposed).toBe(true);
});

test('only an explicitly phaseless published output gates phase consumers', () => {
  const ref = { object: 'wave', output: 'amplitude' } as const,
    output = (note: string, phaseless?: true) =>
      ({
        grid: 'wave',
        descriptor: { ref },
        appearanceAvailability: { sourceColors: null, wavePhase: null },
        note,
        ...(phaseless ? { phaseless } : {}),
      }) as FieldSessionOutput;
  expect(
    phaselessFieldSessionOutputFor([output('The emitter is faster than the waves.')], ref),
  ).toBeUndefined();
  expect(
    phaselessFieldSessionOutputFor([output('No steady emitter to lock onto.', true)], ref)?.phaseless,
  ).toBe(true);
});
