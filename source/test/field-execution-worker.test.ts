import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { nativeWaveInfluenceIds } from '../fields/native-influence';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';
import { advanceSpatialState, type SpatialRuntimeState } from '../runtime/spatial-state';

const render = vi.hoisted(() => ({
  gate: undefined as Promise<void> | undefined,
  gateSurface: undefined as number | undefined,
  layouts: [] as unknown[],
  presented: [] as string[],
  stages: [] as { surface: number; root: unknown; request: any }[],
  stageStarts: [] as { surface: number; raster: any }[],
  renderedRasters: [] as { surface: number; raster: any }[],
  presentedRasters: [] as { surface: number; staged: any; target: any }[],
  events: [] as string[],
  viewsCreated: 0,
  failMix: false,
  allowFlow: false,
  committedParameters: undefined as unknown,
  committedInput: undefined as unknown,
}));
vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule(),
);
vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    let committed: any;
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      async stage() {
        render.events.push('field-stage');
        return {
          parameters: { kind: 'candidate-parameters' },
          spans: new Map<number, unknown>(),
        };
      },
      async stageNativeFrame() {
        render.events.push('field-native-stage');
        return { parameters: {}, spans: new Map<number, unknown>() };
      },
      candidateParameters(candidate: any) {
        return candidate.parameters;
      },
      candidateOutputSpan(candidate: any, rootIndex: number) {
        let span = candidate.spans.get(rootIndex);
        if (!span) {
          span = { rootIndex, sampleOffset: rootIndex * 4 };
          candidate.spans.set(rootIndex, span);
        }
        return span;
      },
      accept(candidate: any) {
        committed = candidate;
        render.committedParameters = candidate.parameters;
        render.events.push('field-accept');
      },
      abort() {},
      committedParameters() {
        return committed?.parameters;
      },
      committedOutput(rootIndex: number) {
        return committed?.spans.get(rootIndex);
      },
      dispose() {},
    };
  },
}));
vi.mock('../runtime/field-webgpu-queries', async () => {
  const { workerScalarFrameMock } = await import('./fixtures/worker-scalar-frame-mock');
  return { createFieldWebGpuQueries: async () => workerScalarFrameMock(render.events) };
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
        render.renderedRasters.push({ surface, raster: request.raster });
        render.events.push('view-render');
        render.presented.push(request.look.shading);
      },
      async renderNative(root: unknown, request: any) {
        return this.render(root, request);
      },
      async stage(root: unknown, request: any) {
        render.stageStarts.push({ surface, raster: request.raster });
        if (render.gateSurface === undefined || render.gateSurface === surface) {
          await render.gate;
        }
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
        render.events.push('view-stage');
        return { shading: request.look.shading, raster: request.raster };
      },
      async present(candidate: { shading: string; raster: any }, target: () => any) {
        const texture = target();
        render.presentedRasters.push({
          surface,
          staged: candidate.raster,
          target: { width: texture.width, height: texture.height },
        });
        if (candidate.raster.width !== texture.width || candidate.raster.height !== texture.height) {
          throw Error('Staged raster does not match the presentation target');
        }
        render.presented.push(candidate.shading);
      },
      abort() {},
      dispose() {},
    };
  },
}));
vi.mock('../runtime/field-webgpu-inputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/field-webgpu-inputs')>()),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    async stage(layout: unknown) {
      render.layouts.push(layout);
      render.events.push('input-stage');
      return { buffer: { kind: 'candidate-input' } };
    },
    candidateBuffer(candidate: any) {
      return candidate.buffer;
    },
    committedBuffer() {
      return render.committedInput;
    },
    accept(candidate: any) {
      render.committedInput = candidate.buffer;
      render.events.push('input-accept');
    },
    abort() {},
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
        stageCount: 0,
        acceptCount: 0,
        resetPasses: 0,
        integrationPasses: 0,
        validationPasses: 0,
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
      async stageReset() {
        return {};
      },
      async stageEdit() {
        return {};
      },
      async stageAdvance() {
        return {};
      },
      candidateMetadata() {
        return metadata;
      },
      candidateOutput() {
        return undefined;
      },
      accept() {
        return metadata;
      },
      abort() {},
      committedMetadata() {
        return metadata;
      },
      committedOutput() {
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
  render.gateSurface = undefined;
  render.layouts.length = 0;
  render.presented.length = 0;
  render.stages.length = 0;
  render.stageStarts.length = 0;
  render.renderedRasters.length = 0;
  render.presentedRasters.length = 0;
  render.events.length = 0;
  render.viewsCreated = 0;
  render.failMix = false;
  render.allowFlow = allowFlow;
  render.committedParameters = undefined;
  render.committedInput = undefined;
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
  if (result.kind === 'result' && result.result.kind === 'frame-submitted') {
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
  if (advanced.kind === 'result' && advanced.result.kind === 'frame-submitted') {
    expect(advanced.result.generation).toMatchObject({ document: initial.generation.document, tick: 1 });
    expect(advanced.result.time).toBe(1 / 60);
  }
});

test('replacement grants accept exact candidate custom bytes and reject mismatches atomically', async () => {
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
    expect(rejected.failure.message).toContain(`does not match candidate '${approvedId}'`);
  }
});

test('worker spatial edit continues motion, replays at the retained tick, and rejects invalid candidates atomically', async () => {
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
    if (
      value.kind !== 'result' ||
      value.result.kind !== (command.kind === 'advance' ? 'frame-submitted' : 'commit')
    ) {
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
  if (!evolved || evolved.kind !== 'frame-submitted') {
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

test('a resize during staged workspace presentation uses the captured raster then redraws the latest size', async () => {
  const initial = await setup();
  send({ kind: 'attach-view', session: 1, id: 2, surface: 'comparison', canvas: presentationCanvas() });
  expect((await reply(2)).kind).toBe('view-ready');
  await vi.waitFor(() => expect(render.events.filter((event) => event === 'view-render')).toHaveLength(2));

  render.stageStarts.length = 0;
  render.presentedRasters.length = 0;
  render.renderedRasters.length = 0;
  let releaseStage!: () => void;
  render.gate = new Promise<void>((resolve) => {
    releaseStage = resolve;
  });
  render.gateSurface = 1;
  const workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'living' as const },
    modes: {
      ...initial.workspace.modes,
      living: {
        ...initial.workspace.modes.living,
        comparison: initial.workspace.modes.living.primary,
      },
    },
    camera: { ...initial.workspace.camera, x: initial.workspace.camera.x + 0.01 },
  };
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'workspace', workspace },
  });
  await vi.waitFor(() => expect(render.stageStarts).toHaveLength(2));
  send({
    kind: 'resize-view',
    session: 1,
    surface: 'comparison',
    revision: 1,
    raster: { cssWidth: 180, cssHeight: 140, width: 360, height: 280 },
  });
  releaseStage();

  const result = await reply(3);
  expect(result.kind).toBe('result');
  if (result.kind !== 'result' || result.result.kind !== 'workspace') {
    throw Error('Expected the workspace candidate to commit');
  }
  expect(result.result.drawErrors).toEqual([]);
  expect(result.result.submittedViews?.find((view) => view.surface === 'comparison')?.revision).toBe(0);
  expect(render.presentedRasters).toHaveLength(2);
  expect(
    render.presentedRasters.every(
      ({ staged, target }) => staged.width === target.width && staged.height === target.height,
    ),
  ).toBe(true);
  await vi.waitFor(() =>
    expect(
      render.renderedRasters.some(
        ({ surface, raster }) => surface === 1 && raster.width === 360 && raster.height === 280,
      ),
    ).toBe(true),
  );
  await vi.waitFor(() =>
    expect(
      replies.some(
        (value) =>
          value.kind === 'view-submitted' &&
          value.view.surface === 'comparison' &&
          value.view.revision === 1 &&
          value.view.raster.width === 360 &&
          value.view.raster.height === 280,
      ),
    ).toBe(true),
  );
});

test('failed Source colors staging rejects without relabelling the retained workspace', async () => {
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
  expect(failed.kind).toBe('rejected');
  if (failed.kind === 'rejected') {
    expect(failed.generation).toEqual(initial.generation);
    expect(failed.failure.message).toContain('Injected Source colors view failure');
  }
  render.failMix = false;
  render.presented.length = 0;
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const advanced = await reply(3);
  expect(advanced.kind).toBe('result');
  if (advanced.kind === 'result' && advanced.result.kind === 'frame-submitted') {
    expect(advanced.result.drawErrors).toEqual([]);
    expect(advanced.result.time).toBe(1 / 60);
  }
  expect(render.presented).toEqual([initial.workspace.modes.living.look.shading]);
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

test('Source colors stages both views with candidate then accepted field/input loans', async () => {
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
  const candidate = await reply(3);
  expect(candidate.kind).toBe('result');
  if (candidate.kind !== 'result' || candidate.result.kind !== 'workspace') {
    throw Error('Expected Source colors workspace candidate to commit');
  }
  expect(candidate.result.drawErrors).toEqual([]);
  expect(candidate.result.generation).toEqual(initial.generation);
  const candidateAvailability = candidate.result.outputs.map(({ descriptor, appearanceAvailability }) => [
    descriptor.ref.object,
    appearanceAvailability,
  ]);
  expect(candidateAvailability).toEqual([
    [primary.output.object, { sourceColors: null, wavePhase: expect.any(String) }],
    [comparison.output.object, { sourceColors: null, wavePhase: expect.any(String) }],
  ]);
  const candidateViews = [...render.stages];
  expect(candidateViews.map(({ surface }) => surface)).toEqual([0, 1]);
  expect(render.events.indexOf('view-stage')).toBeGreaterThan(render.events.indexOf('input-stage'));
  expect(render.events.lastIndexOf('view-stage')).toBeLessThan(render.events.indexOf('field-accept'));
  expect(render.events.lastIndexOf('view-stage')).toBeLessThan(render.events.indexOf('input-accept'));
  for (const { root, request } of candidateViews) {
    const analytic = request.analyticDisplay;
    expect(analytic.root).toBe(root);
    expect(analytic.parameters).toBe(render.committedParameters);
    expect(analytic.inputs).toBe(render.committedInput);
    expect(analytic.sources).toHaveLength(1);
    expect(analytic.sources[0].id).toBe(request.output.object);
  }
  expect(candidateViews.map(({ request }) => request.analyticDisplay.sources[0].id)).toEqual([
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
  ).toEqual(candidateAvailability);
  expect(render.events).not.toContain('field-stage');
  expect(render.events).not.toContain('input-stage');
  for (const { root, request } of render.stages) {
    expect(request.analyticDisplay.root).toBe(root);
    expect(request.analyticDisplay.parameters).toBe(render.committedParameters);
    expect(request.analyticDisplay.inputs).toBe(render.committedInput);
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
  expect(render.events).not.toContain('field-stage');
  expect(render.stages).toHaveLength(2);
  for (const { root, request } of render.stages) {
    expect(request.look.shading).toBe('phase');
    expect(request.analyticDisplay.root).toBe(root);
    expect(request.analyticDisplay.parameters).toBe(render.committedParameters);
    expect(request.analyticDisplay.inputs).toBe(render.committedInput);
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
