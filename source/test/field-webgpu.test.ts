import { Buffer, Device, createMockGPUDevice, getMockGPUDeviceInstrumentation } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../composition';
import { squareLattice } from '../model/lattice';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  PreparedFieldProgram,
} from '../runtime/field-plan';
import { createFieldWebGpu } from '../runtime/field-webgpu';
import { fieldDispatchWorkgroups, prepareFieldWgsl } from '../runtime/field-wgsl';
import { WebGpuContext } from '../runtime/webgpu-context';

const contexts: WebGpuContext[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});
function setup(overrides: Partial<GPUSupportedLimits> = {}) {
  const gpu = createMockGPUDevice(),
    events = new EventTarget();
  Object.assign(gpu, {
    limits: { ...gpu.limits, ...overrides },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    lost: new Promise<GPUDeviceLostInfo>(() => {}),
    pushErrorScope: vi.fn(),
    popErrorScope: vi.fn().mockResolvedValue(null),
  });
  const context = new WebGpuContext(new Device(gpu), 'rgba8unorm');
  contexts.push(context);
  return { context, gpu, evaluator: createFieldWebGpu(context) };
}
function fixture(sizes = [3]): PreparedFieldProgram {
  const scalar = { nativeKind: 'scalar', units: 'dimensionless' } as const;
  const instructions: FieldProgramInstruction[] = sizes.map((_, i) => ({
    id: `native-${i}`,
    kind: 'native-scalar',
    formula: 'blob',
    output: scalar,
  }));
  const descriptors: FieldNumericDescriptor[] = sizes.map((_, instruction) => ({
    instruction,
    id: `native-${instruction}`,
    kind: 'native-scalar',
    frame: { ...identityCompositionFrame },
    gain: 1,
    offset: 0,
    softness: 0.2,
    time: 0,
  }));
  let offset = 0;
  const roots = sizes.map((samples, instruction) => {
    const root = {
      instruction,
      object: `native-${instruction}`,
      nativeSelection: { kind: 'scalar', output: 'value' } as const,
      nativeOutput: scalar,
      lattice: squareLattice(samples),
      sampleOffset: offset,
      sampleCount: samples ** 2,
      closure: [instruction],
    };
    offset += root.sampleCount;
    return root;
  });
  return {
    program: {
      instructions,
      roots,
      requests: roots.map((root, nativeRoot) => ({
        nativeRoot,
        object: root.object,
        selection: root.nativeSelection,
        outputUnits: scalar.units,
      })),
      jobs: roots.map((root, nativeRoot) => ({
        nativeRoot,
        lattice: root.lattice,
        invocationOffset: root.sampleOffset,
        invocationCount: root.sampleCount,
        closure: root.closure,
      })),
      bound: [],
      closure: sizes.map((_, i) => i),
    },
    descriptors,
    residentInputs: [],
  };
}

// Host guard tests only: the public mock never evaluates WGSL. These rejections
// occur before allocation/compilation; real evaluation is a browser gate.
test('actual compiler preparation retains logical groups and maps large workloads to valid 2D dispatches', () => {
  const { gpu, evaluator } = setup(),
    preparation = prepareFieldWgsl(fixture([1024, 1024, 1024, 1024]));
  expect(preparation.workgroupCount).toBe(65536);
  expect(preparation.dispatchWorkgroups).toEqual([32768, 2]);
  expect(preparation.outputBufferByteLength).toBe(64 * 1024 * 1024);
  expect(fieldDispatchWorkgroups(65535 * 64)).toEqual([65535, 1]);
  expect(fieldDispatchWorkgroups(65536 * 64)).toEqual([32768, 2]);
  expect(fieldDispatchWorkgroups(65537 * 64)).toEqual([32769, 2]);
  expect(fieldDispatchWorkgroups(0)).toEqual([0, 1]);
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  expect(evaluator.stats).toMatchObject({
    liveBuffers: 0,
    parameterUploadBytes: 0,
  });
});

test('real storage/dispatch limits reject actual preparations without inventing a root or grid cap', async () => {
  const { evaluator, gpu } = setup({ maxStorageBufferBindingSize: 128 });
  await expect(evaluator.evaluate(prepareFieldWgsl(fixture()))).rejects.toThrow(/outputs.*144.*128/);
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  const small = setup({ maxComputeWorkgroupsPerDimension: 1 });
  await expect(small.evaluator.evaluate(prepareFieldWgsl(fixture([17])))).rejects.toThrow(
    'Field dispatch exceeds the supplied two-dimensional workgroup limit',
  );
  expect(getMockGPUDeviceInstrumentation(small.gpu).calls.createBuffer).toBe(0);
});

test('mismatched preparation counts and byte requirements reject before any GPU calls', async () => {
  const { evaluator, gpu } = setup(),
    valid = prepareFieldWgsl(fixture());
  for (const invalid of [
    { ...valid, sampleCount: 10 },
    { ...valid, workgroupCount: 2 },
  ]) {
    await expect(evaluator.evaluate(invalid as typeof valid)).rejects.toThrow(/Inconsistent/);
  }
  await expect(evaluator.evaluate({ ...valid, dispatchWorkgroups: [2, 1] } as typeof valid)).rejects.toThrow(
    /2D dispatch/,
  );
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
});

test('evaluating maps no numeric status: a rejected value is an unavailable pixel, not a refusal', async () => {
  const { evaluator, gpu } = setup(),
    preparation = prepareFieldWgsl(fixture()),
    rejectedStatus = new ArrayBuffer(4);
  const createCommandEncoder = gpu.createCommandEncoder.bind(gpu);
  vi.spyOn(gpu, 'createCommandEncoder').mockImplementation(() => {
    const encoder = createCommandEncoder();
    return Object.assign(encoder, { clearBuffer: vi.fn() }) as GPUCommandEncoder;
  });
  new DataView(rejectedStatus).setUint32(0, 1, true);
  const read = vi.spyOn(Buffer.prototype, 'read').mockResolvedValue(rejectedStatus);

  await evaluator.evaluate(preparation);
  expect(read).not.toHaveBeenCalled();
  expect(evaluator.stats).toMatchObject({ nativeCpuSamples: 0 });
});

test('a refused evaluator reservation keeps the accepted output and parameter loans readable', async () => {
  const { evaluator, gpu } = setup();
  await evaluator.evaluate(prepareFieldWgsl(fixture()));
  const output = evaluator.output(0);
  const parameters = evaluator.parameters();
  const live = evaluator.stats.liveBuffers;
  vi.mocked(gpu.popErrorScope).mockResolvedValueOnce({
    message: 'Device memory exhausted',
  } as GPUOutOfMemoryError);

  await expect(evaluator.admitEvaluation(prepareFieldWgsl(fixture([5])))).rejects.toThrow(
    'Device memory exhausted',
  );
  expect(evaluator.output(0)).toBe(output);
  expect(evaluator.parameters()).toBe(parameters);
  expect(evaluator.stats.liveBuffers).toBe(live);

  const admitted = await evaluator.admitEvaluation(prepareFieldWgsl(fixture([5])));
  expect(admitted.output(0).buffer).not.toBe(output.buffer);
  expect(evaluator.output(0)).toBe(output);
  admitted.submit();
  admitted.release();
  expect(evaluator.output(0)).toBe(admitted.output(0));
});

test('unsupported four-storage layout fails explicitly and evaluator disposal leaves the borrowed context alive', () => {
  expect(() => setup({ maxStorageBuffersPerShaderStage: 3 })).toThrow(/four-binding/);
  const { context, evaluator } = setup();
  const destroy = vi.spyOn(context.device, 'destroy');
  evaluator.dispose();
  evaluator.dispose();
  expect(context.status).toBe('alive');
  expect(destroy).not.toHaveBeenCalled();
  context.dispose();
  expect(destroy).toHaveBeenCalledTimes(1);
});

test('shared-context overlap and disposed calls reject without touching native storage', async () => {
  const { context, evaluator, gpu } = setup();
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const parent = context.run(async () => {
    await barrier;
  });
  try {
    await expect(evaluator.evaluate(prepareFieldWgsl(fixture()))).rejects.toThrow(/busy/);
  } finally {
    release();
    await parent;
  }
  evaluator.dispose();
  await expect(evaluator.evaluate(prepareFieldWgsl(fixture()))).rejects.toThrow(/disposed/);
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
});

test('actual resident preparation requires the borrowed whole storage buffer before allocations; evaluator never substitutes a CPU/dummy grid', async () => {
  const { evaluator, gpu } = setup(),
    source = fixture(),
    scalar = source.program.instructions[0].output;
  const resident: PreparedFieldProgram = {
    ...source,
    program: {
      ...source.program,
      instructions: [
        {
          id: 'native-0',
          kind: 'resident-input',
          inputKind: 'painted',
          sampleLayout: 'authored-field',
          outside: 'unavailable',
          output: scalar,
        },
      ],
    },
    descriptors: [
      {
        instruction: 0,
        id: 'native-0',
        kind: 'painted',
        frame: { ...identityCompositionFrame },
        gain: 1,
        offset: 0,
      },
    ],
    residentInputs: [
      {
        instruction: 0,
        id: 'native-0',
        kind: 'painted',
        wordOffset: 0,
        samples: 2,
        dimensions: [2, 2],
        frame: { ...identityCompositionFrame },
        reconstruction: 'component-bilinear',
        outside: 'unavailable',
      },
    ],
  };
  const preparation = prepareFieldWgsl(resident);
  expect(preparation.inputBufferByteLength).toBe(16);
  await expect(evaluator.evaluate(preparation)).rejects.toThrow(/resident input.*STORAGE/);
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
});
