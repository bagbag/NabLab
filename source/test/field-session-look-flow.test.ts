import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createFlowVortexScene } from '../model/field-scenes';
import { FieldSession } from '../runtime/field-session';
import { presentationCanvas } from './fixtures/session-host';

const flow = vi.hoisted(() => ({
  lifecycle: [] as string[],
  span: { marker: 'flow-span' },
}));
const view = vi.hoisted(() => ({
  presented: [] as { palette: string; tracers: unknown }[],
}));
function recordView(request: { look: { palette: string }; flow?: { tracers?: unknown } }) {
  view.presented.push({ palette: request.look.palette, tracers: request.flow?.tracers });
}

vi.mock('../runtime/custom-supervisor', async () =>
  (await import('./fixtures/session-host')).mockCustomSupervisorModule(),
);
vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule(),
);
vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => ({
    stats: { parameterUploadBytes: 0, liveBuffers: 0 },
    async evaluate() {},
    output() {
      return { buffer: {}, sampleOffset: 0, n: 3, kind: 2, frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 } };
    },
    parameters() {
      return {};
    },
    dispose() {},
  }),
}));
vi.mock('../runtime/field-webgpu-queries', () => ({
  createFieldWebGpuQueries: async () => ({
    stats: { readbackBytes: 0 },
    dispose() {},
  }),
}));
vi.mock('../runtime/field-webgpu-inputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/field-webgpu-inputs')>()),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    upload() {},
    buffer() {
      return undefined;
    },
    dispose() {},
  }),
}));
vi.mock('../runtime/field-webgpu-view', () => ({
  createFieldWebGpuView: async () => ({
    async render(_root: unknown, request: { look: { palette: string }; flow?: { tracers?: unknown } }) {
      recordView(request);
    },
    dispose() {},
  }),
}));
vi.mock('../runtime/flow-webgpu', () => ({
  createFlowWebGpu: () => ({
    stats: { parameterUploadBytes: 0, readbackBytes: 0, liveBuffers: 0 },
    async reset() {
      flow.lifecycle.push('reset');
    },
    async edit() {
      flow.lifecycle.push('edit');
    },
    async advance() {
      flow.lifecycle.push('advance');
    },
    metadata() {
      return { definition: {} };
    },
    output() {
      return flow.span;
    },
    dispose() {},
  }),
}));

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

async function boot() {
  flow.lifecycle.length = 0;
  view.presented.length = 0;
  const session = new FieldSession(presentationCanvas());
  sessions.push(session);
  await session.ready;
  return session;
}

test('Look-only command reuses the Flow span without advancing Flow', async () => {
  const session = await boot();
  const recipe = createFlowVortexScene(71),
    workspace = { ...recipe.workspace, preferredAnalysisSamples: 17 };
  const initial = await session.replace(recipe.document, workspace, false);
  await session.draw();
  expect(flow.lifecycle).toEqual(['reset']);
  const span = view.presented.at(-1)?.tracers;
  expect(span).toBe(flow.span);

  const changedLook = {
    ...workspace,
    modes: {
      ...workspace.modes,
      living: { ...workspace.modes.living, look: { ...workspace.modes.living.look, palette: 'magma' } },
    },
  };
  const result = await session.setWorkspace(changedLook);
  await session.draw();
  expect(result.generation).toEqual(initial.generation);
  expect(view.presented.at(-1)).toEqual({ palette: 'magma', tracers: span });
  expect(flow.lifecycle).toEqual(['reset']);
});

test('replace and advance on a Flow scene request no scalar summary', async () => {
  const session = await boot();
  const recipe = createFlowVortexScene(71);
  await session.replace(recipe.document, recipe.workspace, false);
  await session.advance(1 / 60);
  expect(flow.lifecycle).toEqual(['reset', 'advance']);
});
