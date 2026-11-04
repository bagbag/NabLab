import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createFlowVortexScene } from '../model/field-scenes';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';

const gpu = vi.hoisted(() => ({
  idleFailure: false,
  disposed: [] as string[],
  created: 0,
  // One entry per GPU wait the worker may request: the field status read, the Flow status read, the summary.
  reads: [] as string[],
}));

vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule({
    assertIdle() {
      if (gpu.idleFailure) {
        throw Error('context busy');
      }
    },
  }),
);
vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => ({
    stats: { parameterUploadBytes: 0, liveBuffers: 0 },
    async stage(_preparation: unknown, _input: unknown, options?: { readStatus?: boolean }) {
      gpu.reads.push(`field:${options?.readStatus ?? true}`);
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
      gpu.reads.push('summary');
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
vi.mock('../runtime/field-webgpu-view', () => ({
  createFieldWebGpuView: async () => ({
    async render() {},
    async stage() {
      return {};
    },
    async present() {},
    abort() {},
    dispose() {},
  }),
}));
vi.mock('../runtime/flow-webgpu', () => ({
  createFlowWebGpu: () => {
    const name = `flow-${++gpu.created}`;
    const span = { marker: name };
    return {
      stats: { parameterUploadBytes: 0, readbackBytes: 0, liveBuffers: 0 },
      async stageReset() {
        return { span };
      },
      async stageEdit() {
        return { span };
      },
      async stageAdvance(input: { readStatus?: boolean }) {
        gpu.reads.push(`flow:${input.readStatus ?? true}`);
        return { span };
      },
      candidateOutput(candidate: { span: unknown }) {
        return candidate.span;
      },
      accept() {
        return { definition: {} };
      },
      abort() {},
      committedMetadata() {
        return { definition: {} };
      },
      committedOutput() {
        return span;
      },
      dispose() {
        gpu.disposed.push(name);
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
afterEach(() => {
  gpu.idleFailure = false;
  owner?.onmessage?.({ data: { kind: 'dispose', session: 1 } });
  vi.unstubAllGlobals();
});
const send = (data: FieldSessionRequest) => owner.onmessage!({ data });
async function reply(id: number) {
  await vi.waitFor(() => expect(replies.some((item) => 'id' in item && item.id === id)).toBe(true));
  return replies.find((item) => 'id' in item && item.id === id)!;
}

async function boot() {
  vi.resetModules();
  replies.length = 0;
  gpu.disposed.length = 0;
  gpu.created = 0;
  gpu.reads.length = 0;
  owner = {
    postMessage(posted) {
      replies.push(posted);
    },
    close() {},
  };
  vi.stubGlobal('self', owner);
  const workerEntry = '../runtime/field-execution-worker';
  await import(workerEntry);
  const canvas = {
    width: 96,
    height: 96,
    getContext() {
      return { configure() {}, unconfigure() {} };
    },
  } as unknown as OffscreenCanvas;
  send({ kind: 'init', session: 1, canvas });
  await vi.waitFor(() => expect(replies.at(-1)?.kind).toBe('ready'));
}

const recipe = createFlowVortexScene(71);

test('a rejected replacement disposes the Flow adapter it created for the candidate', async () => {
  await boot();
  gpu.idleFailure = true;
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: {
      kind: 'replace',
      document: recipe.document,
      workspace: recipe.workspace,
      activateCustomCode: false,
    },
  });
  expect((await reply(1)).kind).toBe('rejected');
  expect(gpu.created).toBe(1);
  expect(gpu.disposed).toEqual(['flow-1']);
});

test('a rejected advance aborts the accepted Flow adapter without disposing it', async () => {
  await boot();
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: {
      kind: 'replace',
      document: recipe.document,
      workspace: recipe.workspace,
      activateCustomCode: false,
    },
  });
  const accepted = await reply(1);
  if (accepted.kind !== 'result' || accepted.result.kind !== 'commit') {
    throw Error(`Flow fixture replacement failed: ${JSON.stringify(accepted)}`);
  }
  gpu.idleFailure = true;
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: accepted.result.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  expect((await reply(2)).kind).toBe('rejected');
  expect(gpu.created).toBe(1);
  expect(gpu.disposed).toEqual([]);
});

test('advance on a Flow scene takes no GPU reads while the replacement that built it keeps its field read', async () => {
  await boot();
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: {
      kind: 'replace',
      document: recipe.document,
      workspace: recipe.workspace,
      activateCustomCode: false,
    },
  });
  const accepted = await reply(1);
  if (accepted.kind !== 'result' || accepted.result.kind !== 'commit') {
    throw Error(`Flow fixture replacement failed: ${JSON.stringify(accepted)}`);
  }
  expect(gpu.reads).toContain('field:true');
  gpu.reads.length = 0;
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: accepted.result.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const advanced = await reply(2);
  expect(advanced.kind).toBe('result');
  expect(gpu.reads).toEqual(['field:false', 'flow:false']);
});
