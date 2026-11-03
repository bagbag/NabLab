import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createFlowVortexScene } from '../model/field-scenes';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';

const flow = vi.hoisted(() => ({
  lifecycle: [] as string[],
  span: { marker: 'accepted-flow-span' },
}));
const view = vi.hoisted(() => ({
  presented: [] as { palette: string; particles: unknown }[],
}));
function recordView(request: { look: { palette: string }; flow?: { particles?: unknown } }) {
  view.presented.push({ palette: request.look.palette, particles: request.flow?.particles });
}

vi.mock('../runtime/webgpu-context', () => ({
  createWebGpuContext: async () => ({
    device: { gpu: { lost: new Promise(() => {}) } },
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
  createFieldWebGpu: () => ({
    stats: { parameterUploadBytes: 0, liveBuffers: 0 },
    async stage() {
      return {};
    },
    accept() {},
    abort() {},
    candidateOutputSpan() {
      return { buffer: {}, sampleOffset: 0, n: 3, kind: 2, frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 } };
    },
    dispose() {},
  }),
}));
vi.mock('../runtime/field-webgpu-queries', () => ({
  createFieldWebGpuQueries: async () => ({
    stats: { readbackBytes: 0 },
    async summarize() {
      return { available: false };
    },
    dispose() {},
  }),
}));
vi.mock('../runtime/field-webgpu-inputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/field-webgpu-inputs')>()),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    async stage() {
      return {};
    },
    candidateBuffer() {
      return undefined;
    },
    accept() {},
    abort() {},
    dispose() {},
  }),
}));
vi.mock('../runtime/field-webgpu-view', () => {
  return {
    createFieldWebGpuView: async () => ({
      async render(_root: unknown, request: { look: { palette: string }; flow?: { particles?: unknown } }) {
        recordView(request);
      },
      async stage(_root: unknown, request: { look: { palette: string }; flow?: { particles?: unknown } }) {
        return { palette: request.look.palette, particles: request.flow?.particles };
      },
      async present(candidate: { palette: string; particles: unknown }) {
        view.presented.push(candidate);
      },
      abort() {},
      dispose() {},
    }),
  };
});
vi.mock('../runtime/flow-webgpu', () => ({
  createFlowWebGpu: () => {
    let committed = flow.span;
    return {
      stats: { parameterUploadBytes: 0, readbackBytes: 0, liveBuffers: 0 },
      async stageReset() {
        flow.lifecycle.push('stageReset');
        return { span: flow.span };
      },
      async stageEdit() {
        flow.lifecycle.push('stageEdit');
        return { span: flow.span };
      },
      async stageAdvance() {
        flow.lifecycle.push('stageAdvance');
        return { span: flow.span };
      },
      candidateOutput(candidate: { span: unknown }) {
        return candidate.span;
      },
      accept(candidate: { span: typeof flow.span }) {
        flow.lifecycle.push('accept');
        committed = candidate.span;
        return { definition: {} };
      },
      abort() {},
      committedMetadata() {
        return { definition: {} };
      },
      committedOutput() {
        return committed;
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
async function reply(id: number) {
  await vi.waitFor(() => expect(replies.some((item) => 'id' in item && item.id === id)).toBe(true));
  return replies.find((item) => 'id' in item && item.id === id)!;
}

test('Look-only worker command reuses the committed Flow span without advancing Flow', async () => {
  vi.resetModules();
  replies.length = 0;
  flow.lifecycle.length = 0;
  view.presented.length = 0;
  owner = {
    postMessage(posted) {
      replies.push(posted);
    },
    close() {},
  };
  vi.stubGlobal('self', owner);
  const workerEntry = '../runtime/field-execution-worker';
  await import(workerEntry);

  const recipe = createFlowVortexScene(71),
    workspace = { ...recipe.workspace, preferredAnalysisSamples: 17 },
    canvas = {
      width: 96,
      height: 96,
      getContext() {
        return { configure() {}, unconfigure() {} };
      },
    } as unknown as OffscreenCanvas;
  send({ kind: 'init', session: 1, canvas });
  await vi.waitFor(() => expect(replies.at(-1)?.kind).toBe('ready'));
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: { kind: 'replace', document: recipe.document, workspace, activateCustomCode: false },
  });
  const initial = await reply(1);
  if (initial.kind !== 'result' || initial.result.kind !== 'commit') {
    throw Error(`Flow fixture replacement failed: ${JSON.stringify(initial)}`);
  }
  expect(flow.lifecycle).toEqual(['stageReset', 'accept']);
  const acceptedSpan = view.presented.at(-1)?.particles;
  expect(acceptedSpan).toBe(flow.span);

  const changedLook = {
    ...workspace,
    modes: {
      ...workspace.modes,
      living: { ...workspace.modes.living, look: { ...workspace.modes.living.look, palette: 'magma' } },
    },
  };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.result.generation,
    command: { kind: 'workspace', workspace: changedLook },
  });
  const result = await reply(2);
  if (result.kind !== 'result' || result.result.kind !== 'workspace') {
    throw Error('Look-only command did not complete as a workspace result');
  }
  expect(result.result.generation).toEqual(initial.result.generation);
  expect(view.presented.at(-1)).toEqual({ palette: 'magma', particles: acceptedSpan });
  expect(flow.lifecycle).toEqual(['stageReset', 'accept']);
});
