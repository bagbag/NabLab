import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  FieldSelectionShape,
  PreparedFieldProgram,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuQueries,
  type FieldGpuScalarFrameConfig,
  type FieldWebGpuQueries,
} from '../../runtime/field-webgpu-queries';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const contexts: WebGpuContext[] = [],
  evaluators: FieldWebGpu[] = [],
  queries: FieldWebGpuQueries[] = [],
  buffers: Buffer[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const query of queries.splice(0)) {
    query.dispose();
  }
  for (const evaluator of evaluators.splice(0)) {
    evaluator.dispose();
  }
  for (const buffer of buffers.splice(0)) {
    buffer.destroy();
  }
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});

const scalar = { nativeKind: 'scalar', units: 'legacy-value' } as const;
const complex = { nativeKind: 'complex', units: 'dimensionless' } as const;
const frame = () => ({ ...identityCompositionFrame });

function program(
  instructions: FieldProgramInstruction[],
  descriptors: FieldNumericDescriptor[],
  size: number,
  selections: FieldSelectionShape[],
): PreparedFieldProgram {
  let offset = 0;
  const roots = selections.map((selection, i) => {
    const instruction = i,
      entry = instructions[instruction],
      sampleCount = size * size;
    const root = {
      instruction,
      object: entry.id,
      nativeOutput: entry.output,
      nativeSelection: selection,
      samples: size,
      frame: frame(),
      sampleOffset: offset,
      sampleCount,
      validationEntries: [instruction],
    };
    offset += sampleCount;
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
        samples: size,
        frame: root.frame,
        invocationOffset: root.sampleOffset,
        invocationCount: root.sampleCount,
        validationEntries: root.validationEntries,
      })),
      validationEntries: roots.map((_, i) => i),
    },
    descriptors,
    residentInputs: [],
  };
}

function nativeProgram(n = 3): PreparedFieldProgram {
  return program(
    [{ id: 'scalar', kind: 'native-scalar', formula: 'blob', output: scalar }],
    [
      {
        instruction: 0,
        id: 'scalar',
        kind: 'native-scalar',
        frame: frame(),
        gain: 1,
        offset: 0,
        softness: 0.2,
        time: 0,
      },
    ],
    n,
    [{ kind: 'scalar', output: 'value' }],
  );
}

function complexProgram(coefficient: readonly [number, number], n = 3): PreparedFieldProgram {
  return program(
    [{ id: 'wave', kind: 'complex', family: 'complex-wave', geometry: 'plane', output: complex }],
    [
      {
        instruction: 0,
        id: 'wave',
        kind: 'complex-wave',
        frame: frame(),
        coefficient,
        wavenumber: 0,
        angularFrequency: 0,
        sceneTime: 0,
      },
    ],
    n,
    [{ kind: 'complex', output: 'amplitude' }],
  );
}

async function setup(source: PreparedFieldProgram) {
  const context = await createWebGpuContext();
  contexts.push(context);
  const evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  const token = await evaluator.stage(prepareFieldWgsl(source));
  evaluator.accept(token);
  return { context, evaluator, query };
}

// Exact native ABI fixture: missing neighbours must not affect an addressed node.
function nodeRoot(
  context: WebGpuContext,
  values: readonly (readonly [number, number] | undefined)[],
  kind: FieldGpuRootSpan['kind'],
  n = 3,
  flags?: readonly number[],
): FieldGpuRootSpan {
  const prefix = 9,
    data = new ArrayBuffer((prefix + values.length) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes),
    view = new DataView(data);
  values.forEach((value, index) => {
    const offset = (prefix + index) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
    view.setFloat32(offset, value?.[0] ?? 0, true);
    view.setFloat32(offset + 4, value?.[1] ?? 0, true);
    view.setUint32(offset + 8, flags?.[index] ?? (value ? FIELD_GPU_SAMPLE_ABI.nativeValid : 0), true);
    view.setUint32(offset + 12, kind, true);
  });
  const buffer = context.device.createBuffer({ size: data.byteLength, usage: ['storage', 'copy_dst'] });
  buffers.push(buffer);
  buffer.write(data);
  return {
    buffer: buffer.gpu,
    sampleOffset: prefix,
    n,
    kind,
    frame: { x: 0.17, y: -0.23, size: 1.37, rotation: 0.41 },
  };
}

function scalarFrameConfig(patch: Partial<FieldGpuScalarFrameConfig> = {}): FieldGpuScalarFrameConfig {
  return {
    rule: 'relative',
    fraction: 0.5,
    autoRange: false,
    autoLevel: false,
    wallDeltaMs: 0,
    averagingSeconds: 0,
    threshold: 0.75,
    bounds: { min: 0, max: 1 },
    applyManualBounds: true,
    applyManualThreshold: true,
    ...patch,
  };
}
function scalarIdentity(tick = 0) {
  return {
    generation: { session: 1, document: 1, tick },
    time: tick / 60,
    output: { object: 'scalar', kind: 'scalar' as const, output: 'value' as const },
    latticeId: 1,
    policyRevision: tick,
  };
}

test('node gathers address exact transformed-root nodes without sampling unavailable neighbours', async () => {
  const { context, query } = await setup(nativeProgram());
  const root = nodeRoot(
    context,
    [[1, 0], [2, 0], [3, 0], [4, 0], [5, 0], undefined, [7, 0], [8, 0], [9, 0]],
    1,
  );
  const values = await query.gatherNodes({ root, selection: { kind: 'scalar', output: 'value' } }, [
    [1, 1],
    [0, 0],
    [2, 2],
    [1, 1],
    [2, 1],
  ]);
  expect(values.map((value) => value.components[0])).toEqual([5, 1, 9, 5, 0]);
  expect(values.map((value) => value.nativeValid)).toEqual([true, true, true, true, false]);
  expect(values.every((value) => value.kind === 1 && !value.numericReject)).toBe(true);
  expect(values[0]).toEqual(values[3]);
  expect(query.stats).toMatchObject({ queryUploadBytes: 5 * 16, readbackBytes: 5 * 16, liveBuffers: 0 });
});

test('node projections preserve complex phase, signed amplitude and zero cancellation semantics', async () => {
  const { context, query } = await setup(nativeProgram());
  const root = nodeRoot(
    context,
    [[1, 0], [-1, 0], [0, 0], [0, 1], [0, -1], [-2, 0], [2, 3], undefined, [0, 0]],
    3,
  );
  const points = [
    [1, 0],
    [0, 1],
    [1, 1],
    [2, 0],
    [1, 2],
  ] as const;
  const native = await query.gatherNodes(
    { root, selection: { kind: 'complex', output: 'amplitude' } },
    points,
  );
  expect(native.map((value) => value.components)).toEqual([
    [-1, 0],
    [0, 1],
    [0, -1],
    [0, 0],
    [0, 0],
  ]);
  expect(native.map((value) => value.nativeValid)).toEqual([true, true, true, true, false]);
  const phase = await query.gatherNodes(
    { root, selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' } },
    points,
  );
  expect(phase[0].components[0]).toBeCloseTo(Math.PI, 6);
  expect(phase[1].components[0]).toBeCloseTo(Math.PI / 2, 6);
  expect(phase[2].components[0]).toBeCloseTo(-Math.PI / 2, 6);
  expect(phase.map((value) => value.nativeValid)).toEqual([true, true, true, false, false]);
  expect(phase.every((value) => value.kind === 1 && !value.numericReject)).toBe(true);
  const density = await query.gatherNodes(
    { root, selection: { kind: 'scalar', output: 'amplitude', projection: 'density' } },
    [
      [0, 2],
      [2, 0],
    ],
  );
  expect(density.map((value) => value.components[0])).toEqual([13, 0]);
  expect(density.every((value) => value.nativeValid)).toBe(true);
  const signed = await query.gatherNodes(
    {
      root,
      selection: { kind: 'scalar', output: 'amplitude', projection: 'signed-amplitude' },
      referencePhase: 0,
    },
    [[2, 1]],
  );
  expect(signed[0]).toMatchObject({ components: [-2, 0], kind: 1, nativeValid: true });
  expect(query.stats.liveBuffers).toBe(0);
});

test('actual coherent evaluator cancellation stays native-valid and phase-unavailable at nodes', async () => {
  const wave = complexProgram([1, 0]),
    descriptor = wave.descriptors[0] as Extract<FieldNumericDescriptor, { kind: 'complex-wave' }>;
  const source = program(
    [
      wave.program.instructions[0],
      { ...wave.program.instructions[0], id: 'opposite' },
      {
        id: 'sum',
        kind: 'coherent-amplitude-reducer',
        operands: [0, 1].map((instruction) => ({
          instruction,
          selection: { kind: 'complex', output: 'amplitude' } as const,
          selectedOutput: complex,
        })),
        output: complex,
      },
    ],
    [
      descriptor,
      { ...descriptor, instruction: 1, id: 'opposite', coefficient: [-1, 0] },
      { instruction: 2, id: 'sum', kind: 'coherent-amplitude-reducer', frame: frame() },
    ],
    3,
    Array.from({ length: 3 }, () => ({ kind: 'complex', output: 'amplitude' }) as const),
  );
  const transformed = { x: 0.17, y: -0.23, size: 1.37, rotation: 0.41 };
  const { evaluator, query } = await setup({
    ...source,
    program: {
      ...source.program,
      roots: source.program.roots.map((root, i) => ({
        ...root,
        frame: transformed,
        validationEntries: i === 2 ? [0, 1, 2] : [i],
      })),
      jobs: source.program.jobs.map((job, i) => ({
        ...job,
        frame: transformed,
        validationEntries: i === 2 ? [0, 1, 2] : [i],
      })),
    },
  });
  const root = evaluator.committedOutput(2),
    points = [
      [0, 0],
      [1, 1],
      [2, 2],
    ] as const;
  const native = await query.gatherNodes(
    { root, selection: { kind: 'complex', output: 'amplitude' } },
    points,
  );
  expect(
    native.every(
      (sample) =>
        sample.nativeValid && !sample.numericReject && sample.components.every((value) => value === 0),
    ),
  ).toBe(true);
  const phase = await query.gatherNodes(
    { root, selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' } },
    points,
  );
  expect(phase.every((sample) => !sample.nativeValid && !sample.numericReject && sample.kind === 1)).toBe(
    true,
  );
  expect(query.stats.liveBuffers).toBe(0);
});

test('node gather rejects invalid addresses before allocation and accepts the bounded 256-node batch', async () => {
  const { evaluator, query } = await setup(nativeProgram());
  const input = {
    root: evaluator.committedOutput(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const before = query.stats;
  expect(await query.gatherNodes(input, [])).toEqual([]);
  const missingPoints: (readonly [number, number])[] = [];
  missingPoints.length = 1;
  const missingCoordinates: number[] = [];
  missingCoordinates.length = 2;
  for (const points of [
    [[NaN, 0]],
    [[Infinity, 0]],
    [[0.5, 0]],
    [[-1, 0]],
    [[3, 0]],
    [[0, 3]],
    missingPoints,
    [missingCoordinates as unknown as readonly [number, number]],
    Array.from({ length: 257 }, () => [0, 0] as const),
  ] as const) {
    await expect(query.gatherNodes(input, points)).rejects.toThrow(/256.*integer.*lattice/i);
  }
  expect(query.stats).toEqual(before);
  const values = await query.gatherNodes(
    input,
    Array.from({ length: 256 }, () => [1, 1] as const),
  );
  expect(values).toHaveLength(256);
  expect(values.every((value) => value.nativeValid && value.components[0] === 1)).toBe(true);
  expect(query.stats).toMatchObject({ queryUploadBytes: 256 * 16, readbackBytes: 256 * 16, liveBuffers: 0 });
});

test('actual evaluator output supports ordered duplicate point gathers at odd root offsets', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  const source = program(
    [
      { id: 'first', kind: 'native-scalar', formula: 'blob', output: scalar },
      { id: 'second', kind: 'native-scalar', formula: 'blob', output: scalar },
    ],
    [0, 1].map((instruction) => ({
      instruction,
      id: instruction ? 'second' : 'first',
      kind: 'native-scalar' as const,
      frame: frame(),
      gain: instruction ? 2 : 1,
      offset: 0,
      softness: 0.2,
      time: 0,
    })),
    3,
    [
      { kind: 'scalar', output: 'value' },
      { kind: 'scalar', output: 'value' },
    ],
  );
  const token = await evaluator.stage(prepareFieldWgsl(source));
  evaluator.accept(token);
  const span = evaluator.committedOutput(1);
  expect(span.sampleOffset).toBe(9);
  const values = await query.gather({ root: span, selection: { kind: 'scalar', output: 'value' } }, [
    [0.5, 0.5],
    [0.5, 0.5],
    [0, 0],
  ]);
  expect(values).toHaveLength(3);
  expect(values[0]).toEqual(values[1]);
  expect(values[0]).toMatchObject({ kind: 1, nativeValid: true, numericReject: false, components: [2, 0] });
  expect(query.stats.readbackBytes).toBe(3 * 16);
  expect(query.stats.liveBuffers).toBe(0);
});

test('complex native gathers use actual evaluator output and zero phase stays unavailable', async () => {
  const { evaluator, query } = await setup(complexProgram([1, 0]));
  const span = evaluator.committedOutput(0),
    root = { root: span, selection: { kind: 'complex', output: 'amplitude' } as const };
  const atCenter = await query.gather(root, [[0.5, 0.5]]);
  expect(atCenter[0]).toMatchObject({ components: [1, 0], kind: 3, nativeValid: true });
  const zero = await setup(complexProgram([0, 0]));
  const phase = await zero.query.gather(
    {
      root: zero.evaluator.committedOutput(0),
      selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' },
    },
    [[0.5, 0.5]],
  );
  expect(phase[0]).toMatchObject({ kind: 1, nativeValid: false, numericReject: false });
  expect(zero.query.stats.liveBuffers).toBe(0);
});

test('sample capture accepts a complete 289-point analysis grid in one staged read while strict gather stays capped', async () => {
  const { context, evaluator, query } = await setup(nativeProgram(17));
  const input = {
    root: evaluator.committedOutput(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const points = Array.from(
    { length: 17 * 17 },
    (_, index) => [(index % 17) / 16, Math.floor(index / 17) / 16] as const,
  );
  await expect(query.gather(input, points.slice(0, 257))).rejects.toThrow(/at most 256/);
  const maps = vi.spyOn(Object.getPrototypeOf(input.root.buffer), 'mapAsync');
  const beforeReadback = query.stats.readbackBytes;
  const capture = await query.captureSamples(input, points);
  expect(query.stats.liveBuffers).toBe(1);
  expect(query.stats.readbackBytes).toBe(beforeReadback);
  expect(maps).not.toHaveBeenCalled();
  const samples = await query.readSamplesCapture(capture);
  expect(maps).toHaveBeenCalledTimes(1);
  expect(samples).toHaveLength(289);
  expect(samples.every((sample) => sample.kind === 1 && sample.nativeValid && !sample.numericReject)).toBe(
    true,
  );
  expect(samples[8 * 17 + 8].components[0]).toBeCloseTo(1, 6);
  expect(query.stats).toMatchObject({ queryUploadBytes: 289 * 16, readbackBytes: beforeReadback + 289 * 16 });
  expect(query.stats.liveBuffers).toBe(0);
});

test('held sample map does not block native scalar update and captured samples survive root reuse', async () => {
  const { context, query } = await setup(nativeProgram(17));
  const root = nodeRoot(
    context,
    Array.from({ length: 17 * 17 }, () => [1, 0] as const),
    1,
    17,
  );
  const input = {
    root,
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const points = [
    [0, 0],
    [8, 8],
    [16, 16],
  ] as const;
  const expected = await query.gatherNodes(input, points);
  const frame = query.acceptScalarFrame(
    await query.stageScalarFrame(input, scalarFrameConfig(), scalarIdentity()),
  );
  const capture = await query.captureSamples(input, points, 'lattice');
  const prototype = Object.getPrototypeOf(input.root.buffer) as GPUBuffer,
    original = prototype.mapAsync;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const maps = vi.spyOn(prototype, 'mapAsync').mockImplementation(function (
    this: GPUBuffer,
    ...args: Parameters<GPUBuffer['mapAsync']>
  ) {
    return held.then(() => original.apply(this, args));
  });
  const reading = query.readSamplesCapture(capture);
  await vi.waitFor(() => expect(maps).toHaveBeenCalledTimes(1));

  const replacement = new ArrayBuffer(input.root.buffer.size),
    replacementView = new DataView(replacement);
  for (let index = 0; index < 17 * 17; index++) {
    const offset = (input.root.sampleOffset + index) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
    replacementView.setFloat32(offset, 3, true);
    replacementView.setUint32(offset + 8, FIELD_GPU_SAMPLE_ABI.nativeValid, true);
    replacementView.setUint32(offset + 12, FIELD_GPU_SAMPLE_ABI.scalarKind, true);
  }
  context.device.gpu.queue.writeBuffer(input.root.buffer, 0, replacement);
  const updated = await query.updateNativeScalarFrame(
    frame,
    input,
    scalarFrameConfig({ autoRange: true, wallDeltaMs: 16 }),
    scalarIdentity(1),
  );
  release();
  expect(await reading).toEqual(expected);
  const updatedStats = await query.readCapture(await query.captureScalarFrame(updated));
  expect(updatedStats.statistics).toMatchObject({ available: true, min: 3, max: 3, validCount: 289 });
  expect(query.stats.liveBuffers).toBe(3);
  query.releaseScalarFrame(updated);
  expect(query.stats.liveBuffers).toBe(0);
});

test('sample and cell captures preserve native unavailable and numeric-reject flags as observations', async () => {
  const { context, query } = await setup(nativeProgram());
  const unavailableRoot = nodeRoot(
    context,
    [[1, 0], undefined, [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 0], [9, 0]],
    1,
  );
  const rejectedRoot = nodeRoot(
    context,
    [[1, 0], undefined, [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 0], [9, 0]],
    1,
    3,
    [1, FIELD_GPU_SAMPLE_ABI.numericReject, 1, 1, 1, 1, 1, 1, 1],
  );
  const selection = { kind: 'scalar', output: 'value' } as const;
  const unavailableInput = { root: unavailableRoot, selection },
    rejectedInput = { root: rejectedRoot, selection };
  const unavailable = await query.readSamplesCapture(
    await query.captureSamples(
      unavailableInput,
      [
        [0, 0],
        [1, 0],
      ],
      'lattice',
    ),
  );
  const rejected = await query.readSamplesCapture(
    await query.captureSamples(
      rejectedInput,
      [
        [0, 0],
        [1, 0],
      ],
      'lattice',
    ),
  );
  expect(unavailable.map(({ nativeValid, numericReject }) => [nativeValid, numericReject])).toEqual([
    [true, false],
    [false, false],
  ]);
  expect(rejected[1]).toMatchObject({ nativeValid: false, numericReject: true });

  const unavailableCell = await query.readCellCapture(
    await query.captureCell(unavailableInput, [0, 0], { threshold: 0.5, ambiguity: 'center' }),
  );
  const rejectedCell = await query.readCellCapture(
    await query.captureCell(rejectedInput, [0, 0], { threshold: 0.5, ambiguity: 'center' }),
  );
  expect(unavailableCell).toEqual({
    threshold: 0.5,
    observation: { available: false, numericReject: false },
  });
  expect(rejectedCell).toEqual({
    threshold: 0.5,
    observation: { available: false, numericReject: true },
  });
  expect(query.stats.liveBuffers).toBe(0);
});

test('frame-based cell capture copies its actual GPU threshold before a later native update', async () => {
  const { evaluator, query } = await setup(nativeProgram(3));
  const input = {
    root: evaluator.committedOutput(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const initial = query.acceptScalarFrame(
    await query.stageScalarFrame(input, scalarFrameConfig(), scalarIdentity()),
  );
  const cell = [1, 1] as const;
  const capture = await query.captureCell(input, cell, { frame: initial, ambiguity: 'center' });
  const updated = await query.updateNativeScalarFrame(
    initial,
    input,
    scalarFrameConfig({ threshold: 0.25, wallDeltaMs: 16 }),
    scalarIdentity(1),
  );
  const captured = await query.readCellCapture(capture),
    expected = await query.inspectCell(input, cell, 0.75, 'center');
  expect(captured.threshold).toBe(0.75);
  expect(captured.observation).toEqual(expected);
  expect(updated.revision).toBeGreaterThan(initial.revision);
  query.releaseScalarFrame(updated);
  expect(query.stats.liveBuffers).toBe(0);
});

test('sample capture retires its independent staging buffer after map failure or query disposal', async () => {
  const { context, evaluator, query } = await setup(nativeProgram());
  const input = {
    root: evaluator.committedOutput(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const prototype = Object.getPrototypeOf(input.root.buffer) as GPUBuffer,
    original = prototype.mapAsync;
  const failed = await query.captureSamples(input, [[0.5, 0.5]]);
  vi.spyOn(prototype, 'mapAsync').mockImplementationOnce(function (
    this: GPUBuffer,
    ...args: Parameters<GPUBuffer['mapAsync']>
  ) {
    return Promise.reject(Error('injected samples map failure'));
  });
  await expect(query.readSamplesCapture(failed)).rejects.toThrow('injected samples map failure');
  expect(query.stats.liveBuffers).toBe(0);
  vi.restoreAllMocks();
  const disposed = await query.captureSamples(input, [[0.5, 0.5]]);
  query.dispose();
  expect(query.stats.liveBuffers).toBe(0);
  await expect(query.readSamplesCapture(disposed)).rejects.toThrow(/capture/);
  expect(original).toBeTypeOf('function');
  expect(context.status).toBe('alive');
});

test('actual scalar cell and summary queries return native lattice decisions, finite range and bounded histogram', async () => {
  const { evaluator, query } = await setup(nativeProgram(3));
  const input = {
    root: evaluator.committedOutput(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const cell = await query.inspectCell(input, [1, 1], 0.5);
  expect(cell).toMatchObject({ available: true, numericReject: false, code: 15, segmentCount: 0 });
  expect(cell.corners).toHaveLength(4);
  expect(cell.corners!.every((value) => value > 0.5)).toBe(true);
  const summary = await query.summarize(input);
  expect(summary).toMatchObject({
    available: true,
    validCount: 9,
    unavailableCount: 0,
    histogramSampleCount: 9,
    histogramValidCount: 9,
  });
  expect(summary.min).toBeCloseTo(0.60653066, 6);
  expect(summary.max).toBe(1);
  expect(summary.histogram).toHaveLength(64);
  expect(summary.histogram.reduce((sum, value) => sum + value, 0)).toBe(9);
  expect(query.stats.liveBuffers).toBe(0);
});

test('all-zero complex phase summary is unavailable without classifying missing phase as a rejection', async () => {
  const { evaluator, query } = await setup(complexProgram([0, 0]));
  const summary = await query.summarize({
    root: evaluator.committedOutput(0),
    selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' },
  });
  expect(summary).toMatchObject({
    available: false,
    validCount: 0,
    unavailableCount: 9,
    histogramSampleCount: 0,
  });
  expect(summary.min).toBeUndefined();
  expect(summary.max).toBeUndefined();
  expect(query.stats.liveBuffers).toBe(0);
});

test('summary batches final reduction and endpoint histogram into one 276-byte map', async () => {
  const { context, query } = await setup(nativeProgram());
  for (const n of [17, 65]) {
    const values = Array.from({ length: n * n }, (_, i): readonly [number, number] | undefined =>
      i % 101 === 0 ? undefined : [(i % 64) - 32, 0],
    );
    const root = nodeRoot(context, values, 1, n);
    const maps = vi.spyOn(Object.getPrototypeOf(root.buffer), 'mapAsync');
    const before = query.stats.readbackBytes;
    const summary = await query.summarize({ root, selection: { kind: 'scalar', output: 'value' } });
    expect(maps).toHaveBeenCalledTimes(1);
    expect(query.stats.readbackBytes - before).toBe(276);
    const side = Math.min(n, 64),
      histogram = new Uint32Array(64);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const value =
          values[Math.round((y * (n - 1)) / (side - 1)) * n + Math.round((x * (n - 1)) / (side - 1))];
        if (value) {
          histogram[value[0] + 32]++;
        }
      }
    }
    const valid = values.filter((value) => value !== undefined).length;
    expect(summary).toMatchObject({
      available: true,
      min: -32,
      max: 31,
      validCount: valid,
      unavailableCount: n * n - valid,
      histogramSampleCount: side * side,
      histogramValidCount: histogram.reduce((a, b) => a + b, 0),
    });
    expect(summary.histogram).toEqual(histogram);
    expect(summary.histogram.byteLength).toBe(256);
    expect(query.stats.liveBuffers).toBe(0);
    maps.mockRestore();
  }
});

test('batched summary preserves constant bins, missing values and numeric rejection with one map each', async () => {
  const { context, query } = await setup(nativeProgram());
  const cases = [
    Array.from({ length: 9 }, (): readonly [number, number] => [0.25, 0]),
    Array.from({ length: 9 }, () => undefined),
    Array.from({ length: 9 }, (_, i): readonly [number, number] => [i === 4 ? NaN : 0.25, 0]),
  ];
  for (const [index, values] of cases.entries()) {
    const root = nodeRoot(context, values, 1);
    const maps = vi.spyOn(Object.getPrototypeOf(root.buffer), 'mapAsync');
    const before = query.stats.readbackBytes;
    if (index === 2) {
      await expect(query.summarize({ root, selection: { kind: 'scalar', output: 'value' } })).rejects.toThrow(
        /rejected 1 numeric contribution/,
      );
    } else {
      const summary = await query.summarize({ root, selection: { kind: 'scalar', output: 'value' } });
      expect(summary.available).toBe(index === 0);
      expect(summary.validCount).toBe(index === 0 ? 9 : 0);
      expect(summary.unavailableCount).toBe(index === 0 ? 0 : 9);
      expect(summary.histogramSampleCount).toBe(index === 0 ? 9 : 0);
      expect(summary.histogramValidCount).toBe(index === 0 ? 9 : 0);
      expect(Array.from(summary.histogram)).toEqual(
        Array.from({ length: 64 }, (_, bin) => (bin === 0 && index === 0 ? 9 : 0)),
      );
      expect(summary.min).toBe(index === 0 ? 0.25 : undefined);
      expect(summary.max).toBe(index === 0 ? 0.25 : undefined);
    }
    expect(maps).toHaveBeenCalledTimes(1);
    expect(query.stats.readbackBytes - before).toBe(276);
    expect(query.stats.liveBuffers).toBe(0);
    expect(context.status).toBe('alive');
    maps.mockRestore();
  }
});
