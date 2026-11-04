import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import type { FieldGeneration } from '../model/field-generation';
import type {
  FieldSessionPublication,
  FieldSessionObserveSpec,
  FieldSessionReply,
  FieldSessionRequest,
} from '../runtime/field-session-protocol';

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
  controlsGate: undefined as Promise<void> | undefined,
  controlsError: undefined as Error | undefined,
  observationGate: undefined as Promise<void> | undefined,
  observationError: undefined as Error | undefined,
  sampleCaptures: [] as any[],
  cellCaptures: [] as any[],
  rejectStrict: false,
  rejectFlow: false,
  rejectFlowAccept: false,
  nativePreparation: undefined as any,
  queryCalls: [] as { input: any; config: any; identity: any; prior?: any }[],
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
        if (render.rejectStrict) {
          throw Error('Injected strict field rejection');
        }
        return {
          parameters: { kind: 'candidate-parameters' },
          spans: new Map<number, unknown>(),
        };
      },
      async stageNativeFrame(preparation: any) {
        render.nativePreparation = preparation;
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
      abort() {
        render.events.push('field-abort');
      },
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
  return {
    createFieldWebGpuQueries: async () => {
      const query = workerScalarFrameMock(render.events);
      const native = query.updateNativeScalarFrame.bind(query),
        stage = query.stageScalarFrame.bind(query),
        read = query.readCapture.bind(query);
      query.updateNativeScalarFrame = async (prior, input, config, identity) => {
        render.queryCalls.push({ input, config, identity, prior });
        return native(prior, input, config, identity);
      };
      query.stageScalarFrame = async (input, config, identity, prior) => {
        render.queryCalls.push({ input, config, identity, prior });
        return stage(input, config, identity, prior);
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
        async captureSamples(input: any, points: any, coordinates: any) {
          render.events.push('samples-copy');
          const capture = { input, points: structuredClone(points), coordinates };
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
        render.renderedRasters.push({ surface, raster: request.raster });
        render.events.push('view-render');
        render.presented.push(request.look.shading);
      },
      async renderNative(root: unknown, request: any) {
        render.events.push('view-native');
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
    abort() {
      render.events.push('input-abort');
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
        render.events.push('flow-advance');
        if (render.rejectFlow) {
          throw Error('Injected Flow rejection');
        }
        return {};
      },
      candidateMetadata() {
        return metadata;
      },
      candidateOutput() {
        return undefined;
      },
      accept() {
        if (render.rejectFlowAccept) {
          throw Error('flow accept failed');
        }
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
const replies: FieldSessionReply[] = [],
  ports: MessagePort[] = [];
afterEach(() => {
  owner?.onmessage?.({ data: { kind: 'dispose', session: 1 } });
  for (const port of ports.splice(0)) {
    port.close();
  }
  vi.unstubAllGlobals();
});
const send = (data: FieldSessionRequest) => owner.onmessage!({ data });
async function reply(id: number) {
  await vi.waitFor(() => expect(replies.some((value) => 'id' in value && value.id === id)).toBe(true));
  return replies.find((value) => 'id' in value && value.id === id)!;
}
function canvas(): OffscreenCanvas {
  const dimensions = { width: 96, height: 96 };
  return Object.assign(dimensions, {
    getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => ({ ...dimensions }) }),
  }) as unknown as OffscreenCanvas;
}
async function setup(recipe = initialMainRecipe(), gate?: Promise<void>, allowFlow = false, custom = false) {
  vi.resetModules();
  replies.length = 0;
  render.events.length = 0;
  render.stages.length = 0;
  render.stageStarts.length = 0;
  render.queryCalls.length = 0;
  render.layouts.length = 0;
  render.presented.length = 0;
  render.viewsCreated = 0;
  render.gate = undefined;
  render.gateSurface = undefined;
  render.failMix = false;
  render.controlsGate = gate;
  render.controlsError = undefined;
  render.observationGate = undefined;
  render.observationError = undefined;
  render.sampleCaptures.length = 0;
  render.cellCaptures.length = 0;
  render.rejectStrict = false;
  render.rejectFlowAccept = false;
  render.rejectFlow = false;
  render.allowFlow = allowFlow;
  owner = {
    postMessage(value) {
      replies.push(value);
      if (value.kind === 'result') {
        render.events.push(`ack:${value.id}`);
      }
      if (value.kind === 'need-custom') {
        const channel = new MessageChannel();
        ports.push(channel.port1, channel.port2);
        channel.port2.onmessage = (event) => {
          const request = event.data;
          const inputs = request.inputs.map((definition: { id: string }) => ({
            id: definition.id,
            values: new Float32Array(request.samples ** 2).fill(0.25),
          }));
          channel.port2.postMessage(
            { kind: 'result', id: request.id, generation: request.generation, inputs },
            inputs.map((item: { values: Float32Array }) => item.values.buffer),
          );
        };
        channel.port2.start();
        queueMicrotask(() =>
          send({ kind: 'custom-port', session: 1, connection: value.connection, port: channel.port1 }),
        );
      }
    },
    close() {},
  };
  vi.stubGlobal('self', owner);
  const entry = '../runtime/field-execution-worker';
  await import(entry);
  send({ kind: 'init', session: 1, canvas: canvas() });
  await vi.waitFor(() => expect(replies.some((value) => value.kind === 'ready')).toBe(true));
  const initial = { ...recipe, workspace: { ...recipe.workspace, preferredAnalysisSamples: 17 } };
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: { kind: 'replace', ...initial, activateCustomCode: custom },
  });
  const loaded = await reply(1);
  if (loaded.kind !== 'result' || loaded.result.kind !== 'commit') {
    throw Error(`Fixture replacement failed: ${JSON.stringify(loaded)}`);
  }
  return { ...initial, generation: loaded.result.generation };
}
async function advance(id: number, basis: FieldGeneration): Promise<FieldSessionPublication> {
  send({ kind: 'command', session: 1, id, basis, command: { kind: 'advance', ticks: 1 } });
  const value = await reply(id);
  if (
    value.kind !== 'result' ||
    (value.result.kind !== 'commit' && value.result.kind !== 'frame-submitted')
  ) {
    throw Error(`Missing frame: ${JSON.stringify(value)}`);
  }
  return value.result;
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
function withCustom() {
  const recipe = initialMainRecipe();
  let changed = false;
  function visit(node: FieldObjectDefinition): FieldObjectDefinition {
    if (!changed && node.kind === 'field' && node.producer.kind === 'influence') {
      changed = true;
      return { ...node, producer: { ...node.producer, formula: 'custom', code: '() => .25' } };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(visit) } : node;
  }
  recipe.document = { ...recipe.document, root: visit(recipe.document.root) as FieldGroupDefinition };
  return recipe;
}

function observationSpec(initial: Awaited<ReturnType<typeof setup>>): FieldSessionObserveSpec {
  const output = initial.workspace.modes.living.primary.output;
  const loaded = replies.find((value) => value.kind === 'result' && value.id === 1);
  if (loaded?.kind !== 'result' || loaded.result.kind !== 'commit') {
    throw Error('Missing initial commit');
  }
  const descriptor = loaded.result.outputs.find(
    (entry) => entry.descriptor.ref.object === output.object,
  )!.descriptor;
  return {
    kind: 'samples',
    output,
    latticeId: descriptor.lattice.id,
    policyRevision: 0,
    geometryRevision: 7,
    coordinates: 'lattice',
    points: Array.from({ length: 289 }, (_, i) => [i % 17, Math.floor(i / 17)] as const),
  };
}

test('a failed private reactivation retains the dormant GPU policy token for the next stage', async () => {
  const recipe = initialMainRecipe();
  recipe.workspace = {
    ...recipe.workspace,
    modes: {
      ...recipe.workspace.modes,
      living: {
        ...recipe.workspace.modes.living,
        look: { ...recipe.workspace.modes.living.look, shading: 'mix' },
      },
    },
  };
  const initial = await setup(recipe);
  const inactive = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' as const },
  };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'workspace', workspace: inactive },
  });
  expect(await reply(2)).toMatchObject({ kind: 'result', result: { kind: 'workspace' } });
  expect(render.events).toContain('scalar-detach');
  render.failMix = true;
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'workspace', workspace: initial.workspace },
  });
  expect(await reply(3)).toMatchObject({ kind: 'rejected' });
  const retained = render.queryCalls.at(-1)!.prior;
  expect(retained.kind).toBe('dormant');
  expect(render.events).toContain('scalar-abort');
  render.failMix = false;
  send({
    kind: 'command',
    session: 1,
    id: 4,
    basis: initial.generation,
    command: { kind: 'workspace', workspace: initial.workspace },
  });
  expect(await reply(4)).toMatchObject({ kind: 'result', result: { kind: 'workspace' } });
  expect(render.queryCalls.at(-1)!.prior).toBe(retained);
  expect(render.queryCalls.at(-1)!.config.reset).toBe(false);
});

test('whole replacement releases dormant policy ownership and initializes fresh state', async () => {
  const initial = await setup();
  const inactive = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'painted' as const },
  };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'workspace', workspace: inactive },
  });
  expect(await reply(2)).toMatchObject({ kind: 'result' });
  render.events.length = 0;
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: {
      kind: 'replace',
      document: initial.document,
      workspace: initial.workspace,
      activateCustomCode: false,
    },
  });
  expect(await reply(3)).toMatchObject({ kind: 'result', result: { kind: 'commit' } });
  expect(render.events).toContain('scalar-policy-release');
  expect(render.queryCalls.at(-1)!.prior).toBeUndefined();
  expect(render.queryCalls.at(-1)!.config.reset).toBe(true);
});

test('whole-plan observation maps independently while native advances continue, retaining the captured stamp', async () => {
  const initial = await setup();
  let release!: () => void;
  render.observationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spec = observationSpec(initial);
  send({ kind: 'observe', session: 1, id: 2, basisDocument: initial.generation.document, spec });
  await vi.waitFor(() => expect(render.events).toContain('samples-read'));
  const frame = await advance(3, initial.generation);
  expect(frame.generation.tick).toBe(1);
  send({ kind: 'observe', session: 1, id: 4, basisDocument: initial.generation.document, spec });
  expect(await reply(4)).toMatchObject({ kind: 'observation-error', failure: { code: 'busy' } });
  expect(render.sampleCaptures).toHaveLength(1);
  release();
  const result = await reply(2);
  expect(result).toMatchObject({
    kind: 'observation-result',
    observation: {
      kind: 'samples',
      captureId: 2,
      generation: initial.generation,
      geometryRevision: 7,
      latticeId: spec.latticeId,
      policyRevision: 0,
      time: 0,
    },
  });
  if (result.kind !== 'observation-result' || result.observation.kind !== 'samples') {
    throw Error('Missing samples');
  }
  expect(result.observation.samples).toHaveLength(289);
  expect((await advance(5, frame.generation)).generation.tick).toBe(2);
});

test('queued observation captures the ordered turn and map errors only reject that observation', async () => {
  const initial = await setup();
  let release!: () => void;
  render.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spec = observationSpec(initial);
  const frame = advance(2, initial.generation);
  send({ kind: 'observe', session: 1, id: 3, basisDocument: initial.generation.document, spec });
  expect(render.sampleCaptures).toHaveLength(0);
  release();
  const accepted = await frame;
  const captured = await reply(3);
  expect(captured).toMatchObject({
    kind: 'observation-result',
    observation: { generation: accepted.generation, time: accepted.time },
  });
  render.observationError = Error('Injected sample map failure');
  send({ kind: 'observe', session: 1, id: 4, basisDocument: initial.generation.document, spec });
  expect(await reply(4)).toMatchObject({ kind: 'observation-error', failure: { code: 'observation' } });
  expect((await advance(5, accepted.generation)).generation.tick).toBe(2);
});

test('stale document/lattice/policy observations fail before copying and release observation capacity', async () => {
  const initial = await setup(),
    spec = observationSpec(initial);
  const requests = [
    { basisDocument: initial.generation.document + 1, spec },
    { basisDocument: initial.generation.document, spec: { ...spec, latticeId: spec.latticeId + 1 } },
    { basisDocument: initial.generation.document, spec: { ...spec, policyRevision: 1 } },
  ];
  for (const [index, request] of requests.entries()) {
    send({ kind: 'observe', session: 1, id: index + 2, ...request });
    expect(await reply(index + 2)).toMatchObject({
      kind: 'observation-error',
      failure: { code: 'stale-basis' },
    });
  }
  expect(render.sampleCaptures).toHaveLength(0);
  send({ kind: 'observe', session: 1, id: 5, basisDocument: initial.generation.document, spec });
  expect(await reply(5)).toMatchObject({ kind: 'observation-result' });
});

test('cell observation uses the effective loan or explicit threshold and returns the captured value', async () => {
  const initial = await setup(),
    base = observationSpec(initial);
  const spec: FieldSessionObserveSpec = {
    output: base.output,
    latticeId: base.latticeId,
    policyRevision: 0,
    geometryRevision: 9,
    kind: 'cell',
    cell: [3, 4],
    ambiguity: 'high',
    thresholdPolicy: { kind: 'effective' },
  };
  send({ kind: 'observe', session: 1, id: 2, basisDocument: initial.generation.document, spec });
  expect(await reply(2)).toMatchObject({
    kind: 'observation-result',
    observation: { kind: 'cell', cell: [3, 4], threshold: 0.375, ambiguity: 'high' },
  });
  expect(render.cellCaptures[0].policy.frame.input).toBe(render.cellCaptures[0].input);
  send({
    kind: 'observe',
    session: 1,
    id: 3,
    basisDocument: initial.generation.document,
    spec: { ...spec, thresholdPolicy: { kind: 'explicit', threshold: 0.625 } },
  });
  expect(await reply(3)).toMatchObject({ kind: 'observation-result', observation: { threshold: 0.625 } });
});

test('native acknowledgements and same-frame view loans continue while one copied controls read remains held', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const initial = await setup(initialMainRecipe(), gate);
  expect(render.events.indexOf('ack:1')).toBeLessThan(render.events.indexOf('controls-read-start'));
  render.events.length = 0;
  render.stages.length = 0;
  let basis = initial.generation;
  for (let id = 2; id <= 4; id++) {
    const frame = await advance(id, basis);
    expect(frame.kind).toBe('frame-submitted');
    expect(frame.outputs.every((output) => !('summary' in output))).toBe(true);
    expect(frame.drawErrors).toEqual([]);
    basis = frame.generation;
  }
  expect(basis.tick).toBe(3);
  expect(render.events.filter((value) => value === 'field-native-stage')).toHaveLength(3);
  expect(render.events).not.toContain('field-stage');
  expect(render.events).not.toContain('query-summary');
  expect(render.events).not.toContain('controls-copy');
  for (const staged of render.stages) {
    expect(staged.request.scalarFrame.input.root).toBe(staged.root);
    expect(staged.request.scalarFrame.identity.generation.tick).toBeGreaterThan(0);
  }
  release();
  await vi.waitFor(() => expect(replies.some((value) => value.kind === 'scalar-controls')).toBe(true));
  const observation = replies.find((value) => value.kind === 'scalar-controls');
  if (observation?.kind !== 'scalar-controls') {
    throw Error('Missing held observation');
  }
  expect(observation.observation.identity.generation.tick).toBe(0);
  // Frames skipped while that read was held are not lost: the latest one is captured once it ends.
  await vi.waitFor(() =>
    expect(
      replies.some(
        (value) => value.kind === 'scalar-controls' && value.observation.identity.generation.tick === 3,
      ),
    ).toBe(true),
  );
  const next = await advance(5, basis);
  expect(next.generation.tick).toBe(4);
});

test('controls map failure follows its ACK and never rejects or rolls back an accepted native field', async () => {
  const initial = await setup();
  await vi.waitFor(() => expect(replies.some((value) => value.kind === 'scalar-controls')).toBe(true));
  render.controlsError = Error('Injected observation mapping error');
  const frame = await advance(2, initial.generation);
  expect(frame.kind).toBe('frame-submitted');
  await vi.waitFor(() => expect(replies.some((value) => value.kind === 'scalar-controls-error')).toBe(true));
  const error = replies.find((value) => value.kind === 'scalar-controls-error');
  if (error?.kind !== 'scalar-controls-error') {
    throw Error('Missing controls failure');
  }
  expect(error.failure.code).toBe('observation');
  expect(error.identity.generation).toEqual(frame.generation);
  expect(replies.findIndex((value) => value === error)).toBeGreaterThan(
    replies.findIndex((value) => value.kind === 'result' && value.id === 2),
  );
  expect(replies.some((value) => value.kind === 'rejected' && value.id === 2)).toBe(false);
  render.controlsError = undefined;
  const next = await advance(3, frame.generation);
  expect(next.generation.tick).toBe(2);
});

test('camera and Look reuse resident policy; revision-only freeze and unchanged explicit numbers remain distinct', async () => {
  const initial = await setup();
  const frame = await advance(2, initial.generation);
  render.queryCalls.length = 0;
  const workspace = { ...initial.workspace, camera: { x: 0.4, y: 0.5, zoom: 1.2 } };
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: frame.generation,
    command: { kind: 'workspace', workspace },
  });
  expect((await reply(3)).kind).toBe('result');
  expect(render.queryCalls).toEqual([]);
  const output = workspace.modes.living.primary.output;
  if (output.kind !== 'scalar') {
    throw Error('Scalar fixture required');
  }
  const frozen = {
    ...workspace,
    scalarPolicies: workspace.scalarPolicies.map((policy) => ({
      ...policy,
      autoThreshold: false,
      rangeMode: 'manual' as const,
    })),
  };
  send({
    kind: 'command',
    session: 1,
    id: 4,
    basis: frame.generation,
    command: { kind: 'workspace', workspace: frozen, policyUpdates: [{ output, revision: 7 }] },
  });
  expect((await reply(4)).kind).toBe('result');
  expect(render.queryCalls.at(-1)!.config).toMatchObject({
    autoRange: false,
    autoLevel: false,
    reset: false,
    wallDeltaMs: 0,
    applyManualThreshold: false,
    applyManualBounds: false,
  });
  expect(render.queryCalls.at(-1)!.identity.policyRevision).toBe(7);
  send({
    kind: 'command',
    session: 1,
    id: 5,
    basis: frame.generation,
    command: {
      kind: 'workspace',
      workspace: frozen,
      policyUpdates: [
        {
          output,
          revision: 8,
          threshold: frozen.scalarPolicies.find((policy) => policy.output.object === output.object)!
            .threshold,
        },
      ],
    },
  });
  expect((await reply(5)).kind).toBe('result');
  expect(render.queryCalls.at(-1)!.config.applyManualThreshold).toBe(true);
  expect(render.queryCalls.at(-1)!.identity.policyRevision).toBe(8);
});

test('enabled hidden Flow forces strict validation and a late Flow rejection aborts scalar candidates and clock', async () => {
  const initial = await setup(withFlow(true), undefined, true);
  render.events.length = 0;
  render.rejectFlow = true;
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const failed = await reply(2);
  expect(failed.kind).toBe('rejected');
  if (failed.kind === 'rejected') {
    expect(failed.generation).toEqual(initial.generation);
  }
  expect(render.events).toContain('field-stage');
  expect(render.events).toContain('scalar-abort');
  expect(render.events).toContain('field-abort');
  expect(render.events).toContain('input-abort');
  expect(render.events).not.toContain('field-native-stage');
  render.rejectFlow = false;
  const next = await advance(3, initial.generation);
  expect(next.kind).toBe('commit');
  expect(next.generation.tick).toBe(1);
});

test('a failure after field and input acceptance aborts neither accepted candidate', async () => {
  const initial = await setup(withFlow(true), undefined, true);
  render.events.length = 0;
  render.rejectFlowAccept = true;
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  expect((await reply(2)).kind).toBe('rejected');
  expect(render.events).toContain('field-accept');
  expect(render.events).toContain('input-accept');
  expect(render.events).not.toContain('field-abort');
  expect(render.events).not.toContain('input-abort');
});

test('executing custom inputs force strict validation and preserve publication on rejection', async () => {
  const initial = await setup(withCustom(), undefined, false, true);
  render.events.length = 0;
  render.rejectStrict = true;
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const failed = await reply(2);
  expect(failed.kind).toBe('rejected');
  if (failed.kind === 'rejected') {
    expect(failed.generation).toEqual(initial.generation);
  }
  expect(render.events).toContain('field-stage');
  expect(render.events).not.toContain('field-native-stage');
  render.rejectStrict = false;
  const next = await advance(3, initial.generation);
  expect(next.kind).toBe('commit');
  expect(next.generation.tick).toBe(1);
});

test('disabled hidden Flow does not block stateless submission or advance frozen family state', async () => {
  const initial = await setup(withFlow(false), undefined, true);
  render.events.length = 0;
  const next = await advance(2, initial.generation);
  expect(next.kind).toBe('frame-submitted');
  expect(render.events).toContain('field-native-stage');
  expect(render.events).not.toContain('flow-advance');
});

test('cached analytic preparation follows the actual packed topology when strict-only validation dependencies disappear', async () => {
  const recipe = initialMainRecipe(),
    hidden = find(initialMainRecipe('orbital-superposition').document.root, 'complex-field');
  if (!hidden) {
    throw Error('Missing hidden complex producer');
  }
  recipe.workspace = {
    ...recipe.workspace,
    modes: {
      ...recipe.workspace.modes,
      living: {
        ...recipe.workspace.modes.living,
        look: { ...recipe.workspace.modes.living.look, shading: 'mix' },
      },
    },
  };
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
  const first = await advance(2, initial.generation);
  expect(first.kind).toBe('frame-submitted');
  expect(render.stages.at(-1)!.request.analyticDisplay.preparation.params.byteLength).toBe(
    render.nativePreparation.params.byteLength,
  );
  const preparation = render.stages.at(-1)!.request.analyticDisplay.preparation;
  await advance(3, first.generation);
  expect(render.stages.at(-1)!.request.analyticDisplay.preparation).toBe(preparation);
});

test('an executing immutable Painted input remains eligible for native advance', async () => {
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
        primary: { kind: 'scalar', output: { object: retained.id, kind: 'scalar', output: 'value' } },
      },
    },
  };
  const initial = await setup(recipe);
  const next = await advance(2, initial.generation);
  expect(next.kind).toBe('frame-submitted');
  expect(render.layouts.at(-1)).toMatchObject({
    regions: [expect.objectContaining({ id: retained.id, kind: 'painted' })],
  });
});
