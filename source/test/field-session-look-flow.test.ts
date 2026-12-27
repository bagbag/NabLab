import { afterEach, expect, test, vi } from 'vite-plus/test';

import { passLook, patchLook, type Look } from '../looks';
import { createFlowVortexScene } from '../model/field-scenes';
import { FieldSession } from '../runtime/field-session';
import { presentationCanvas } from './fixtures/session-host';

type ViewRequest = {
  look: { brightness?: number; particles?: boolean; overlays: Record<string, boolean | undefined> };
  flow?: { appearance: unknown };
};
const view = vi.hoisted(() => ({
  presented: [] as ViewRequest[],
}));

vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule(),
);
vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    const evaluate = async () => {};
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      prepareEvaluation: () => evaluate,
      evaluate,
      output() {
        return {
          buffer: {},
          sampleOffset: 0,
          n: 3,
          kind: 2,
          frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
        };
      },
      parameters() {
        return {};
      },
      dispose() {},
    };
  },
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

/** The vortex by its direction, whose colors need no range of the values it shows. */
function directionScene() {
  const scene = createFlowVortexScene(71),
    { viewState } = scene.workspace,
    [view] = viewState.views,
    look: Look = {
      layers: [
        {
          kind: 'field',
          quantity: { from: 'view', derive: [{ op: 'direction' }] },
          draw: 'cyclic',
          cyclicWeight: 'none',
        },
        { kind: 'ribbons' },
      ],
    };
  return {
    ...scene,
    workspace: { ...scene.workspace, viewState: { ...viewState, views: [{ ...view, look }] } },
  };
}

async function boot() {
  view.presented.length = 0;
  const session = new FieldSession(presentationCanvas());
  sessions.push(session);
  await session.ready;
  return session;
}

test('a Flow scene draws ribbons, and a Look-only command redraws without a new generation', async () => {
  const session = await boot();
  const recipe = directionScene(),
    living = recipe.workspace.viewState,
    workspace = {
      ...recipe.workspace,
      viewState: { ...living, views: [{ ...living.views[0], samples: 17 }] },
    };
  const initial = await session.replace(recipe.document, workspace);
  await session.draw();
  expect(view.presented.at(-1)?.look.particles).toBe(true);
  const primary = workspace.viewState.views[0];
  expect(view.presented.at(-1)?.flow).toEqual(passLook(primary.look, primary.subject).flow);

  const changedLook = {
    ...workspace,
    viewState: {
      ...workspace.viewState,
      views: [
        {
          ...workspace.viewState.views[0],
          look: patchLook(workspace.viewState.views[0].look, { effects: { brightness: { value: 2 } } }),
        },
      ],
    },
  };
  const result = await session.setWorkspace(changedLook);
  await session.draw();
  expect(result.generation).toEqual(initial.generation);
  expect(view.presented.at(-1)?.look.brightness).toBe(2);
});

test('replace and advance on a Flow scene request no scalar summary', async () => {
  const session = await boot();
  const recipe = directionScene();
  await session.replace(recipe.document, recipe.workspace);
  const advanced = await session.advance(1 / 60);
  expect(advanced.time).toBeCloseTo(1 / 60, 9);
});

test('a Flow view draws no numeric overlays even when its Look carries the point marks', async () => {
  const session = await boot();
  const recipe = directionScene(),
    living = recipe.workspace.viewState,
    look = patchLook(living.views[0].look, {
      layers: { analysis: { criticalPoints: true, phaseSingularities: true } },
    });
  await session.replace(recipe.document, {
    ...recipe.workspace,
    viewState: { ...living, views: [{ ...living.views[0], look }] },
  });
  await session.draw();
  expect(view.presented.at(-1)?.look.overlays).toMatchObject({
    criticalPoints: false,
    phaseSingularities: false,
  });
});
