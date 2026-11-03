import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';

const observed = vi.hoisted(() => ({
  events: [] as string[],
  requests: [] as any[],
  flowInstances: [] as {
    id: number;
    resets: number[];
    disposed: boolean;
  }[],
  nextFlowId: 0,
  failIdle: false,
}));

vi.mock('../runtime/webgpu-context', () => ({
  createWebGpuContext: async () => ({
    device: { gpu: { lost: new Promise(() => {}) } },
    status: 'alive',
    assertAlive() {},
    assertIdle() {
      if (observed.failIdle) {
        observed.failIdle = false;
        throw Error('Injected pre-accept idle failure');
      }
    },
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
        observed.events.push('field-stage');
        return { parameters: {}, spans: new Map<number, unknown>() };
      },
      async stageNativeFrame() {
        observed.events.push('field-native-stage');
        return { parameters: {}, spans: new Map<number, unknown>() };
      },
      candidateParameters(candidate: any) {
        return candidate.parameters;
      },
      candidateOutputSpan(candidate: any, rootIndex: number) {
        let span = candidate.spans.get(rootIndex);
        if (!span) {
          span = { rootIndex };
          candidate.spans.set(rootIndex, span);
        }
        return span;
      },
      accept(candidate: any) {
        committed = candidate;
        observed.events.push('field-accept');
      },
      abort() {
        observed.events.push('field-abort');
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
  return { createFieldWebGpuQueries: async () => workerScalarFrameMock(observed.events) };
});

vi.mock('../runtime/field-webgpu-inputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/field-webgpu-inputs')>()),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    async stage() {
      observed.events.push('input-stage');
      return { buffer: {} };
    },
    candidateBuffer(candidate: any) {
      return candidate.buffer;
    },
    committedBuffer() {
      return {};
    },
    accept() {
      observed.events.push('input-accept');
    },
    abort() {
      observed.events.push('input-abort');
    },
    dispose() {},
  }),
}));

vi.mock('../runtime/field-webgpu-view', () => ({
  createFieldWebGpuView: async () => ({
    async render(_root: unknown, request: any) {
      observed.requests.push(request);
      observed.events.push('view-render');
    },
    async renderNative(root: unknown, request: any) {
      return this.render(root, request);
    },
    async stage(_root: unknown, request: any) {
      observed.requests.push(request);
      observed.events.push('view-stage');
      return request;
    },
    async present() {
      observed.events.push('view-present');
    },
    abort() {},
    dispose() {},
  }),
}));

vi.mock('../runtime/flow-webgpu', () => ({
  createFlowWebGpu: () => {
    const id = observed.nextFlowId++,
      instance = { id, resets: [] as number[], disposed: false };
    observed.flowInstances.push(instance);
    let committed: any;
    const token = (setup: any, effect: string) => ({
      setup,
      effect,
      metadata: {
        ...setup,
        serial: (committed?.metadata.serial ?? 0) + 1,
        initialized: true,
        particleEffect: effect,
      },
      output: { instance: id },
    });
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
      async stageReset(setup: any) {
        instance.resets.push(setup.definition.producer.seed);
        observed.events.push(`flow-${id}-reset`);
        return token(setup, 'reset');
      },
      async stageEdit(setup: any) {
        observed.events.push(`flow-${id}-edit`);
        return token(setup, 'preserve');
      },
      async stageAdvance(advance: any) {
        observed.events.push(`flow-${id}-advance`);
        const setup = { ...committed.metadata, time: advance.time };
        return token(setup, 'advance');
      },
      candidateMetadata(candidate: any) {
        return candidate.metadata;
      },
      candidateOutput(candidate: any) {
        return candidate.output;
      },
      accept(candidate: any) {
        committed = candidate;
        observed.events.push(`flow-${id}-accept`);
        return candidate.metadata;
      },
      abort() {
        observed.events.push(`flow-${id}-abort`);
      },
      committedMetadata() {
        return committed.metadata;
      },
      committedOutput() {
        return committed.output;
      },
      dispose() {
        instance.disposed = true;
        observed.events.push(`flow-${id}-dispose`);
      },
    };
  },
}));

let owner: {
  onmessage?: (event: { data: FieldSessionRequest }) => void;
  postMessage: (reply: FieldSessionReply) => void;
  close: () => void;
};
const replies: FieldSessionReply[] = [];
const customPorts: MessagePort[] = [];
afterEach(() => {
  owner?.onmessage?.({ data: { kind: 'dispose', session: 1 } });
  for (const port of customPorts.splice(0)) port.close();
  vi.unstubAllGlobals();
});
const send = (data: FieldSessionRequest) => owner.onmessage!({ data });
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
async function reply(id: number) {
  try {
    await vi.waitFor(() => expect(replies.some((value) => 'id' in value && value.id === id)).toBe(true));
  } catch {
    throw Error(`Missing worker reply ${id}: ${JSON.stringify(replies)}`);
  }
  return replies.find((value) => 'id' in value && value.id === id)!;
}
async function setup() {
  vi.resetModules();
  replies.length = 0;
  observed.events.length = 0;
  observed.requests.length = 0;
  observed.flowInstances.length = 0;
  observed.nextFlowId = 0;
  observed.failIdle = false;
  customPorts.length = 0;
  owner = {
    postMessage: (value) => {
      replies.push(value);
      if (value.kind === 'need-custom') {
        const channel = new MessageChannel();
        customPorts.push(channel.port1, channel.port2);
        channel.port2.onmessage = (event) => {
          const request = event.data;
          channel.port2.postMessage({
            kind: 'result',
            id: request.id,
            generation: request.generation,
            inputs: request.inputs.map(({ id }: { id: string }) => ({
              id,
              values: new Float32Array(request.samples ** 2),
            })),
            elapsedMs: 0,
          });
        };
        channel.port2.start();
        owner.onmessage?.({
          data: { kind: 'custom-port', session: 1, connection: value.connection, port: channel.port1 },
        });
      }
    },
    close() {},
  };
  vi.stubGlobal('self', owner);
  const workerEntry = '../runtime/field-execution-worker';
  await import(workerEntry);
  const recipe = initialMainRecipe();
  send({ kind: 'init', session: 1, canvas: canvas() });
  await vi.waitFor(() => expect(replies.at(-1)?.kind).toBe('ready'));
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: { kind: 'replace', ...recipe, activateCustomCode: false },
  });
  const accepted = await reply(1);
  if (accepted.kind !== 'result' || accepted.result.kind !== 'commit') {
    throw Error('Initial worker recipe failed');
  }
  return { ...recipe, generation: accepted.result.generation };
}

function findObject(root: FieldObjectDefinition, id: string): FieldObjectDefinition {
  if (root.id === id) return root;
  if (root.kind === 'group') {
    for (const child of root.children) {
      try {
        return findObject(child, id);
      } catch {
        // Search the next sibling.
      }
    }
  }
  throw Error(`Missing fixture object '${id}'`);
}

test('structural edits retain current motion, protect consumers, clean workspace, retire Flow after accept, and restore exact custom grants', async () => {
  const initial = await setup(),
    livingId = initial.workspace.experiments.living,
    code = '(x,y,t)=>x-y+t',
    flowId = 'structural-flow',
    customId = 'structural-custom',
    nativeId = 'structural-native',
    bundleId = 'structural-bundle',
    flowScalar = {
      object: flowId,
      kind: 'scalar' as const,
      output: 'velocity' as const,
      projection: { kind: 'magnitude' as const },
    },
    bundle: FieldGroupDefinition = {
      ...scalarObjectDefaults(bundleId),
      kind: 'group',
      aggregate: null,
      memberMotion: { mode: 'inherit' },
      children: [
        {
          ...scalarObjectDefaults(customId),
          kind: 'field',
          gain: 1,
          offset: 0,
          producer: { kind: 'influence', formula: 'custom', code, softness: 0.25 },
        },
        {
          ...scalarObjectDefaults(nativeId),
          kind: 'field',
          gain: 0.5,
          offset: 0,
          producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
        },
        {
          ...scalarObjectDefaults(flowId),
          kind: 'vector-field',
          producer: { kind: 'velocity', kernel: 'vortex', strength: 1.1, scale: 0.8, seed: 37 },
          tracers: { tracerCount: 48, seed: 73, lifetime: 5, boundary: 'respawn', substeps: 4 },
        },
      ],
    };
  let basis = initial.generation;
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis,
    command: {
      kind: 'edit',
      operations: [{ kind: 'insert-object', parent: livingId, index: 1, object: bundle }],
      activateCustomCode: true,
    },
  });
  const inserted = await reply(2);
  if (inserted.kind !== 'result' || inserted.result.kind !== 'commit') {
    throw Error(`Flow/custom insertion was not committed: ${JSON.stringify(inserted)}`);
  }
  basis = inserted.result.generation;
  expect(inserted.result.generation.document).toBe(initial.generation.document + 1);
  expect(observed.flowInstances).toHaveLength(1);
  expect(observed.flowInstances[0].resets).toEqual([37]);

  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis,
    command: { kind: 'advance', ticks: 3 },
  });
  const advanced = await reply(3);
  if (advanced.kind !== 'result' || advanced.result.kind !== 'commit') {
    throw Error('Flow advance was not committed');
  }
  basis = advanced.result.generation;
  expect(advanced.result.time).toBe(3 / 60);
  const survivorId = initial.workspace.experiments.scalarAggregate!;
  const survivorPose = advanced.result.poses[survivorId];

  const velocityBinding = {
    kind: 'velocity' as const,
    output: {
      object: flowId,
      kind: 'vector' as const,
      output: 'velocity' as const,
      meaning: 'velocity' as const,
    },
    appearance: {
      arrows: true,
      tracers: true,
      arrowDensity: 3,
      arrowColor: '#ffffff',
      tracerColor: '#ffcc44',
      tracerRadiusCss: 2,
    },
  };
  const flowWorkspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: { ...initial.workspace.modes.living, primary: velocityBinding },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 4,
    basis,
    command: { kind: 'workspace', workspace: flowWorkspace },
  });
  const flowView = await reply(4);
  if (flowView.kind !== 'result') throw Error('Flow view selection was not accepted');
  basis = flowView.result.generation;

  send({
    kind: 'command',
    session: 1,
    id: 5,
    basis,
    command: {
      kind: 'edit',
      operations: [{ kind: 'remove-object', target: bundleId }],
      activateCustomCode: false,
    },
  });
  const protectedRemoval = await reply(5);
  expect(protectedRemoval.kind).toBe('rejected');
  if (protectedRemoval.kind !== 'rejected') throw Error('Expected output-consumer rejection');
  expect(protectedRemoval.generation).toEqual(basis);
  expect(protectedRemoval.failure.message).toContain('the living primary view consumes its output');
  expect(observed.flowInstances[0].disposed).toBe(false);

  const scalarPrimary = initial.workspace.modes.living.primary,
    basePolicy = initial.workspace.scalarPolicies.find((policy) => policy.output.object === survivorId)!;
  const comparisonWorkspace = {
    ...flowWorkspace,
    modes: {
      ...flowWorkspace.modes,
      living: {
        ...flowWorkspace.modes.living,
        primary: scalarPrimary,
        comparison: velocityBinding,
      },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 6,
    basis,
    command: {
      kind: 'edit',
      operations: [{ kind: 'remove-object', target: bundleId }],
      activateCustomCode: false,
      workspace: comparisonWorkspace,
    },
  });
  const comparisonProtectedRemoval = await reply(6);
  expect(comparisonProtectedRemoval.kind).toBe('rejected');
  if (comparisonProtectedRemoval.kind !== 'rejected') throw Error('Expected comparison-consumer rejection');
  expect(comparisonProtectedRemoval.generation).toEqual(basis);
  expect(comparisonProtectedRemoval.failure.message).toContain(
    'the living comparison view consumes its output',
  );
  expect(observed.flowInstances[0].disposed).toBe(false);

  const probeWorkspace = {
    ...flowWorkspace,
    modes: {
      ...flowWorkspace.modes,
      living: { ...flowWorkspace.modes.living, primary: scalarPrimary },
    },
    probes: {
      ...flowWorkspace.probes,
      point: { output: flowScalar, position: [0.5, 0.5] as const },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 7,
    basis,
    command: {
      kind: 'edit',
      operations: [{ kind: 'remove-object', target: bundleId }],
      activateCustomCode: false,
      workspace: probeWorkspace,
    },
  });
  const probeProtectedRemoval = await reply(7);
  expect(probeProtectedRemoval.kind).toBe('rejected');
  if (probeProtectedRemoval.kind !== 'rejected') throw Error('Expected probe-consumer rejection');
  expect(probeProtectedRemoval.generation).toEqual(basis);
  expect(probeProtectedRemoval.failure.message).toContain('the point probe consumes its output');
  expect(observed.flowInstances[0].disposed).toBe(false);

  const cleanupWorkspace = {
    ...flowWorkspace,
    camera: { x: 0.21, y: 0.67, zoom: 1.4 },
    selection: [customId, nativeId, flowId],
    scalarPolicies: [...initial.workspace.scalarPolicies, { ...basePolicy, output: flowScalar }],
    modes: {
      ...flowWorkspace.modes,
      living: {
        ...flowWorkspace.modes.living,
        primary: scalarPrimary,
        inspectedCell: { output: flowScalar, cell: [0, 0] as const },
      },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 8,
    basis,
    command: {
      kind: 'edit',
      operations: [{ kind: 'remove-object', target: bundleId }],
      activateCustomCode: false,
      workspace: cleanupWorkspace,
    },
  });
  observed.failIdle = true;
  const failedCandidate = await reply(8);
  expect(failedCandidate.kind).toBe('rejected');
  if (failedCandidate.kind !== 'rejected') throw Error('Expected candidate acceptance failure');
  expect(failedCandidate.generation).toEqual(basis);
  expect(failedCandidate.failure.message).toContain('Injected pre-accept idle failure');
  expect(observed.flowInstances[0].disposed).toBe(false);

  send({
    kind: 'command',
    session: 1,
    id: 9,
    basis,
    command: {
      kind: 'edit',
      operations: [{ kind: 'remove-object', target: bundleId }],
      activateCustomCode: false,
      workspace: cleanupWorkspace,
    },
  });
  const removed = await reply(9);
  if (removed.kind !== 'result' || removed.result.kind !== 'commit') {
    throw Error('Consumer-free removal with workspace cleanup was not committed');
  }
  basis = removed.result.generation;
  expect(removed.result.generation.document).toBe(flowView.result.generation.document + 1);
  expect(removed.result.generation.tick).toBe(3);
  expect(removed.result.time).toBe(advanced.result.time);
  expect(removed.result.poses[survivorId]).toEqual(survivorPose);
  expect(removed.result.poses).not.toHaveProperty(flowId);
  expect(removed.result.outputs.some(({ descriptor }) => descriptor.ref.object === flowId)).toBe(false);
  expect(observed.flowInstances[0].disposed).toBe(true);
  expect(observed.events.lastIndexOf('field-accept')).toBeLessThan(observed.events.indexOf('flow-0-dispose'));
  const lastRequest = observed.requests.at(-1);
  expect(lastRequest.camera).toEqual(cleanupWorkspace.camera);

  const wrongGrant = {
    kind: 'insert-object' as const,
    parent: livingId,
    index: 1,
    object: bundle,
  };
  send({
    kind: 'command',
    session: 1,
    id: 10,
    basis,
    command: {
      kind: 'edit',
      operations: [wrongGrant],
      activateCustomCode: false,
    },
  });
  const ungrantedUndo = await reply(10);
  expect(ungrantedUndo.kind).toBe('rejected');
  if (ungrantedUndo.kind !== 'rejected') throw Error('Expected removed custom approval to be pruned');
  expect(ungrantedUndo.generation).toEqual(basis);
  expect(ungrantedUndo.failure.message).toContain('requires explicit activation');

  send({
    kind: 'command',
    session: 1,
    id: 11,
    basis,
    command: {
      kind: 'edit',
      operations: [wrongGrant],
      activateCustomCode: false,
      customCodeGrants: [{ id: customId, code: '(x,y,t)=>wrong' }],
    },
  });
  const rejectedUndo = await reply(11);
  expect(rejectedUndo.kind).toBe('rejected');
  if (rejectedUndo.kind !== 'rejected') throw Error('Expected mismatched inverse grant rejection');
  expect(rejectedUndo.generation).toEqual(basis);
  expect(rejectedUndo.failure.message).toContain(`does not match edited '${customId}'`);
  expect(observed.flowInstances).toHaveLength(1);

  send({
    kind: 'command',
    session: 1,
    id: 12,
    basis,
    command: {
      kind: 'edit',
      operations: [wrongGrant],
      activateCustomCode: false,
      customCodeGrants: [{ id: customId, code }],
    },
  });
  const restored = await reply(12);
  if (restored.kind !== 'result' || restored.result.kind !== 'commit') {
    throw Error('Exact inverse grant did not restore the subtree');
  }
  expect(restored.result.generation.document).toBe(basis.document + 1);
  expect(restored.result.generation.tick).toBe(3);
  expect(restored.result.poses[flowId].frame).toEqual(findObject(bundle, flowId).frame);
  expect(restored.result.poses[flowId].motionEpochTick).toBe(3);
  expect(observed.flowInstances).toHaveLength(2);
  expect(observed.flowInstances[1].resets).toEqual([37]);
});
