import type { Buffer as VgpuBuffer } from 'vgpu/core';

import type { Lattice } from '../model/lattice';

/** Shared writer/renderer/readback ABI. Root offsets are sample indices, not binding byte offsets. */
export const FIELD_GPU_SAMPLE_ABI = Object.freeze({
  sampleStrideBytes: 16,
  componentsByteOffset: 0,
  flagsByteOffset: 8,
  kindByteOffset: 12,
  nativeValid: 1,
  scalarKind: 1,
  vectorKind: 2,
  complexKind: 3,
});

export const fieldProgramSampleWgsl =
  'struct FieldProgramSample { components: vec2<f32>, flags: u32, kind: u32, }';

/** Query-owned scalar state borrowed by views; the envelope, histogram and eased targets stay private. */
export const FIELD_GPU_SCALAR_FRAME_ABI = Object.freeze({
  effectiveBytes: 28,
  /** AutoSceneState in fields/field-auto-policy.wgsl: 15 scalar words and 64 histogram weights. */
  stateBytes: 316,
  statisticsHeaderBytes: 16,
  histogramBinCount: 64,
  statisticsBytes: 272,
  controlsBytes: 44,
  controlsWithHistogramBytes: 300,
  effective: Object.freeze({
    threshold: 0,
    minimum: 4,
    maximum: 8,
    step: 12,
    fieldMinimum: 16,
    fieldMaximum: 20,
    level: 24,
  }),
  statistics: Object.freeze({
    minimum: 0,
    maximum: 4,
    validCount: 8,
    unavailableCount: 12,
    histogram: 16,
  }),
});

// Scalar members keep the statistics record 4-byte aligned, without vec4 tail padding.
export const fieldScalarFrameWgsl = `
struct FieldScalarEffective {
  threshold: f32, minimum: f32, maximum: f32, step: f32,
  // The remembered field range for Fit field colors; 0, 0 until Auto has seen a usable frame.
  fieldMinimum: f32, fieldMaximum: f32,
  // What views draw and classify against: threshold swept by Breathe; the threshold itself stays Auto's centre.
  level: f32,
}
struct FieldScalarStatistics {
  minimum: f32, maximum: f32,
  validCount: u32, unavailableCount: u32,
  histogram: array<u32, ${FIELD_GPU_SCALAR_FRAME_ABI.histogramBinCount}>,
}`;

export type FieldGpuSampleKind =
  | typeof FIELD_GPU_SAMPLE_ABI.scalarKind
  | typeof FIELD_GPU_SAMPLE_ABI.vectorKind
  | typeof FIELD_GPU_SAMPLE_ABI.complexKind;
/** Native storage loan only. Reuse the span while its data is unchanged; replace it on data publication. */
export type FieldGpuRootSpan = Readonly<{
  buffer: VgpuBuffer['gpu'];
  sampleOffset: number;
  lattice: Lattice;
  kind: FieldGpuSampleKind;
}>;

export function fieldGpuKindCode(kind: 'scalar' | 'vector' | 'complex'): FieldGpuSampleKind {
  switch (kind) {
    case 'scalar':
      return FIELD_GPU_SAMPLE_ABI.scalarKind;
    case 'vector':
      return FIELD_GPU_SAMPLE_ABI.vectorKind;
    case 'complex':
      return FIELD_GPU_SAMPLE_ABI.complexKind;
    default:
      throw Error('Unknown native field kind');
  }
}

export type FieldGpuSample = Readonly<{
  components: readonly [number, number];
  flags: number;
  kind: FieldGpuSampleKind;
  nativeValid: boolean;
}>;

/** Decodes one bounded observation from the whole returned buffer, including odd-n root offsets. */
export function readFieldGpuSample(buffer: ArrayBuffer, sampleIndex = 0): FieldGpuSample {
  const abi = FIELD_GPU_SAMPLE_ABI,
    base = sampleIndex * abi.sampleStrideBytes;
  if (
    !Number.isSafeInteger(sampleIndex) ||
    sampleIndex < 0 ||
    base + abi.sampleStrideBytes > buffer.byteLength
  ) {
    throw Error('Field sample index is outside the returned buffer');
  }
  const view = new DataView(buffer),
    flags = view.getUint32(base + abi.flagsByteOffset, true),
    kind = view.getUint32(base + abi.kindByteOffset, true);
  if (
    (flags & ~abi.nativeValid) !== 0 ||
    (kind !== abi.scalarKind && kind !== abi.vectorKind && kind !== abi.complexKind)
  ) {
    throw Error('Invalid field sample flags/kind');
  }
  const components = [
    view.getFloat32(base + abi.componentsByteOffset, true),
    view.getFloat32(base + abi.componentsByteOffset + 4, true),
  ] as const;
  // Overflow reaches here as a valid inf or NaN; consumers see it as no value rather than a throw.
  const nativeValid = (flags & abi.nativeValid) !== 0 && components.every(Number.isFinite);
  return {
    components,
    flags,
    kind: kind as FieldGpuSampleKind,
    nativeValid,
  };
}
