import { afterEach, expect, test } from 'vite-plus/test';

import marchingSquares from '../../fields/marching-squares.wgsl?raw';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
afterEach(() => {
  context?.dispose();
  context = undefined;
});

// Segment count of ms_cell for each cell (TL, TR, BR, BL) at threshold 0.
async function segmentCounts(cells: number[][]): Promise<number[]> {
  context = await createWebGpuContext();
  const gpu = context.device.gpu,
    values = gpu.createBuffer({ size: cells.length * 16, usage: 128 | 4 | 8, mappedAtCreation: true });
  new Float32Array(values.getMappedRange()).set(cells.flat());
  values.unmap();
  const out = gpu.createBuffer({ size: cells.length * 4, usage: 128 | 4 }),
    staging = gpu.createBuffer({ size: cells.length * 4, usage: 1 | 8 });
  const pipeline = await gpu.createComputePipelineAsync({
    layout: 'auto',
    compute: {
      module: gpu.createShaderModule({
        code: `${marchingSquares}
@group(0) @binding(0) var<storage,read> cells:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> counts:array<u32>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id:vec3<u32>) {
  counts[id.x]=ms_cell(cells[id.x],0.0,0u).segment_count;
}`,
      }),
      entryPoint: 'main',
    },
  });
  const group = gpu.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: values } },
      { binding: 1, resource: { buffer: out } },
    ],
  });
  const encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.dispatchWorkgroups(cells.length);
  pass.end();
  encoder.copyBufferToBuffer(out, 0, staging, 0, cells.length * 4);
  gpu.queue.submit([encoder.finish()]);
  await staging.mapAsync(1);
  const counts = Array.from(new Uint32Array(staging.getMappedRange().slice(0)));
  for (const buffer of [values, out, staging]) {
    buffer.destroy();
  }
  return counts;
}

test('a cell whose values all underflow toward the level draws no segment, a real crossing still does', async () => {
  expect(
    await segmentCounts([
      [-9.1e-31, 0, 0, -9.1e-31], // Charge dance at zoom 0.25: -9.1e-31 next to an underflowed 0
      [-1e-3, 1e-3, 1e-3, -1e-3], // ordinary crossing
      [-1, 0, 0, -1], // exact zero on a symmetry axis is a real crossing
      [-1e-20, 1e-20, 1e-20, -1e-20], // small but above the floor
    ]),
  ).toEqual([0, 1, 1, 1]);
});
