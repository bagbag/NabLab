import complexWgsl from '../fields/complex-field.wgsl?raw';
import emitterWgsl from '../fields/emitter.wgsl?raw';
import samplingWgsl from '../fields/field-webgpu-queries.wgsl?raw';
/// <reference path="../wgsl.d.ts" />
import orbitalWgsl from '../fields/orbital.wgsl?raw';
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
  direction: 5,
});
export const fieldGpuSamplingWgsl = `${fieldProgramSampleWgsl}\n${orbitalWgsl}\n${emitterWgsl}\n${complexWgsl}\n${samplingWgsl}`;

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
    if (
      selection.kind === 'scalar' &&
      (selection.output === 'value' || selection.output === 'density' || selection.output === 'named')
    ) {
      return projection.native;
    }
    // A vector's divergence or curl is a scalar root of its own (a vector-reading instruction).
    if (
      selection.kind === 'scalar' &&
      selection.output === 'velocity' &&
      selection.projection !== 'magnitude'
    ) {
      return projection.native;
    }
  } else if (nativeKind === abi.vectorKind) {
    if (
      selection.kind === 'vector' &&
      (selection.output === 'named' || (selection.output === 'velocity' && selection.meaning === 'velocity'))
    ) {
      return projection.native;
    }
    if (
      selection.kind === 'scalar' &&
      ((selection.output === 'velocity' && selection.projection === 'magnitude') ||
        (selection.output === 'named' && 'projection' in selection && selection.projection === 'magnitude'))
    ) {
      return projection.magnitude;
    }
    if (
      selection.kind === 'scalar' &&
      ((selection.output === 'velocity' && selection.projection === 'direction') ||
        (selection.output === 'named' && 'projection' in selection && selection.projection === 'direction'))
    ) {
      return projection.direction;
    }
  } else if (nativeKind === abi.complexKind) {
    if (selection.kind === 'complex' && selection.output === 'amplitude') {
      return projection.native;
    }
    if (selection.kind === 'scalar' && selection.output === 'amplitude') {
      if (selection.projection === 'density' || selection.projection === 'density-influence') {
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
  const { nx, ny, i0, j0, h } = lattice;
  const stride = FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
  if (!root.buffer || !Number.isSafeInteger(root.buffer.size) || root.buffer.size % stride !== 0) {
    throw Error('Field sampling root buffer has an invalid sample layout');
  }
  const outputSampleCount = root.buffer.size / stride;
  if (
    ![base, outputSampleCount, nx, ny, i0, j0].every(Number.isSafeInteger) ||
    base < 0 ||
    base > 0xffffffff ||
    outputSampleCount < 0 ||
    nx < 2 ||
    ny < 2 ||
    base + nx * ny > outputSampleCount ||
    base + nx * ny > 0xffffffff
  ) {
    throw Error('Field sampling span is outside the output sample buffer');
  }
  const abi = FIELD_GPU_SAMPLE_ABI;
  if (![abi.scalarKind, abi.vectorKind, abi.complexKind].includes(nativeKind)) {
    throw Error('Unknown native field sample kind');
  }
  const projection = projectionFor(nativeKind, selection);
  const signedAmplitude = projection === FIELD_GPU_SAMPLING_PROJECTION.signedAmplitude;
  if (signedAmplitude ? input.referencePhase === undefined : input.referencePhase !== undefined) {
    throw Error('Reference phase is required only for signed-amplitude sampling');
  }
  const referencePhase = finiteF32(
    signedAmplitude ? input.referencePhase! : 0,
    'Field sampling reference phase',
  );
  const uniformWords = new Uint32Array(16);
  const view = new DataView(uniformWords.buffer);
  uniformWords.set([base, nx, nativeKind, projection, 0, ny], 0);
  view.setFloat32(16, referencePhase, true);
  // World to node index counted from the lattice's own first node.
  const scale = finiteF32(1 / h, 'Lattice step');
  [scale, 0, -i0, 0, 0, scale, -j0, 0].forEach((value, index) =>
    view.setFloat32(32 + index * 4, finiteF32(value, 'World-to-lattice transform'), true),
  );
  const outputKind = projection === FIELD_GPU_SAMPLING_PROJECTION.native ? nativeKind : abi.scalarKind;
  return Object.freeze({ uniformWords, projection, outputKind, scalar: outputKind === abi.scalarKind });
}
