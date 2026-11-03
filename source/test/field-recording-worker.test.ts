import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldObjectDefinition } from '../model/field-document';
import type { FieldGeneration } from '../model/field-generation';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';
import type {
  FieldGpuScalarRecordingCapture,
  FieldGpuScalarRecordingRing,
  FieldWebGpuQueries,
} from '../runtime/field-webgpu-queries';

const render = vi.hoisted(() => ({
  appendCount: 0,
  captureCount: 0,
  readCount: 0,
  retireCount: 0,
  stageCount: 0,
  nativeStageCount: 0,
  readGate: undefined as Promise<void> | undefined,
  readStarted: undefined as (() => void) | undefined,
  readFailure: undefined as Error | undefined,
  rejectStage: false,
  rings: [] as any[],
  events: [] as FieldSessionReply[],
}));

vi.mock('../runtime/webgpu-context', () => ({
  createWebGpuContext: async () => ({
    device: {
      gpu: { lost: new Promise(() => {}) },
    },
    status: 'alive',
    assertAlive() {},
    assertIdle() {},
    onDispose() {
      return () => {};
    },
    dispose() {},
    deferCleanup(cleanup: () => void) {
      cleanup();
    },
    capabilities: {
      canvasFormat: 'rgba8unorm',
      limits: { maxBufferSize: 1e8, maxStorageBufferBindingSize: 1e8, maxTextureDimension2D: 8192 },
    },
  }),
}));

vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    let committed: any;
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      async stage() {
        render.stageCount++;
        if (render.rejectStage) {
          throw Error('Injected field candidate rejection');
        }
        return { parameters: {}, spans: new Map<number, unknown>() };
      },
      async stageNativeFrame() {
        render.nativeStageCount++;
        return { parameters: {}, spans: new Map<number, unknown>() };
      },
      candidateParameters(candidate: any) {
        return candidate.parameters;
      },
      candidateOutputSpan(candidate: any, rootIndex: number) {
        let span = candidate.spans.get(rootIndex);
        if (!span) {
          span = {
            rootIndex,
            sampleOffset: rootIndex * 289,
            n: 17,
            kind: 1,
            frame: { x: 0, y: 0, size: 1, rotation: 0 },
          };
          candidate.spans.set(rootIndex, span);
        }
        return span;
      },
      accept(candidate: any) {
        committed = candidate;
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
  return {
    FIELD_GPU_SCALAR_RECORDING_CAPACITY: 512,
    createFieldWebGpuQueries: async () => {
      const query = workerScalarFrameMock([]) as unknown as FieldWebGpuQueries;
      query.createScalarRecordingRing = async () => {
        const ring = {
          pending: [] as any[],
          capturePending: false,
          retired: false,
        } as unknown as FieldGpuScalarRecordingRing;
        render.rings.push(ring);
        return ring;
      };
      query.appendScalarRecordingPoint = async (ring: any) => {
        if (ring.pending.length === 512) {
          return false;
        }
        const index = render.appendCount++,
          rejected = index > 0 && index % 13 === 0,
          unavailable = !rejected && index > 0 && index % 11 === 0;
        ring.pending.push({
          components: [rejected || unavailable ? 0 : index + 0.25, 0],
          flags: rejected ? 2 : unavailable ? 0 : 1,
          kind: 1,
          nativeValid: !rejected && !unavailable,
          numericReject: rejected,
        });
        return true;
      };
      query.captureScalarRecording = async (ring: any) => {
        if (ring.capturePending) {
          throw Error('Mock ring already has a capture in flight');
        }
        ring.capturePending = true;
        render.captureCount++;
        const samples = ring.pending.splice(0);
        return { count: samples.length, samples, ring } as unknown as FieldGpuScalarRecordingCapture;
      };
      query.readScalarRecordingCapture = async (capture: any) => {
        render.readCount++;
        render.readStarted?.();
        try {
          await render.readGate;
          if (render.readFailure) {
            throw render.readFailure;
          }
          return capture.samples;
        } finally {
          capture.ring.capturePending = false;
        }
      };
      query.retireScalarRecordingRing = (ring: any) => {
        if (ring.pending.length || ring.capturePending) {
          throw Error('Mock ring retired before drain');
        }
        ring.retired = true;
        render.retireCount++;
      };
      return query;
    },
  };
});

vi.mock('../runtime/field-webgpu-inputs', () => ({
  describeFieldInputs: () => ({ bindings: [], regions: [], byteLength: 4 }),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    async stage() {
      return { buffer: {} };
    },
    candidateBuffer(candidate: any) {
      return candidate.buffer;
    },
    committedBuffer() {
      return {};
    },
    accept() {},
    abort() {},
    dispose() {},
  }),
}));

vi.mock('../runtime/field-webgpu-view', () => ({
  createFieldWebGpuView: async () => ({
    async render() {},
    async renderNative() {},
    async stage() {
      return {};
    },
    async present() {},
    abort() {},
    dispose() {},
  }),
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
async function reply(id: number) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const found = replies.find((value) => 'id' in value && value.id === id);
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw Error(`Timed out waiting for worker reply ${id}`);
}
function canvas(): OffscreenCanvas {
  return Object.assign(
    { width: 96, height: 96 },
    {
      getContext: () => ({
        configure() {},
        unconfigure() {},
        getCurrentTexture: () => ({ width: 96, height: 96 }),
      }),
    },
  ) as unknown as OffscreenCanvas;
}
function recordingWorkspace(recipe = initialMainRecipe()) {
  const output = recipe.workspace.modes.living.primary.output;
  if (output.kind !== 'scalar') {
    throw Error('Recording fixture requires scalar primary output');
  }
  return {
    ...recipe.workspace,
    preferredAnalysisSamples: 17,
    probes: { point: { output, position: [0.375, 0.625] as const }, line: null, recording: true },
  };
}
async function setup(workspace = recordingWorkspace()) {
  vi.resetModules();
  replies.length = 0;
  render.appendCount = 0;
  render.captureCount = 0;
  render.readCount = 0;
  render.retireCount = 0;
  render.stageCount = 0;
  render.nativeStageCount = 0;
  render.readGate = undefined;
  render.readStarted = undefined;
  render.readFailure = undefined;
  render.rejectStage = false;
  render.rings.length = 0;
  render.events.length = 0;
  owner = {
    postMessage(message) {
      replies.push(message);
      render.events.push(message);
    },
    close() {},
  };
  vi.stubGlobal('self', owner);
  await import('../runtime/field-execution-worker');
  send({ kind: 'init', session: 1, canvas: canvas() });
  await vi.waitFor(() => expect(replies.some((value) => value.kind === 'ready')).toBe(true));
  const recipe = initialMainRecipe();
  recipe.workspace = workspace;
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: { kind: 'replace', ...recipe, activateCustomCode: false },
  });
  const loaded = await reply(1);
  if (loaded.kind !== 'result' || loaded.result.kind !== 'commit') {
    throw Error(`Recording fixture replacement failed: ${JSON.stringify(loaded)}`);
  }
  return { workspace, generation: loaded.result.generation };
}
async function advance(id: number, basis: FieldGeneration) {
  send({ kind: 'command', session: 1, id, basis, command: { kind: 'advance', ticks: 1 } });
  return reply(id);
}
function recordingEvents() {
  return replies.filter((value) => value.kind === 'recording-batch' || value.kind === 'recording-error');
}

test('worker batches more than512 accepted publications in order and waits only at saturated held-map capacity', async () => {
  const initial = await setup();
  let releaseRead!: () => void, readStarted!: () => void;
  const firstReadStarted = new Promise<void>((resolve) => (readStarted = resolve));
  render.readGate = new Promise<void>((resolve) => (releaseRead = resolve));
  render.readStarted = readStarted;
  const start = render.nativeStageCount;
  let basis = initial.generation;
  for (let id = 2; id <= 512; id++) {
    const result = await advance(id, basis);
    if (result.kind !== 'result') {
      throw Error(`Unexpected worker response ${result.kind}`);
    }
    basis = result.result.generation;
  }
  expect(render.appendCount).toBe(512);
  advance(513, basis);
  await vi.waitFor(() => expect(render.readCount).toBe(1));
  expect(await reply(513)).toMatchObject({ kind: 'result' });
  basis = ((await reply(513)) as Extract<FieldSessionReply, { kind: 'result' }>).result.generation;
  for (let id = 514; id <= 1024; id++) {
    const result = await advance(id, basis);
    if (result.kind !== 'result') {
      throw Error(`Unexpected worker response ${result.kind}`);
    }
    basis = result.result.generation;
  }
  const stagesBeforeBoundedWait = render.nativeStageCount,
    saturated = advance(1025, basis);
  await firstReadStarted;
  await vi.waitFor(() => expect(render.captureCount).toBe(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(render.nativeStageCount).toBe(stagesBeforeBoundedWait);
  expect(replies.some((value) => 'id' in value && value.id === 1025)).toBe(false);
  releaseRead();
  const accepted = await saturated;
  expect(accepted.kind).toBe('result');
  basis = accepted.kind === 'result' ? accepted.result.generation : basis;

  const stopped = {
    ...initial.workspace,
    probes: { ...initial.workspace.probes, recording: false },
  };
  send({
    kind: 'command',
    session: 1,
    id: 1026,
    basis,
    command: { kind: 'workspace', workspace: stopped },
  });
  expect(await reply(1026)).toMatchObject({ kind: 'result', result: { kind: 'workspace' } });
  const batches = recordingEvents().filter((value) => value.kind === 'recording-batch');
  const observations = batches.flatMap((batch) =>
    batch.kind === 'recording-batch' ? batch.observations : [],
  );
  expect(observations.map((entry) => entry.sequence)).toEqual(
    Array.from({ length: 1025 }, (_, index) => index + 1),
  );
  expect(observations[11].value).toBeNull();
  expect(observations[13].value).toBeNull();
  expect(batches.filter((batch) => batch.kind === 'recording-batch' && batch.closed)).toHaveLength(1);
  expect(render.captureCount).toBe(3);
  expect(render.retireCount).toBe(1);
  expect(render.nativeStageCount).toBeGreaterThan(start);
}, 30000);

test('same-time accepted edits retain one stream; failed candidates add no record; point changes and stop close streams', async () => {
  const initial = await setup(),
    recipe = initialMainRecipe(),
    living = recipe.document.root.children.find((node) => node.id === initial.workspace.experiments.living);
  const findScalar = (node: FieldObjectDefinition): FieldObjectDefinition | undefined => {
    if (node.kind === 'field' && node.producer.kind !== 'painted') {
      return node;
    }
    return node.kind === 'group' ? node.children.map(findScalar).find(Boolean) : undefined;
  };
  const target = living?.kind === 'group' ? findScalar(living) : undefined;
  if (!target || target.kind !== 'field') {
    throw Error('Expected an editable scalar source');
  }

  render.rejectStage = true;
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: {
      kind: 'edit',
      operations: [{ kind: 'patch-scalar-values', targets: [target.id], patch: { gain: 1.1 } }],
      activateCustomCode: false,
    },
  });
  expect(await reply(2)).toMatchObject({ kind: 'rejected' });
  expect(render.appendCount).toBe(1);
  render.rejectStage = false;
  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: {
      kind: 'edit',
      operations: [{ kind: 'patch-scalar-values', targets: [target.id], patch: { gain: 1.2 } }],
      activateCustomCode: false,
    },
  });
  const edited = await reply(3);
  if (edited.kind !== 'result' || edited.result.kind !== 'commit') {
    throw Error('Expected accepted same-time edit');
  }
  expect(render.appendCount).toBe(2);

  const moved = {
    ...initial.workspace,
    probes: {
      ...initial.workspace.probes,
      point: { ...initial.workspace.probes.point!, position: [0.75, 0.25] as const },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 4,
    basis: edited.result.generation,
    command: { kind: 'workspace', workspace: moved },
  });
  expect(await reply(4)).toMatchObject({ kind: 'result', result: { kind: 'workspace' } });
  const next = await advance(5, edited.result.generation);
  if (next.kind !== 'result') {
    throw Error('Expected accepted frame after point change');
  }
  const stopped = { ...moved, probes: { ...moved.probes, recording: false } };
  send({
    kind: 'command',
    session: 1,
    id: 6,
    basis: next.result.generation,
    command: { kind: 'workspace', workspace: stopped },
  });
  expect(await reply(6)).toMatchObject({ kind: 'result' });

  const batches = recordingEvents().filter((value) => value.kind === 'recording-batch');
  const contexts = [...new Map(batches.map((batch) => [batch.stream.streamId, batch.stream])).values()];
  expect(contexts).toHaveLength(2);
  expect(contexts[0].point).toEqual([0.375, 0.625]);
  expect(contexts[1].point).toEqual([0.75, 0.25]);
  const firstStream = batches.filter(
    (batch) => batch.kind === 'recording-batch' && batch.stream.streamId === contexts[0].streamId,
  );
  const firstObservations = firstStream.flatMap((batch) =>
    batch.kind === 'recording-batch' ? batch.observations : [],
  );
  expect(firstObservations.map((entry) => entry.sequence)).toEqual([1, 2]);
  expect(firstObservations[0].time).toBe(firstObservations[1].time);
  expect(firstObservations[0].generation.document).not.toBe(firstObservations[1].generation.document);
  expect(firstStream.some((batch) => batch.kind === 'recording-batch' && batch.closed)).toBe(true);
  expect(
    batches.some(
      (batch) =>
        batch.kind === 'recording-batch' && batch.closed && batch.stream.streamId === contexts[1].streamId,
    ),
  ).toBe(true);
});

test('map failure emits one recording error and stops successful delivery without rejecting the accepted field', async () => {
  const initial = await setup();
  for (let id = 2; id <= 512; id++) {
    const result = await advance(
      id,
      id === 2
        ? initial.generation
        : (
            replies.find((value) => value.kind === 'result' && value.id === id - 1) as Extract<
              FieldSessionReply,
              { kind: 'result' }
            >
          ).result.generation,
    );
    if (result.kind !== 'result') {
      throw Error('Expected accepted field frame');
    }
  }
  render.readFailure = Error('Injected recording map failure');
  const previous = replies.find((value) => value.kind === 'result' && value.id === 512) as Extract<
    FieldSessionReply,
    { kind: 'result' }
  >;
  send({
    kind: 'command',
    session: 1,
    id: 513,
    basis: previous.result.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  expect(await reply(513)).toMatchObject({ kind: 'result' });
  await vi.waitFor(() =>
    expect(recordingEvents().some((value) => value.kind === 'recording-error')).toBe(true),
  );
  expect(recordingEvents().filter((value) => value.kind === 'recording-error')).toHaveLength(1);
  expect(recordingEvents().filter((value) => value.kind === 'recording-batch')).toHaveLength(0);
  expect(render.retireCount).toBe(1);
}, 30000);
