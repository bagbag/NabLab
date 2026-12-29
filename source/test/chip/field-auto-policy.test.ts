import { expect, test } from 'vite-plus/test';

import autoPolicyWgsl from '../../fields/field-auto-policy.wgsl?raw';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { autoRows } from '../fixtures/field-auto-policy';

const columns = 16;

async function probe(
  body: string,
  parameters: Float32Array<ArrayBuffer>,
  histograms: Uint32Array<ArrayBuffer>,
  rows: number,
) {
  const context = await createWebGpuContext();
  const owned: GPUBuffer[] = [];
  try {
    return await context.run(async () => {
      const gpu = context.device.gpu;
      const buffer = (size: number, usage: number) => {
        const value = gpu.createBuffer({ size, usage });
        owned.push(value);
        return value;
      };
      const input = buffer(parameters.byteLength, 0x80 | 0x08);
      const counts = buffer(histograms.byteLength, 0x80 | 0x08);
      const output = buffer(rows * columns * 4, 0x80 | 0x04);
      const staging = buffer(rows * columns * 4, 0x01 | 0x08);
      gpu.queue.writeBuffer(input, 0, parameters);
      gpu.queue.writeBuffer(counts, 0, histograms);
      const module = gpu.createShaderModule({
        code: `${autoPolicyWgsl}
@group(0) @binding(0) var<storage,read> parameters:array<vec4<f32>>;
@group(0) @binding(1) var<storage,read> counts:array<u32>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4<f32>>;
${body}`,
      });
      expect(
        (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error').map((m) => m.message),
      ).toEqual([]);
      const pipeline = await gpu.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint: 'probe' },
      });
      const group = gpu.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [input, counts, output].map((value, binding) => ({
          binding,
          resource: { buffer: value },
        })),
      });
      const encoder = gpu.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, staging, 0, staging.size);
      gpu.queue.submit([encoder.finish()]);
      await staging.mapAsync(1);
      const result = new Float32Array(staging.getMappedRange().slice(0));
      staging.unmap();
      return result;
    });
  } finally {
    for (const buffer of owned) {
      buffer.destroy();
    }
    context.dispose();
  }
}

test('production Auto core matches the CPU oracle for every field, rule, time setting, snap, pause and unusable frame', async () => {
  const rows = autoRows();
  const parameters = new Float32Array(rows.length * 12);
  const histograms = new Uint32Array(rows.length * 64);
  for (const [i, row] of rows.entries()) {
    parameters.set(
      [
        row.field.min,
        row.field.max,
        ['otsu', 'relative', 'zero'].indexOf(row.rule),
        row.fraction,
        row.seconds,
        row.times.attackSeconds,
        row.times.holdSeconds,
        row.times.memorySeconds,
        row.usable ? 1 : 0,
        row.reset ? 1 : 0,
        0,
        0,
      ],
      i * 12,
    );
    if (row.usable) {
      histograms.set(row.field.bins, i * 64);
    }
  }
  const actual = await probe(
    `
@compute @workgroup_size(1) fn probe() {
 var retained=AutoSceneState();
 for(var row=0u;row<${rows.length}u;row++) {
  let a=parameters[row*3u];let b=parameters[row*3u+1u];let c=parameters[row*3u+2u];
  if(c.y!=0.0) { retained=AutoSceneState(); }
  var bins:array<u32,64>;
  for(var j=0u;j<64u;j++) { bins[j]=counts[row*64u+j]; }
  retained=auto_advance(retained,bins,a.x,a.y,c.x!=0.0,b.x,u32(a.z),a.w,b.y,b.z,b.w);
  let m=retained.math;
  results[row*4u]=vec4<f32>(m.level,m.step,m.minimum,m.maximum);
  results[row*4u+1u]=vec4<f32>(m.targetLevel,m.targetMinimum,m.targetMaximum,m.fieldMinimum);
  results[row*4u+2u]=vec4<f32>(m.fieldMaximum,retained.rememberedMinimum,retained.rememberedMaximum,retained.elapsed);
  results[row*4u+3u]=vec4<f32>(f32(retained.initialized),0,0,0);
 }
}`,
    parameters,
    histograms,
    rows.length,
  );
  for (const [i, row] of rows.entries()) {
    const state = row.expected;
    const expected = state
      ? [
          state.level,
          state.step,
          state.bounds.min,
          state.bounds.max,
          state.target,
          state.targetBounds.min,
          state.targetBounds.max,
          state.field.min,
          state.field.max,
          state.remembered.min,
          state.remembered.max,
          row.elapsed,
          1,
        ]
      : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, row.elapsed, 0];
    const names = [
      'level',
      'step',
      'minimum',
      'maximum',
      'target level',
      'target minimum',
      'target maximum',
      'field minimum',
      'field maximum',
      'remembered minimum',
      'remembered maximum',
      'elapsed',
      'initialized',
    ];
    expected.forEach((value, column) => {
      const tolerance = column === 1 ? Math.abs(value) * 1e-5 : 5e-6 * Math.max(1, Math.abs(value));
      expect(
        Math.abs(actual[i * columns + column] - value),
        `${row.name}: ${names[column]}`,
      ).toBeLessThanOrEqual(tolerance);
    });
  }
});
