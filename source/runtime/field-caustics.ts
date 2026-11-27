import { bind, createBindGroupLayout } from 'vgpu/core';

import causticsWgsl from '../fields/field-caustics.wgsl?raw';
import { causticSettings, type PassLook } from '../looks';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

export type PoolFloor = Readonly<{
  /** Maps world x/y to native cell coordinates, with the native node counts in w. */
  x: readonly [number, number, number, number];
  y: readonly [number, number, number, number];
  cellsPerTile: number;
}>;

export type FieldCaustics = Readonly<{
  prepareFloor(): Promise<void>;
  prepare(look: PassLook, floor?: PoolFloor): void;
  /** Draws the floor over the water shading and beneath the additive light. Group 0 is the view. */
  drawFloor(pass: GPURenderPassEncoder): void;
  /** Adds the light over the linear scene frame. The mesh uses two triangles per cell of the input lattice. */
  draw(pass: GPURenderPassEncoder, lattice: Readonly<{ nx: number; ny: number }>): void;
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
    entries: [bind.uniform(8, 'vertex|fragment', { minBindingSize: 48 })],
  });
  const module = shared.device.createShader(`${viewWgsl}\n${causticsWgsl}`).gpu;
  const pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, layout] });
  const pipeline = await gpu.createRenderPipelineAsync({
    layout: pipelineLayout,
    vertex: { module, entryPoint: 'field_caustic_vertex' },
    fragment: {
      module,
      entryPoint: 'field_caustic_fragment',
      targets: [{ format: composeSceneFormat, blend: { color: add, alpha: { ...add, srcFactor: 'zero' } } }],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
  });
  const params = shared.device.createBuffer({ size: 48, usage: ['uniform', 'copy_dst'] });
  const group = gpu.createBindGroup({
    layout,
    entries: [{ binding: 8, resource: { buffer: params.gpu } }],
  });
  let floorPipeline: GPURenderPipeline | undefined;
  return {
    async prepareFloor() {
      floorPipeline ??= await gpu.createRenderPipelineAsync({
        layout: pipelineLayout,
        vertex: { module, entryPoint: 'field_pool_vertex' },
        fragment: {
          module,
          entryPoint: 'field_pool_fragment',
          targets: [
            {
              format: composeSceneFormat,
              blend: {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
                alpha: { srcFactor: 'zero', dstFactor: 'one' },
              },
            },
          ],
        },
      });
    },
    prepare(look, floor) {
      gpu.queue.writeBuffer(
        params.gpu,
        0,
        new Float32Array([
          look.causticDepth ?? causticSettings.depth.value,
          look.causticIndex ?? causticSettings.index.value,
          look.causticStrength ?? causticSettings.strength.value,
          floor?.cellsPerTile ?? 0,
          ...(floor?.x ?? [0, 0, 0, 0]),
          ...(floor?.y ?? [0, 0, 0, 0]),
        ]),
      );
    },
    drawFloor(pass) {
      pass.setPipeline(floorPipeline!);
      pass.setBindGroup(1, group);
      pass.draw(3);
    },
    draw(pass, { nx, ny }) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(1, group);
      pass.draw((nx - 1) * (ny - 1) * 6);
    },
    dispose() {
      params.destroy();
    },
  };
}
