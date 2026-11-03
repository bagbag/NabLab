import { describe, expect, it } from 'vite-plus/test';

import { identityCompositionFrame, type CompositionFrame } from '../composition';
import { FIELD_GPU_SAMPLE_ABI } from '../runtime/field-gpu-layout';
import type { FieldGpuSampleKind } from '../runtime/field-gpu-layout';
import {
  FIELD_GPU_SAMPLING_PROJECTION,
  fieldGpuSamplingWgsl,
  prepareFieldGpuSampling,
} from '../runtime/field-gpu-sampling';
import { FIELD_GPU_QUERY_LIMITS, fieldGpuQueryWgsl } from '../runtime/field-webgpu-queries';

const rootSpan = (
  n: number,
  kind: FieldGpuSampleKind,
  frame: CompositionFrame,
  sampleOffset = 0,
  sampleCount = n * n,
) => ({
  buffer: { size: sampleCount * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes } as GPUBuffer,
  sampleOffset,
  n,
  kind,
  frame,
});

describe('shared native GPU field sampling contract', () => {
  it('packs root sample indices and inverse rotated/scaled world coordinates into an ArrayBuffer-backed uniform', () => {
    const frame: CompositionFrame = { x: 0.6, y: 0.4, size: 0.5, rotation: Math.PI / 2 };
    const prepared = prepareFieldGpuSampling({
      root: rootSpan(8, FIELD_GPU_SAMPLE_ABI.scalarKind, frame, 19, 83),
      selection: { kind: 'scalar', output: 'value' },
    });
    expect(prepared.uniformWords.buffer).toBeInstanceOf(ArrayBuffer);
    expect(Array.from(prepared.uniformWords.slice(0, 4))).toEqual([
      19,
      8,
      FIELD_GPU_SAMPLE_ABI.scalarKind,
      FIELD_GPU_SAMPLING_PROJECTION.native,
    ]);

    // Independent inverse-frame calculation: inverse rotation is -pi/2 and inverse scale is 2.
    const c = Math.cos(-frame.rotation),
      s = Math.sin(-frame.rotation),
      scale = 1 / frame.size;
    const inverseOrigin = [
      0.5 + scale * (c * -frame.x - s * -frame.y),
      0.5 + scale * (s * -frame.x + c * -frame.y),
    ];
    const floats = new Float32Array(prepared.uniformWords.buffer);
    expect(Array.from(floats.slice(8, 16))).toEqual([
      Math.fround(scale * c),
      Math.fround(-scale * s),
      Math.fround(inverseOrigin[0]),
      0,
      Math.fround(scale * s),
      Math.fround(scale * c),
      Math.fround(inverseOrigin[1]),
      0,
    ]);
  });

  it('maps native, complex projections and vector magnitude without changing native kind semantics', () => {
    const root = (kind: FieldGpuSampleKind) => rootSpan(8, kind, identityCompositionFrame);
    const nativeComplex = prepareFieldGpuSampling({
      root: root(FIELD_GPU_SAMPLE_ABI.complexKind),
      selection: { kind: 'complex', output: 'amplitude' },
    });
    const phase = prepareFieldGpuSampling({
      root: root(FIELD_GPU_SAMPLE_ABI.complexKind),
      selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' },
    });
    const signed = prepareFieldGpuSampling({
      root: root(FIELD_GPU_SAMPLE_ABI.complexKind),
      selection: { kind: 'scalar', output: 'amplitude', projection: 'signed-amplitude' },
      referencePhase: 0.25,
    });
    const magnitude = prepareFieldGpuSampling({
      root: root(FIELD_GPU_SAMPLE_ABI.vectorKind),
      selection: { kind: 'scalar', output: 'velocity', projection: 'magnitude' },
    });
    expect([nativeComplex.projection, nativeComplex.outputKind, nativeComplex.scalar]).toEqual([0, 3, false]);
    expect([phase.projection, phase.outputKind, phase.scalar]).toEqual([2, 1, true]);
    expect([signed.projection, new Float32Array(signed.uniformWords.buffer)[4]]).toEqual([
      3,
      Math.fround(0.25),
    ]);
    expect([magnitude.projection, magnitude.outputKind, magnitude.scalar]).toEqual([4, 1, true]);
  });

  it('rejects invalid spans and keeps zero-phase semantic holes distinct from numeric rejection', () => {
    const base = {
      root: rootSpan(8, FIELD_GPU_SAMPLE_ABI.complexKind, identityCompositionFrame, 7, 71),
      selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' } as const,
    };
    expect(() => prepareFieldGpuSampling(base)).not.toThrow();
    expect(() =>
      prepareFieldGpuSampling({
        ...base,
        root: rootSpan(8, FIELD_GPU_SAMPLE_ABI.complexKind, identityCompositionFrame, 8, 71),
      }),
    ).toThrow(/span/);
    expect(() =>
      prepareFieldGpuSampling({
        ...base,
        root: rootSpan(1, FIELD_GPU_SAMPLE_ABI.complexKind, identityCompositionFrame, 7, 71),
      }),
    ).toThrow(/span/);

    // In WGSL, cx_phase returns valid=0 at the complex zero; that maps to flags=0, never reject=2.
    expect(fieldGpuSamplingWgsl).toContain('valid = phase.valid != 0u');
    expect(fieldGpuSamplingWgsl).toContain('if (!valid) { return fg_unavailable(outputKind, false); }');
    expect(fieldGpuSamplingWgsl).toContain('return fg_unavailable(outputKind, true);');
  });

  it('composes the sample ABI exactly once and exposes lattice plus bilinear query helpers', () => {
    expect(fieldGpuSamplingWgsl.match(/struct FieldProgramSample/g)).toHaveLength(1);
    expect(fieldGpuSamplingWgsl).toContain('fn fg_lattice_projected(index: u32');
    expect(fieldGpuSamplingWgsl).toContain('fn fg_bilinear_components(world: vec2<f32>');
    expect(fieldGpuSamplingWgsl).toContain('fn fg_bilinear_projected(world: vec2<f32>');
  });

  it('composes bounded query kernels around the shared sampling and accepted marching-squares WGSL', () => {
    expect(FIELD_GPU_QUERY_LIMITS).toEqual({ points: 256, n: 1024, histogramSide: 64, histogramBins: 64 });
    expect(fieldGpuQueryWgsl.match(/struct FieldProgramSample/g)).toHaveLength(1);
    expect(fieldGpuQueryWgsl).toContain('fn ms_cell(');
    for (const entry of [
      'fg_gatherPoints',
      'fg_inspectCell',
      'fg_summaryFirst',
      'fg_summaryReduce',
      'fg_summaryHistogram',
    ]) {
      expect(fieldGpuQueryWgsl).toContain(`fn ${entry}(`);
    }
    expect(fieldGpuQueryWgsl).toMatch(
      /struct FgCellOutput \{\s*header: vec4<u32>,\s*center: f32,\s*corners: vec4<f32>,/,
    );
    expect(fieldGpuQueryWgsl).not.toContain('_padding: vec3<u32>');
  });
});
