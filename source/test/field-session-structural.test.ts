import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { FieldSession } from '../runtime/field-session';
import { presentationCanvas } from './fixtures/session-host';

const observed = vi.hoisted(() => ({
  events: [] as string[],
  requests: [] as any[],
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
  const { scalarFrameMock } = await import('./fixtures/scalar-frame-mock');
  return {
    validateScalarFrameConfig: () => undefined,
    createFieldWebGpuQueries: async () => scalarFrameMock(observed.events),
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

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));
async function setup() {
  observed.events.length = 0;
  observed.requests.length = 0;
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

test('structural edits retain current motion, protect consumers, clean workspace, and restore exact custom grants', async () => {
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
        },
      ],
    };
  const inserted = await session.edit(
    [{ kind: 'insert-object', parent: livingId, index: 1, object: bundle }],
    true,
  );
  expect(inserted.generation.document).toBe(initial.generation.document + 1);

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
    appearance: { arrows: true, arrowDensity: 3, arrowColor: '#ffffff' },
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

  // Each refusal leaves the scene as it was.
  await expect(session.edit([{ kind: 'remove-object', target: bundleId }], false)).rejects.toThrow(
    'the living primary view consumes its output',
  );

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

  const restored = await session.edit([wrongGrant], false, undefined, [{ id: customId, code }]);
  expect(restored.generation.document).toBe(removed.generation.document + 1);
  expect(restored.generation.update).toBe(1);
  expect(restored.poses[flowId].frame).toEqual(findObject(bundle, flowId).frame);
  expect(restored.poses[flowId].motionEpochTime).toBe(advanced.time);
});
