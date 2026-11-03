import { Device, createMockGPUDevice, getMockGPUDeviceInstrumentation } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../composition';
import type { FieldObjectDefinition } from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import type { OrderedFieldProgram } from '../runtime/field-plan';
import { createFieldWebGpuInputs, describeFieldInputs } from '../runtime/field-webgpu-inputs';
import { WebGpuContext } from '../runtime/webgpu-context';

const contexts: WebGpuContext[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});
function setup() {
  const gpu = createMockGPUDevice(),
    events = new EventTarget();
  Object.assign(gpu, {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    lost: new Promise(() => {}),
  });
  const context = new WebGpuContext(new Device(gpu), 'rgba8unorm');
  contexts.push(context);
  return { gpu, context, inputs: createFieldWebGpuInputs(context) };
}
function fixture(kinds: readonly ('painted' | 'custom')[], jobs = 1) {
  const nodes = kinds.map((kind, i): FieldObjectDefinition => ({
    ...scalarObjectDefaults(`input-${i}`),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer:
      kind === 'painted'
        ? { kind: 'painted', samples: 2, values: [0, 0.25, 0.5, 1] }
        : { kind: 'influence', formula: 'custom', code: '(x,y) => x*y', softness: 0.2 },
  }));
  const index = new Map(nodes.map((node) => [node.id, node]));
  const program: OrderedFieldProgram = {
    branch: 'living',
    instructions: kinds.map((kind, i) => ({
      id: nodes[i].id,
      kind: 'resident-input',
      inputKind: kind,
      sampleLayout: kind === 'painted' ? 'authored-field' : 'common-lattice',
      outside: 'unavailable',
      output: { nativeKind: 'scalar', units: 'legacy-value' },
      ...(kind === 'custom' ? { customCode: '(x,y) => x*y' } : {}),
    })),
    roots: [],
    requests: [],
    validationEntries: kinds.map((_, i) => i),
    jobs: Array.from({ length: jobs }, (_, job) => ({
      samples: 3,
      frame: identityCompositionFrame,
      invocationOffset: job * 9,
      invocationCount: 9,
      validationEntries: kinds.map((_, i) => i),
    })),
  };
  return { index, program, layout: describeFieldInputs(program, index) };
}
test('native-only programs allocate/upload no input storage', async () => {
  const { inputs, gpu } = setup(),
    { layout } = fixture([]);
  const token = await inputs.stage(layout, []);
  expect(inputs.candidateBuffer(token)).toBeUndefined();
  inputs.accept(token);
  expect(inputs.committedBuffer()).toBeUndefined();
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  expect(inputs.stats).toMatchObject({
    liveBuffers: 0,
    inputUploadBytes: 0,
    paintPackCount: 0,
    nativeCpuSamples: 0,
  });
});
test('paint is shared across output jobs while each custom lattice gets its own region', () => {
  const { layout } = fixture(['painted', 'custom'], 2);
  expect(layout.regions.map((region) => [region.kind, region.wordOffset])).toEqual([
    ['painted', 0],
    ['custom', 4],
    ['custom', 13],
  ]);
  expect(layout.bindings.map((binding) => [binding.job, binding.wordOffset, binding.samples])).toEqual([
    [0, 0, 2],
    [0, 4, 3],
    [1, 0, 2],
    [1, 13, 3],
  ]);
  expect(layout.byteLength).toBe(22 * 4);
});
test('unchanged paint is not iterated, packed or uploaded on repeated evaluation', async () => {
  const { inputs } = setup(),
    { layout } = fixture(['painted']);
  const first = await inputs.stage(layout, []),
    buffer = inputs.candidateBuffer(first);
  inputs.accept(first);
  const values = layout.regions[0].kind === 'painted' ? layout.regions[0].values : [];
  Object.defineProperty(values, Symbol.iterator, {
    value: () => {
      throw Error('must not read unchanged paint');
    },
  });
  const next = await inputs.stage(layout, []);
  expect(inputs.candidateBuffer(next)).toBe(buffer);
  inputs.accept(next);
  expect(inputs.stats).toMatchObject({
    paintPackCount: 1,
    paintUploadBytes: 16,
    copyBytes: 0,
    liveBuffers: 1,
  });
});
test('custom stages copy retained paint on the GPU and never repack it', async () => {
  const { inputs, gpu } = setup(),
    { layout } = fixture(['painted', 'custom']);
  const custom = [{ id: 'input-1', job: 0, values: new Float32Array(9).fill(0.2) }];
  inputs.accept(await inputs.stage(layout, custom));
  const encoder = vi.spyOn(gpu, 'createCommandEncoder');
  const next = await inputs.stage(layout, custom);
  inputs.accept(next);
  expect(encoder).toHaveBeenCalledTimes(1);
  expect(inputs.stats).toMatchObject({
    paintPackCount: 1,
    paintUploadBytes: 16,
    customUploadBytes: 72,
    copyBytes: 16,
    liveBuffers: 2,
  });
  const rejected = await inputs.stage(layout, custom);
  inputs.abort(rejected);
  expect(() => inputs.accept(rejected)).toThrow(/Stale/);
  const retry = await inputs.stage(layout, custom);
  inputs.accept(retry);
  expect(inputs.stats.liveBuffers).toBe(2);
});
test('missing custom data and a failed candidate preserve the committed paint without uploads', async () => {
  const { inputs, context } = setup(),
    first = fixture(['painted']);
  const token = await inputs.stage(first.layout, []),
    old = inputs.candidateBuffer(token);
  inputs.accept(token);
  const mixed = fixture(['painted', 'custom']);
  expect(inputs.committedBuffer()).toBe(old);
  await expect(inputs.stage(mixed.layout, [])).rejects.toThrow(/Missing/);
  vi.spyOn(context.device, 'popErrorScope').mockRejectedValueOnce(Error('GPU allocation failed'));
  const changed = fixture(['painted']);
  await expect(inputs.stage(changed.layout, [])).rejects.toThrow('GPU allocation failed');
  expect(inputs.committedBuffer()).toBe(old);
  const unchanged = await inputs.stage(first.layout, []);
  expect(inputs.candidateBuffer(unchanged)).toBe(old);
  inputs.abort(unchanged);
  expect(inputs.committedBuffer()).toBe(old);
  expect(inputs.stats.liveBuffers).toBe(1);
});
test('unneeded paint payloads are never read and dispose releases owned buffers only', async () => {
  const { inputs, context } = setup(),
    source = fixture([]);
  source.index.set('inactive', {
    get producer() {
      throw Error('inactive paint scanned');
    },
  } as unknown as FieldObjectDefinition);
  expect(describeFieldInputs(source.program, source.index).regions).toHaveLength(0);
  inputs.accept(await inputs.stage(fixture(['painted']).layout, []));
  inputs.dispose();
  expect(inputs.stats.liveBuffers).toBe(0);
  expect(context.status).toBe('alive');
});
