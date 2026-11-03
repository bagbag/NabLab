import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';

const events = vi.hoisted(() => [] as string[]);
vi.mock('../runtime/webgpu-context', () => ({
  createWebGpuContext: async () => ({
    device: { gpu: { lost: new Promise(() => {}) } },
    status: 'alive',
    assertAlive() {},
    assertIdle() {},
    onDispose: () => () => {},
    dispose() {},
    deferCleanup: (cleanup: () => void) => cleanup(),
    capabilities: {
      canvasFormat: 'rgba8unorm',
      limits: { maxBufferSize: 1e8, maxStorageBufferBindingSize: 1e8, maxTextureDimension2D: 8192 },
    },
  }),
}));
vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    let committed: { parameters: unknown; spans: Map<number, unknown> } | undefined;
    const candidate = () => ({ parameters: {}, spans: new Map<number, unknown>() });
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      async stage() {
        events.push('field-stage');
        return candidate();
      },
      async stageNativeFrame() {
        events.push('field-native-stage');
        return candidate();
      },
      candidateParameters: (value: { parameters: unknown }) => value.parameters,
      candidateOutputSpan(value: { spans: Map<number, unknown> }, root: number) {
        if (!value.spans.has(root)) value.spans.set(root, { root });
        return value.spans.get(root);
      },
      accept(value: { parameters: unknown; spans: Map<number, unknown> }) {
        committed = value;
      },
      committedParameters: () => committed?.parameters,
      committedOutput: (root: number) => committed?.spans.get(root),
      abort() {},
      dispose() {},
    };
  },
}));
vi.mock('../runtime/field-webgpu-queries', async () => {
  const { workerScalarFrameMock } = await import('./fixtures/worker-scalar-frame-mock');
  return { createFieldWebGpuQueries: async () => workerScalarFrameMock(events) };
});
vi.mock('../runtime/field-webgpu-inputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/field-webgpu-inputs')>()),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    async stage() {
      events.push('input-stage');
      return { buffer: {} };
    },
    candidateBuffer: (value: { buffer: unknown }) => value.buffer,
    committedBuffer: () => undefined,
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
    async present(_candidate: unknown, target: () => unknown) {
      target();
    },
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
function canvas(): OffscreenCanvas {
  const value = { width: 64, height: 64 };
  return Object.assign(value, {
    getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => value }),
  }) as unknown as OffscreenCanvas;
}
async function reply(id: number) {
  await vi.waitFor(() => expect(replies.some((value) => 'id' in value && value.id === id)).toBe(true));
  return replies.find((value) => 'id' in value && value.id === id)!;
}
async function setup() {
  vi.resetModules();
  replies.length = 0;
  events.length = 0;
  owner = { postMessage: (value) => replies.push(value), close() {} };
  vi.stubGlobal('self', owner);
  await import('../runtime/field-execution-worker');
  const initial = initialMainRecipe(),
    workerCanvas = canvas();
  send({ kind: 'init', session: 1, canvas: workerCanvas });
  await vi.waitFor(() => expect(replies.at(-1)?.kind).toBe('ready'));
  send({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: { kind: 'replace', ...initial, activateCustomCode: false },
  });
  const replaced = await reply(1);
  if (replaced.kind !== 'result' || replaced.result.kind !== 'commit')
    throw Error('Worker replacement failed');
  return { initial, generation: replaced.result.generation, diagnostics: replaced.result.diagnostics };
}
function timingRecord(value: FieldSessionReply, id: number) {
  if (value.kind !== 'result' || !('diagnostics' in value.result))
    throw Error(`Command ${id} did not publish diagnostics`);
  const timings = value.result.diagnostics.timings;
  expect(timings).toBeDefined();
  expect(timings?.basis).toBe('worker-wall');
  for (const name of [
    'planningMs',
    'customMs',
    'inputMs',
    'fieldMs',
    'analysisMs',
    'flowMs',
    'drawMs',
    'observationCopyMs',
  ] as const) {
    const duration = timings?.[name];
    if (duration !== undefined) expect(Number.isFinite(duration) && duration >= 0).toBe(true);
  }
  return { result: value.result, timings: timings! };
}

test('strict and native commands publish measured worker-wall phases; workspace reuse omits unmeasured work', async () => {
  const initial = await setup();
  await vi.waitFor(() => expect(replies.some((value) => value.kind === 'scalar-controls')).toBe(true));
  const controls = replies.find((value) => value.kind === 'scalar-controls');
  expect(
    controls?.kind === 'scalar-controls' &&
      typeof controls.readbackMs === 'number' &&
      Number.isFinite(controls.readbackMs) &&
      controls.readbackMs >= 0,
  ).toBe(true);
  expect(initial.diagnostics.timings).toMatchObject({
    basis: 'worker-wall',
    mode: 'strict',
  });
  for (const phase of ['planningMs', 'inputMs', 'fieldMs', 'analysisMs', 'observationCopyMs'] as const) {
    expect(Number.isFinite(initial.diagnostics.timings?.[phase])).toBe(true);
  }
  expect(Number.isFinite(initial.diagnostics.timings?.drawMs)).toBe(true);
  expect(initial.diagnostics.timings?.customMs).toBeUndefined();
  expect(initial.diagnostics.timings?.flowMs).toBeUndefined();

  const workspace = { ...initial.initial.workspace, camera: { x: 0.55, y: 0.5, zoom: 1 } };
  send({
    kind: 'command',
    session: 1,
    id: 2,
    basis: initial.generation,
    command: { kind: 'workspace', workspace, policyUpdates: [] },
  });
  const fast = timingRecord(await reply(2), 2);
  expect(fast.result.kind).toBe('workspace');
  expect(fast.timings.mode).toBe('strict');
  expect(Number.isFinite(fast.timings.planningMs)).toBe(true);
  expect(Number.isFinite(fast.timings.analysisMs)).toBe(true);
  expect(fast.timings.inputMs).toBeUndefined();
  expect(fast.timings.fieldMs).toBeUndefined();
  expect(Number.isFinite(fast.timings.drawMs)).toBe(true);

  send({
    kind: 'command',
    session: 1,
    id: 3,
    basis: initial.generation,
    command: { kind: 'advance', ticks: 1 },
  });
  const native = timingRecord(await reply(3), 3);
  expect(native.result.kind).toBe('frame-submitted');
  expect(native.timings.mode).toBe('native');
  expect(Number.isFinite(native.timings.planningMs)).toBe(true);
  expect(Number.isFinite(native.timings.inputMs)).toBe(true);
  expect(Number.isFinite(native.timings.fieldMs)).toBe(true);
  expect(Number.isFinite(native.timings.analysisMs)).toBe(true);
});
