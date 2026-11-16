import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createFlowVortexScene } from '../model/field-scenes';
import { FieldSession } from '../runtime/field-session';
import { presentationCanvas } from './fixtures/session-host';

type ViewRequest = {
  look: { palette: string; particles?: boolean; overlays: Record<string, boolean | undefined> };
  flow?: { appearance: unknown };
};
const view = vi.hoisted(() => ({
  presented: [] as ViewRequest[],
}));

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
    async render(_root: unknown, request: ViewRequest) {
      view.presented.push(request);
    },
    dispose() {},
  }),
}));
const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

async function boot() {
  view.presented.length = 0;
  const session = new FieldSession(presentationCanvas());
  sessions.push(session);
  await session.ready;
  return session;
}

test('a Flow scene draws ribbons, and a Look-only command redraws without a new generation', async () => {
  const session = await boot();
  const recipe = createFlowVortexScene(71),
    living = recipe.workspace.modes.living,
    workspace = {
      ...recipe.workspace,
      modes: {
        ...recipe.workspace.modes,
        living: { ...living, views: [{ ...living.views[0], samples: 17 }] },
      },
    };
  const initial = await session.replace(recipe.document, workspace, false);
  await session.draw();
  expect(view.presented.at(-1)?.look.particles).toBe(true);
  const primary = workspace.modes.living.views[0].binding;
  expect(view.presented.at(-1)?.flow).toEqual({
    appearance: primary.kind === 'velocity' && primary.appearance,
  });

  const changedLook = {
    ...workspace,
    modes: {
      ...workspace.modes,
      living: {
        ...workspace.modes.living,
        views: [
          {
            ...workspace.modes.living.views[0],
            look: { ...workspace.modes.living.views[0].look, palette: 'magma' },
          },
        ],
      },
    },
  };
  const result = await session.setWorkspace(changedLook);
  await session.draw();
  expect(result.generation).toEqual(initial.generation);
  expect(view.presented.at(-1)?.look.palette).toBe('magma');
});

test('replace and advance on a Flow scene request no scalar summary', async () => {
  const session = await boot();
  const recipe = createFlowVortexScene(71);
  await session.replace(recipe.document, recipe.workspace, false);
  const advanced = await session.advance(1 / 60);
  expect(advanced.time).toBeCloseTo(1 / 60, 9);
});

test('a Flow view draws no numeric overlays even when its Look carries the point marks', async () => {
  const session = await boot();
  const recipe = createFlowVortexScene(71),
    living = recipe.workspace.modes.living,
    look = living.views[0].look,
    overlays = { ...look.overlays, criticalPoints: true, phaseSingularities: true };
  await session.replace(
    recipe.document,
    {
      ...recipe.workspace,
      modes: {
        ...recipe.workspace.modes,
        living: { ...living, views: [{ ...living.views[0], look: { ...look, overlays } }] },
      },
    },
    false,
  );
  await session.draw();
  expect(view.presented.at(-1)?.look.overlays).toMatchObject({
    criticalPoints: false,
    phaseSingularities: false,
  });
});
