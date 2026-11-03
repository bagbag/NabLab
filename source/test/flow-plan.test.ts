import { describe, expect, it } from 'vite-plus/test';

import { nativeInfluenceWgsl } from '../fields/native-influence-wgsl';
import vectorVelocityWgsl from '../fields/vector-field.wgsl?raw';
import type { FlowDefinition } from '../model/flow-field';
import { flowComputeKernels, flowComputeWgsl } from '../runtime/flow-compute';
import {
  flowParameterBytes,
  lowerFlowAdvance,
  lowerFlowEdit,
  lowerFlowReset,
  packFlowParameters,
} from '../runtime/flow-plan';

const frame = { x: 0.25, y: 0.75, size: 1.5, rotation: 0.3 };
const producer = {
  kind: 'velocity' as const,
  kernel: 'curl' as const,
  strength: 1.25,
  scale: 0.8,
  seed: 0x12345678,
};
const bare: FlowDefinition = { producer };
const active: FlowDefinition = {
  producer,
  tracers: { tracerCount: 129, seed: 17, lifetime: 4, boundary: 'wrap', substeps: 2 },
};
const read = (buffer: ArrayBuffer) => new DataView(buffer);

describe('production Flow plan', () => {
  it('packs the accepted 64-byte ABI and explicit effective observation samples', () => {
    const packed = packFlowParameters(active, frame, 37, 11, false);
    const v = read(packed);
    expect(packed.byteLength).toBe(flowParameterBytes);
    expect([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]).toEqual(
      Array.from({ length: 16 }, (_, i) => i * 4),
    );
    expect(v.getUint32(0, true)).toBe(3);
    expect(v.getFloat32(4, true)).toBe(Math.fround(1.25));
    expect(v.getFloat32(8, true)).toBe(Math.fround(0.8));
    expect(v.getUint32(12, true)).toBe(producer.seed);
    expect(v.getUint32(16, true)).toBe(129);
    expect(v.getUint32(20, true)).toBe(17);
    expect(v.getFloat32(24, true)).toBe(4);
    expect(v.getUint32(28, true)).toBe(1);
    expect(v.getUint32(32, true)).toBe(37);
    expect(v.getUint32(36, true)).toBe(11);
    expect(v.getFloat32(40, true)).toBe(Math.fround(1 / 120));
    expect(v.getUint32(44, true)).toBe(0);
    expect([48, 52, 56, 60].map((offset) => v.getFloat32(offset, true))).toEqual([
      0.25,
      0.75,
      1.5,
      Math.fround(0.3),
    ]);
    expect('samples' in active).toBe(false);
  });

  it('has no authored tracer defaults or tracer-state work when the family is absent', () => {
    const reset = lowerFlowReset(bare, frame, 32);
    expect(reset.definition).toEqual(bare);
    expect(reset.allocateTracerState).toBe(false);
    expect(reset.velocityWorkgroups).toBe(16);
    expect(reset.tracerWorkgroups).toBe(0);
    const v = read(reset.parameters);
    expect(
      [16, 20, 24, 28, 40].map((offset) =>
        offset === 24 || offset === 40 ? v.getFloat32(offset, true) : v.getUint32(offset, true),
      ),
    ).toEqual([0, 0, 0, 0, 0]);
    const advance = lowerFlowAdvance(bare, 44, frame, 32, 6);
    expect(advance).toEqual({ workgroups: 0, committedSerial: 44, passes: [] });
  });

  it('lowers active ticks into distinct immutable-per-pass uniforms with fixed frame and serial', () => {
    const plan = lowerFlowAdvance(active, 100, frame, 19, 3);
    expect(plan.workgroups).toBe(3);
    expect(plan.committedSerial).toBe(106);
    expect(plan.passes).toHaveLength(6);
    expect(new Set(plan.passes).size).toBe(6);
    expect(plan.passes.map((pass) => read(pass).getUint32(36, true))).toEqual([101, 102, 103, 104, 105, 106]);
    expect(plan.passes.map((pass) => read(pass).getUint32(44, true))).toEqual([1, 0, 1, 0, 1, 0]);
    for (const pass of plan.passes) {
      expect([48, 52, 56, 60].map((offset) => read(pass).getFloat32(offset, true))).toEqual([
        0.25,
        0.75,
        1.5,
        Math.fround(0.3),
      ]);
    }
    expect(() => lowerFlowAdvance(active, 0, frame, 19, 7)).toThrow(/1–6/);
    expect(() => lowerFlowAdvance(active, 0xffffffff, frame, 19, 1)).toThrow(/exhausted/);
  });

  it('recomputes only observed velocity for producer/lattice/frame edits and requires reset for tracer edits', () => {
    const changedProducer: FlowDefinition = {
      producer: { ...producer, strength: 2 },
      tracers: active.tracers,
    };
    const edit = lowerFlowEdit(active, changedProducer, frame, { ...frame, x: 0.4 }, 16, 32);
    expect(edit.recomputeVelocity).toBe(true);
    expect(edit.preserveTracers).toBe(true);
    expect(edit.velocityWorkgroups).toBe(16);
    expect(() =>
      lowerFlowEdit(
        active,
        { producer, tracers: { ...active.tracers!, tracerCount: 128 } },
        frame,
        frame,
        16,
        16,
      ),
    ).toThrow(/explicit Reset/);
    expect(() => lowerFlowEdit(bare, active, frame, frame, 16, 16)).toThrow(/explicit Reset/);
    expect(() => lowerFlowEdit(active, bare, frame, frame, 16, 16)).toThrow(/explicit Reset/);
    expect(lowerFlowEdit(bare, bare, frame, frame, 16, 16).recomputeVelocity).toBe(false);
    expect(lowerFlowEdit(bare, bare, frame, frame, 16, 32).recomputeVelocity).toBe(true);
  });

  it('validates effective samples and Float32 frame representation', () => {
    expect(() => packFlowParameters(bare, frame, 1)).toThrow(/samples/);
    expect(() => packFlowParameters(bare, frame, 1025)).toThrow(/samples/);
    expect(() => packFlowParameters(bare, { ...frame, x: 1e100 }, 16)).toThrow(/Float32/);
  });

  it('composes the accepted native and vector libraries before the unchanged Flow kernel body', () => {
    expect(flowComputeWgsl).toBe(`${nativeInfluenceWgsl}\n${vectorVelocityWgsl}\n${flowComputeKernels}`);
    expect(flowComputeKernels).toContain('struct FlowParameters');
    expect(flowComputeKernels).toContain('flow.frameSize*vec2<f32>(c*u.x-s*u.y,s*u.x+c*u.y)');
    expect(flowComputeKernels).toContain('fn flow_rk4');
    expect(flowComputeKernels).toContain('flow.serial*0x85ebca6bu');
  });
});
