import { bind, createBindGroupLayout, createSampler, type Texture } from 'vgpu/core';

import lightWgsl from '../fields/field-light.wgsl?raw';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A Light grid's colours to show: world to native cells with the node counts in w, and the planes' first words. */
export type LightPicture = Readonly<{
  x: readonly [number, number, number, number];
  y: readonly [number, number, number, number];
  words: readonly [number, number, number];
  /** 1, less with rays faded in. */
  level: number;
  /** The cell that light drawn past the grid comes from, inside the grid; without one it ends softly at the grid. */
  origin?: readonly [number, number];
}>;

export type FieldLight = Readonly<{
  /** `common` is the view's group 0. */
  prepare(encoder: GPUCommandEncoder, common: GPUBindGroup, picture: LightPicture, outputs: GPUBuffer): void;
  /** Draws the prepared picture over the field. Group 0 is the view. */
  draw(pass: GPURenderPassEncoder): void;
  dispose(): void;
}>;

/** Built on first use, as `createFieldCaustics` is. */
export async function createFieldLight(
  shared: WebGpuContext,
  commonLayout: GPUBindGroupLayout,
  viewWgsl: string,
): Promise<FieldLight> {
  const gpu = shared.device.gpu;
  const gatherLayout = createBindGroupLayout(shared.device, {
      entries: [
        bind.uniform(8, 'fragment', { minBindingSize: 64 }),
        bind.readonlyStorage(9, 'fragment', { minBindingSize: 4 }),
      ],
    }),
    layout = createBindGroupLayout(shared.device, {
      entries: [
        bind.uniform(8, 'fragment', { minBindingSize: 64 }),
        bind.texture(10, 'fragment', { sampleType: 'float' }),
        bind.sampler(11, 'fragment', { type: 'filtering' }),
      ],
    });
  const bilinear = createSampler(shared.device, { magFilter: 'linear', minFilter: 'linear' });
  const module = shared.device.createShader(`${viewWgsl}\n${lightWgsl}`).gpu;
  const gatherPipeline = gpu.createRenderPipelineAsync({
    layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, gatherLayout] }),
    vertex: { module, entryPoint: 'field_light_vertex' },
    fragment: { module, entryPoint: 'field_light_gather', targets: [{ format: composeSceneFormat }] },
  });
  const pipeline = await gpu.createRenderPipelineAsync({
    layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, layout] }),
    vertex: { module, entryPoint: 'field_light_vertex' },
    fragment: {
      module,
      entryPoint: 'field_light_fragment',
      targets: [
        {
          format: composeSceneFormat,
          // The frame keeps its alpha, which bloom reads as line emission.
          blend: {
            color: { srcFactor: 'one', dstFactor: 'zero' },
            alpha: { srcFactor: 'zero', dstFactor: 'one' },
          },
        },
      ],
    },
  });
  const params = shared.device.createBuffer({ size: 64, usage: ['uniform', 'copy_dst'] });
  const gather = await gatherPipeline;
  let source: Readonly<{ outputs: GPUBuffer; group: GPUBindGroup }> | undefined,
    colors: Readonly<{ texture: Texture; view: GPUTextureView; group: GPUBindGroup }> | undefined;
  return {
    prepare(encoder, common, { x, y, words, level, origin }, outputs) {
      const bytes = new ArrayBuffer(64);
      new Float32Array(bytes, 0, 8).set([...x, ...y]);
      new Uint32Array(bytes, 32, 3).set(words);
      new Float32Array(bytes, 44, 1)[0] = level;
      if (origin) {
        new Float32Array(bytes, 48, 3).set([...origin, 1]);
      }
      gpu.queue.writeBuffer(params.gpu, 0, bytes);
      if (source?.outputs !== outputs) {
        source = {
          outputs,
          group: gpu.createBindGroup({
            layout: gatherLayout,
            entries: [
              { binding: 8, resource: { buffer: params.gpu } },
              { binding: 9, resource: { buffer: outputs } },
            ],
          }),
        };
      }
      if (colors?.texture.gpu.width !== x[3] || colors.texture.gpu.height !== y[3]) {
        const old = colors?.texture;
        if (old) {
          shared.deferCleanup(() => old.destroy());
        }
        const texture = shared.device.createTexture({
            kind: '2d',
            size: [x[3], y[3]],
            format: composeSceneFormat,
            usage: ['render_attachment', 'texture_binding'],
          }),
          view = texture.gpu.createView();
        colors = {
          texture,
          view,
          group: gpu.createBindGroup({
            layout,
            entries: [
              { binding: 8, resource: { buffer: params.gpu } },
              { binding: 10, resource: view },
              { binding: 11, resource: bilinear },
            ],
          }),
        };
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: colors.view, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(gather);
      pass.setBindGroup(0, common);
      pass.setBindGroup(1, source.group);
      pass.draw(3);
      pass.end();
    },
    draw(pass) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(1, colors!.group);
      pass.draw(3);
    },
    dispose() {
      params.destroy();
      colors?.texture.destroy();
    },
  };
}
