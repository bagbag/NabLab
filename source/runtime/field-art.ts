import {
  bind,
  createBindGroupLayout,
  type Buffer as VgpuBuffer,
  type Texture as VgpuTexture,
} from 'vgpu/core';

import fillWgsl from '../fields/field-art-fill.wgsl?raw';
import scaledWgsl from '../fields/field-art-scaled.wgsl?raw';
import texelsWgsl from '../fields/field-art-texels.wgsl?raw';
import type { WebGpuContext } from './webgpu-context';

/** Composes after the view passes and the shared art fragment; reads no field program. */
export const fieldArtScaledWgsl = `${texelsWgsl}\n${scaledWgsl}`;
/** Composes after a display library and the view passes. */
export const fieldArtFillWgsl = `${texelsWgsl}\n${fillWgsl}`;

export type FieldArtPrepared = Readonly<{
  width: number;
  height: number;
  fillGroup: GPUBindGroup;
  drawGroup: GPUBindGroup;
}>;
export type FieldArtField = Readonly<{
  fillLayout: GPUBindGroupLayout;
  drawLayout: GPUBindGroupLayout;
  readonly allocations: number;
  /**
   * Allocates at 100% of the raster, so a scale change only renders a different sub-rectangle. The margin past
   * each window edge covers reachDevice in texels at any scale, because a scale is at most 1.
   */
  prepare(rasterWidth: number, rasterHeight: number, scale: number, reachDevice: number): FieldArtPrepared;
  /** Frees the texture: nothing draws Scaled now, or its allocation may have failed. */
  release(): void;
  encodeFill(
    encoder: GPUCommandEncoder,
    pipeline: GPURenderPipeline,
    program: GPUBindGroup,
    prepared: FieldArtPrepared,
    timestampWrites: GPURenderPassDescriptor['timestampWrites'],
  ): void;
  dispose(): void;
}>;

const artFormat = 'r32uint' satisfies GPUTextureFormat;
/** The stencil's reach past a sample, in texels. */
const artStencilTexels = 2;
export const fieldArtTargetFormat: GPUTextureFormat = artFormat;

/** Owns the Scaled art texture for one renderer. Call inside the renderer's error scope. */
export function createFieldArtField(shared: WebGpuContext): FieldArtField {
  const gpu = shared.device.gpu;
  const uniformEntry = bind.uniform(2, 'fragment', { minBindingSize: 32 });
  const fillLayout = createBindGroupLayout(shared.device, { entries: [uniformEntry] });
  const drawLayout = createBindGroupLayout(shared.device, {
    entries: [uniformEntry, bind.texture(3, 'fragment', { sampleType: 'uint' })],
  });
  const uniform: VgpuBuffer = shared.device.createBuffer({ size: 32, usage: ['uniform', 'copy_dst'] });
  const fillGroup = gpu.createBindGroup({
    layout: fillLayout,
    entries: [{ binding: 2, resource: { buffer: uniform.gpu } }],
  });
  let texture: VgpuTexture | undefined,
    drawGroup: GPUBindGroup | undefined,
    allocations = 0;
  return {
    fillLayout,
    drawLayout,
    get allocations() {
      return allocations;
    },
    prepare(rasterWidth, rasterHeight, scale, reachDevice) {
      const artMarginTexels = Math.ceil(reachDevice) + artStencilTexels;
      // A raster at the device limit keeps what margin fits; the stencil's clamp covers the rest.
      const limit = shared.capabilities.limits.maxTextureDimension2D;
      const marginX = Math.min(artMarginTexels, Math.floor((limit - rasterWidth) / 2)),
        marginY = Math.min(artMarginTexels, Math.floor((limit - rasterHeight) / 2));
      const allocatedWidth = rasterWidth + 2 * marginX,
        allocatedHeight = rasterHeight + 2 * marginY;
      if (!texture || texture.gpu.width !== allocatedWidth || texture.gpu.height !== allocatedHeight) {
        texture?.destroy();
        texture = shared.device.createTexture({
          kind: '2d',
          size: [allocatedWidth, allocatedHeight],
          format: artFormat,
          usage: ['render_attachment', 'texture_binding'],
        });
        allocations++;
        drawGroup = gpu.createBindGroup({
          layout: drawLayout,
          entries: [
            { binding: 2, resource: { buffer: uniform.gpu } },
            { binding: 3, resource: texture.gpu.createView() },
          ],
        });
      }
      const inner = [
        Math.max(1, Math.ceil(rasterWidth * scale)),
        Math.max(1, Math.ceil(rasterHeight * scale)),
      ];
      const width = inner[0] + 2 * marginX,
        height = inner[1] + 2 * marginY;
      const words = new ArrayBuffer(32);
      new Float32Array(words, 0, 2).set([inner[0] / rasterWidth, inner[1] / rasterHeight]);
      new Int32Array(words, 8, 2).set([width, height]);
      new Float32Array(words, 16, 2).set([marginX, marginY]);
      gpu.queue.writeBuffer(uniform.gpu, 0, words);
      return { width, height, fillGroup, drawGroup: drawGroup! };
    },
    encodeFill(encoder, pipeline, program, prepared, timestampWrites) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: texture!.gpu.createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
        ...(timestampWrites ? { timestampWrites } : {}),
      });
      pass.setViewport(0, 0, prepared.width, prepared.height, 0, 1);
      pass.setScissorRect(0, 0, prepared.width, prepared.height);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, program);
      pass.setBindGroup(1, prepared.fillGroup);
      pass.draw(3);
      pass.end();
    },
    release() {
      texture?.destroy();
      texture = drawGroup = undefined;
    },
    dispose() {
      texture?.destroy();
      uniform.destroy();
      texture = drawGroup = undefined;
    },
  };
}
