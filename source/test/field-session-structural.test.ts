import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { FieldSession } from '../runtime/field-session';
import { framePaces } from './fixtures/frame-paces';
import { presentationCanvas } from './fixtures/session-host';

const observed = vi.hoisted(() => ({
  events: [] as string[],
  requests: [] as any[],
  flowInstances: [] as {
    id: number;
    resets: number[];
    steps: number[];
    disposed: boolean;
  }[],
  nextFlowId: 0,
}));

vi.mock('../runtime/custom-supervisor', async () =>
  (await import('./fixtures/session-host')).mockCustomSupervisorModule(true),
);
vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule(),
);

vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    const spans = new Map<number, unknown>(),
      parameters = {};
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      async evaluate() {
        observed.events.push('field-evaluate');
        spans.clear();
      },
      parameters() {
        return parameters;
      },
      output(rootIndex: number) {
        let span = spans.get(rootIndex);
        if (!span) {
          span = { rootIndex };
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
    createFieldWebGpuQueries: async () => workerScalarFrameMock(observed.events),
  };
});

vi.mock('../runtime/field-webgpu-inputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/field-webgpu-inputs')>()),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    upload() {
      observed.events.push('input-upload');
    },
    buffer() {
      return {};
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
    dispose() {},
  }),
}));

vi.mock('../runtime/flow-webgpu', () => ({
  createFlowWebGpu: () => {
    const id = observed.nextFlowId++,
      instance = { id, resets: [] as number[], steps: [] as number[], disposed: false };
    observed.flowInstances.push(instance);
    let metadata: any;
    const output = { instance: id };
    const publish = (setup: any, effect: string) => {
      metadata = {
        ...setup,
        serial: (metadata?.serial ?? 0) + 1,
        initialized: true,
        tracerEffect: effect,
      };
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
        tracerReadbackBytes: 0,
        trailBytes: 0,
      },
      async reset(setup: any) {
        instance.resets.push(setup.definition.producer.seed);
        observed.events.push(`flow-${id}-reset`);
        publish(setup, 'reset');
      },
      async edit(setup: any) {
        observed.events.push(`flow-${id}-edit`);
        publish(setup, 'preserve');
      },
      async advance(advance: any) {
        instance.steps.push(advance.ticks.length);
        observed.events.push(`flow-${id}-advance`);
        publish({ ...metadata, time: advance.time }, 'advance');
      },
      metadata() {
        return metadata;
      },
      output() {
        return output;
      },
      dispose() {
        instance.disposed = true;
        observed.events.push(`flow-${id}-dispose`);
      },
    };
  },
}));

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));
async function setup() {
  observed.events.length = 0;
  observed.requests.length = 0;
  observed.flowInstances.length = 0;
  observed.nextFlowId = 0;
  const recipe = initialMainRecipe();
  const session = new FieldSession(presentationCanvas());
  sessions.push(session);
  await session.ready;
  const loaded = await session.replace(recipe.document, recipe.workspace, false);
  return { ...recipe, session, generation: loaded.generation };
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
        // Search the next sibling.
      }
    }
  }
  throw Error(`Missing fixture object '${id}'`);
}

test('structural edits retain current motion, protect consumers, clean workspace, retire Flow after the field is evaluated, and restore exact custom grants', async () => {
  const initial = await setup(),
    { session } = initial,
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
  const inserted = await session.edit(
    [{ kind: 'insert-object', parent: livingId, index: 1, object: bundle }],
    true,
  );
  expect(inserted.generation.document).toBe(initial.generation.document + 1);
  expect(observed.flowInstances).toHaveLength(1);
  expect(observed.flowInstances[0].resets).toEqual([37]);

  const advanced = await session.advance(3 / 60);
  expect(advanced.time).toBe(3 / 60);
  const survivorId = initial.workspace.experiments.scalarAggregate!;
  const survivorPose = advanced.poses[survivorId];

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
  const flowView = await session.setWorkspace(flowWorkspace);
  const basis = flowView.generation;

  // Each refusal leaves the scene as it was: the removal never reaches the Flow.
  await expect(session.edit([{ kind: 'remove-object', target: bundleId }], false)).rejects.toThrow(
    'the living primary view consumes its output',
  );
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
  await expect(
    session.edit([{ kind: 'remove-object', target: bundleId }], false, comparisonWorkspace),
  ).rejects.toThrow('the living comparison view consumes its output');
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
  await expect(
    session.edit([{ kind: 'remove-object', target: bundleId }], false, probeWorkspace),
  ).rejects.toThrow('the point probe consumes its output');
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
  const removed = await session.edit([{ kind: 'remove-object', target: bundleId }], false, cleanupWorkspace);
  await session.draw();
  expect(removed.generation.document).toBe(basis.document + 1);
  expect(removed.generation.update).toBe(1);
  expect(removed.time).toBe(advanced.time);
  expect(removed.poses[survivorId]).toEqual(survivorPose);
  expect(removed.poses).not.toHaveProperty(flowId);
  expect(removed.outputs.some(({ descriptor }) => descriptor.ref.object === flowId)).toBe(false);
  expect(observed.flowInstances[0].disposed).toBe(true);
  expect(observed.events.lastIndexOf('field-evaluate')).toBeLessThan(
    observed.events.indexOf('flow-0-dispose'),
  );
  const lastRequest = observed.requests.at(-1);
  expect(lastRequest.camera).toEqual(cleanupWorkspace.camera);

  const wrongGrant = {
    kind: 'insert-object' as const,
    parent: livingId,
    index: 1,
    object: bundle,
  };
  await expect(
    session.edit([wrongGrant], false, undefined, [{ id: customId, code: '(x,y,t)=>wrong' }]),
  ).rejects.toThrow(`does not match edited '${customId}'`);
  expect(observed.flowInstances).toHaveLength(1);

  const restored = await session.edit([wrongGrant], false, undefined, [{ id: customId, code }]);
  expect(restored.generation.document).toBe(removed.generation.document + 1);
  expect(restored.generation.update).toBe(1);
  expect(restored.poses[flowId].frame).toEqual(findObject(bundle, flowId).frame);
  expect(restored.poses[flowId].motionEpochTime).toBe(advanced.time);
  expect(observed.flowInstances).toHaveLength(2);
  expect(observed.flowInstances[1].resets).toEqual([37]);
});

test.each(Object.entries(framePaces))(
  '%s steps Flow 60 times per simulated second and never advances it by nothing',
  async (_name, paces) => {
    const { session, ...initial } = await setup();
    const flow: FieldObjectDefinition = {
      ...scalarObjectDefaults('paced-flow'),
      kind: 'vector-field',
      producer: { kind: 'velocity', kernel: 'vortex', strength: 1.1, scale: 0.8, seed: 37 },
      tracers: { tracerCount: 48, seed: 73, lifetime: 5, boundary: 'respawn', substeps: 4 },
    };
    await session.edit(
      [{ kind: 'insert-object', parent: initial.workspace.experiments.living, index: 1, object: flow }],
      true,
    );
    for (const seconds of paces) {
      await session.advance(seconds);
    }
    const steps = observed.flowInstances[0].steps;
    expect(steps.every((count) => count >= 1)).toBe(true);
    expect(Math.abs(steps.reduce((sum, count) => sum + count, 0) - 120)).toBeLessThanOrEqual(1);
  },
);
