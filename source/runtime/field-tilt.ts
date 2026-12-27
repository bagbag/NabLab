import { createSampler, type Buffer, type Texture } from 'vgpu/core';

import tiltWgsl from '../fields/field-tilt.wgsl?raw';
import { reliefGrid, tiltFit, type ReliefMap, type SceneRelief } from '../model/view-tilt';
import type { ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

export const reliefFormat = 'r32float' satisfies GPUTextureFormat;
const depthFormat = 'depth24plus' satisfies GPUTextureFormat;
/** Around the block: darker than the background of any scene, in linear color. */
const background = [0.0022, 0.0034, 0.0066] as const;
/** World units the block reaches down from the picture's plane. */
const blockDepth = 0.05;

/** Lays a view's finished picture on a surface of its heights; built by the first tilted frame. */
export async function createFieldTilt(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(tiltWgsl).gpu;
  const pipeline = await gpu.createRenderPipelineAsync({
    label: 'Tilted view',
    layout: gpu.createPipelineLayout({
      bindGroupLayouts: [
        gpu.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
            { binding: 1, visibility: 1, texture: { sampleType: 'unfilterable-float' } },
            { binding: 2, visibility: 2, texture: { sampleType: 'float' } },
            { binding: 3, visibility: 2, sampler: { type: 'filtering' } },
          ],
        }),
      ],
    }),
    vertex: { module, entryPoint: 'tilt_vertex' },
    fragment: { module, entryPoint: 'tilt_fragment', targets: [{ format: composeSceneFormat }] },
    primitive: { topology: 'triangle-strip', cullMode: 'none' },
    depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
  });
  const smoothly = createSampler(shared.device, { magFilter: 'linear', minFilter: 'linear' });
  const uniform = shared.device.createBuffer({ size: 96, usage: ['uniform', 'copy_dst'] });
  const textures = new Map<string, Readonly<{ texture: Texture; view: GPUTextureView }>>();
  const target = (
    name: string,
    width: number,
    height: number,
    format: GPUTextureFormat,
    usage: ('texture_binding' | 'copy_src')[],
  ): GPUTextureView => {
    const kept = textures.get(name);
    if (kept?.texture.gpu.width === width && kept.texture.gpu.height === height) {
      return kept.view;
    }
    if (kept) {
      shared.deferCleanup(() => kept.texture.destroy());
    }
    const texture = shared.device.createTexture({
      kind: '2d',
      size: [width, height],
      format,
      usage: ['render_attachment', ...usage],
    });
    const view = texture.gpu.createView();
    textures.set(name, { texture, view });
    return view;
  };
  let latest: ReliefMap | undefined,
    version = 0,
    reading: Promise<void> | undefined;
  let copied: (Omit<ReliefMap, 'values' | 'version'> & Readonly<{ staging: Buffer }>) | undefined;
  return {
    /** The heights last read back: of the last frame once `read` is done, until then of one just before it. */
    get map() {
      return latest;
    },
    /** What the flat picture is drawn into instead of the frame. */
    flat: (width: number, height: number) =>
      target('flat', width, height, composeSceneFormat, ['texture_binding']),
    /** Has `draw` fill the height map, and copies it for `read` unless a read is still under way. */
    heights(
      encoder: GPUCommandEncoder,
      view: ViewTransform,
      relief: SceneRelief,
      draw: (pass: GPURenderPassEncoder) => void,
      timestampWrites: GPURenderPassTimestampWrites | undefined,
    ) {
      const { nx, ny, cell } = reliefGrid(view.raster),
        pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: target('heights', nx, ny, reliefFormat, ['texture_binding', 'copy_src']),
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
          timestampWrites,
        });
      draw(pass);
      pass.end();
      if (!reading) {
        const bytesPerRow = Math.ceil((nx * 4) / 256) * 256,
          staging = shared.device.createBuffer({ size: bytesPerRow * ny, usage: ['map_read', 'copy_dst'] });
        encoder.copyTextureToBuffer(
          { texture: textures.get('heights')!.texture.gpu },
          { buffer: staging.gpu, bytesPerRow },
          [nx, ny],
        );
        copied = { staging, nx, ny, row: bytesPerRow / 4, cell, view, relief };
      }
    },
    /** Reads the copied heights once their frame is submitted; settles when `map` has the latest. */
    async read() {
      if (copied) {
        const { staging, ...map } = copied;
        copied = undefined;
        reading = staging.gpu
          .mapAsync(1)
          .then(() => {
            version += 1;
            latest = { ...map, version, values: new Float32Array(staging.gpu.getMappedRange().slice(0)) };
          })
          // A lost device shows on its own; the overlays keep the last heights.
          .catch(() => undefined)
          .finally(() => {
            reading = undefined;
            staging.destroy();
          });
      }
      await reading;
    },
    /** The tilted picture into `frame`. */
    draw(
      encoder: GPUCommandEncoder,
      frame: GPUTextureView,
      view: ViewTransform,
      relief: SceneRelief,
      timestampWrites: GPURenderPassTimestampWrites | undefined,
    ) {
      const { raster, center, camera, pixelsPerWorld: scale } = view,
        tilt = camera.tilt!,
        { cell, nx, ny } = reliefGrid(raster);
      // Zooming in halves the lines' spacing now and then, so there are always about as many.
      const lines = relief.lines ? (relief.lines / 2 ** Math.round(Math.log2(camera.zoom))) * scale : 0;
      gpu.queue.writeBuffer(
        uniform.gpu,
        0,
        new Float32Array([
          raster.cssWidth,
          raster.cssHeight,
          cell,
          blockDepth * scale,
          Math.cos(tilt.turn),
          Math.sin(tilt.turn),
          Math.cos(tilt.pitch),
          Math.sin(tilt.pitch),
          center.x,
          center.y,
          tiltFit(view, tilt),
          2 * (raster.cssWidth + raster.cssHeight) + relief.limit * scale,
          relief.scale * scale,
          relief.limit * scale,
          relief.light,
          lines,
          center.x - camera.x * scale,
          center.y - camera.y * scale,
          0,
          0,
          ...background,
          0,
        ]),
      );
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: frame,
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: [background[0], background[1], background[2], 0],
          },
        ],
        depthStencilAttachment: {
          view: target('depth', raster.width, raster.height, depthFormat, []),
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
        timestampWrites,
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        gpu.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniform.gpu } },
            { binding: 1, resource: textures.get('heights')!.view },
            { binding: 2, resource: textures.get('flat')!.view },
            { binding: 3, resource: smoothly },
          ],
        }),
      );
      pass.draw(2 * (nx + 2), ny + 1);
      pass.end();
    },
    dispose() {
      uniform.destroy();
      textures.forEach(({ texture }) => texture.destroy());
    },
  };
}
