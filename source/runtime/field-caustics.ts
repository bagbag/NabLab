import { bind, createBindGroupLayout } from 'vgpu/core';

import causticsWgsl from '../fields/field-caustics.wgsl?raw';
import { causticSettings, type LookSettings } from '../looks';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

export type FieldCaustics = Readonly<{
  /**
   * Adds the light into the open pass over the linear scene frame, where the view's group 0 is already set. The
   * mesh is one vertex per lattice node, two triangles per cell.
   */
  draw(pass: GPURenderPassEncoder, lattice: Readonly<{ nx: number; ny: number }>, look: LookSettings): void;
  dispose(): void;
}>;

/** Light adds into the frame and leaves its alpha, which bloom reads as line emission. */
const add = { srcFactor: 'one', dstFactor: 'one', operation: 'add' } as const;

/** Built on first use: `commonLayout` is the view's group 0, and `viewWgsl` the module the shader appends to. */
export async function createFieldCaustics(
  shared: WebGpuContext,
  commonLayout: GPUBindGroupLayout,
  viewWgsl: string,
): Promise<FieldCaustics> {
  const gpu = shared.device.gpu;
  const layout = createBindGroupLayout(shared.device, {
    entries: [bind.uniform(8, 'vertex|fragment', { minBindingSize: 16 })],
  });
  const module = shared.device.createShader(`${viewWgsl}\n${causticsWgsl}`).gpu;
  const pipeline = await gpu.createRenderPipelineAsync({
    layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, layout] }),
    vertex: { module, entryPoint: 'field_caustic_vertex' },
    fragment: {
      module,
      entryPoint: 'field_caustic_fragment',
      targets: [{ format: composeSceneFormat, blend: { color: add, alpha: { ...add, srcFactor: 'zero' } } }],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
  });
  const params = shared.device.createBuffer({ size: 16, usage: ['uniform', 'copy_dst'] });
  const group = gpu.createBindGroup({
    layout,
    entries: [{ binding: 8, resource: { buffer: params.gpu } }],
  });
  return {
    draw(pass, { nx, ny }, look) {
      gpu.queue.writeBuffer(
        params.gpu,
        0,
        new Float32Array([
          look.causticDepth ?? causticSettings.depth.value,
          look.causticIndex ?? causticSettings.index.value,
          look.causticStrength ?? causticSettings.strength.value,
          0,
        ]),
      );
      pass.setPipeline(pipeline);
      pass.setBindGroup(1, group);
      pass.draw((nx - 1) * (ny - 1) * 6);
    },
    dispose() {
      params.destroy();
    },
  };
}
