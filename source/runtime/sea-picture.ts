import seaPictureWgsl from '../fields/sea-picture.wgsl?raw';
import type { WebGpuContext } from './webgpu-context';

/** The maps real water is drawn from (sea-picture.wgsl), a texel per node of the water grid, filled anew each frame. */
export async function createSeaPicture(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    pipeline = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: shared.device.createShader(seaPictureWgsl).gpu, entryPoint: 'sea_picture' },
    }),
    params = shared.device.createBuffer({ size: 16, usage: ['uniform', 'copy_dst'] });
  let maps: GPUTexture[] = [],
    views: GPUTextureView[] = [];
  return {
    /** Sizes the maps for a water grid, given its parameter row (field-wgsl.ts, `grid-sample`). */
    prepare(row: Uint32Array<ArrayBuffer>): readonly GPUTextureView[] {
      const [, width, height] = row,
        words = new Uint32Array([width, height, row[19], 0]);
      new Float32Array(words.buffer)[3] = Math.hypot(...new Float32Array(row.buffer, row.byteOffset + 16, 2));
      gpu.queue.writeBuffer(params.gpu, 0, words);
      if (maps[0]?.width !== width || maps[0].height !== height) {
        const old = maps;
        shared.deferCleanup(() => old.forEach((map) => map.destroy()));
        maps = [0, 1, 2].map(() =>
          gpu.createTexture({ size: [width, height], format: 'rgba16float', usage: 0x04 | 0x08 }),
        );
        views = maps.map((map) => map.createView());
      }
      return views;
    },
    /** Fills them from the grid's published values. */
    draw(encoder: GPUCommandEncoder, outputs: GPUBuffer) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        gpu.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ buffer: params.gpu }, { buffer: outputs }, ...views].map((resource, binding) => ({
            binding,
            resource,
          })),
        }),
      );
      pass.dispatchWorkgroups(Math.ceil(maps[0].width / 8), Math.ceil(maps[0].height / 8));
      pass.end();
    },
  };
}
