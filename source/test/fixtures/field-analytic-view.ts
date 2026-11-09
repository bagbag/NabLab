import { expect } from 'vite-plus/test';

// Evaluated fields with the analytic display that the view requires, for tests that draw without a session.
import type { CompositionFrame } from '../../composition';
import type { VectorVelocityKernel } from '../../fields/vector-field';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import type { FieldRef, ScalarSelection, VelocitySelection } from '../../model/field-output';
import { squareLattice, type Lattice } from '../../model/lattice';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { fieldPalette } from '../../palettes';
import {
  createOrderedFieldProgram,
  prepareFieldProgram,
  type FieldNumericDescriptor,
  type FieldProgramInstruction,
  type FieldProgramJob,
  type FieldProgramRequest,
  type FieldProgramRoot,
  type FieldSelectionShape,
  type PreparedFieldProgram,
} from '../../runtime/field-plan';
import { createFieldWebGpu } from '../../runtime/field-webgpu';
import { createFieldWebGpuInputs, describeFieldInputs } from '../../runtime/field-webgpu-inputs';
import type { FieldAnalyticDisplay, FieldViewRoot } from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import type { WebGpuContext } from '../../runtime/webgpu-context';

export type AnalyticField<Ref extends FieldRef = FieldRef<ScalarSelection>> = Readonly<{
  ref: Ref;
  root: FieldViewRoot;
  analyticDisplay: FieldAnalyticDisplay;
  dispose: () => void;
}>;

const still = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });

/** A scalar field that is the bilinear lattice `values` (row-major, n by n) painted over `lattice`, evaluated analytically. */
export async function paintedScalar(
  context: WebGpuContext,
  values: readonly number[],
  lattice: Lattice = squareLattice(2),
  gain = 1,
): Promise<AnalyticField> {
  // The paint covers the lattice's extent.
  const size = (lattice.nx - 1) * lattice.h,
    frame = { x: lattice.i0 * lattice.h + size / 2, y: lattice.j0 * lattice.h + size / 2, size, rotation: 0 };
  const paint: ScalarFieldObject = {
    ...still('paint'),
    kind: 'field',
    gain,
    offset: 0,
    frame,
    producer: { kind: 'painted', samples: Math.round(Math.sqrt(values.length)), values: [...values] },
  };
  return scalarLeaves(context, [paint], lattice);
}

/** A scalar field that is the sum of `leaves` over a placeholder paint, evaluated analytically over `lattice`. */
export async function scalarLeaves(
  context: WebGpuContext,
  leaves: readonly FieldObjectDefinition[],
  lattice: Lattice = squareLattice(2),
): Promise<AnalyticField> {
  const evaluator = createFieldWebGpu(context),
    inputs = createFieldWebGpuInputs(context);
  const group = (id: string, children: readonly FieldObjectDefinition[], aggregate: boolean) =>
    ({
      ...still(id),
      kind: 'group',
      children,
      memberMotion: { mode: 'still' },
      aggregate: aggregate
        ? { kind: 'scalar', units: 'dimensionless', method: 'sum', gain: 1, offset: 0 }
        : null,
    }) as FieldGroupDefinition;
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: group(
      'document',
      [
        {
          ...still('painted'),
          kind: 'field',
          gain: 1,
          offset: 0,
          frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
          producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
        } as FieldObjectDefinition,
        group('living', [group('aggregate', leaves, true)], false),
      ],
      false,
    ),
  };
  const roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' },
    index = validateFieldDocument(document, roles),
    ref = { object: 'aggregate', kind: 'scalar', output: 'value' } as const,
    program = createOrderedFieldProgram(document, index, roles, 'living', [{ ref, lattice }]),
    layout = describeFieldInputs(program, index, 2),
    prepared = prepareFieldProgram(program, document, createSpatialState(document.root), layout.bindings);
  inputs.upload(layout, []);
  await evaluator.evaluate(prepareFieldWgsl(prepared), inputs.buffer());
  const root = evaluator.output(0);
  return {
    ref,
    root,
    analyticDisplay: {
      root,
      preparation: prepareFieldDisplayWgsl(prepared, 0),
      parameters: evaluator.parameters(),
      ...(inputs.buffer() ? { inputs: inputs.buffer()! } : {}),
      sources: [],
    },
    dispose: () => {
      evaluator.dispose();
      inputs.dispose();
    },
  };
}

/**
 * A vector field in the chart of `frame`, sampled on a 2 by 2 `lattice`: by default constant velocity (`strength`, 0);
 * `kernel`, `scale` and `seed` pick another kernel.
 */
export async function uniformVector(
  context: WebGpuContext,
  frame: CompositionFrame,
  strength: number,
  lattice: Lattice = squareLattice(2),
  {
    kernel = 'uniform',
    scale = 1,
    seed = 0,
  }: Readonly<{ kernel?: VectorVelocityKernel; scale?: number; seed?: number }> = {},
): Promise<AnalyticField<FieldRef<VelocitySelection>>> {
  const evaluator = createFieldWebGpu(context),
    selection: FieldSelectionShape = { kind: 'vector', output: 'velocity', meaning: 'velocity' },
    output = { nativeKind: 'vector', units: 'world/scene-second' } as const,
    instruction: FieldProgramInstruction = { id: 'producer', kind: 'vector', kernel, output },
    root: FieldProgramRoot = {
      instruction: 0,
      object: 'producer',
      nativeSelection: selection,
      nativeOutput: output,
      lattice,
      sampleOffset: 0,
      sampleCount: 4,
      closure: [0],
    },
    request: FieldProgramRequest = {
      nativeRoot: 0,
      object: 'producer',
      selection,
      outputUnits: 'world/scene-second',
    },
    job: FieldProgramJob = {
      nativeRoot: 0,
      closure: [0],
      lattice,
      invocationOffset: 0,
      invocationCount: 4,
    },
    descriptor: FieldNumericDescriptor = {
      instruction: 0,
      id: 'producer',
      kind: 'vector',
      frame,
      strength,
      scale,
      seed,
    },
    prepared: PreparedFieldProgram = {
      program: {
        branch: 'living',
        instructions: [instruction],
        roots: [root],
        requests: [request],
        jobs: [job],
        bound: [],
        closure: [0],
      },
      descriptors: [descriptor],
      residentInputs: [],
    };
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const committed = evaluator.output(0);
  return {
    ref: { object: 'producer', kind: 'vector', output: 'velocity', meaning: 'velocity' },
    root: committed,
    analyticDisplay: {
      root: committed,
      preparation: prepareFieldDisplayWgsl(prepared, 0),
      parameters: evaluator.parameters(),
      sources: [],
    },
    dispose: () => evaluator.dispose(),
  };
}

/** The raw bytes of a committed root's first `count` samples, for checking that a draw never writes them. */
export async function readSamples(context: WebGpuContext, root: FieldViewRoot, count: number) {
  const bytes = count * 16,
    staging = context.device.createBuffer({ size: bytes, usage: ['copy_dst', 'copy_src'] }),
    encoder = context.device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(root.buffer, root.sampleOffset * 16, staging.gpu, 0, bytes);
  context.device.gpu.queue.submit([encoder.finish()]);
  const read = new Uint8Array(await staging.read(bytes));
  staging.destroy();
  return read;
}

/**
 * Checks a pixel against the colour art draws at palette `position` (0..255): the entries on either side blended in
 * linear light, then encoded. The scene frame is float16, so a channel may be off by up to 0.6 of a level: finer than the
 * step between entries at a quarter position, so a nearest-entry snap fails.
 */
export function expectPaletteBlend(pixel: readonly number[], paletteId: string, position: number) {
  const { rgba } = fieldPalette(paletteId),
    low = Math.min(254, Math.floor(position)),
    decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
    encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  for (const channel of [0, 1, 2]) {
    const expected =
      255 *
      encode(
        decode(rgba[low * 4 + channel] / 255) * (low + 1 - position) +
          decode(rgba[(low + 1) * 4 + channel] / 255) * (position - low),
      );
    expect(Math.abs(pixel[channel] - expected)).toBeLessThanOrEqual(0.6);
  }
  expect(pixel[3]).toBe(255);
}
