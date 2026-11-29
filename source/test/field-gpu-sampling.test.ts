import { describe, expect, it } from 'vite-plus/test';

import { squareLattice, type Lattice } from '../model/lattice';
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
  lattice: Lattice,
  sampleOffset = 0,
  sampleCount = n * n,
) => ({
  buffer: { size: sampleCount * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes } as GPUBuffer,
  sampleOffset,
  lattice,
  kind,
});

describe('shared native GPU field sampling contract', () => {
  it('packs root sample indices and inverse offset/scaled world coordinates into an ArrayBuffer-backed uniform', () => {
    const lattice = { i0: -3, j0: 5, nx: 8, ny: 8, h: 0.25 };
    const prepared = prepareFieldGpuSampling({
      root: rootSpan(8, FIELD_GPU_SAMPLE_ABI.scalarKind, lattice, 19, 83),
      selection: { kind: 'scalar', output: 'value' },
    });
    expect(prepared.uniformWords.buffer).toBeInstanceOf(ArrayBuffer);
    expect(Array.from(prepared.uniformWords.slice(0, 4))).toEqual([
      19,
      8,
      FIELD_GPU_SAMPLE_ABI.scalarKind,
      FIELD_GPU_SAMPLING_PROJECTION.native,
    ]);

    // World to node index: (world - i0 * h) / h per axis.
    const floats = new Float32Array(prepared.uniformWords.buffer);
    expect(Array.from(floats.slice(8, 16))).toEqual([4, 0, 3, 0, 0, 4, -5, 0]);
    expect(prepared.uniformWords[5]).toBe(8);
  });

  it('maps native, complex projections and vector magnitude without changing native kind semantics', () => {
    const root = (kind: FieldGpuSampleKind) => rootSpan(8, kind, squareLattice(8));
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
    const direction = prepareFieldGpuSampling({
      root: root(FIELD_GPU_SAMPLE_ABI.vectorKind),
      selection: { kind: 'scalar', output: 'velocity', projection: 'direction' },
    });
    expect([nativeComplex.projection, nativeComplex.outputKind, nativeComplex.scalar]).toEqual([0, 3, false]);
    expect([phase.projection, phase.outputKind, phase.scalar]).toEqual([2, 1, true]);
    expect([signed.projection, new Float32Array(signed.uniformWords.buffer)[4]]).toEqual([
      3,
      Math.fround(0.25),
    ]);
    expect([magnitude.projection, magnitude.outputKind, magnitude.scalar]).toEqual([4, 1, true]);
    expect([direction.projection, direction.outputKind, direction.scalar]).toEqual([5, 1, true]);
  });

  it('rejects invalid spans and keeps zero-phase semantic holes as unavailable', () => {
    const base = {
      root: rootSpan(8, FIELD_GPU_SAMPLE_ABI.complexKind, squareLattice(8), 7, 71),
      selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' } as const,
    };
    expect(() => prepareFieldGpuSampling(base)).not.toThrow();
    expect(() =>
      prepareFieldGpuSampling({
        ...base,
        root: rootSpan(8, FIELD_GPU_SAMPLE_ABI.complexKind, squareLattice(8), 8, 71),
      }),
    ).toThrow(/span/);
    expect(() =>
      prepareFieldGpuSampling({
        ...base,
        root: rootSpan(1, FIELD_GPU_SAMPLE_ABI.complexKind, squareLattice(1), 7, 71),
      }),
    ).toThrow(/span/);

    // In WGSL, cx_phase returns valid=0 at the complex zero; that maps to flags=0.
    expect(fieldGpuSamplingWgsl).toContain('valid = phase.valid != 0u');
    expect(fieldGpuSamplingWgsl).toContain('if (!valid) { return fg_unavailable(outputKind); }');
    expect(fieldGpuSamplingWgsl).toContain('all(sample.components == vec2<f32>(0.0))');
    expect(fieldGpuSamplingWgsl).toContain('scalar = atan2(sample.components.y, sample.components.x)');
  });

  it('composes the sample ABI exactly once and exposes lattice plus bilinear query helpers', () => {
    expect(fieldGpuSamplingWgsl.match(/struct FieldProgramSample/g)).toHaveLength(1);
    expect(fieldGpuSamplingWgsl).toContain('fn fg_lattice_projected(index: u32');
    expect(fieldGpuSamplingWgsl).toContain('fn fg_bilinear_components(world: vec2<f32>');
    expect(fieldGpuSamplingWgsl).toContain('fn fg_bilinear_projected(world: vec2<f32>');
  });

  it('composes bounded query kernels around the shared sampling and accepted marching-squares WGSL', () => {
    expect(FIELD_GPU_QUERY_LIMITS).toEqual({ points: 256, histogramSide: 64, histogramBins: 64 });
    expect(fieldGpuQueryWgsl.match(/struct FieldProgramSample/g)).toHaveLength(1);
    expect(fieldGpuQueryWgsl).toContain('fn ms_cell(');
    for (const entry of ['fg_inspectCell', 'fg_summaryFirst', 'fg_summaryReduce', 'fg_summaryHistogram']) {
      expect(fieldGpuQueryWgsl).toContain(`fn ${entry}(`);
    }
    expect(fieldGpuQueryWgsl).toMatch(
      /struct FgCellOutput \{\s*header: vec4<u32>,\s*center: f32,\s*corners: vec4<f32>,/,
    );
    expect(fieldGpuQueryWgsl).not.toContain('_padding: vec3<u32>');
  });
});
