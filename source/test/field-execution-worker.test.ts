import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { nativeWaveInfluenceIds } from '../fields/native-influence';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';
import { advanceSpatialState, type SpatialRuntimeState } from '../runtime/spatial-state';

const render = vi.hoisted(() => ({
  gate: undefined as Promise<void> | undefined,
  layouts: [] as unknown[],
  presented: [] as string[],
  stages: [] as { surface: number; root: unknown; request: any }[],
  events: [] as string[],
  viewsCreated: 0,
  failMix: false,
  allowFlow: false,
  parameters: { kind: 'parameters' },
  input: { kind: 'input' },
}));
vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule(),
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
  const { workerScalarFrameMock } = await import('./fixtures/worker-scalar-frame-mock');
  return {
    validateScalarFrameConfig: () => undefined,
    createFieldWebGpuQueries: async () => workerScalarFrameMock(render.events),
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
      return render.input;
    },
    dispose() {},
  }),
}));
vi.mock('../runtime/flow-webgpu', () => ({
  createFlowWebGpu: () => {
    if (!render.allowFlow) {
      throw Error('No Flow in this scheduling fixture');
    }
    const metadata = {
      definition: {},
      frame: {},
      samples: 17,
      enabled: true,
      time: 0,
      serial: 1,
      initialized: true,
      particleEffect: 'reset',
    };
    return {
      stats: {
        resetPasses: 0,
        integrationPasses: 0,
        compileCount: 0,
        parameterUploadBytes: 0,
        readbackBytes: 0,
        liveBuffers: 0,
        liveBufferBytes: 0,
        peakBufferBytes: 0,
        livePipelines: 0,
        nativeCpuSamples: 0,
        particleReadbackBytes: 0,
        trailBytes: 0,
      },
      async reset() {},
      async edit() {},
      async advance() {},
      metadata() {
        return metadata;
      },
      output() {
        return undefined;
      },
      dispose() {},
    };
  },
}));

let owner: {
  onmessage?: (event: { data: FieldSessionRequest }) => void;
  postMessage: (reply: FieldSessionReply) => void;
  close: () => void;
};
const replies: FieldSessionReply[] = [];
afterEach(() => {
  owner?.onmessage?.({ data: { kind: 'dispose', session: 1 } });
  vi.unstubAllGlobals();
});
const send = (data: FieldSessionRequest) => owner.onmessage!({ data });
function presentationCanvas(): OffscreenCanvas {
  const canvas = { width: 96, height: 96 };
  return Object.assign(canvas, {
    getContext() {
      return {
        configure() {},
        unconfigure() {},
        getCurrentTexture: () => ({ width: canvas.width, height: canvas.height }),
      };
    },
  }) as unknown as OffscreenCanvas;
}
async function reply(id: number) {
  await vi.waitFor(() => expect(replies.some((reply) => 'id' in reply && reply.id === id)).toBe(true));
  return replies.find((reply) => 'id' in reply && reply.id === id)!;
}
async function setup(recipe = initialMainRecipe(), allowFlow = false) {
  vi.resetModules();
  replies.length = 0;
  render.gate = undefined;
  render.layouts.length = 0;
  render.presented.length = 0;
  render.stages.length = 0;
  render.events.length = 0;
  render.viewsCreated = 0;
  render.failMix = false;
  render.allowFlow = allowFlow;
  owner = {
    postMessage: (reply) => {
      replies.push(reply);
    },
    close() {},
  };
  vi.stubGlobal('self', owner);
  // This is a worker entry, not a DOM library; its source has a separate strict worker typecheck.
  const workerEntry = '../runtime/field-execution-worker';
  await import(workerEntry);
  const initial = {
    ...recipe,
    workspace: { ...recipe.workspace, preferredAnalysisSamples: 17 },
  };
  const canvas = presentationCanvas();
  send({ kind: 'init', session: 1, canvas });
  await vi.waitFor(() => expect(replies.at(-1)?.kind).toBe('ready'));
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: { kind: 'replace', ...initial, activateCustomCode: false },
  });
  const accepted = await reply(1);
  if (accepted.kind !== 'result' || accepted.result.kind !== 'commit') {
    throw Error('Fixture replacement failed');
  }
  return { ...initial, generation: accepted.result.generation };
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
  throw Error(`Missing worker fixture object '${id}'`);
}

function movingRecipe(): {
  document: FieldDocument;
  workspace: ReturnType<typeof initialMainRecipe>['workspace'];
} {
  const initial = initialMainRecipe(),
    id = initial.workspace.experiments.scalarAggregate;
  if (!id) {
    throw Error('Worker fixture requires a scalar aggregate');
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

test('a command arriving during asynchronous resize drawing is retained and runs once', async () => {
  const initial = await setup();
  let release!: () => void;
  render.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  send({
    kind: 'resize-view',
    session: 1,
    surface: 'primary',
    revision: 1,
    raster: { cssWidth: 200, cssHeight: 200, width: 200, height: 200 },
  });
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const early = replies.filter((reply) => 'id' in reply && reply.id === 2);
  release();
  const result = await reply(2);
  expect(early).toEqual([]);
  expect(result.kind).toBe('result');
  if (result.kind === 'result' && result.result.kind === 'commit') {
    expect(result.result.time).toBe(1 / 60);
  }
  expect(replies.filter((reply) => 'id' in reply && reply.id === 2)).toHaveLength(1);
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
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: {
      kind: 'edit',
      operations: [
        { kind: 'patch-spatial-transform', target: targetId, patch: { frame: { x: target.frame.x } } },
      ],
      activateCustomCode: false,
      workspace: paintedWorkspace,
      spatialReplay: 'restart-affected',
    },
  });
  const rejected = await reply(2);
  expect(rejected.kind).toBe('rejected');
  if (rejected.kind === 'rejected') {
    expect(rejected.generation).toEqual(initial.generation);
    expect(rejected.failure.message).toContain(`Spatial target '${targetId}' is outside active 'painted'`);
  }

  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const advanced = await reply(3);
  expect(advanced.kind).toBe('result');
  if (advanced.kind === 'result' && advanced.result.kind === 'commit') {
    expect(advanced.result.generation).toMatchObject({ document: initial.generation.document, tick: 1 });
    expect(advanced.result.time).toBe(1 / 60);
  }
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
    throw Error('Worker fixture needs two Living fields');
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
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: {
      kind: 'replace',
      document: reviewed,
      workspace: paintedWorkspace,
      activateCustomCode: false,
      customCodeGrants: [{ id: approvedId, code: '(x, y, t) => 0.25' }],
    },
  });
  const accepted = await reply(2);
  expect(accepted.kind).toBe('result');
  if (accepted.kind !== 'result' || accepted.result.kind !== 'commit') {
    throw Error('Expected exact replacement grant to be accepted');
  }

  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: accepted.result.generation,
    command: { kind: 'workspace', workspace: initial.workspace },
  });
  const unreviewed = await reply(3);
  expect(unreviewed.kind).toBe('rejected');
  if (unreviewed.kind === 'rejected') {
    expect(unreviewed.generation).toEqual(accepted.result.generation);
    expect(unreviewed.failure.message).toContain('requires explicit activation');
  }

  const changed = applyFieldEdits(reviewed, [
    {
      kind: 'patch-scalar-influence',
      targets: [approvedId],
      patch: { customCode: '(x, y, t) => 0.75' },
    },
  ]).document;
  send({
    kind: 'command',
    session: 1,
    id: 4,
    basis: accepted.result.generation,
    command: {
      kind: 'replace',
      document: changed,
      workspace: paintedWorkspace,
      activateCustomCode: false,
      customCodeGrants: [{ id: approvedId, code: '(x, y, t) => 0.25' }],
    },
  });
  const rejected = await reply(4);
  expect(rejected.kind).toBe('rejected');
  if (rejected.kind === 'rejected') {
    expect(rejected.generation).toEqual(accepted.result.generation);
    expect(rejected.failure.message).toContain(`does not match replacement '${approvedId}'`);
  }
});

test('worker spatial edit continues motion, replays at the retained tick, and rejects an invalid edit', async () => {
  const initial = await setup(movingRecipe()),
    targetId = initial.workspace.experiments.scalarAggregate!,
    authored = findObject(initial.document.root, targetId);
  let basis = initial.generation,
    current: Extract<FieldSessionReply, { kind: 'result' }>['result'] | undefined;
  const nextCommit = async (
    id: number,
    command: Extract<FieldSessionRequest, { kind: 'command' }>['command'],
  ) => {
    send({ kind: 'command', session: 1, id, basis, command });
    const value = await reply(id);
    if (value.kind !== 'result' || value.result.kind !== 'commit') {
      throw Error(`Expected committed worker command ${id}`);
    }
    basis = value.result.generation;
    current = value.result;
    return value.result;
  };
  for (let id = 2; id < 17; id++) {
    await nextCommit(id, { kind: 'advance', ticks: 6 });
  }
  const evolved = current;
  if (!evolved || evolved.kind !== 'commit') {
    throw Error('Missing evolved worker state');
  }
  expect(evolved.time).toBe(1.5);
  const endpoint = authored.frame.x + 0.04;
  const wanderEndpoint = authored.wander!.cx + 0.04;
  const moved = await nextCommit(17, {
    kind: 'edit',
    operations: [
      {
        kind: 'patch-spatial-transform',
        target: targetId,
        patch: { frame: { x: endpoint }, wanderCenter: { cx: wanderEndpoint, cy: authored.wander!.cy } },
      },
    ],
    activateCustomCode: false,
  });
  expect(moved.generation.tick).toBe(90);
  expect(moved.time).toBe(evolved.time);
  expect(moved.poses[targetId].frame.x).toBe(evolved.poses[targetId].frame.x + (endpoint - authored.frame.x));
  expect(moved.poses[targetId].velocity).toEqual(evolved.poses[targetId].velocity);

  const replayed = await nextCommit(18, {
    kind: 'edit',
    operations: [
      {
        kind: 'patch-spatial-transform',
        target: targetId,
        patch: {
          frame: { x: authored.frame.x },
          wanderCenter: { cx: authored.wander!.cx, cy: authored.wander!.cy },
        },
      },
    ],
    activateCustomCode: false,
    spatialReplay: 'restart-affected',
  });
  expect(replayed.generation.tick).toBe(90);
  expect(replayed.time).toBe(1.5);
  expect(replayed.poses[targetId].frame).toEqual(authored.frame);
  expect(replayed.poses[targetId].velocity).toEqual(authored.initialVelocity);
  expect(replayed.poses[targetId].motionEpochTick).toBe(90);

  const replayState: SpatialRuntimeState = {
    tick: replayed.generation.tick,
    time: replayed.time,
    poses: replayed.poses,
  };
  const expectedNext = advanceSpatialState(
    initial.document.root as never,
    replayState,
    undefined,
    initial.workspace.experiments.living,
  );
  send({
    kind: 'command',
    session: 1,
    id: 19,
    basis,
    command: {
      kind: 'edit',
      operations: [
        {
          kind: 'patch-spatial-transform',
          target: targetId,
          patch: { wanderCenter: { cx: 0.95, cy: authored.wander!.cy } },
        },
      ],
      activateCustomCode: false,
    },
  });
  const failed = await reply(19);
  expect(failed.kind).toBe('rejected');
  if (failed.kind === 'rejected') {
    expect(failed.generation).toEqual(replayed.generation);
  }

  const advanced = await nextCommit(20, { kind: 'advance', ticks: 1 });
  expect(advanced.generation.document).toBe(replayed.generation.document);
  expect(advanced.generation.tick).toBe(91);
  expect(advanced.time).toBe(91 / 60);
  expect(advanced.poses).toEqual(expectedNext.poses);
});

test('comparison attachment waits for active field execution rather than rejecting the transferred canvas', async () => {
  const initial = await setup();
  let release!: () => void;
  render.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const canvas = presentationCanvas();
  send({ kind: 'attach-view', session: 1, id: 3, surface: 'comparison', canvas });
  const early = replies.filter((value) => 'id' in value && value.id === 3);
  release();
  expect(early).toEqual([]);
  expect((await reply(2)).kind).toBe('result');
  expect((await reply(3)).kind).toBe('view-ready');
  expect(replies.filter((value) => 'id' in value && value.id === 3)).toHaveLength(1);
});

test('a failed Source colors draw is a draw error on the accepted workspace, not a rejection', async () => {
  const initial = await setup();
  render.failMix = true;
  const workspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: {
        ...initial.workspace.modes.living,
        look: { ...initial.workspace.modes.living.look, shading: 'mix' as const },
      },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'workspace', workspace },
  });
  const failed = await reply(2);
  if (failed.kind !== 'result' || failed.result.kind !== 'workspace') {
    throw Error(`Expected an accepted workspace, got ${JSON.stringify(failed)}`);
  }
  expect(failed.result.generation).toEqual(initial.generation);
  expect(failed.result.drawErrors).toEqual([
    expect.objectContaining({ message: expect.stringContaining('Injected Source colors view failure') }),
  ]);
  render.failMix = false;
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const advanced = await reply(3);
  if (advanced.kind !== 'result' || advanced.result.kind !== 'commit') {
    throw Error(`Expected an advance, got ${JSON.stringify(advanced)}`);
  }
  expect(advanced.result.drawErrors).toEqual([]);
  expect(advanced.result.time).toBe(1 / 60);
});

test('Painted cannot advance the shared simulation clock', async () => {
  const initial = await setup();
  const workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' as const },
  };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'workspace', workspace },
  });
  expect((await reply(2)).kind).toBe('result');
  expect(render.layouts[0]).toMatchObject({ bindings: [], regions: [], byteLength: 4 });
  expect(render.layouts.at(-1)).toMatchObject({
    byteLength: 16,
    regions: [expect.objectContaining({ id: '$painted', kind: 'painted', samples: 2, values: [1, 0, 0, 1] })],
  });
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const result = await reply(3);
  expect(result.kind).toBe('rejected');
  if (result.kind === 'rejected') {
    expect(result.failure.message).toMatch(/Painted.*clock/);
    expect(result.generation).toEqual(initial.generation);
  }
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
  const primary = {
    kind: 'scalar' as const,
    output: { object: fields[0].id, kind: 'scalar' as const, output: 'value' as const },
  };
  let id = 2;
  for (const shading of ['heatmap', 'solid', 'shadingNone', 'direction'] as const) {
    render.stages.length = 0;
    const workspace = {
      ...initial.workspace,
      modes: {
        ...initial.workspace.modes,
        living: { ...living, primary, look: { ...living.look, shading } },
      },
    };
    send({
      kind: 'command',
      session: 1,
      id,
      basis: initial.generation,
      command: { kind: 'workspace', workspace },
    });
    expect((await reply(id)).kind).toBe('result');
    id++;
    expect(render.stages.length).toBeGreaterThan(0);
    for (const { request } of render.stages) {
      expect(request.look.shading).toBe(shading);
      expect(request.analyticDisplay).toBeDefined();
    }
  }
});

test.each(['field-vortex', 'orbital-superposition'])('%s routes its view through art', async (scene) => {
  await setup(initialMainRecipe(scene), true);
  expect(render.stages.length).toBeGreaterThan(0);
  for (const { request } of render.stages) {
    expect(request.analyticDisplay).toBeDefined();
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
  const canvas = presentationCanvas();
  send({ kind: 'attach-view', session: 1, id: 2, surface: 'comparison', canvas });
  expect((await reply(2)).kind).toBe('view-ready');
  expect(render.viewsCreated).toBe(2);
  render.stages.length = 0;
  render.events.length = 0;

  const primary = {
      kind: 'scalar' as const,
      output: { object: primarySource.id, kind: 'scalar' as const, output: 'value' as const },
    },
    comparison = {
      kind: 'scalar' as const,
      output: { object: comparisonSource.id, kind: 'scalar' as const, output: 'value' as const },
    },
    workspace = {
      ...initial.workspace,
      modes: {
        ...initial.workspace.modes,
        living: {
          ...initial.workspace.modes.living,
          primary,
          comparison,
          look: { ...initial.workspace.modes.living.look, shading: 'mix' as const },
        },
      },
    };
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'workspace', workspace },
  });
  const first = await reply(3);
  expect(first.kind).toBe('result');
  if (first.kind !== 'result' || first.result.kind !== 'workspace') {
    throw Error('Expected Source colors workspace to commit');
  }
  expect(first.result.drawErrors).toEqual([]);
  expect(first.result.generation).toEqual(initial.generation);
  const availability = first.result.outputs.map(({ descriptor, appearanceAvailability }) => [
    descriptor.ref.object,
    appearanceAvailability,
  ]);
  expect(availability).toEqual([
    [primary.output.object, { sourceColors: null, wavePhase: expect.any(String) }],
    [comparison.output.object, { sourceColors: null, wavePhase: expect.any(String) }],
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
  const recoloredLook = { ...workspace.modes.living.look, mixMode: 'screen' as const };
  send({
    kind: 'command',
    session: 1,
    id: 4,
    basis: initial.generation,
    command: {
      kind: 'workspace',
      workspace: {
        ...workspace,
        camera: { x: 0.4, y: 0.6, zoom: 1.5 },
        modes: { ...workspace.modes, living: { ...workspace.modes.living, look: recoloredLook } },
      },
    },
  });
  const accepted = await reply(4);
  expect(accepted.kind).toBe('result');
  if (accepted.kind !== 'result' || accepted.result.kind !== 'workspace') {
    throw Error('Expected accepted Source colors recolor');
  }
  expect(accepted.result.generation).toEqual(initial.generation);
  expect(
    accepted.result.outputs.map(({ descriptor, appearanceAvailability }) => [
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
  send({
    kind: 'command',
    session: 1,
    id: 5,
    basis: initial.generation,
    command: {
      kind: 'workspace',
      workspace: {
        ...workspace,
        modes: {
          ...workspace.modes,
          living: {
            ...workspace.modes.living,
            look: { ...workspace.modes.living.look, shading: 'phase' as const },
          },
        },
      },
    },
  });
  const phase = await reply(5);
  expect(phase.kind).toBe('result');
  if (phase.kind === 'result' && phase.result.kind === 'workspace') {
    expect(phase.result.generation).toEqual(initial.generation);
    expect(phase.result.drawErrors).toEqual([]);
  }
  expect(render.events).not.toContain('field-evaluate');
  expect(render.stages).toHaveLength(2);
  for (const { root, request } of render.stages) {
    expect(request.look.shading).toBe('phase');
    expect(request.analyticDisplay.root).toBe(root);
    expect(request.analyticDisplay.parameters).toBe(render.parameters);
    expect(request.analyticDisplay.inputs).toBe(render.input);
  }
});

test('phase analytic payload maps selected native wave leaves and ancestor gain words', async () => {
  const initial = await setup(initialMainRecipe('standing-waves')),
    workspace = {
      ...initial.workspace,
      modes: {
        ...initial.workspace.modes,
        living: {
          ...initial.workspace.modes.living,
          look: { ...initial.workspace.modes.living.look, shading: 'phase' as const },
        },
      },
    };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'workspace', workspace },
  });
  const response = await reply(2);
  expect(response.kind).toBe('result');
  if (response.kind !== 'result' || response.result.kind !== 'workspace') {
    throw Error('Expected phase workspace result');
  }
  expect(response.result.outputs[0].appearanceAvailability).toEqual({ sourceColors: null, wavePhase: null });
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
  const orbital = replies.find((item) => 'id' in item && item.id === 1);
  if (orbital?.kind !== 'result' || orbital.result.kind !== 'commit') {
    throw Error('Expected orbital scene commit');
  }
  const outputs = orbital.result.outputs,
    complex = outputs.find(({ descriptor }) => descriptor.ref.kind === 'complex'),
    projected = outputs.find(
      ({ descriptor }) =>
        descriptor.ref.kind === 'scalar' && descriptor.reconstruction.kind === 'after-reconstruction',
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
        primary: {
          kind: 'scalar' as const,
          output: { object: aggregate, kind: 'scalar' as const, output: 'value' as const },
        },
      },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'workspace', workspace: aggregateWorkspace },
  });
  const aggregateResult = await reply(2);
  if (aggregateResult.kind !== 'result' || aggregateResult.result.kind !== 'workspace') {
    throw Error('Expected native aggregate workspace result');
  }
  const aggregateOutput = aggregateResult.result.outputs.find(
    ({ descriptor }) => descriptor.ref.object === aggregate,
  );
  expect(aggregateOutput?.appearanceAvailability?.sourceColors).toMatch(
    /Source-color attribution is undefined.*coherent-amplitude/,
  );
});

test('appearance availability gives explicit vector rejection reasons', async () => {
  await setup(initialMainRecipe('field-vortex'), true);
  const vectorScene = replies.find((item) => 'id' in item && item.id === 1);
  if (vectorScene?.kind !== 'result' || vectorScene.result.kind !== 'commit') {
    throw Error('Expected vector scene commit');
  }
  const vector = vectorScene.result.outputs.find(({ descriptor }) => descriptor.ref.kind === 'vector');
  expect(vector?.appearanceAvailability).toEqual({
    sourceColors: 'Source colors require an eligible native scalar influence root.',
    wavePhase: 'Wave phase shading requires a native scalar influence field.',
  });
});
