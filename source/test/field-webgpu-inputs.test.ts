import { Device, createMockGPUDevice, getMockGPUDeviceInstrumentation } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import type { FieldObjectDefinition } from '../model/field-document';
import { squareLattice } from '../model/lattice';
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
      output: { nativeKind: 'scalar', units: 'dimensionless' },
      ...(kind === 'custom' ? { customCode: '(x,y) => x*y' } : {}),
    })),
    roots: [],
    requests: [],
    bound: [],
    closure: kinds.map((_, i) => i),
    jobs: Array.from({ length: jobs }, (_, job) => ({
      nativeRoot: 0,
      lattice: squareLattice(3),
      invocationOffset: job * 9,
      invocationCount: 9,
      closure: kinds.map((_, i) => i),
    })),
  };
  return { index, program, layout: describeFieldInputs(program, index, 2) };
}
test('native-only programs allocate/upload no input storage', () => {
  const { inputs, gpu } = setup(),
    { layout } = fixture([]);
  inputs.upload(layout, []);
  expect(inputs.buffer()).toBeUndefined();
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  expect(inputs.stats).toMatchObject({
    liveBuffers: 0,
    inputUploadBytes: 0,
    paintPackCount: 0,
    nativeCpuSamples: 0,
  });
});
test('paint and custom each get one region however many output jobs read them', () => {
  const { layout } = fixture(['painted', 'custom'], 2);
  expect(layout.regions.map((region) => [region.kind, region.wordOffset])).toEqual([
    ['painted', 0],
    ['custom', 4],
  ]);
  expect(layout.bindings.map((binding) => [binding.wordOffset, binding.samples])).toEqual([
    [0, 2],
    [4, 3],
  ]);
  expect(layout.byteLength).toBe(13 * 4);
});
test('a custom region holds density + 1 samples per side, so its nodes sit on the density grid', () => {
  expect(fixture(['custom']).layout.regions[0]).toMatchObject({ kind: 'custom', samples: 3 });
});
test('unchanged paint is not iterated, packed or uploaded on repeated evaluation', () => {
  const { inputs } = setup(),
    { layout } = fixture(['painted']);
  inputs.upload(layout, []);
  const buffer = inputs.buffer();
  const values = layout.regions[0].kind === 'painted' ? layout.regions[0].values : [];
  Object.defineProperty(values, Symbol.iterator, {
    value: () => {
      throw Error('must not read unchanged paint');
    },
  });
  inputs.upload(layout, []);
  expect(inputs.buffer()).toBe(buffer);
  expect(inputs.stats).toMatchObject({
    paintPackCount: 1,
    paintUploadBytes: 16,
    liveBuffers: 1,
  });
});
test('custom upload does not re-upload retained paint', () => {
  const { inputs, gpu } = setup(),
    { layout } = fixture(['painted', 'custom']);
  const custom = [{ id: 'input-1', job: 0, values: new Float32Array(9).fill(0.2) }];
  inputs.upload(layout, custom);
  const encoder = vi.spyOn(gpu, 'createCommandEncoder');
  inputs.upload(layout, custom);
  expect(encoder).not.toHaveBeenCalled();
  expect(inputs.stats).toMatchObject({
    paintPackCount: 1,
    paintUploadBytes: 16,
    customUploadBytes: 72,
    liveBuffers: 1,
  });
});
test('missing custom data throws and leaves the paint in place without uploads', () => {
  const { inputs } = setup(),
    first = fixture(['painted']);
  inputs.upload(first.layout, []);
  const old = inputs.buffer();
  const mixed = fixture(['painted', 'custom']);
  expect(() => inputs.upload(mixed.layout, [])).toThrow(/Missing/);
  expect(inputs.buffer()).toBe(old);
  inputs.upload(first.layout, []);
  expect(inputs.buffer()).toBe(old);
  expect(inputs.stats.liveBuffers).toBe(1);
});
test('unneeded paint payloads are never read and dispose releases owned buffers only', () => {
  const { inputs, context } = setup(),
    source = fixture([]);
  source.index.set('inactive', {
    get producer() {
      throw Error('inactive paint scanned');
    },
  } as unknown as FieldObjectDefinition);
  expect(describeFieldInputs(source.program, source.index, 3).regions).toHaveLength(0);
  inputs.upload(fixture(['painted']).layout, []);
  inputs.dispose();
  expect(inputs.stats.liveBuffers).toBe(0);
  expect(context.status).toBe('alive');
});
