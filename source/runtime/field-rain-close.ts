import nearWgsl from '../fields/field-rain-near.wgsl?raw';
import { closeWindow } from '../model/rain-close';
import type { ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { rainColoursWgsl } from './field-rain';
import { nearConstantsWgsl, type RainClosePicture } from './rain-close';
import type { WebGpuContext } from './webgpu-context';

/** Draws the window with single drops over the land. Built with the land's picture. */
export async function createFieldRainClose(shared: WebGpuContext) {
  const { gpu } = shared.device,
    module = shared.device.createShader([nearConstantsWgsl, rainColoursWgsl, nearWgsl].join('\n')).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3, 4].map((binding) => ({
        binding,
        visibility: 3,
        buffer: { type: binding ? ('read-only-storage' as const) : ('uniform' as const) },
      })),
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = await gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'near_vertex' },
      fragment: {
        module,
        entryPoint: 'near_fragment',
        targets: [{ format: composeSceneFormat, blend: { color: over, alpha: over } }],
      },
      primitive: { topology: 'triangle-strip' },
    }),
    params = gpu.createBuffer({ size: 80, usage: 0x40 | 0x08 }),
    // The grid's two levels change places from step to step.
    groups = new WeakMap<GPUBuffer, GPUBindGroup>();
  let group: GPUBindGroup;
  return {
    /** Left of `right`, in CSS pixels, there is room for it. */
    prepare(close: RainClosePicture, right: number, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        window = closeWindow(view, right);
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...[window, window.picture, window.trace].flatMap((box) =>
            [box.left, box.top, box.width, box.height].map((at) => dense * at),
          ),
          width,
          height,
          dense,
          0,
          ...close.wave,
        ]),
      );
      group =
        groups.get(close.now) ??
        gpu.createBindGroup({
          layout,
          entries: [params, close.now, close.last, close.drops, close.heard].map((buffer, binding) => ({
            binding,
            resource: { buffer },
          })),
        });
      groups.set(close.now, group);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(4);
    },
    dispose: () => params.destroy(),
  };
}
