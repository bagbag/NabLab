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
const scalar = { nativeKind: 'scalar', units: 'legacy-value' } as const;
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
  return context.run((scope) =>
    scope(async () => {
      const buffer = context.device.createBuffer({ size: 16, usage: ['copy_dst', 'copy_src'] });
      try {
        const encoder = context.device.gpu.createCommandEncoder();
        encoder.copyBufferToBuffer(span.buffer, (span.sampleOffset + index) * 16, buffer.gpu, 0, 16);
        context.device.gpu.queue.submit([encoder.finish()]);
        return readFieldGpuSample(await buffer.read(16));
      } finally {
        buffer.destroy();
      }
    }),
  );
}

async function parameterWords(context: WebGpuContext, source: GPUBuffer, bytes: number) {
  return context.run((scope) =>
    scope(async () => {
      const target = context.device.createBuffer({ size: bytes, usage: ['copy_dst', 'copy_src'] });
      try {
        const encoder = context.device.gpu.createCommandEncoder();
        encoder.copyBufferToBuffer(source, 0, target.gpu, 0, bytes);
        context.device.gpu.queue.submit([encoder.finish()]);
        return new Uint32Array(await target.read(bytes));
      } finally {
        target.destroy();
      }
    }),
  );
}

test('actual mixed program stages scalar/vector/complex odd spans on the parent Device with only 4-byte evaluator readback', async () => {
  const { context, evaluator } = await setup(),
    preparation = prepareFieldWgsl(mixed());
  const reads = vi.spyOn(Buffer.prototype, 'read');
  const token = await evaluator.stage(preparation);
  expect(reads.mock.calls).toEqual([[4]]);
  expect(evaluator.stats.readbackBytes).toBe(4);
  expect(evaluator.stats.parameterUploadBytes).toBe(preparation.params.byteLength);
  const metadata = evaluator.candidateMetadata(token);
  expect(metadata.sampleCount).toBe(22);
  expect(metadata.roots.map((root) => root.sampleOffset)).toEqual([0, 9, 13]);
  expect(metadata.sampleAbi).toMatchObject({ sampleStrideBytes: 16, nativeValid: 1, numericReject: 2 });
  const a = evaluator.candidateOutputSpan(token, 0),
    b = evaluator.candidateOutputSpan(token, 1),
    c = evaluator.candidateOutputSpan(token, 2);
  expect(a.buffer).toBe(b.buffer);
  expect(b.buffer).toBe(c.buffer);
  expect((b.sampleOffset * 16) % 256).not.toBe(0);
  expect(await observe(context, a, 4)).toMatchObject({
    components: [1, 0],
    kind: 1,
    nativeValid: true,
    numericReject: false,
  });
  const velocity = await observe(context, b);
  expect(velocity).toMatchObject({ kind: 2, nativeValid: true, numericReject: false });
  expect(velocity.components[0]).toBeCloseTo(0.5, 6);
  expect(velocity.components[1]).toBeCloseTo(0, 6);
  expect(await observe(context, c)).toMatchObject({ components: [2, -1], kind: 3, nativeValid: true });
  expect(evaluator.stats.readbackBytes).toBe(4);
  expect(evaluator.stats.inputUploadBytes).toBe(0);
  expect(evaluator.stats.nativeCpuSamples).toBe(0);
  expect(() => evaluator.committedMetadata()).toThrow(/No accepted/);
  evaluator.accept(token);
  expect(evaluator.committedOutput(1)).toBe(b);
  expect(evaluator.committedOutput(1).sampleOffset).toBe(9);
  expect(() => evaluator.accept(token)).toThrow(/Stale/);
});

test('actual Gaussian native frame stage skips status mapping and matches strict accepted sample gathers', async () => {
  const { context, evaluator } = await setup(),
    preparation = prepareFieldWgsl(native(17)),
    reads = vi.spyOn(Buffer.prototype, 'read');
  const nativeToken = await evaluator.stageNativeFrame(preparation);
  expect(reads).not.toHaveBeenCalled();
  expect(evaluator.stats).toMatchObject({ readbackBytes: 0, nativeCpuSamples: 0 });
  evaluator.accept(nativeToken);
  const indices = [0, 4, 8 * 17 + 8, 16 * 17 + 16];
  const nativeSamples = [];
  for (const index of indices) {
    nativeSamples.push(await observe(context, evaluator.committedOutput(0), index));
  }

  reads.mockClear();
  const strictToken = await evaluator.stage(preparation);
  expect(reads.mock.calls).toEqual([[4]]);
  expect(evaluator.stats).toMatchObject({ readbackBytes: 4, nativeCpuSamples: 0 });
  evaluator.accept(strictToken);
  const strictSamples = [];
  for (const index of indices) {
    strictSamples.push(await observe(context, evaluator.committedOutput(0), index));
  }
  expect(nativeSamples).toEqual(strictSamples);
  expect(nativeSamples.every((sample) => sample.nativeValid && !sample.numericReject)).toBe(true);
});

test('parameter and small metadata snapshots survive immediate mutation; pose/clock/coefficient/grid edits reuse the exact program pipeline', async () => {
  const { context, evaluator } = await setup(),
    preparation = prepareFieldWgsl(native());
  const metadataBefore = structuredClone(preparation.roots),
    stage = evaluator.stage(preparation);
  preparation.params.fill(0);
  (preparation.roots[0] as { object: string }).object = 'mutated-after-entry';
  const token = await stage;
  expect(evaluator.candidateMetadata(token).roots).toEqual(metadataBefore);
  expect((await observe(context, evaluator.candidateOutputSpan(token, 0), 4)).components[0]).toBe(1);
  evaluator.accept(token);
  const next = native(17, 2, 0.25),
    nextPreparation = prepareFieldWgsl(next),
    baselineCode = prepareFieldWgsl(native()).code;
  expect(nextPreparation.code).toBe(baselineCode);
  const compiled = evaluator.stats.compileCount;
  const nextToken = await evaluator.stage(nextPreparation);
  expect(evaluator.stats.compileCount).toBe(compiled);
  expect(
    (await observe(context, evaluator.candidateOutputSpan(nextToken, 0), 8 * 17 + 8)).components[0],
  ).toBe(2.5);
  evaluator.accept(nextToken);
  const wave = mixed(),
    firstWave = prepareFieldWgsl(wave),
    waveToken = await evaluator.stage(firstWave);
  evaluator.accept(waveToken);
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
  const editedToken = await evaluator.stage(nextWave);
  expect(evaluator.stats.compileCount).toBe(waveCompiled);
  evaluator.abort(editedToken);
});

test('late real GPU consumer rejection and abort retain old accepted output; wrong-owner/pending/stale tokens reject', async () => {
  const { context, evaluator } = await setup();
  const other = createFieldWebGpu(context);
  evaluators.push(other);
  const acceptedPreparation = prepareFieldWgsl(native(3, 1, 0));
  evaluator.accept(await evaluator.stage(acceptedPreparation));
  const previous = evaluator.committedMetadata(),
    old = evaluator.committedOutput(0),
    acceptedParameters = evaluator.committedParameters();
  const nextPreparation = prepareFieldWgsl(native(17, 1, 1));
  const token = await evaluator.stage(nextPreparation);
  expect(evaluator.candidateParameters(token)).not.toBe(acceptedParameters);
  expect(await parameterWords(context, acceptedParameters, acceptedPreparation.params.byteLength)).toEqual(
    acceptedPreparation.params,
  );
  expect(
    await parameterWords(context, evaluator.candidateParameters(token), nextPreparation.params.byteLength),
  ).toEqual(nextPreparation.params);
  expect(evaluator.committedMetadata()).toEqual(previous);
  expect(evaluator.committedOutput(0)).toBe(old);
  await expect(evaluator.stage(prepareFieldWgsl(native()))).rejects.toThrow(/pending/);
  expect(() => other.accept(token)).toThrow(/wrong-owner/);
  expect(() => other.candidateOutputSpan(token, 0)).toThrow(/wrong-owner/);
  const candidate = evaluator.candidateOutputSpan(token, 0);
  expect((await observe(context, candidate, 8 * 17 + 8)).components[0]).toBe(2);
  await expect(
    context.run((scope) =>
      scope(async () => {
        const target = context.device.createBuffer({ size: 16, usage: ['copy_dst', 'copy_src'] });
        try {
          const encoder = context.device.gpu.createCommandEncoder();
          encoder.copyBufferToBuffer(candidate.buffer, candidate.sampleOffset * 16, target.gpu, 0, 16);
          context.device.gpu.queue.submit([encoder.finish()]);
          expect(readFieldGpuSample(await target.read(16)).nativeValid).toBe(true);
          throw Error('late required consumer rejected');
        } finally {
          target.destroy();
        }
      }),
    ),
  ).rejects.toThrow(/late required consumer/);
  evaluator.abort(token);
  expect(evaluator.committedParameters()).toBe(acceptedParameters);
  await expect(evaluator.stage(prepareFieldWgsl(native(3, 1, 1_000_001)))).rejects.toThrow(/numeric status/);
  expect(await parameterWords(context, acceptedParameters, acceptedPreparation.params.byteLength)).toEqual(
    acceptedPreparation.params,
  );
  expect(evaluator.committedOutput(0)).toBe(old);
  expect(evaluator.committedMetadata()).toEqual(previous);
  expect((await observe(context, old, 4)).components[0]).toBe(1);
  for (const use of [
    () => evaluator.accept(token),
    () => evaluator.abort(token),
    () => evaluator.candidateMetadata(token),
    () => evaluator.candidateOutputSpan(token, 0),
  ]) {
    expect(use).toThrow(/Stale/);
  }
});

async function produceInput(context: WebGpuContext, buffer: GPUBuffer, invalid = false, offset = 0) {
  await context.run((scope) =>
    scope(async () => {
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
    }),
  );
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

test('GPU-only resident input loan is reused read-only without scans/uploads/concat; raw nonfinite rejects before zero gain', async () => {
  const { context, evaluator } = await setup(),
    input = context.device.createBuffer({ size: 16, usage: ['storage', 'copy_src'] });
  const destroy = vi.spyOn(input.gpu, 'destroy');
  try {
    await produceInput(context, input.gpu);
    const preparation = prepareFieldWgsl(resident());
    const uploads = vi.spyOn(Buffer.prototype, 'write');
    const token = await evaluator.stage(preparation, input.gpu);
    expect((await observe(context, evaluator.candidateOutputSpan(token, 0), 4)).components[0]).toBe(2.5);
    await produceInput(context, input.gpu, false, 4);
    expect((await observe(context, evaluator.candidateOutputSpan(token, 0), 4)).components[0]).toBe(2.5);
    evaluator.accept(token);
    const next = await evaluator.stage(preparation, input.gpu);
    expect((await observe(context, evaluator.candidateOutputSpan(next, 0), 4)).components[0]).toBe(6.5);
    evaluator.abort(next);
    const previous = evaluator.committedMetadata();
    await produceInput(context, input.gpu, true);
    await expect(evaluator.stage(prepareFieldWgsl(resident(0)), input.gpu)).rejects.toThrow(/numeric status/);
    expect(evaluator.committedMetadata()).toEqual(previous);
    expect((await observe(context, evaluator.committedOutput(0), 4)).components[0]).toBe(2.5);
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

test('strict stage with readStatus false takes no read and accepts a value past the numeric limit; the default refuses it', async () => {
  const { evaluator } = await setup(),
    reads = vi.spyOn(Buffer.prototype, 'read'),
    past = prepareFieldWgsl(native(3, 1, 1_000_001));
  const token = await evaluator.stage(past, undefined, { readStatus: false });
  expect(reads).not.toHaveBeenCalled();
  expect(evaluator.stats.readbackBytes).toBe(0);
  evaluator.accept(token);
  await expect(evaluator.stage(past)).rejects.toThrow(/numeric status/);
  expect(reads).toHaveBeenCalledTimes(1);
});

test('validation-only jobs have zero logical output, a physical 16-byte sentinel and no fabricated root', async () => {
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
  const token = await evaluator.stage(preparation);
  expect(evaluator.candidateMetadata(token)).toMatchObject({
    roots: [],
    sampleCount: 0,
    outputBufferByteLength: 0,
    physicalOutputBufferByteLength: 16,
    invocationCount: 289,
  });
  expect(() => evaluator.candidateOutputSpan(token, 0)).toThrow(/validation-only/);
  evaluator.accept(token);
  expect(() => evaluator.committedOutput(0)).toThrow(/validation-only/);
  const failed = structuredClone(validation);
  const descriptor = failed.descriptors[0];
  if (descriptor.kind !== 'native-scalar') {
    throw Error('fixture');
  }
  (failed.descriptors as FieldNumericDescriptor[])[0] = { ...descriptor, offset: 1_000_001 };
  await expect(evaluator.stage(prepareFieldWgsl(failed))).rejects.toThrow(/numeric status/);
  expect(evaluator.committedMetadata().sampleCount).toBe(0);
  expect(evaluator.stats.readbackBytes).toBe(8);
});

test('real cap rejection, numeric failure and subsequent success retain accepted root with bounded steady resource ownership', async () => {
  const { context, evaluator } = await setup();
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(native())));
  const previous = evaluator.committedMetadata();
  await expect(evaluator.stage(prepareFieldWgsl(native(3, 1, 1_000_001)))).rejects.toThrow(/numeric status/);
  expect(evaluator.committedMetadata()).toEqual(previous);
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
  evaluator.abort(await evaluator.stage(largePreparation));
  // This real 2D dispatch exceeds the former 1D limit without truncation or a root cap.
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(native(17))));
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(native(17))));
  const steady = evaluator.stats;
  for (let i = 0; i < 6; i++) {
    evaluator.accept(await evaluator.stage(prepareFieldWgsl(native(17, 1, i / 10))));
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

test('borrowed output retirement waits for parent consumers; context overlap/disposal rejects and cleans pending resources', async () => {
  const { context, evaluator } = await setup();
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(native())));
  const token = await evaluator.stage(prepareFieldWgsl(native(17))),
    output = evaluator.candidateOutputSpan(token, 0),
    before = evaluator.stats;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const destroy = vi.spyOn(context.device, 'destroy');
  const consumer = context.run((scope) =>
    scope(async () => {
      const target = context.device.createBuffer({ size: 16, usage: ['copy_dst', 'copy_src'] });
      try {
        const encoder = context.device.gpu.createCommandEncoder();
        encoder.copyBufferToBuffer(output.buffer, output.sampleOffset * 16, target.gpu, 0, 16);
        context.device.gpu.queue.submit([encoder.finish()]);
        await barrier;
        await target.read(16);
      } finally {
        target.destroy();
      }
    }),
  );
  const rejected = expect(consumer).rejects.toThrow(/disposed/);
  try {
    expect(() => evaluator.accept(token)).toThrow(/busy/);
    expect(() => evaluator.abort(token)).toThrow(/busy/);
    await expect(evaluator.stage(prepareFieldWgsl(native()))).rejects.toThrow(/busy/);
    evaluator.dispose();
    expect(evaluator.stats.liveBuffers).toBe(before.liveBuffers);
    context.dispose();
    expect(destroy).not.toHaveBeenCalled();
  } finally {
    context.dispose();
    release();
    await rejected;
  }
  expect(evaluator.stats).toMatchObject({ liveBuffers: 0, liveBufferBytes: 0, livePipelines: 0 });
  expect(destroy).toHaveBeenCalledTimes(1);
  await expect(evaluator.stage(prepareFieldWgsl(native()))).rejects.toThrow(/disposed/);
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
  const token = await evaluator.stage(prepared);
  const metadata = evaluator.candidateMetadata(token);
  expect(metadata.roots).toHaveLength(3);
  expect(metadata.requests).toHaveLength(4);
  expect(metadata.outputBufferByteLength).toBe(22 * 16);
  const sample = await observe(context, evaluator.candidateOutputSpan(token, 2));
  expect(sample.nativeValid).toBe(true);
  expect(sample.numericReject).toBe(false);
  expect(sample.flags).toBe(1);
  expect(sample.components[0]).toBeCloseTo(0, 6);
  expect(sample.components[1]).toBeCloseTo(0, 6);
  evaluator.abort(token);
});
