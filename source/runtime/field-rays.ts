import { createSampler, type Texture } from 'vgpu/core';

import lightWgsl from '../fields/field-rays.wgsl?raw';
import { lightStripFloats, type TracedLight } from '../model/light-rays';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A Light grid's rays, and how strongly they show, 0 to 1. */
export type LightRays = Readonly<{ light: TracedLight; level: number }>;

/**
 * Draws a Light grid's rays over the field; built by the first view that shows them. The strips overlap some twenty
 * deep, so they add up in their own texture with one pixel per CSS pixel, which the view then reads once.
 */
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
  const overlay = await gpu.createRenderPipelineAsync({
    label: 'Light rays over the field',
    layout: 'auto',
    vertex: { module, entryPoint: 'overlay_vertex' },
    fragment: {
      module,
      entryPoint: 'overlay_fragment',
      targets: [{ format: composeSceneFormat, blend: { color: add, alpha: add } }],
    },
  });
  const bilinear = createSampler(shared.device, { magFilter: 'linear', minFilter: 'linear' });
  const uniform = shared.device.createBuffer({ size: 32, usage: ['uniform', 'copy_dst'] });
  const group = gpu.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform.gpu } }],
  });
  let strips: ReturnType<typeof shared.device.createBuffer> | undefined, uploaded: TracedLight | undefined;
  // The strips added up, kept until the light or the view changes.
  let sum:
    | Readonly<{
        light: TracedLight;
        placed: Float32Array;
        texture: Texture;
        view: GPUTextureView;
        group: GPUBindGroup;
      }>
    | undefined;
  return {
    prepare(
      encoder: GPUCommandEncoder,
      { light, level }: LightRays,
      view: ViewTransform,
      timestamps: () => GPURenderPassTimestampWrites | undefined,
    ) {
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
        perPixel = Math.max(1, Math.floor(raster.width / raster.cssWidth)),
        size = [raster.width / perPixel, raster.height / perPixel] as const,
        [width, height] = size.map(Math.ceil),
        scale = size[0] / raster.cssWidth,
        origin = viewWorldToCss(view, { x: 0, y: 0 });
      const placed = new Float32Array([
        origin.x * scale,
        origin.y * scale,
        view.pixelsPerWorld * scale,
        level,
        width,
        height,
        perPixel,
        0,
      ]);
      const kept = sum;
      if (kept && kept.light === light && kept.placed.every((value, i) => value === placed[i])) {
        return;
      }
      gpu.queue.writeBuffer(uniform.gpu, 0, placed);
      if (kept?.texture.gpu.width === width && kept.texture.gpu.height === height) {
        sum = { ...kept, light, placed };
      } else {
        if (kept) {
          shared.deferCleanup(() => kept.texture.destroy());
        }
        const texture = shared.device.createTexture({
            kind: '2d',
            size: [width, height],
            format: composeSceneFormat,
            usage: ['render_attachment', 'texture_binding'],
          }),
          view = texture.gpu.createView();
        sum = {
          light,
          placed,
          texture,
          view,
          group: gpu.createBindGroup({
            layout: overlay.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: uniform.gpu } },
              { binding: 1, resource: view },
              { binding: 2, resource: bilinear },
            ],
          }),
        };
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: sum.view, loadOp: 'clear', storeOp: 'store' }],
        timestampWrites: timestamps(),
      });
      if (light.count) {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.setVertexBuffer(0, strips!.gpu);
        pass.draw(4, light.count);
      }
      pass.end();
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(overlay);
      pass.setBindGroup(0, sum!.group);
      pass.draw(3);
    },
    dispose() {
      uniform.destroy();
      strips?.destroy();
      sum?.texture.destroy();
    },
  };
}
