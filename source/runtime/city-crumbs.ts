import crumbsWgsl from '../fields/city-crumbs.wgsl?raw';
import type { WebGpuContext } from './webgpu-context';

/** Crumbs a joint can throw when it breaks; most cracks in glass throw none. */
export const crumbsPerJoint = 2;
const crumbBytes = 32;

export async function createCrumbKernel({ device }: WebGpuContext, constants: string) {
  return device.gpu.createComputePipelineAsync({
    layout: 'auto',
    compute: {
      module: device.createShader(`${constants}\n${crumbsWgsl}`).gpu,
      entryPoint: 'crumbs_fly',
    },
  });
}

type CrumbSources = Readonly<{
  params: GPUBuffer;
  step: GPUBuffer;
  pieces: GPUBuffer;
  fixtures: GPUBuffer;
  bonds: GPUBuffer;
  air: GPUTextureView;
  heap: GPUTextureView;
  sampler: GPUSampler;
}>;
/** The crumbs of one city, for the drawing alone: they read its pieces and never act on them. */
export function createCityCrumbs(
  gpu: GPUDevice,
  kernel: GPUComputePipeline,
  count: number,
  from: CrumbSources,
) {
  const total = 2 * count * crumbsPerJoint,
    buffer = gpu.createBuffer({ size: crumbBytes * total, usage: 0x80 | 0x08 }),
    warmth = gpu.createBuffer({ size: 4 * count, usage: 0x80 | 0x08 }),
    group = gpu.createBindGroup({
      layout: kernel.getBindGroupLayout(0),
      entries: [
        ...[from.params, from.step, from.pieces, from.fixtures, from.bonds, buffer].map((item, binding) => ({
          binding,
          resource: { buffer: item },
        })),
        { binding: 6, resource: from.air },
        { binding: 7, resource: from.heap },
        { binding: 8, resource: from.sampler },
        { binding: 9, resource: { buffer: warmth } },
      ],
    });
  return {
    buffer,
    /** How warm fire left each piece. */
    warmth,
    fly(pass: GPUComputePassEncoder) {
      pass.setPipeline(kernel);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(total / 64));
    },
    clear(encoder: GPUCommandEncoder) {
      encoder.clearBuffer(buffer);
      encoder.clearBuffer(warmth);
    },
    free() {
      buffer.destroy();
      warmth.destroy();
    },
  };
}
