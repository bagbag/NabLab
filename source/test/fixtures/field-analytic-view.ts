import { expect } from 'vite-plus/test';

// Committed fields with the analytic display that the view requires, for tests that draw without a worker.
import type { CompositionFrame } from '../../composition';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import type { FieldRef, ScalarSelection, VelocitySelection } from '../../model/field-output';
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

/** A scalar field that is the bilinear lattice `values` (row-major, 2 by 2) over `frame`, evaluated analytically. */
export async function paintedScalar(
  context: WebGpuContext,
  values: readonly number[],
  frame: CompositionFrame = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  gain = 1,
  native = false,
): Promise<AnalyticField> {
  const evaluator = createFieldWebGpu(context),
    inputs = createFieldWebGpuInputs(context);
  const paint: ScalarFieldObject = {
    ...still('paint'),
    kind: 'field',
    gain,
    offset: 0,
    frame,
    producer: { kind: 'painted', samples: 2, values: [...values] },
  };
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
    format: 'field-explorer',
    version: 2,
    root: group(
      'document',
      [
        {
          ...paint,
          id: 'painted',
          frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
          producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
        },
        group('living', [group('aggregate', [paint], true)], false),
      ],
      false,
    ),
  };
  const roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' },
    index = validateFieldDocument(document, roles),
    ref = { object: 'aggregate', kind: 'scalar', output: 'value' } as const,
    program = createOrderedFieldProgram(document, index, roles, 'living', [{ ref, samples: 2, frame }], {
      samples: 2,
      frame,
    }),
    layout = describeFieldInputs(program, index),
    token = await inputs.stage(layout, []),
    prepared = prepareFieldProgram(program, document, createSpatialState(document.root), layout.bindings);
  // Only a native frame commits a rejected sample; the strict stage refuses the candidate.
  const stage = native ? evaluator.stageNativeFrame : evaluator.stage;
  evaluator.accept(await stage.call(evaluator, prepareFieldWgsl(prepared), inputs.candidateBuffer(token)));
  inputs.accept(token);
  const root = evaluator.committedOutput(0);
  return {
    ref,
    root,
    analyticDisplay: {
      root,
      preparation: prepareFieldDisplayWgsl(prepared, 0),
      parameters: evaluator.committedParameters(),
      ...(inputs.committedBuffer() ? { inputs: inputs.committedBuffer()! } : {}),
      sources: [],
    },
    dispose: () => {
      evaluator.dispose();
      inputs.dispose();
    },
  };
}

/** A vector field of constant velocity (`strength`, 0) in the chart of `frame`; 2 by 2 lattice. */
export async function uniformVector(
  context: WebGpuContext,
  frame: CompositionFrame,
  strength: number,
): Promise<AnalyticField<FieldRef<VelocitySelection>>> {
  const evaluator = createFieldWebGpu(context),
    selection: FieldSelectionShape = { kind: 'vector', output: 'velocity', meaning: 'velocity' },
    output = { nativeKind: 'vector', units: 'world/scene-second' } as const,
    instruction: FieldProgramInstruction = { id: 'producer', kind: 'vector', kernel: 'uniform', output },
    root: FieldProgramRoot = {
      instruction: 0,
      object: 'producer',
      nativeSelection: selection,
      nativeOutput: output,
      samples: 2,
      frame,
      sampleOffset: 0,
      sampleCount: 4,
      validationEntries: [0],
    },
    request: FieldProgramRequest = {
      nativeRoot: 0,
      object: 'producer',
      selection,
      outputUnits: 'world/scene-second',
    },
    job: FieldProgramJob = {
      nativeRoot: 0,
      validationEntries: [0],
      samples: 2,
      frame,
      invocationOffset: 0,
      invocationCount: 4,
    },
    descriptor: FieldNumericDescriptor = {
      instruction: 0,
      id: 'producer',
      kind: 'vector',
      frame,
      strength,
      scale: 1,
      seed: 0,
    },
    prepared: PreparedFieldProgram = {
      program: {
        branch: 'living',
        instructions: [instruction],
        roots: [root],
        requests: [request],
        jobs: [job],
        validationEntries: [0],
      },
      descriptors: [descriptor],
      residentInputs: [],
    };
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(prepared)));
  const committed = evaluator.committedOutput(0);
  return {
    ref: { object: 'producer', kind: 'vector', output: 'velocity', meaning: 'velocity' },
    root: committed,
    analyticDisplay: {
      root: committed,
      preparation: prepareFieldDisplayWgsl(prepared, 0),
      parameters: evaluator.committedParameters(),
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
