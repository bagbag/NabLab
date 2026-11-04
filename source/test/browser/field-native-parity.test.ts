import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { createSources, sourceFormulas, sourcePhaseAt } from '../../field';
import {
  nativeInfluenceIds,
  nativeInfluenceWaveTime,
  nativeWaveInfluenceIds,
  nativeWrappedClockInfluenceIds,
  type NativeInfluenceId,
} from '../../fields/native-influence';
import { nativeInfluenceWgsl } from '../../fields/native-influence-wgsl';
import {
  validateFieldDocument,
  type ExperimentReferences,
  type FieldDocument,
  type FieldGroupDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { readFieldGpuSample } from '../../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const refs: ExperimentReferences = { painted: '$painted', living: '$living', scalarAggregate: '$scalar' };
const frame = { ...identityCompositionFrame };
const sampleCount = 33;
const time = 3600.37;
const contexts: WebGpuContext[] = [];
const evaluators: FieldWebGpu[] = [];

afterEach(() => {
  for (const evaluator of evaluators.splice(0)) {
    evaluator.dispose();
  }
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});

function nativeDocument(formulas: readonly NativeInfluenceId[] = nativeInfluenceIds): FieldDocument {
  const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
  const fields: ScalarFieldObject[] = formulas.map((formula, index) => ({
    ...base(`native-${formula}`),
    kind: 'field',
    frame: { ...frame, size: 0.25 },
    gain: 0.7 + index * 0.025,
    offset: (index - 8) * 0.013,
    producer: { kind: 'influence', formula, code: '', softness: 0.12 + (index % 3) * 0.07 },
  }));
  const painted: ScalarFieldObject = {
    ...base('$painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const scalar: FieldGroupDefinition = {
    ...base('$scalar'),
    kind: 'group',
    children: fields,
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'scalar', method: 'sum', units: 'legacy-value', gain: 1, offset: 0 },
  };
  const living: FieldGroupDefinition = {
    ...base('$living'),
    kind: 'group',
    children: [scalar],
    memberMotion: { mode: 'still' },
    aggregate: null,
  };
  const root: FieldGroupDefinition = {
    ...base('$document'),
    kind: 'group',
    children: [painted, living],
    memberMotion: { mode: 'still' },
    aggregate: null,
  };
  return { format: 'field-explorer', version: 2, root };
}

async function readWavePhases(
  context: WebGpuContext,
  points: readonly (readonly [number, number])[],
  preparedPhase: number,
) {
  const byteLength = points.length * 16,
    input = context.device.createBuffer({ size: byteLength, usage: ['storage', 'copy_dst'] }),
    output = context.device.createBuffer({ size: byteLength, usage: ['storage', 'copy_src'] }),
    readback = context.device.createBuffer({ size: byteLength, usage: ['copy_dst', 'copy_src'] });
  const inputs = new Float32Array(points.length * 4);
  points.forEach(([x, y], index) => inputs.set([x, y, preparedPhase, 0], index * 4));
  input.write(inputs);
  try {
    const bytes = await context.run((scope) =>
      scope(async () => {
        const gpu = context.device.gpu,
          module = gpu.createShaderModule({
            code: `${nativeInfluenceWgsl}
@group(0) @binding(0) var<storage,read> phaseInput:array<vec4<f32>>;
@group(0) @binding(1) var<storage,read_write> phaseOutput:array<vec4<f32>>;
@compute @workgroup_size(1) fn phase_probe(@builtin(global_invocation_id) id:vec3<u32>) {
  let sample=phaseInput[id.x];
  let p=sample.xy;
  let time=sample.z;
  phaseOutput[id.x]=vec4<f32>(
    ni_wave_phase(p,time),ni_radialWave_phase(p,time),
    ni_reverseWave_phase(p,time),ni_verticalWave_phase(p,time));
}`,
          }),
          pipeline = await gpu.createComputePipelineAsync({
            layout: 'auto',
            compute: { module, entryPoint: 'phase_probe' },
          }),
          group = gpu.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: input.gpu } },
              { binding: 1, resource: { buffer: output.gpu } },
            ],
          }),
          encoder = gpu.createCommandEncoder(),
          pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(points.length);
        pass.end();
        encoder.copyBufferToBuffer(output.gpu, 0, readback.gpu, 0, byteLength);
        gpu.queue.submit([encoder.finish()]);
        await gpu.queue.onSubmittedWorkDone();
        return readback.read(byteLength);
      }),
    );
    return new Float32Array(bytes);
  } finally {
    readback.destroy();
    output.destroy();
    input.destroy();
  }
}

test('four native wave phases are shared and retain their scalar outputs', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const time = 1.3,
    preparedPhase = Math.fround(nativeInfluenceWaveTime(time)),
    gridPoints = [
      [18, 11],
      [12, 19],
      [24, 8],
    ] as const,
    localPoints = gridPoints.map(
      ([x, y]) => [(x / (sampleCount - 1) - 0.5) / 0.25, (y / (sampleCount - 1) - 0.5) / 0.25] as const,
    ),
    phaseBytes = await readWavePhases(context, localPoints, preparedPhase),
    document = nativeDocument(nativeWaveInfluenceIds),
    requested = nativeWaveInfluenceIds.map((formula) => ({
      ref: { object: `native-${formula}`, kind: 'scalar', output: 'value' } as const,
      samples: sampleCount,
      frame,
    })),
    admitted = validateFieldDocument(document, refs),
    program = createOrderedFieldProgram(document, admitted, refs, 'living', requested, {
      samples: sampleCount,
      frame,
    }),
    state = { ...createSpatialState(document.root), time },
    prepared = prepareFieldProgram(program, document, state, []),
    evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  const token = await evaluator.stage(prepareFieldWgsl(prepared));
  const descriptors = new Map(prepared.descriptors.map((descriptor) => [descriptor.id, descriptor]));
  const formulas = new Map(sourceFormulas.map((formula) => [formula.id, formula]));
  const phaseSource = createSources()[0];

  try {
    for (let waveIndex = 0; waveIndex < nativeWaveInfluenceIds.length; waveIndex++) {
      const id = nativeWaveInfluenceIds[waveIndex],
        formula = formulas.get(id)!,
        descriptor = descriptors.get(`native-${id}`);
      if (!descriptor || descriptor.kind !== 'native-scalar') {
        throw Error(`Missing native descriptor for ${id}`);
      }
      const span = evaluator.candidateOutputSpan(token, waveIndex),
        bytes = await readOutput(context, span.buffer, span.sampleOffset),
        gain = Math.fround(descriptor.gain),
        offset = Math.fround(descriptor.offset),
        softness = Math.fround(descriptor.softness),
        source = { ...phaseSource, shape: id, evaluate: formula.evaluate };

      for (let pointIndex = 0; pointIndex < gridPoints.length; pointIndex++) {
        const [x, y] = gridPoints[pointIndex],
          [localX, localY] = localPoints[pointIndex],
          phase = sourcePhaseAt(source, localX, localY, time),
          actualPhase = phaseBytes[pointIndex * 4 + waveIndex],
          sample = readFieldGpuSample(bytes, y * sampleCount + x),
          actualScalar = sample.components[0],
          expectedScalar = gain * (formula.evaluate(localX, localY, preparedPhase, softness) + offset);
        expect(phase).not.toBeNull();
        expect(Math.abs(actualPhase - phase!)).toBeLessThan(1e-5);
        expect(sample.nativeValid).toBe(true);
        expect(Math.abs(actualScalar - expectedScalar)).toBeLessThanOrEqual(3e-4);
      }
    }
    evaluator.accept(token);
  } catch (error) {
    evaluator.abort(token);
    throw error;
  }
});

async function readOutput(context: WebGpuContext, buffer: GPUBuffer, sampleOffset: number) {
  const byteLength = sampleCount ** 2 * 16;
  return context.run((scope) =>
    scope(async () => {
      const readback = context.device.createBuffer({ size: byteLength, usage: ['copy_dst', 'copy_src'] });
      try {
        const encoder = context.device.gpu.createCommandEncoder();
        encoder.copyBufferToBuffer(buffer, sampleOffset * 16, readback.gpu, 0, byteLength);
        context.device.gpu.queue.submit([encoder.finish()]);
        return await readback.read(byteLength);
      } finally {
        readback.destroy();
      }
    }),
  );
}

test('all native formulas match their scalar oracles through the active field WebGPU path', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  const document = nativeDocument();
  const admitted = validateFieldDocument(document, refs);
  const requested = nativeInfluenceIds.map((formula) => ({
    ref: { object: `native-${formula}`, kind: 'scalar', output: 'value' } as const,
    samples: sampleCount,
    frame,
  }));
  const program = createOrderedFieldProgram(document, admitted, refs, 'living', requested, {
    samples: sampleCount,
    frame,
  });
  const state = { ...createSpatialState(document.root), time };
  const prepared = prepareFieldProgram(program, document, state, []);
  const preparation = prepareFieldWgsl(prepared);
  const token = await evaluator.stage(preparation);
  const descriptorById = new Map(prepared.descriptors.map((descriptor) => [descriptor.id, descriptor]));
  const formulaById = new Map(sourceFormulas.map((formula) => [formula.id, formula]));
  const maxErrors = new Map<string, number>();

  try {
    for (let rootIndex = 0; rootIndex < nativeInfluenceIds.length; rootIndex++) {
      const formulaId = nativeInfluenceIds[rootIndex];
      const formula = formulaById.get(formulaId)!;
      const descriptor = descriptorById.get(`native-${formulaId}`);
      if (!descriptor || descriptor.kind !== 'native-scalar') {
        throw Error(`Missing native descriptor for ${formulaId}`);
      }
      const span = evaluator.candidateOutputSpan(token, rootIndex);
      const bytes = await readOutput(context, span.buffer, span.sampleOffset);
      expect(descriptor.time).toBe(time);
      const inputTime = Math.fround(
        nativeWrappedClockInfluenceIds.includes(formulaId as (typeof nativeWrappedClockInfluenceIds)[number])
          ? nativeInfluenceWaveTime(time)
          : time,
      );
      const gain = Math.fround(descriptor.gain);
      const offset = Math.fround(descriptor.offset);
      const softness = Math.fround(descriptor.softness);
      let maximum = 0;
      for (let y = 0; y < sampleCount; y++) {
        for (let x = 0; x < sampleCount; x++) {
          const sample = readFieldGpuSample(bytes, y * sampleCount + x);
          const localX = (x / (sampleCount - 1) - 0.5) / descriptor.frame.size;
          const localY = (y / (sampleCount - 1) - 0.5) / descriptor.frame.size;
          const expectedRaw = formula.evaluate(localX, localY, inputTime, softness);
          const expected = gain * (expectedRaw + offset);
          expect(sample.kind).toBe(1);
          expect(sample.numericReject).toBe(false);
          expect(sample.nativeValid).toBe(true);
          expect(sample.components[1]).toBe(0);
          expect(Number.isFinite(sample.components[0])).toBe(true);
          maximum = Math.max(maximum, Math.abs(sample.components[0] - expected));
        }
      }
      maxErrors.set(formulaId, maximum);
      expect(maximum, `${formulaId} max error`).toBeLessThanOrEqual(3e-4);
    }
    evaluator.accept(token);
  } catch (error) {
    evaluator.abort(token);
    throw error;
  }
  console.log(
    'FIELD_NATIVE_PARITY',
    JSON.stringify({ time, samplesPerFormula: sampleCount ** 2, maxErrors: Object.fromEntries(maxErrors) }),
  );
});
