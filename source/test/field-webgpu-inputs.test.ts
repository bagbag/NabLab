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
function fixture(paints: readonly (readonly number[])[], jobs = 1) {
  const nodes = paints.map((values, i): FieldObjectDefinition => ({
    ...scalarObjectDefaults(`input-${i}`),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: Math.sqrt(values.length), values },
  }));
  const index = new Map(nodes.map((node) => [node.id, node]));
  const program: OrderedFieldProgram = {
    instructions: nodes.map(({ id }) => ({
      id,
      kind: 'resident-input',
      outside: 'unavailable',
      output: { nativeKind: 'scalar', units: 'dimensionless' },
    })),
    roots: [],
    requests: [],
    bound: [],
    closure: nodes.map((_, i) => i),
    jobs: Array.from({ length: jobs }, (_, job) => ({
      nativeRoot: 0,
      lattice: squareLattice(3),
      invocationOffset: job * 9,
      invocationCount: 9,
      closure: nodes.map((_, i) => i),
    })),
  };
  return { index, program, layout: describeFieldInputs(program, index) };
}
const square = [0, 0.25, 0.5, 1];
const nine = Array.from({ length: 9 }, (_, i) => i / 8);

test('native-only programs allocate/upload no input storage', () => {
  const { inputs, gpu } = setup(),
    { layout } = fixture([]);
  inputs.upload(layout);
  expect(inputs.buffer()).toBeUndefined();
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  expect(inputs.stats).toMatchObject({
    liveBuffers: 0,
    inputUploadBytes: 0,
    paintPackCount: 0,
    nativeCpuSamples: 0,
  });
});
test('each paint gets one region however many output jobs read it', () => {
  const { layout } = fixture([square, nine], 2);
  expect(layout.regions.map(({ wordOffset }) => wordOffset)).toEqual([0, 4]);
  expect(layout.bindings.map((binding) => [binding.wordOffset, binding.samples])).toEqual([
    [0, 2],
    [4, 3],
  ]);
  expect(layout.byteLength).toBe(13 * 4);
});
test('unchanged paint is not iterated, packed or uploaded on repeated evaluation', () => {
  const { inputs } = setup(),
    { layout } = fixture([[...square]]);
  inputs.upload(layout);
  const buffer = inputs.buffer();
  Object.defineProperty(layout.regions[0].values, Symbol.iterator, {
    value: () => {
      throw Error('must not read unchanged paint');
    },
  });
  inputs.upload(layout);
  expect(inputs.buffer()).toBe(buffer);
  expect(inputs.stats).toMatchObject({
    paintPackCount: 1,
    paintUploadBytes: 16,
    liveBuffers: 1,
  });
});
test('an edited paint uploads alone', () => {
  const { inputs } = setup();
  inputs.upload(fixture([square, nine]).layout);
  const buffer = inputs.buffer();
  inputs.upload(fixture([square, nine.toReversed()]).layout);
  expect(inputs.buffer()).toBe(buffer);
  expect(inputs.stats).toMatchObject({ paintPackCount: 3, paintUploadBytes: 16 + 36 + 36, liveBuffers: 1 });
});
test('paint left out of one command returns to its buffer', () => {
  const { inputs } = setup(),
    { layout } = fixture([square]);
  inputs.upload(layout);
  const buffer = inputs.buffer();
  inputs.upload(fixture([]).layout);
  inputs.upload(layout);
  expect(inputs.buffer()).toBe(buffer);
  expect(inputs.stats).toMatchObject({ paintUploadBytes: 32, liveBuffers: 1 });
});
test('unneeded paint payloads are never read and dispose releases owned buffers only', () => {
  const { inputs, context } = setup(),
    source = fixture([]);
  source.index.set('inactive', {
    get producer() {
      throw Error('inactive paint scanned');
    },
  } as unknown as FieldObjectDefinition);
  expect(describeFieldInputs(source.program, source.index).regions).toHaveLength(0);
  inputs.upload(fixture([square]).layout);
  inputs.dispose();
  expect(inputs.stats.liveBuffers).toBe(0);
  expect(context.status).toBe('alive');
});
