import { Buffer, bind, createBindGroupLayout } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { readFieldGpuSample, type FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  FieldSelectionShape,
  PreparedFieldProgram,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import { fieldDispatchWorkgroups, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const contexts: WebGpuContext[] = [],
  evaluators: FieldWebGpu[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const evaluator of evaluators.splice(0)) {
    evaluator.dispose();
  }
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});
async function setup() {
  const context = await createWebGpuContext();
  contexts.push(context);
  const evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  return { context, evaluator };
}
const scalar = { nativeKind: 'scalar', units: 'dimensionless' } as const;
const vector = { nativeKind: 'vector', units: 'world/scene-second' } as const;
const complex = { nativeKind: 'complex', units: 'dimensionless' } as const;
const frame = () => ({ ...identityCompositionFrame });
function fixture(
  instructions: FieldProgramInstruction[],
  descriptors: FieldNumericDescriptor[],
  sizes = [3],
  indices = sizes.map(() => 0),
): PreparedFieldProgram {
  let sampleOffset = 0;
  const roots = sizes.map((samples, i) => {
    const instruction = indices[i],
      entry = instructions[instruction],
      sampleCount = samples ** 2;
    const nativeSelection: FieldSelectionShape =
      entry.output.nativeKind === 'complex'
        ? { kind: 'complex', output: 'amplitude' }
        : entry.output.nativeKind === 'vector'
          ? { kind: 'vector', output: 'velocity', meaning: 'velocity' }
          : { kind: 'scalar', output: 'value' };
    const root = {
      instruction,
      object: entry.id,
      nativeOutput: entry.output,
      nativeSelection,
      samples,
      frame: frame(),
      sampleOffset,
      sampleCount,
      validationEntries: [instruction],
    };
    sampleOffset += sampleCount;
    return root;
  });
  return {
    program: {
      branch: 'living',
      instructions,
      roots,
      requests: roots.map((root, nativeRoot) => ({
        nativeRoot,
        object: root.object,
        selection: root.nativeSelection,
        outputUnits: root.nativeOutput.units,
      })),
      jobs: roots.map((root, nativeRoot) => ({
        nativeRoot,
        samples: root.samples,
        frame: root.frame,
        invocationOffset: root.sampleOffset,
        invocationCount: root.sampleCount,
        validationEntries: root.validationEntries,
      })),
      validationEntries: [...new Set(indices)].toSorted((a, b) => a - b),
    },
    descriptors,
    residentInputs: [],
  };
}
function native(n = 3, gain = 1, offset = 0): PreparedFieldProgram {
  return fixture(
    [{ id: 'native', kind: 'native-scalar', formula: 'blob', output: scalar }],
    [
      {
        instruction: 0,
        id: 'native',
        kind: 'native-scalar',
        frame: frame(),
        gain,
        offset,
        softness: 0.2,
        time: 0,
      },
    ],
    [n],
  );
}
function mixed(): PreparedFieldProgram {
  return fixture(
    [
      { id: 'native', kind: 'native-scalar', formula: 'blob', output: scalar },
      { id: 'vector', kind: 'vector', kernel: 'uniform', output: vector },
      { id: 'wave', kind: 'complex', family: 'complex-wave', geometry: 'plane', output: complex },
    ],
    [
      {
        instruction: 0,
        id: 'native',
        kind: 'native-scalar',
        frame: frame(),
        gain: 1,
        offset: 0,
        softness: 0.2,
        time: 0,
      },
      { instruction: 1, id: 'vector', kind: 'vector', frame: frame(), strength: 1, scale: 1, seed: 0 },
      {
        instruction: 2,
        id: 'wave',
        kind: 'complex-wave',
        frame: frame(),
        coefficient: [2, -1],
        wavenumber: 0,
        angularFrequency: 0,
        sceneTime: 0,
      },
    ],
    [3, 2, 3],
    [0, 1, 2],
  );
}
async function observe(context: WebGpuContext, span: FieldGpuRootSpan, index = 0) {
  return context.run(async () => {
    const buffer = context.device.createBuffer({ size: 16, usage: ['copy_dst', 'copy_src'] });
    try {
      const encoder = context.device.gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(span.buffer, (span.sampleOffset + index) * 16, buffer.gpu, 0, 16);
      context.device.gpu.queue.submit([encoder.finish()]);
      return readFieldGpuSample(await buffer.read(16));
    } finally {
      buffer.destroy();
    }
  });
}

async function parameterWords(context: WebGpuContext, source: GPUBuffer, bytes: number) {
  return context.run(async () => {
    const target = context.device.createBuffer({ size: bytes, usage: ['copy_dst', 'copy_src'] });
    try {
      const encoder = context.device.gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(source, 0, target.gpu, 0, bytes);
      context.device.gpu.queue.submit([encoder.finish()]);
      return new Uint32Array(await target.read(bytes));
    } finally {
      target.destroy();
    }
  });
}

test('actual mixed program evaluates scalar/vector/complex odd spans on the parent Device with no evaluator readback', async () => {
  const { context, evaluator } = await setup(),
    preparation = prepareFieldWgsl(mixed());
  const reads = vi.spyOn(Buffer.prototype, 'read');
  await evaluator.evaluate(preparation);
  expect(reads).not.toHaveBeenCalled();
  expect(evaluator.stats.readbackBytes).toBe(0);
  expect(evaluator.stats.parameterUploadBytes).toBe(preparation.params.byteLength);
  const a = evaluator.output(0),
    b = evaluator.output(1),
    c = evaluator.output(2);
  expect([a, b, c].map((span) => span.sampleOffset)).toEqual([0, 9, 13]);
  expect(a.buffer).toBe(b.buffer);
  expect(b.buffer).toBe(c.buffer);
  expect((b.sampleOffset * 16) % 256).not.toBe(0);
  expect(await observe(context, a, 4)).toMatchObject({
    components: [1, 0],
    kind: 1,
    nativeValid: true,
  });
  const velocity = await observe(context, b);
  expect(velocity).toMatchObject({ kind: 2, nativeValid: true });
  expect(velocity.components[0]).toBeCloseTo(0.5, 6);
  expect(velocity.components[1]).toBeCloseTo(0, 6);
  expect(await observe(context, c)).toMatchObject({ components: [2, -1], kind: 3, nativeValid: true });
  expect(evaluator.stats.readbackBytes).toBe(0);
  expect(evaluator.stats.inputUploadBytes).toBe(0);
  expect(evaluator.stats.nativeCpuSamples).toBe(0);
});

test('parameters are snapshotted at entry; pose/clock/coefficient/grid edits reuse the exact program pipeline', async () => {
  const { context, evaluator } = await setup(),
    preparation = prepareFieldWgsl(native());
  const evaluating = evaluator.evaluate(preparation);
  preparation.params.fill(0);
  await evaluating;
  expect((await observe(context, evaluator.output(0), 4)).components[0]).toBe(1);
  const next = native(17, 2, 0.25),
    nextPreparation = prepareFieldWgsl(next),
    baselineCode = prepareFieldWgsl(native()).code;
  expect(nextPreparation.code).toBe(baselineCode);
  const compiled = evaluator.stats.compileCount;
  await evaluator.evaluate(nextPreparation);
  expect(evaluator.stats.compileCount).toBe(compiled);
  expect((await observe(context, evaluator.output(0), 8 * 17 + 8)).components[0]).toBe(2.5);
  expect(await parameterWords(context, evaluator.parameters(), nextPreparation.params.byteLength)).toEqual(
    nextPreparation.params,
  );
  const wave = mixed(),
    firstWave = prepareFieldWgsl(wave);
  await evaluator.evaluate(firstWave);
  const edited = structuredClone(wave);
  const descriptor = edited.descriptors[2];
  if (descriptor.kind !== 'complex-wave') {
    throw Error('wave fixture');
  }
  (edited.descriptors as FieldNumericDescriptor[])[2] = {
    ...descriptor,
    coefficient: [3, 0.5],
    sceneTime: 4,
    frame: { ...descriptor.frame, rotation: 0.2 },
  };
  const nextWave = prepareFieldWgsl(edited);
  expect(nextWave.code).toBe(firstWave.code);
  const waveCompiled = evaluator.stats.compileCount;
  await evaluator.evaluate(nextWave);
  expect(evaluator.stats.compileCount).toBe(waveCompiled);
});

async function produceInput(context: WebGpuContext, buffer: GPUBuffer, invalid = false, offset = 0) {
  await context.run(async () => {
    const device = context.device,
      gpu = device.gpu;
    const shader =
      device.createShader(`@group(0) @binding(0) var<storage,read_write> residentValues:array<u32>;
      @compute @workgroup_size(4) fn main(@builtin(global_invocation_id) i:vec3<u32>){residentValues[i.x]=${invalid ? '0x7fc00000u' : `bitcast<u32>(f32(i.x+1u)+${offset}.0)`};}`);
    const layout = createBindGroupLayout(device, {
      entries: [bind.storage(0, 'compute', { minBindingSize: 16 })],
    });
    const pipeline = await gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module: shader.gpu, entryPoint: 'main' },
    });
    const group = gpu.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer } }] }),
      encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(1);
    pass.end();
    gpu.queue.submit([encoder.finish()]);
    await gpu.queue.onSubmittedWorkDone();
  });
}
function resident(gain = 1): PreparedFieldProgram {
  const source = fixture(
    [
      {
        id: 'painted',
        kind: 'resident-input',
        inputKind: 'painted',
        sampleLayout: 'authored-field',
        outside: 'unavailable',
        output: scalar,
      },
    ],
    [{ instruction: 0, id: 'painted', kind: 'painted', frame: frame(), gain, offset: 0 }],
    [3],
  );
  return {
    ...source,
    residentInputs: [
      {
        instruction: 0,
        job: 0,
        id: 'painted',
        kind: 'painted',
        wordOffset: 0,
        samples: 2,
        dimensions: [2, 2],
        frame: frame(),
        reconstruction: 'component-bilinear',
        outside: 'unavailable',
      },
    ],
  };
}

test('GPU-only resident input loan is reused read-only without scans/uploads/concat; raw nonfinite input evaluates without refusal', async () => {
  const { context, evaluator } = await setup(),
    input = context.device.createBuffer({ size: 16, usage: ['storage', 'copy_src'] });
  const destroy = vi.spyOn(input.gpu, 'destroy');
  try {
    await produceInput(context, input.gpu);
    const preparation = prepareFieldWgsl(resident());
    const uploads = vi.spyOn(Buffer.prototype, 'write');
    await evaluator.evaluate(preparation, input.gpu);
    expect((await observe(context, evaluator.output(0), 4)).components[0]).toBe(2.5);
    await produceInput(context, input.gpu, false, 4);
    expect((await observe(context, evaluator.output(0), 4)).components[0]).toBe(2.5);
    await evaluator.evaluate(preparation, input.gpu);
    expect((await observe(context, evaluator.output(0), 4)).components[0]).toBe(6.5);
    await produceInput(context, input.gpu, true);
    await evaluator.evaluate(prepareFieldWgsl(resident(0)), input.gpu);
    expect(uploads.mock.calls.length).toBeGreaterThan(0);
    expect(uploads.mock.calls.every(([data]) => data instanceof Uint32Array)).toBe(true);
    expect(evaluator.stats.inputUploadBytes).toBe(0);
    expect(evaluator.stats.nativeCpuSamples).toBe(0);
    evaluator.dispose();
    expect(destroy).not.toHaveBeenCalled();
    await produceInput(context, input.gpu);
    expect(context.status).toBe('alive');
  } finally {
    input.destroy();
  }
});

test('evaluate takes no status read and accepts a value past the numeric limit', async () => {
  const { evaluator } = await setup(),
    reads = vi.spyOn(Buffer.prototype, 'read'),
    past = prepareFieldWgsl(native(3, 1, 1_000_001));
  await evaluator.evaluate(past);
  expect(reads).not.toHaveBeenCalled();
  expect(evaluator.stats.readbackBytes).toBe(0);
});

test('validation-only jobs have zero logical output and no fabricated root', async () => {
  const { evaluator } = await setup(),
    source = native(17),
    program = source.program;
  const validation: PreparedFieldProgram = {
    ...source,
    program: {
      ...program,
      roots: [],
      requests: [],
      jobs: program.jobs.map(({ nativeRoot: _root, ...job }) => job),
    },
  };
  const preparation = prepareFieldWgsl(validation);
  expect(preparation.outputBufferByteLength).toBe(0);
  await evaluator.evaluate(preparation);
  expect(preparation.roots).toEqual([]);
  expect(preparation.invocationCount).toBe(289);
  expect(() => evaluator.output(0)).toThrow(/validation-only/);
  const failed = structuredClone(validation);
  const descriptor = failed.descriptors[0];
  if (descriptor.kind !== 'native-scalar') {
    throw Error('fixture');
  }
  (failed.descriptors as FieldNumericDescriptor[])[0] = { ...descriptor, offset: 1_000_001 };
  await evaluator.evaluate(prepareFieldWgsl(failed));
  expect(() => evaluator.output(0)).toThrow(/validation-only/);
  expect(evaluator.stats.readbackBytes).toBe(0);
});

test('a 2D dispatch beyond the 1D limit evaluates and repeated evaluations hold bounded resources', async () => {
  const { context, evaluator } = await setup();
  const tooMany = native(1024),
    first = tooMany.program.roots[0];
  const roots = Array.from({ length: 4 }, (_, i) => ({
    ...first,
    sampleOffset: i * first.sampleCount,
    frame: { ...first.frame, x: first.frame.x + i * 0.01 },
  }));
  const large = {
    ...tooMany,
    program: {
      ...tooMany.program,
      roots,
      requests: Array.from({ length: 4 }, (_, nativeRoot) => ({
        ...tooMany.program.requests[0],
        nativeRoot,
      })),
      jobs: roots.map((root, nativeRoot) => ({
        ...tooMany.program.jobs[0],
        nativeRoot,
        frame: root.frame,
        invocationOffset: root.sampleOffset,
      })),
    },
  };
  const largePreparation = prepareFieldWgsl(large),
    cap = evaluator.capabilities.maxWorkgroupsPerDimension;
  const dispatch = fieldDispatchWorkgroups(largePreparation.invocationCount, cap);
  expect(dispatch.every((value) => value <= cap)).toBe(true);
  expect(largePreparation.workgroupCount).toBe(65536);
  expect(dispatch[0]).toBeLessThanOrEqual(cap);
  expect(dispatch[1]).toBeLessThanOrEqual(cap);
  await evaluator.evaluate(largePreparation);
  // This real 2D dispatch exceeds the former 1D limit without truncation or a root cap.
  await evaluator.evaluate(prepareFieldWgsl(native(17)));
  await evaluator.evaluate(prepareFieldWgsl(native(17)));
  const steady = evaluator.stats;
  for (let i = 0; i < 6; i++) {
    await evaluator.evaluate(prepareFieldWgsl(native(17, 1, i / 10)));
  }
  expect(evaluator.stats.liveBuffers).toBe(steady.liveBuffers);
  expect(evaluator.stats.livePipelines).toBe(steady.livePipelines);
  expect(evaluator.stats.liveBufferBytes).toBe(steady.liveBufferBytes);
  const counts = evaluator.stats,
    destroy = vi.spyOn(context.device, 'destroy');
  evaluator.dispose();
  evaluator.dispose();
  expect(evaluator.stats).toMatchObject({ liveBuffers: 0, liveBufferBytes: 0, livePipelines: 0 });
  expect(destroy).not.toHaveBeenCalled();
  console.info(
    'field-webgpu-resource-evidence',
    JSON.stringify({ steady, last: counts, disposed: evaluator.stats }),
  );
});

test('native flags and shared requests stay separate: exact zero complex amplitude remains native-valid without materialized projections', async () => {
  const { context, evaluator } = await setup(),
    source = mixed(),
    descriptor = source.descriptors[2];
  if (descriptor.kind !== 'complex-wave') {
    throw Error('wave fixture');
  }
  const prepared = prepareFieldWgsl({
    ...source,
    descriptors: source.descriptors.map((value, i) =>
      i === 2 ? { ...descriptor, coefficient: [0, 0] as const } : value,
    ),
    program: {
      ...source.program,
      requests: [
        ...source.program.requests,
        {
          nativeRoot: 2,
          object: 'wave',
          selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' },
          outputUnits: 'radian',
        },
      ],
    },
  });
  await evaluator.evaluate(prepared);
  expect(prepared.roots).toHaveLength(3);
  expect(prepared.requests).toHaveLength(4);
  expect(prepared.outputBufferByteLength).toBe(22 * 16);
  const sample = await observe(context, evaluator.output(2));
  expect(sample.nativeValid).toBe(true);
  expect(sample.flags).toBe(1);
  expect(sample.components[0]).toBeCloseTo(0, 6);
  expect(sample.components[1]).toBeCloseTo(0, 6);
});
