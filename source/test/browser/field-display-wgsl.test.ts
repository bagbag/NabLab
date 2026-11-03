import { expect, test } from 'vite-plus/test';

import { compositionTransformPoint, inverseCompositionFrame } from '../../composition';
import { nativeInfluenceIds } from '../../fields/native-influence';
import type { PreparedFieldProgram } from '../../runtime/field-plan';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { displayFixture } from '../fixtures/field-display';

test('real compute and fragment consumers compile; scalar display matches numeric compute at actual nodes', async () => {
  const context = await createWebGpuContext();
  try {
    await context.run((scope) =>
      scope(async () => {
        const gpu = context.device.gpu;
        for (const method of ['sum', 'subtract', 'mean', 'min', 'max', 'product', 'rss'] as const) {
          const prepared = displayFixture(nativeInfluenceIds, method);
          const result = await probe(gpu, prepared);
          for (let i = 0; i < 9; i++) {
            const numeric = result.numeric.getFloat32(i * 16, true);
            expect(result.numeric.getUint32(i * 16 + 8, true) & 1).toBe(1);
            expect(result.display[i * 4 + 2]).toBe(1);
            expect(result.display[i * 4 + 3]).toBe(0);
            expect(Math.abs(result.display[i * 4] - numeric)).toBeLessThan(0.00001);
          }
          expect(result.status).toBe(0);
        }
      }),
    );
  } finally {
    context.dispose();
  }
});

test('custom and painted display reconstruct actual raw input frames/lattices before modifiers', async () => {
  const context = await createWebGpuContext();
  try {
    await context.run((scope) =>
      scope(async () => {
        const prepared = displayFixture(['blob'], 'sum', ['painted', 'custom']);
        const result = await probe(context.device.gpu, prepared);
        for (let i = 0; i < 9; i++) {
          expect(Math.abs(result.display[i * 4] - result.numeric.getFloat32(i * 16, true))).toBeLessThan(
            0.00001,
          );
          expect(result.display[i * 4 + 2]).toBe(1);
        }
        const world = { x: 0.17, y: 0.37 };
        const descriptor = prepared.descriptors[0];
        if (descriptor.kind !== 'native-scalar') {
          throw Error('Expected native descriptor');
        }
        const local = compositionTransformPoint(inverseCompositionFrame(descriptor.frame), world.x, world.y);
        const native =
          (Math.exp(-((local.x - 0.5) ** 2 + (local.y - 0.5) ** 2)) + descriptor.offset) * descriptor.gain;
        // Actual paint 2x2=[-1,2,3,0], actual custom 3x3 samples x-y; both own identity frames.
        const paint = -1 + 3 * world.x + 4 * world.y - 6 * world.x * world.y;
        const expected = (native + (paint - 0.2) * 0.6 + (world.x - world.y + 0.1) * -0.4 + 0.05) * 0.7;
        expect(Math.abs(result.display[9 * 4] - expected)).toBeLessThan(0.00001);
        expect(result.display[9 * 4 + 2]).toBe(1);
        // Outside actual input data, unavailable is not numeric rejection and does not become zero-valid.
        expect(Array.from(result.display.slice(10 * 4 + 2, 10 * 4 + 4))).toEqual([0, 0]);
        expect(result.status).toBe(0);
        const transformed = {
          ...prepared,
          residentInputs: prepared.residentInputs.map((input) => ({
            ...input,
            frame: { ...input.frame, x: 0.48, y: 0.52, size: 1.1, rotation: 0.2 },
          })),
        };
        const moved = await probe(context.device.gpu, transformed);
        const dataLocal = compositionTransformPoint(
          inverseCompositionFrame(transformed.residentInputs[0].frame),
          world.x,
          world.y,
        );
        const movedPaint = -1 + 3 * dataLocal.x + 4 * dataLocal.y - 6 * dataLocal.x * dataLocal.y;
        const movedExpected =
          (native + (movedPaint - 0.2) * 0.6 + (dataLocal.x - dataLocal.y + 0.1) * -0.4 + 0.05) * 0.7;
        expect(moved.display[9 * 4 + 2]).toBe(1);
        expect(Math.abs(moved.display[9 * 4] - movedExpected)).toBeLessThan(0.00001);
      }),
    );
  } finally {
    context.dispose();
  }
});

async function probe(gpu: GPUDevice, prepared: PreparedFieldProgram) {
  const owned: GPUBuffer[] = [];
  const buffer = (size: number, usage: number) => {
    const result = gpu.createBuffer({ size, usage });
    owned.push(result);
    return result;
  };
  try {
    const numeric = prepareFieldWgsl(prepared),
      display = prepareFieldDisplayWgsl(prepared, 0);
    const words = display.params;
    const params = buffer(words.byteLength, 0x80 | 0x08);
    const inputs = buffer(display.inputBufferByteLength, 0x80 | 0x08);
    const output = buffer(9 * 16, 0x80 | 0x04);
    const status = buffer(4, 0x80 | 0x04);
    const points = [
      ...Array.from({ length: 9 }, (_, i) => [(i % 3) / 2, Math.floor(i / 3) / 2]),
      [0.17, 0.37],
      [1.1, 0.3],
    ];
    const displayed = buffer(points.length * 16, 0x80 | 0x04);
    gpu.queue.writeBuffer(params, 0, words);
    const data = new Float32Array(display.inputBufferByteLength / 4);
    for (const input of prepared.residentInputs) {
      const values =
        input.kind === 'painted'
          ? [-1, 2, 3, 0]
          : Array.from({ length: 9 }, (_, i) => ((i % 3) - Math.floor(i / 3)) / 2);
      data.set(values, input.wordOffset);
    }
    gpu.queue.writeBuffer(inputs, 0, data);
    const computeLayout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3].map((binding) => ({
        binding,
        visibility: 4,
        buffer: { type: binding < 2 ? 'read-only-storage' : 'storage' },
      })),
    });
    const computeModule = gpu.createShaderModule({ code: numeric.code });
    const compute = await gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [computeLayout] }),
      compute: { module: computeModule, entryPoint: 'main' },
    });
    const displayCode =
      display.code +
      `
@group(0) @binding(0) var<storage,read> fieldParams:FpWords;
@group(0) @binding(1) var<storage,read> fieldInputs:FpWords;
@group(0) @binding(2) var<storage,read_write> probeOutput:array<vec4<f32>>;
@compute @workgroup_size(1) fn probe(@builtin(global_invocation_id) id:vec3<u32>) {
 let points=array<vec2<f32>,${points.length}>(${points.map((p) => `vec2<f32>(${p.join(',')})`).join(',')});
 let r=fp_display(points[id.x]);probeOutput[id.x]=vec4<f32>(r.value.components,f32(r.value.valid),f32(r.value.rejected));
}
@vertex fn vertex(@builtin(vertex_index) i:u32)->@builtin(position) vec4<f32> {
 let p=array<vec2<f32>,3>(vec2<f32>(-1,-1),vec2<f32>(3,-1),vec2<f32>(-1,3));return vec4<f32>(p[i],0,1);
}
@fragment fn fragment(@builtin(position) p:vec4<f32>)->@location(0) vec4<f32> {
 let r=fp_display(p.xy/32.0);return vec4<f32>(r.value.components,0,1);
}`;
    const module = gpu.createShaderModule({ code: displayCode });
    const info = await module.getCompilationInfo();
    expect(
      info.messages.filter((message) => message.type === 'error').map((message) => message.message),
    ).toEqual([]);
    const layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2].map((binding) => ({
        binding,
        visibility: binding < 2 ? 4 | 2 : 4,
        buffer: { type: binding < 2 ? 'read-only-storage' : 'storage' },
      })),
    });
    const pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] });
    const call = await gpu.createComputePipelineAsync({
      layout: pipelineLayout,
      compute: { module, entryPoint: 'probe' },
    });
    await gpu.createRenderPipelineAsync({
      layout: pipelineLayout,
      vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format: 'rgba8unorm' }] },
    });
    const group = (l: GPUBindGroupLayout, buffers: GPUBuffer[]) =>
      gpu.createBindGroup({
        layout: l,
        entries: buffers.map((resourceBuffer, binding) => ({
          binding,
          resource: { buffer: resourceBuffer },
        })),
      });
    const encoder = gpu.createCommandEncoder();
    const computePass = encoder.beginComputePass();
    computePass.setPipeline(compute);
    computePass.setBindGroup(0, group(computeLayout, [params, inputs, output, status]));
    computePass.dispatchWorkgroups(...numeric.dispatchWorkgroups);
    computePass.end();
    const displayPass = encoder.beginComputePass();
    displayPass.setPipeline(call);
    displayPass.setBindGroup(0, group(layout, [params, inputs, displayed]));
    displayPass.dispatchWorkgroups(points.length);
    displayPass.end();
    const total = 9 * 16 + 4 + points.length * 16;
    const readback = buffer(total, 0x08 | 0x01);
    encoder.copyBufferToBuffer(output, 0, readback, 0, 9 * 16);
    encoder.copyBufferToBuffer(status, 0, readback, 9 * 16, 4);
    encoder.copyBufferToBuffer(displayed, 0, readback, 9 * 16 + 4, points.length * 16);
    gpu.queue.submit([encoder.finish()]);
    await readback.mapAsync(1);
    const bytes = readback.getMappedRange().slice(0);
    readback.unmap();
    return {
      numeric: new DataView(bytes, 0, 9 * 16),
      status: new Uint32Array(bytes, 9 * 16, 1)[0],
      display: new Float32Array(bytes, 9 * 16 + 4),
    };
  } finally {
    for (const item of owned) {
      item.destroy();
    }
  }
}
