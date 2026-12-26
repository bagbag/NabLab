import lightWgsl from '../fields/field-rays.wgsl?raw';
import { lightStripFloats, type TracedLight } from '../model/light-rays';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** Draws a Light grid's rays over the field; built by the first view that shows them. */
export async function createFieldRays(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(lightWgsl).gpu;
  const add = { srcFactor: 'one', dstFactor: 'one' } as const;
  const pipeline = await gpu.createRenderPipelineAsync({
    label: 'Light rays',
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'light_vertex',
      buffers: [
        {
          arrayStride: lightStripFloats * 4,
          stepMode: 'instance',
          attributes: [0, 1, 2].map((at) => ({
            shaderLocation: at,
            offset: at * 16,
            format: 'float32x4' as const,
          })),
        },
      ],
    },
    fragment: {
      module,
      entryPoint: 'light_fragment',
      targets: [{ format: composeSceneFormat, blend: { color: add, alpha: add } }],
    },
    primitive: { topology: 'triangle-strip' },
  });
  const uniform = shared.device.createBuffer({ size: 32, usage: ['uniform', 'copy_dst'] });
  const group = gpu.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform.gpu } }],
  });
  let strips: ReturnType<typeof shared.device.createBuffer> | undefined, uploaded: TracedLight | undefined;
  return {
    prepare(light: TracedLight, view: ViewTransform) {
      if (light !== uploaded) {
        const { strips: data } = light;
        if (!strips || strips.gpu.size < data.byteLength) {
          const old = strips;
          if (old) {
            shared.deferCleanup(() => old.destroy());
          }
          strips = shared.device.createBuffer({
            size: Math.max(64 * 1024, 2 * data.byteLength),
            usage: ['vertex', 'copy_dst'],
          });
        }
        gpu.queue.writeBuffer(strips.gpu, 0, data);
        uploaded = light;
      }
      const { raster } = view,
        devicePerCss = raster.width / raster.cssWidth,
        origin = viewWorldToCss(view, { x: 0, y: 0 });
      gpu.queue.writeBuffer(
        uniform.gpu,
        0,
        new Float32Array([
          origin.x * devicePerCss,
          origin.y * devicePerCss,
          view.pixelsPerWorld * devicePerCss,
          Math.max(1, 0.75 * devicePerCss),
          raster.width,
          raster.height,
          0,
          0,
        ]),
      );
    },
    draw(pass: GPURenderPassEncoder) {
      if (uploaded?.count) {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.setVertexBuffer(0, strips!.gpu);
        pass.draw(4, uploaded.count);
      }
    },
    dispose() {
      uniform.destroy();
      strips?.destroy();
    },
  };
}
