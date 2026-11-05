import {
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  validateCompositionFrame,
} from '../composition';
import complexWgsl from '../fields/complex-field.wgsl?raw';
import samplingWgsl from '../fields/field-webgpu-queries.wgsl?raw';
/// <reference path="../wgsl.d.ts" />
import orbitalWgsl from '../fields/orbital.wgsl?raw';
import { latticeUnitFrame } from '../model/lattice';
import {
  FIELD_GPU_SAMPLE_ABI,
  fieldProgramSampleWgsl,
  type FieldGpuRootSpan,
  type FieldGpuSampleKind,
} from './field-gpu-layout';
import type { FieldSelectionShape } from './field-plan';

export { FIELD_GPU_SAMPLE_ABI } from './field-gpu-layout';

export const FIELD_GPU_SAMPLING_PROJECTION = Object.freeze({
  native: 0,
  density: 1,
  phase: 2,
  signedAmplitude: 3,
  magnitude: 4,
});
export const fieldGpuSamplingWgsl = `${fieldProgramSampleWgsl}\n${orbitalWgsl}\n${complexWgsl}\n${samplingWgsl}`;

export type FieldGpuSamplingInput = Readonly<{
  /** The writer's shared publication span; byte offsets are never derived here. */
  root: FieldGpuRootSpan;
  /** Requested meaning is query state, not a property of the shared native root. */
  selection: FieldSelectionShape;
  referencePhase?: number;
}>;

export type FieldGpuSamplingPreparation = Readonly<{
  uniformWords: Uint32Array<ArrayBuffer>;
  projection: number;
  outputKind: FieldGpuSampleKind;
  scalar: boolean;
}>;

function finiteF32(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw Error(`${label} must be finite`);
  }
  const packed = Math.fround(value);
  if (!Number.isFinite(packed) || (value !== 0 && packed === 0)) {
    throw Error(`${label} is outside finite Float32 range`);
  }
  return packed;
}

function projectionFor(nativeKind: FieldGpuSampleKind, selection: FieldSelectionShape): number {
  const abi = FIELD_GPU_SAMPLE_ABI,
    projection = FIELD_GPU_SAMPLING_PROJECTION;
  if (nativeKind === abi.scalarKind) {
    if (selection.kind === 'scalar' && (selection.output === 'value' || selection.output === 'density')) {
      return projection.native;
    }
  } else if (nativeKind === abi.vectorKind) {
    if (selection.kind === 'vector' && selection.output === 'velocity' && selection.meaning === 'velocity') {
      return projection.native;
    }
    if (
      selection.kind === 'scalar' &&
      selection.output === 'velocity' &&
      selection.projection === 'magnitude'
    ) {
      return projection.magnitude;
    }
  } else if (nativeKind === abi.complexKind) {
    if (selection.kind === 'complex' && selection.output === 'amplitude') {
      return projection.native;
    }
    if (selection.kind === 'scalar' && selection.output === 'amplitude') {
      if (selection.projection === 'density') {
        return projection.density;
      }
      if (selection.projection === 'phase') {
        return projection.phase;
      }
      if (selection.projection === 'signed-amplitude') {
        return projection.signedAmplitude;
      }
    }
  }
  throw Error('Field selection is incompatible with the native sample kind');
}

/** Packs a caller-owned uniform; base is a FieldProgramSample index, never a binding byte offset. */
export function prepareFieldGpuSampling(input: FieldGpuSamplingInput): FieldGpuSamplingPreparation {
  const { root, selection } = input;
  const { sampleOffset: base, lattice, kind: nativeKind } = root;
  const n = lattice.nx;
  const stride = FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
  if (!root.buffer || !Number.isSafeInteger(root.buffer.size) || root.buffer.size % stride !== 0) {
    throw Error('Field sampling root buffer has an invalid sample layout');
  }
  const outputSampleCount = root.buffer.size / stride;
  if (
    ![base, outputSampleCount, n].every(Number.isSafeInteger) ||
    base < 0 ||
    base > 0xffffffff ||
    outputSampleCount < 0 ||
    n < 2 ||
    n > 1024 ||
    base + n * lattice.ny > outputSampleCount ||
    base + n * lattice.ny > 0xffffffff
  ) {
    throw Error('Field sampling span is outside the output sample buffer');
  }
  const abi = FIELD_GPU_SAMPLE_ABI;
  if (![abi.scalarKind, abi.vectorKind, abi.complexKind].includes(nativeKind)) {
    throw Error('Unknown native field sample kind');
  }
  const frame = latticeUnitFrame(lattice);
  validateCompositionFrame(frame);
  const projection = projectionFor(nativeKind, selection);
  const signedAmplitude = projection === FIELD_GPU_SAMPLING_PROJECTION.signedAmplitude;
  if (signedAmplitude ? input.referencePhase === undefined : input.referencePhase !== undefined) {
    throw Error('Reference phase is required only for signed-amplitude sampling');
  }
  const referencePhase = finiteF32(
    signedAmplitude ? input.referencePhase! : 0,
    'Field sampling reference phase',
  );
  const inverse = inverseCompositionFrame(frame);
  const origin = compositionTransformPoint(inverse, 0, 0);
  const dx = compositionTransformVector(inverse, 1, 0),
    dy = compositionTransformVector(inverse, 0, 1);
  const uniformWords = new Uint32Array(16);
  const view = new DataView(uniformWords.buffer);
  uniformWords.set([base, n, nativeKind, projection], 0);
  view.setFloat32(16, referencePhase, true);
  const rows = [dx.x, dy.x, origin.x, 0, dx.y, dy.y, origin.y, 0];
  rows.forEach((value, index) =>
    view.setFloat32(32 + index * 4, finiteF32(value, 'World-to-lattice transform'), true),
  );
  const outputKind = projection === FIELD_GPU_SAMPLING_PROJECTION.native ? nativeKind : abi.scalarKind;
  return Object.freeze({ uniformWords, projection, outputKind, scalar: outputKind === abi.scalarKind });
}
