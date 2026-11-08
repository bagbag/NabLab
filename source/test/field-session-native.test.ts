import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldObjectDefinition } from '../model/field-document';
import {
  defaultViewBinding,
  scalarChannelKey,
  withViewLookChanges,
  withViewPolicy,
  withViewSamples,
} from '../model/field-workspace';
import { FieldSession, type FieldSessionEvent, type FieldSessionObserveSpec } from '../runtime/field-session';
import { presentationCanvas } from './fixtures/session-host';

const render = vi.hoisted(() => ({
  gate: undefined as Promise<void> | undefined,
  layouts: [] as unknown[],
  presented: [] as string[],
  stages: [] as { surface: number; root: unknown; request: any }[],
  events: [] as string[],
  viewsCreated: 0,
  failMix: false,
  controlsGate: undefined as Promise<void> | undefined,
  controlsError: undefined as Error | undefined,
  observationGate: undefined as Promise<void> | undefined,
  observationError: undefined as Error | undefined,
  sampleCaptures: [] as any[],
  cellCaptures: [] as any[],
  preparation: undefined as any,
  queryCalls: [] as { input: any; config: any; identity: any; prior?: any }[],
}));
vi.mock('../runtime/custom-supervisor', async () =>
  (await import('./fixtures/session-host')).mockCustomSupervisorModule(),
);
vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule(),
);
vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    const spans = new Map<number, unknown>();
    let roots: any[] = [];
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      async evaluate(preparation: any) {
        render.preparation = preparation;
        roots = preparation.roots ?? [];
        render.events.push('field-evaluate');
        spans.clear();
      },
      parameters() {
        return { kind: 'parameters' };
      },
      output(rootIndex: number) {
        let span = spans.get(rootIndex);
        if (!span) {
          span = { rootIndex, sampleOffset: rootIndex * 4, lattice: roots[rootIndex]?.lattice };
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
    createFieldWebGpuQueries: async () => {
      const query = scalarFrameMock(render.events);
      const update = query.updateScalarFrame.bind(query),
        read = query.readCapture.bind(query);
      query.updateScalarFrame = async (input, config, identity, prior) => {
        render.queryCalls.push({ input, config, identity, prior });
        return update(input, config, identity, prior);
      };
      query.readCapture = async (capture) => {
        render.events.push('controls-read-start');
        await render.controlsGate;
        if (render.controlsError) {
          throw render.controlsError;
        }
        return read(capture);
      };
      return {
        ...query,
        async captureSamples(input: any, points: any, direct: any) {
          render.events.push('samples-copy');
          const capture = { input, points: structuredClone(points), direct };
          render.sampleCaptures.push(capture);
          return capture;
        },
        async captureContributions(input: any, point: any, direct: any) {
          render.events.push('contributions-copy');
          const capture = { input, point, direct, points: Array.from({ length: direct.count + 1 }) };
          render.sampleCaptures.push(capture);
          return capture;
        },
        async readSamplesCapture(capture: any) {
          render.events.push('samples-read');
          await render.observationGate;
          if (render.observationError) {
            throw render.observationError;
          }
          return capture.points.map(() => ({ kind: 'scalar', value: 0.25, status: 'ok' }));
        },
        async captureCell(input: any, cell: any, policy: any) {
          render.events.push('cell-copy');
          const capture = { input, cell, policy, threshold: policy.threshold ?? 0.375 };
          render.cellCaptures.push(capture);
          return capture;
        },
        async readCellCapture(capture: any) {
          await render.observationGate;
          return { threshold: capture.threshold, observation: { captured: true } };
        },
      };
    },
  };
});

vi.mock('../runtime/field-webgpu-view', () => ({
  createFieldWebGpuView: async () => {
    const surface = render.viewsCreated++;
    return {
      async render(root: unknown, request: any) {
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
      return undefined;
    },
    dispose() {},
  }),
}));

const events: FieldSessionEvent[] = [];
const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));
async function setup(recipe = initialMainRecipe(), gate?: Promise<void>) {
  events.length = 0;
  render.events.length = 0;
  render.stages.length = 0;
  render.queryCalls.length = 0;
  render.layouts.length = 0;
  render.presented.length = 0;
  render.viewsCreated = 0;
  render.gate = undefined;
  render.failMix = false;
  render.controlsGate = gate;
  render.controlsError = undefined;
  render.observationGate = undefined;
  render.observationError = undefined;
  render.sampleCaptures.length = 0;
  render.cellCaptures.length = 0;
  const session = new FieldSession(presentationCanvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;
  const initial = { ...recipe, workspace: withViewSamples(recipe.workspace, [0], 17) };
  const loaded = await session.replace(initial.document, initial.workspace, false);
  return { ...initial, session, loaded, generation: loaded.generation };
}

function find(
  node: FieldObjectDefinition,
  kind: FieldObjectDefinition['kind'],
): FieldObjectDefinition | undefined {
  return node.kind === kind
    ? node
    : node.kind === 'group'
      ? node.children.map((child) => find(child, kind)).find(Boolean)
      : undefined;
}
function withFlow(enabled: boolean) {
  const recipe = initialMainRecipe(),
    reference = find(initialMainRecipe('field-vortex').document.root, 'vector-field');
  if (!reference) {
    throw Error('Missing Flow fixture');
  }
  recipe.document = {
    ...recipe.document,
    root: {
      ...recipe.document.root,
      children: recipe.document.root.children.map((node) =>
        node.id === recipe.workspace.experiments.living && node.kind === 'group'
          ? { ...node, children: [...node.children, { ...reference, id: 'hidden-flow', enabled }] }
          : node,
      ),
    },
  };
  return recipe;
}
function observationSpec(initial: Awaited<ReturnType<typeof setup>>): FieldSessionObserveSpec {
  const output = initial.workspace.modes.living.views[0].binding.output;
  const descriptor = initial.loaded.outputs.find(
    (entry) => entry.descriptor.ref.object === output.object,
  )!.descriptor;
  return {
    kind: 'samples',
    view: 0,
    output,
    latticeId: descriptor.lattice.id,
    policyRevision: 0,
    geometryRevision: 7,
    points: Array.from({ length: 289 }, (_, i) => [i % 17, Math.floor(i / 17)] as const),
  };
}
const observed = (kind: FieldSessionEvent['kind']) => events.filter((event) => event.kind === kind);

test('whole replacement releases dormant policy ownership and initializes fresh state', async () => {
  const initial = await setup();
  const inactive = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' as const },
  };
  await initial.session.setWorkspace(inactive);
  render.events.length = 0;
  const replaced = await initial.session.replace(initial.document, initial.workspace, false);
  expect(replaced.kind).toBe('commit');
  expect(render.events).toContain('scalar-policy-release');
  expect(render.queryCalls.at(-1)!.prior).toBeUndefined();
  expect(render.queryCalls.at(-1)!.config.reset).toBe(true);
});

test('whole-plan observation maps independently while advances continue, retaining the captured stamp', async () => {
  const initial = await setup();
  let release!: () => void;
  render.observationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spec = observationSpec(initial);
  const observing = initial.session.observe(spec, initial.generation.document);
  await vi.waitFor(() => expect(render.events).toContain('samples-read'));
  const frame = await initial.session.advance(1 / 60);
  expect(frame.generation.update).toBe(1);
  await expect(initial.session.observe(spec, initial.generation.document)).rejects.toMatchObject({
    code: 'busy',
  });
  expect(render.sampleCaptures).toHaveLength(1);
  release();
  const result = await observing;
  expect(result).toMatchObject({
    kind: 'samples',
    captureId: 2,
    generation: initial.generation,
    geometryRevision: 7,
    latticeId: spec.latticeId,
    policyRevision: 0,
    time: 0,
  });
  if (result.kind !== 'samples') {
    throw Error('Missing samples');
  }
  expect(result.samples).toHaveLength(289);
  expect((await initial.session.advance(1 / 60)).generation.update).toBe(2);
});

test('queued observation captures the ordered turn and map errors only reject that observation', async () => {
  const initial = await setup();
  let release!: () => void;
  render.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spec = observationSpec(initial);
  const accepted = await initial.session.advance(1 / 60);
  const frame = initial.session.draw();
  const observing = initial.session.observe(spec, initial.generation.document);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(render.sampleCaptures).toHaveLength(0);
  release();
  await frame;
  expect(await observing).toMatchObject({ generation: accepted.generation, time: accepted.time });
  render.observationError = Error('Injected sample map failure');
  await expect(initial.session.observe(spec, initial.generation.document)).rejects.toMatchObject({
    code: 'observation',
  });
  expect((await initial.session.advance(1 / 60)).generation.update).toBe(2);
});

test('stale document/lattice/policy observations fail before copying and release observation capacity', async () => {
  const initial = await setup(),
    spec = observationSpec(initial);
  const requests = [
    [spec, initial.generation.document + 1],
    [{ ...spec, latticeId: spec.latticeId + 1 }, initial.generation.document],
    [{ ...spec, policyRevision: 1 }, initial.generation.document],
  ] as const;
  for (const [stale, document] of requests) {
    await expect(initial.session.observe(stale, document)).rejects.toMatchObject({ code: 'stale-basis' });
  }
  expect(render.sampleCaptures).toHaveLength(0);
  expect(await initial.session.observe(spec, initial.generation.document)).toMatchObject({ kind: 'samples' });
});

test('a samples observation with contributionsAt carries the root split at that point', async () => {
  const initial = await setup(),
    spec = observationSpec(initial);
  if (spec.kind !== 'samples') {
    throw Error('Expected a samples spec');
  }
  await expect(
    initial.session.observe({ ...spec, contributionsAt: spec.points.length }, initial.generation.document),
  ).rejects.toMatchObject({ code: 'capability' });
  const result = await initial.session.observe({ ...spec, contributionsAt: 5 }, initial.generation.document);
  if (result.kind !== 'samples' || !result.contributions) {
    throw Error('Missing contributions');
  }
  const read = render.sampleCaptures.at(-1);
  expect(read.point).toEqual(spec.points[5]);
  expect(read.direct.contributions).toContain('fn fp_contributions');
  expect(result.contributions.terms.map((term) => term.object)).toHaveLength(read.direct.count);
  expect(result.contributions.terms.length).toBeGreaterThan(0);
  expect(result.samples).toHaveLength(289);
  const plain = await initial.session.observe(spec, initial.generation.document);
  expect(plain).not.toHaveProperty('contributions');
});

test('cell observation uses the effective loan or explicit threshold and returns the captured value', async () => {
  const initial = await setup(),
    base = observationSpec(initial);
  const spec: FieldSessionObserveSpec = {
    view: base.view,
    output: base.output,
    latticeId: base.latticeId,
    policyRevision: 0,
    geometryRevision: 9,
    kind: 'cell',
    cell: [3, 4],
    ambiguity: 'high',
    thresholdPolicy: { kind: 'effective' },
  };
  expect(await initial.session.observe(spec, initial.generation.document)).toMatchObject({
    kind: 'cell',
    cell: [3, 4],
    threshold: 0.375,
    ambiguity: 'high',
  });
  expect(render.cellCaptures[0].policy.frame.input.selection).toEqual(render.cellCaptures[0].input.selection);
  expect(
    await initial.session.observe(
      { ...spec, thresholdPolicy: { kind: 'explicit', threshold: 0.625 } },
      initial.generation.document,
    ),
  ).toMatchObject({ threshold: 0.625 });
});

test('commands and same-frame view loans continue while one copied controls read remains held', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const initial = await setup(initialMainRecipe(), gate);
  // The replacement was accepted although its controls read is held.
  expect(render.events).toContain('controls-read-start');
  render.events.length = 0;
  render.stages.length = 0;
  let last = initial.loaded;
  for (let step = 0; step < 3; step++) {
    const frame = await initial.session.advance(1 / 60);
    expect(frame.kind).toBe('commit');
    expect(frame.outputs.every((output) => !('summary' in output))).toBe(true);
    expect((await initial.session.draw())?.drawErrors).toEqual([]);
    last = frame;
  }
  expect(last.generation.update).toBe(3);
  expect(render.events.filter((value) => value === 'field-evaluate')).toHaveLength(3);
  expect(render.events).not.toContain('controls-copy');
  for (const staged of render.stages) {
    // Auto is measured on the statistics root (the first), while the view reads its own.
    expect(staged.request.scalarFrame.input.root).toMatchObject({ rootIndex: 0, sampleOffset: 0 });
    expect(staged.root).not.toBe(staged.request.scalarFrame.input.root);
    expect(staged.request.scalarFrame.identity.generation.update).toBeGreaterThan(0);
  }
  release();
  await vi.waitFor(() => expect(observed('scalar-controls').length).toBeGreaterThan(0));
  const held = observed('scalar-controls')[0];
  if (held.kind !== 'scalar-controls') {
    throw Error('Missing held observation');
  }
  expect(held.observation.identity.generation.update).toBe(0);
  // Frames skipped while that read was held are not lost: the latest one is captured once it ends.
  await vi.waitFor(() =>
    expect(
      events.some(
        (event) => event.kind === 'scalar-controls' && event.observation.identity.generation.update === 3,
      ),
    ).toBe(true),
  );
  expect((await initial.session.advance(1 / 60)).generation.update).toBe(4);
});

test('captured controls are delivered without settling or rewinding a pending advance', async () => {
  let releaseControls!: () => void;
  const controls = new Promise<void>((resolve) => {
    releaseControls = resolve;
  });
  const initial = await setup(initialMainRecipe(), controls);
  let releaseDraw!: () => void;
  render.gate = new Promise<void>((resolve) => {
    releaseDraw = resolve;
  });
  const frame = await initial.session.advance(1 / 60);
  let settled = false;
  const drawing = initial.session.draw().then((drawn) => {
    settled = true;
    return drawn;
  });
  releaseControls();
  await vi.waitFor(() => expect(observed('scalar-controls')).toHaveLength(1));
  const delivered = observed('scalar-controls')[0];
  if (delivered.kind !== 'scalar-controls') {
    throw Error('Missing controls');
  }
  expect(delivered.observation.identity.generation.update).toBe(0);
  expect(settled).toBe(false);
  releaseDraw();
  await drawing;
  expect(frame.generation.update).toBe(1);
  expect((await initial.session.setWorkspace(initial.workspace)).generation).toEqual(frame.generation);
});

test('controls map failure never rejects or rolls back an accepted field', async () => {
  const initial = await setup();
  await vi.waitFor(() => expect(observed('scalar-controls').length).toBeGreaterThan(0));
  render.controlsError = Error('Injected observation mapping error');
  const frame = await initial.session.advance(1 / 60);
  expect(frame.kind).toBe('commit');
  await vi.waitFor(() => expect(observed('scalar-controls-error').length).toBeGreaterThan(0));
  const error = observed('scalar-controls-error')[0];
  if (error.kind !== 'scalar-controls-error') {
    throw Error('Missing controls failure');
  }
  expect(error.failure.code).toBe('observation');
  expect(error.identity.generation).toEqual(frame.generation);
  render.controlsError = undefined;
  expect((await initial.session.advance(1 / 60)).generation.update).toBe(2);
});

test('camera and Look reuse resident policy; revision-only freeze and unchanged explicit numbers remain distinct', async () => {
  const initial = await setup();
  await initial.session.advance(1 / 60);
  render.queryCalls.length = 0;
  const workspace = { ...initial.workspace, camera: { x: 0.4, y: 0.5, zoom: 1.2 } };
  await initial.session.setWorkspace(workspace);
  expect(render.queryCalls).toEqual([]);
  const binding = workspace.modes.living.views[0].binding;
  if (binding.kind !== 'scalar') {
    throw Error('Scalar fixture required');
  }
  const channel = scalarChannelKey('living', 0, binding.output);
  const frozen = withViewPolicy(workspace, [0], ({ binding: { policy } }) => ({
    ...policy,
    autoThreshold: false,
    rangeMode: 'manual',
  }));
  await initial.session.setWorkspace(frozen, [{ channel, revision: 7 }]);
  expect(render.queryCalls.at(-1)!.config).toMatchObject({
    autoRange: false,
    autoLevel: false,
    reset: false,
    sceneSeconds: 0,
    applyManualThreshold: false,
    applyManualBounds: false,
  });
  expect(render.queryCalls.at(-1)!.identity.policyRevision).toBe(7);
  await initial.session.setWorkspace(frozen, [
    {
      channel,
      revision: 8,
      threshold: binding.policy.threshold,
    },
  ]);
  expect(render.queryCalls.at(-1)!.config.applyManualThreshold).toBe(true);
  expect(render.queryCalls.at(-1)!.identity.policyRevision).toBe(8);
});

test('disabled hidden Flow does not block advancing the frozen family state', async () => {
  const initial = await setup(withFlow(false));
  const next = await initial.session.advance(1 / 60);
  expect(next.generation.update).toBe(1);
  expect(next.time).toBeCloseTo(1 / 60, 9);
  expect((await initial.session.draw())?.drawErrors).toEqual([]);
});

test('cached analytic preparation follows the actual packed topology when validation-only dependencies disappear', async () => {
  const recipe = initialMainRecipe(),
    hidden = find(initialMainRecipe('orbital-superposition').document.root, 'complex-field');
  if (!hidden) {
    throw Error('Missing hidden complex producer');
  }
  recipe.workspace = withViewLookChanges(recipe.workspace, [0], { shading: 'mix' });
  recipe.document = {
    ...recipe.document,
    root: {
      ...recipe.document.root,
      children: recipe.document.root.children.map((node) =>
        node.id === recipe.workspace.experiments.living && node.kind === 'group'
          ? { ...node, children: [...node.children, { ...hidden, id: 'hidden-complex' }] }
          : node,
      ),
    },
  };
  const initial = await setup(recipe);
  render.stages.length = 0;
  const first = await initial.session.advance(1 / 60);
  await initial.session.draw();
  expect(first.kind).toBe('commit');
  expect(render.stages.at(-1)!.request.analyticDisplay.preparation.params.byteLength).toBe(
    render.preparation.params.byteLength,
  );
  const preparation = render.stages.at(-1)!.request.analyticDisplay.preparation;
  await initial.session.advance(1 / 60);
  await initial.session.draw();
  expect(render.stages.at(-1)!.request.analyticDisplay.preparation).toBe(preparation);
});

test('an executing immutable Painted input is uploaded on advance', async () => {
  const recipe = initialMainRecipe();
  const painted = recipe.document.root.children.find(
    (node) => node.id === recipe.workspace.experiments.painted,
  );
  if (!painted || painted.kind !== 'field') {
    throw Error('Missing Painted fixture');
  }
  const retained = { ...painted, id: 'living-paint' };
  recipe.document = {
    ...recipe.document,
    root: {
      ...recipe.document.root,
      children: recipe.document.root.children.map((node) =>
        node.id === recipe.workspace.experiments.living && node.kind === 'group'
          ? { ...node, children: [...node.children, retained] }
          : node,
      ),
    },
  };
  recipe.workspace = {
    ...recipe.workspace,
    modes: {
      ...recipe.workspace.modes,
      living: {
        ...recipe.workspace.modes.living,
        views: [
          {
            ...recipe.workspace.modes.living.views[0],
            binding: defaultViewBinding({ object: retained.id, kind: 'scalar', output: 'value' }),
          },
        ],
      },
    },
  };
  const initial = await setup(recipe);
  const next = await initial.session.advance(1 / 60);
  expect(next.kind).toBe('commit');
  expect(render.layouts.at(-1)).toMatchObject({
    regions: [expect.objectContaining({ id: retained.id, kind: 'painted' })],
  });
});
