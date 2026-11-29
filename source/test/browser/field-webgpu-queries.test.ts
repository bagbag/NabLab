import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type GridFieldObject,
} from '../../model/field-document';
import {
  defaultGridDefinition,
  gridLattice,
  gridOutputBlockWords,
  gridOutputPlane,
} from '../../model/grid-field';
import { squareLattice } from '../../model/lattice';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  FieldSelectionShape,
  PreparedFieldProgram,
} from '../../runtime/field-plan';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuQueries,
  type FieldGpuDirectRead,
  type FieldGpuScalarFrameConfig,
  type FieldWebGpuQueries,
} from '../../runtime/field-webgpu-queries';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { constantField, gather, inspectCell, nodeWorld } from '../fixtures/observe';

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

const scalar = { nativeKind: 'scalar', units: 'dimensionless' } as const;
const complex = { nativeKind: 'complex', units: 'dimensionless' } as const;
const frame = () => ({ ...identityCompositionFrame });
/** A grid that is neither at the origin nor one unit wide, to prove roots are read where they sit. */
const offsetLattice = { i0: -2, j0: 3, nx: 3, ny: 3, h: 0.37 } as const;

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
      lattice: squareLattice(size),
      sampleOffset: offset,
      sampleCount,
      closure: [instruction],
    };
    offset += sampleCount;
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
        outputUnits: root.nativeOutput.units,
      })),
      jobs: roots.map((root, nativeRoot) => ({
        nativeRoot,
        lattice: root.lattice,
        invocationOffset: root.sampleOffset,
        invocationCount: root.sampleCount,
        closure: root.closure,
      })),
      bound: [],
      closure: roots.map((_, i) => i),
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
  await evaluator.evaluate(prepareFieldWgsl(source));
  // The point read of one native root, as the session composes it from the output's display code.
  const direct = (root = 0): FieldGpuDirectRead => ({
    code: prepareFieldDisplayWgsl(source, root).code,
    parameters: evaluator.parameters(),
  });
  return { context, evaluator, query, direct };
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
    lattice: { ...offsetLattice, nx: n, ny: n },
    kind,
  };
}

function scalarFrameConfig(patch: Partial<FieldGpuScalarFrameConfig> = {}): FieldGpuScalarFrameConfig {
  return {
    rule: 'relative',
    fraction: 0.5,
    autoRange: false,
    autoLevel: false,
    sceneSeconds: 0,
    attackSeconds: 0,
    holdSeconds: 0,
    memorySeconds: 0,
    threshold: 0.75,
    bounds: { min: 0, max: 1 },
    applyManualBounds: true,
    applyManualThreshold: true,
    ...patch,
  };
}
function scalarIdentity(tick = 0) {
  return {
    channel: '0/scalar',
    generation: { session: 1, document: 1, update: tick },
    time: tick / 60,
    output: { object: 'scalar', output: 'value' as const },
    latticeId: 1,
    policyRevision: tick,
  };
}

test('point reads project complex phase, signed amplitude and zero cancellation semantics', async () => {
  const { evaluator, context, query } = await setup(complexProgram([1, 0]));
  const field = constantField(context);
  const root = evaluator.output(0);
  const read = async (
    value: readonly [number, number],
    selection: FieldSelectionShape,
    referencePhase?: number,
    valid = true,
  ) => {
    field.set(value, valid);
    return (
      await gather(
        query,
        { root, selection, ...(referencePhase === undefined ? {} : { referencePhase }) },
        [[7.25, -3.5]],
        field.direct,
      )
    )[0];
  };
  const native = { kind: 'complex', output: 'amplitude' } as const;
  const phase = { kind: 'scalar', output: 'amplitude', projection: 'phase' } as const;
  expect(await read([-1, 0], native)).toMatchObject({ components: [-1, 0], kind: 3, nativeValid: true });
  expect(await read([0, 0], native)).toMatchObject({ components: [0, 0], nativeValid: true });
  expect(await read([5, 5], native, undefined, false)).toMatchObject({
    components: [0, 0],
    nativeValid: false,
  });
  expect((await read([-1, 0], phase)).components[0]).toBeCloseTo(Math.PI, 6);
  expect((await read([0, 1], phase)).components[0]).toBeCloseTo(Math.PI / 2, 6);
  expect((await read([0, -1], phase)).components[0]).toBeCloseTo(-Math.PI / 2, 6);
  expect(await read([0, 0], phase)).toMatchObject({ kind: 1, nativeValid: false });
  expect(await read([2, 3], { kind: 'scalar', output: 'amplitude', projection: 'density' })).toMatchObject({
    components: [13, 0],
    kind: 1,
    nativeValid: true,
  });
  expect(
    await read([-2, 0], { kind: 'scalar', output: 'amplitude', projection: 'signed-amplitude' }, 0),
  ).toMatchObject({ components: [-2, 0], kind: 1, nativeValid: true });
  field.dispose();
  expect(query.stats.liveBuffers).toBe(0);
});

test('prepared Poisson flux samples stay continuous across the angular wrap and zero has no direction', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);

  const grid: GridFieldObject = {
    ...scalarObjectDefaults('poisson'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('poisson'),
      size: 64,
      extent: { width: 8 / 64, height: 4 / 64 },
      edges: 'reflect',
    },
  };
  const group = (
      id: string,
      children: readonly (GridFieldObject | FieldGroupDefinition)[],
    ): FieldGroupDefinition => ({
      ...scalarObjectDefaults(id),
      kind: 'group',
      motion: { mode: 'still' },
      memberMotion: { mode: 'still' },
      aggregate: null,
      children,
    }),
    document: FieldDocument = { format: 'nablab', version: 3, root: group('$doc', [grid]) },
    admitted = validateFieldDocument(document),
    lattice = gridLattice(grid.grid, grid.frame),
    ordered = createOrderedFieldProgram(document, admitted, [
      { ref: { object: grid.id, kind: 'vector', output: 'named', name: 'flux' }, lattice },
    ]),
    prepared = prepareFieldProgram(
      ordered,
      document,
      createSpatialState(document.root),
      [],
      new Map([[grid.id, 0]]),
    ),
    plane = gridOutputPlane(grid.grid, lattice.nx * lattice.ny, 'flux');
  expect(admitted.has(grid.id)).toBe(true);
  expect([lattice.nx, lattice.ny, plane.components]).toEqual([8, 4, 2]);

  const values = new Float32Array(gridOutputBlockWords(grid.grid, lattice.nx * lattice.ny)),
    at = (x: number, y: number) => plane.word + (y * lattice.nx + x) * plane.components,
    epsilon = 0.02;
  for (let y = 0; y < lattice.ny; y++) {
    values.set([-1, epsilon], at(0, y));
    values.set([-1, epsilon], at(1, y));
    values.set([-1, -epsilon], at(2, y));
    values.set([-1, -epsilon], at(3, y));
    values.set([1, 0], at(4, y));
    values.set([1, 0], at(5, y));
    values.set([-1, 0], at(6, y));
    values.set([-1, 0], at(7, y));
  }
  const published = context.device.createBuffer({ size: values.byteLength, usage: ['storage', 'copy_dst'] });
  buffers.push(published);
  published.write(values);

  await evaluator.evaluate(prepareFieldWgsl(prepared), undefined, published.gpu);
  const direct = {
      code: prepareFieldDisplayWgsl(prepared, 0).code,
      parameters: evaluator.parameters(),
      gridOutputs: published.gpu,
    },
    root = evaluator.output(0),
    midpoint = nodeWorld(lattice, [1.5, 1]),
    h = lattice.h,
    selection = { kind: 'scalar', output: 'named', name: 'flux', projection: 'direction' } as const,
    around = await gather(
      query,
      { root, selection },
      [[midpoint[0] - h * 0.1, midpoint[1]], midpoint, [midpoint[0] + h * 0.1, midpoint[1]]],
      direct,
    );
  expect(around.every((sample) => sample.nativeValid)).toBe(true);
  const angles = around.map((sample) => sample.components[0]);
  expect(angles[0]).toBeGreaterThan(0);
  expect(angles[2]).toBeLessThan(0);
  for (const angle of angles) {
    expect(Math.abs(Math.abs(angle) - Math.PI)).toBeLessThan(0.05);
  }

  const zeroPoint = nodeWorld(lattice, [5.5, 1]),
    direction = await gather(query, { root, selection }, [zeroPoint], direct),
    magnitude = await gather(
      query,
      { root, selection: { kind: 'scalar', output: 'named', name: 'flux', projection: 'magnitude' } },
      [zeroPoint],
      direct,
    );
  expect(direction[0].nativeValid).toBe(false);
  expect(magnitude[0].nativeValid).toBe(true);
  expect(magnitude[0].components[0]).toBeCloseTo(0, 6);
});

test('actual coherent evaluator cancellation stays native-valid and phase-unavailable when read directly', async () => {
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
  const { evaluator, query, direct } = await setup({
    ...source,
    program: {
      ...source.program,
      roots: source.program.roots.map((root, i) => ({
        ...root,
        lattice: offsetLattice,
        closure: i === 2 ? [0, 1, 2] : [i],
      })),
      jobs: source.program.jobs.map((job, i) => ({
        ...job,
        lattice: offsetLattice,
        closure: i === 2 ? [0, 1, 2] : [i],
      })),
    },
  });
  const root = evaluator.output(2),
    points = [
      [0.2, 0.3],
      [0.5, 0.5],
      [1.6, -0.4],
    ] as const;
  const native = await gather(
    query,
    { root, selection: { kind: 'complex', output: 'amplitude' } },
    points,
    direct(2),
  );
  expect(
    native.every((sample) => sample.nativeValid && sample.components.every((value) => value === 0)),
  ).toBe(true);
  const phase = await gather(
    query,
    { root, selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' } },
    points,
    direct(2),
  );
  expect(phase.every((sample) => !sample.nativeValid && sample.kind === 1)).toBe(true);
  expect(query.stats.liveBuffers).toBe(0);
});

test('sample capture rejects invalid points before allocation and accepts the bounded 256-point batch', async () => {
  const { evaluator, query, direct } = await setup(nativeProgram());
  const input = {
    root: evaluator.output(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const before = query.stats;
  expect(await gather(query, input, [], direct())).toEqual([]);
  const missingPoints: (readonly [number, number])[] = [];
  missingPoints.length = 1;
  const missingCoordinates: number[] = [];
  missingCoordinates.length = 2;
  for (const points of [
    [[NaN, 0]],
    [[Infinity, 0]],
    missingPoints,
    [missingCoordinates as unknown as readonly [number, number]],
  ] as const) {
    await expect(gather(query, input, points, direct())).rejects.toThrow(/finite world points/i);
  }
  expect(query.stats).toEqual(before);
  const values = await gather(
    query,
    input,
    Array.from({ length: 256 }, () => [0.5, 0.5] as const),
    direct(),
  );
  expect(values).toHaveLength(256);
  expect(values.every((value) => value.nativeValid && value.components[0] === 1)).toBe(true);
  expect(query.stats).toMatchObject({ queryUploadBytes: 256 * 16, readbackBytes: 256 * 16, liveBuffers: 0 });
});

test('a point between nodes and far outside the unit square reads the analytic field value', async () => {
  const { evaluator, query, direct } = await setup(nativeProgram());
  const input = {
    root: evaluator.output(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  // The blob is exp(-|p|^2) in local coordinates, which the identity frame centres on (0.5, 0.5).
  const analytic = ([x, y]: readonly [number, number]) => Math.exp(-((x - 0.5) ** 2 + (y - 0.5) ** 2));
  const points = [
    [0.3, 0.45],
    [0.5, 0.5],
    [-0.4, 0.9],
    [1.3, -0.2],
    [50, 50],
  ] as const;
  const values = await gather(query, input, points, direct());
  values.forEach((value, index) => {
    expect(value.nativeValid).toBe(true);
    expect(value.components[0]).toBeCloseTo(analytic(points[index]), 5);
  });
  expect(query.stats.liveBuffers).toBe(0);
});

test('a direct read at a node of a transformed root matches the grid value there', async () => {
  const source = nativeProgram(3);
  const { evaluator, query, direct } = await setup({
    ...source,
    program: {
      ...source.program,
      roots: source.program.roots.map((root) => ({ ...root, lattice: offsetLattice })),
      jobs: source.program.jobs.map((job) => ({ ...job, lattice: offsetLattice })),
    },
  });
  const input = { root: evaluator.output(0), selection: { kind: 'scalar', output: 'value' } as const };
  // Cell [1, 0] spans nodes (1,0), (2,0), (2,1), (1,1) in the grid's corner order.
  const cell = await inspectCell(query, input, [1, 0], 0.5);
  const nodes = [
    [1, 0],
    [2, 0],
    [2, 1],
    [1, 1],
  ] as const;
  const worldPoints = nodes.map(([column, row]) => {
    return nodeWorld(offsetLattice, [column, row]);
  });
  const values = await gather(query, input, worldPoints, direct());
  values.forEach((value, index) => {
    expect(value.nativeValid).toBe(true);
    expect(value.components[0]).toBeCloseTo(cell.corners![index], 6);
  });
});

test('actual evaluator output supports ordered duplicate point reads of the second root', async () => {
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
  await evaluator.evaluate(prepareFieldWgsl(source));
  const span = evaluator.output(1);
  expect(span.sampleOffset).toBe(9);
  const values = await gather(
    query,
    { root: span, selection: { kind: 'scalar', output: 'value' } },
    [
      [0.5, 0.5],
      [0.5, 0.5],
      [0, 0],
    ],
    { code: prepareFieldDisplayWgsl(source, 1).code, parameters: evaluator.parameters() },
  );
  expect(values).toHaveLength(3);
  expect(values[0]).toEqual(values[1]);
  expect(values[0]).toMatchObject({ kind: 1, nativeValid: true, components: [2, 0] });
  expect(query.stats.readbackBytes).toBe(3 * 16);
  expect(query.stats.liveBuffers).toBe(0);
});

test('complex native gathers use actual evaluator output and zero phase stays unavailable', async () => {
  const { evaluator, query, direct } = await setup(complexProgram([1, 0]));
  const span = evaluator.output(0),
    root = { root: span, selection: { kind: 'complex', output: 'amplitude' } as const };
  const atCenter = await gather(query, root, [[0.5, 0.5]], direct());
  expect(atCenter[0]).toMatchObject({ components: [1, 0], kind: 3, nativeValid: true });
  const zero = await setup(complexProgram([0, 0]));
  const phase = await gather(
    zero.query,
    {
      root: zero.evaluator.output(0),
      selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' },
    },
    [[0.5, 0.5]],
    zero.direct(),
  );
  expect(phase[0]).toMatchObject({ kind: 1, nativeValid: false });
  expect(zero.query.stats.liveBuffers).toBe(0);
});

test('sample capture accepts a complete 289-point analysis grid in one read', async () => {
  const { evaluator, query, direct } = await setup(nativeProgram(17));
  const input = {
    root: evaluator.output(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const points = Array.from(
    { length: 17 * 17 },
    (_, index) => [(index % 17) / 16, Math.floor(index / 17) / 16] as const,
  );
  const maps = vi.spyOn(Object.getPrototypeOf(input.root.buffer), 'mapAsync');
  const beforeReadback = query.stats.readbackBytes;
  const capture = await query.captureSamples(input, points, direct());
  expect(query.stats.liveBuffers).toBe(1);
  expect(query.stats.readbackBytes).toBe(beforeReadback);
  expect(maps).not.toHaveBeenCalled();
  const samples = await query.readSamplesCapture(capture);
  expect(maps).toHaveBeenCalledTimes(1);
  expect(samples).toHaveLength(289);
  expect(samples.every((sample) => sample.kind === 1 && sample.nativeValid)).toBe(true);
  expect(samples[8 * 17 + 8].components[0]).toBeCloseTo(1, 6);
  expect(query.stats).toMatchObject({ queryUploadBytes: 289 * 16, readbackBytes: beforeReadback + 289 * 16 });
  expect(query.stats.liveBuffers).toBe(0);
});

test('held sample map does not block a scalar update and captured samples survive root reuse', async () => {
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
    [0.5, 0.5],
    [3, -2],
  ] as const;
  const field = constantField(context);
  field.set([1, 0]);
  const expected = await gather(query, input, points, field.direct);
  expect(expected.map((sample) => sample.components[0])).toEqual([1, 1, 1]);
  const frame = await query.updateScalarFrame(input, scalarFrameConfig(), scalarIdentity());
  const capture = await query.captureSamples(input, points, field.direct);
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
  field.set([3, 0]);
  const updated = await query.updateScalarFrame(
    input,
    scalarFrameConfig({ autoRange: true, sceneSeconds: 0.016 }),
    scalarIdentity(1),
    frame,
  );
  release();
  expect(await reading).toEqual(expected);
  const updatedStats = await query.readCapture(await query.captureScalarFrame(updated));
  expect(updatedStats.statistics).toMatchObject({ available: true, min: 3, max: 3, validCount: 289 });
  expect(query.stats.liveBuffers).toBe(3);
  query.releaseScalarFrame(updated);
  expect(query.stats.liveBuffers).toBe(0);
  field.dispose();
});

test('sample and cell captures preserve native unavailable flags as observations', async () => {
  const { context, query } = await setup(nativeProgram());
  const unavailableRoot = nodeRoot(
    context,
    [[1, 0], undefined, [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 0], [9, 0]],
    1,
  );
  const selection = { kind: 'scalar', output: 'value' } as const;
  const unavailableInput = { root: unavailableRoot, selection };
  const field = constantField(context);
  const readValid = async (valid: boolean) => {
    field.set([1, 0], valid);
    const [sample] = await query.readSamplesCapture(
      await query.captureSamples(unavailableInput, [[0.5, 0.5]], field.direct),
    );
    return sample.nativeValid;
  };
  expect([await readValid(true), await readValid(false)]).toEqual([true, false]);
  field.dispose();

  const unavailableCell = await query.readCellCapture(
    await query.captureCell(unavailableInput, [0, 0], { threshold: 0.5, ambiguity: 'center' }),
  );
  expect(unavailableCell).toEqual({
    threshold: 0.5,
    observation: { available: false },
  });
  expect(query.stats.liveBuffers).toBe(0);
});

test('frame-based cell capture copies its actual GPU threshold before a later update', async () => {
  const { evaluator, query } = await setup(nativeProgram(3));
  const input = {
    root: evaluator.output(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const initial = await query.updateScalarFrame(input, scalarFrameConfig(), scalarIdentity());
  const cell = [1, 1] as const;
  const capture = await query.captureCell(input, cell, { frame: initial, ambiguity: 'center' });
  const updated = await query.updateScalarFrame(
    input,
    scalarFrameConfig({ threshold: 0.25, sceneSeconds: 0.016 }),
    scalarIdentity(1),
    initial,
  );
  const captured = await query.readCellCapture(capture),
    expected = await inspectCell(query, input, cell, 0.75, 'center');
  expect(captured.threshold).toBe(0.75);
  expect(captured.observation).toEqual(expected);
  expect(updated.revision).toBeGreaterThan(initial.revision);
  query.releaseScalarFrame(updated);
  expect(query.stats.liveBuffers).toBe(0);
});

test('sample capture retires its independent staging buffer after map failure or query disposal', async () => {
  const { context, evaluator, query, direct } = await setup(nativeProgram());
  const input = {
    root: evaluator.output(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const prototype = Object.getPrototypeOf(input.root.buffer) as GPUBuffer,
    original = prototype.mapAsync;
  const failed = await query.captureSamples(input, [[0.5, 0.5]], direct());
  vi.spyOn(prototype, 'mapAsync').mockImplementationOnce(function (this: GPUBuffer) {
    return Promise.reject(Error('injected samples map failure'));
  });
  await expect(query.readSamplesCapture(failed)).rejects.toThrow('injected samples map failure');
  expect(query.stats.liveBuffers).toBe(0);
  vi.restoreAllMocks();
  const disposed = await query.captureSamples(input, [[0.5, 0.5]], direct());
  query.dispose();
  expect(query.stats.liveBuffers).toBe(0);
  await expect(query.readSamplesCapture(disposed)).rejects.toThrow(/capture/);
  expect(original).toBeTypeOf('function');
  expect(context.status).toBe('alive');
});

test('actual scalar cell query returns native lattice decisions', async () => {
  const { evaluator, query } = await setup(nativeProgram(3));
  const input = {
    root: evaluator.output(0),
    selection: { kind: 'scalar', output: 'value' } as const,
  };
  const cell = await inspectCell(query, input, [1, 1], 0.5);
  expect(cell).toMatchObject({ available: true, code: 15, segmentCount: 0 });
  expect(cell.corners).toHaveLength(4);
  expect(cell.corners!.every((value) => value > 0.5)).toBe(true);
  expect(query.stats.liveBuffers).toBe(0);
});

test('native grid peak finds the first equal maximum and an independent peak in an oriented region', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  const nx = 133,
    ny = 101,
    wordOffset = 7;
  const plane = new Float32Array(wordOffset + nx * ny).fill(0.2);
  const index = (x: number, y: number) => x + y * nx;
  plane[wordOffset + index(35, 41)] = 0.95;
  plane[wordOffset + index(34, 41)] = 0.95;
  plane[wordOffset + index(36, 43)] = 0.92;
  plane[wordOffset + index(80, 50)] = 0.87;
  plane[wordOffset + index(120, 92)] = 3; // Inside the box, outside the oriented region.
  plane[wordOffset + index(30, 30)] = NaN;
  const buffer = context.device.createBuffer({ size: plane.byteLength, usage: ['storage', 'copy_dst'] });
  buffers.push(buffer);
  buffer.write(plane);
  const baseline = query.stats.readbackBytes;
  const capture = await query.captureGridPeak({
    buffer: buffer.gpu,
    nodes: [nx, ny],
    wordOffset,
    box: [3, 5, 126, 91],
    u: [1 / 150, 1 / 150, -20 / 150],
    v: [-1 / 160, 1 / 160, 0.5],
    separationCells: 6,
  });
  buffer.write(plane.fill(0));
  const peak = await query.readGridPeak(capture);
  expect(peak?.index).toBe(index(34, 41));
  expect(peak?.minimum).toBeCloseTo(0.2);
  expect(peak?.maximum).toBeCloseTo(0.95);
  expect(peak?.separatedMaximum).toBeCloseTo(0.87);
  expect(query.stats.readbackBytes - baseline).toBe(32);
});
