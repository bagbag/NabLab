import wgsl from '../fields/surfaces.wgsl?raw';
import { surfaceNumbers, type SurfaceName } from '../model/surfaces';
import ballast from './surfaces/ballast.webp';
import bark from './surfaces/bark.webp';
import boards from './surfaces/boards.webp';
import brick from './surfaces/brick.webp';
import concrete from './surfaces/concrete.webp';
import country from './surfaces/country.webp';
import grass from './surfaces/grass.webp';
import gravel from './surfaces/gravel.webp';
import sheet from './surfaces/sheet.webp';
import soil from './surfaces/soil.webp';
import straw from './surfaces/straw.webp';
import tiled from './surfaces/tiled.webp';
import worn from './surfaces/worn.webp';
import type { WebGpuContext } from './webgpu-context';

const pictures: Readonly<Record<SurfaceName, string>> = {
    soil,
    gravel,
    ballast,
    grass,
    straw,
    boards,
    sheet,
    country,
    brick,
    tiled,
    bark,
    concrete,
    worn,
  },
  size = 512,
  levels = Math.log2(size) + 1,
  formats = ['rgba8unorm-srgb', 'rgba8unorm'] as const;
/** Before a shader that uses these surfaces (`surface` and `material`), as its group 2. */
export const surfaceShader = (names: readonly SurfaceName[]) => surfaceNumbers(names) + wgsl;

/** A picture holds the color above and the height below; out of it come color, slope and height, and each smaller size out of the one before. */
const make = (names: readonly SurfaceName[]) => `${surfaceNumbers(names)}
@group(0) @binding(0) var before: texture_2d<f32>;
@group(0) @binding(1) var shape_before: texture_2d<f32>;
struct Made { @location(0) color: vec4f, @location(1) shape: vec4f }
struct Corner { @builtin(position) at: vec4f, @location(0) @interpolate(flat) layer: u32 }
@vertex fn corner(@builtin(vertex_index) n: u32, @builtin(instance_index) layer: u32) -> Corner {
  return Corner(vec4f(f32(n & 1u) * 4.0 - 1.0, f32(n >> 1u) * 4.0 - 1.0, 0.0, 1.0), layer);
}
fn high(q: vec2i) -> f32 { return textureLoad(before, vec2i(q.x & ${size - 1}, ${size} + (q.y & ${size - 1})), 0).x; }
@fragment fn first(in: Corner) -> Made {
  let q = vec2i(in.at.xy);
  let c = textureLoad(before, q, 0).xyz;
  let color = select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
  var tiles = TILES;
  var reliefs = RELIEFS;
  let steep = reliefs[in.layer] / tiles[in.layer] * ${size}.0 / 2.0 / 2.4;
  let slope = steep * vec2f(high(q + vec2i(1, 0)) - high(q - vec2i(1, 0)), high(q + vec2i(0, 1)) - high(q - vec2i(0, 1)));
  return Made(vec4f(color, 1.0), vec4f(0.5 + slope, high(q), 1.0));
}
@fragment fn smaller(in: Corner) -> Made {
  let q = 2 * vec2i(in.at.xy);
  var made = Made(vec4f(0.0), vec4f(0.0));
  for (var n = 0; n < 4; n += 1) {
    made.color += 0.25 * textureLoad(before, q + vec2i(n & 1, n >> 1u), 0);
    made.shape += 0.25 * textureLoad(shape_before, q + vec2i(n & 1, n >> 1u), 0);
  }
  return made;
}`;

/** Loads these surfaces, one layer each, as group 2 of a scene's shader. */
export async function createSurfaces(shared: WebGpuContext, names: readonly SurfaceName[]) {
  const { gpu } = shared.device,
    module = shared.device.createShader(make(names)).gpu,
    // GPUTextureUsage and GPUShaderStage values as numbers: the globals are not in this build's types.
    [colors, shapes] = formats.map((format) =>
      gpu.createTexture({
        size: [size, size, names.length],
        mipLevelCount: levels,
        format,
        usage: 0x10 | 0x04,
      }),
    ),
    pipeline = (entryPoint: string) =>
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'corner' },
        fragment: { module, entryPoint, targets: formats.map((format) => ({ format })) },
      }),
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 2, sampler: {} },
        ...[1, 2].map((binding) => ({
          binding,
          visibility: 2,
          texture: { viewDimension: '2d-array' as const },
        })),
      ],
    }),
    [first, smaller, ...bitmaps] = await Promise.all([
      pipeline('first'),
      pipeline('smaller'),
      ...names.map(async (name) => {
        const answer = await fetch(pictures[name]);
        if (!answer.ok) {
          throw new Error(`The picture of ${name} did not load (${answer.status})`);
        }
        return createImageBitmap(await answer.blob(), {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
        });
      }),
    ]);
  shared.assertAlive();
  const encoder = gpu.createCommandEncoder(),
    level = (texture: GPUTexture, layer: number, mip: number) =>
      texture.createView({
        dimension: '2d',
        baseArrayLayer: layer,
        arrayLayerCount: 1,
        baseMipLevel: mip,
        mipLevelCount: 1,
      }),
    draw = (what: GPURenderPipeline, layer: number, mip: number, from: readonly GPUTextureView[]) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [colors, shapes].map((one) => ({
          view: level(one, layer, mip),
          loadOp: 'clear' as const,
          storeOp: 'store' as const,
        })),
      });
      pass.setPipeline(what);
      pass.setBindGroup(
        0,
        gpu.createBindGroup({
          layout: what.getBindGroupLayout(0),
          entries: from.map((resource, binding) => ({ binding, resource })),
        }),
      );
      pass.draw(3, 1, 0, layer);
      pass.end();
    },
    whole = bitmaps.map((source, layer) => {
      const picture = gpu.createTexture({
        size: [size, 2 * size],
        format: 'rgba8unorm',
        usage: 0x10 | 0x04 | 0x02,
      });
      gpu.queue.copyExternalImageToTexture({ source }, { texture: picture }, [size, 2 * size]);
      source.close();
      draw(first, layer, 0, [picture.createView()]);
      for (let mip = 1; mip < levels; mip++) {
        draw(smaller, layer, mip, [level(colors, layer, mip - 1), level(shapes, layer, mip - 1)]);
      }
      return picture;
    });
  gpu.queue.submit([encoder.finish()]);
  whole.forEach((picture) => picture.destroy());
  return {
    layout,
    group: gpu.createBindGroup({
      layout,
      entries: [
        gpu.createSampler({
          magFilter: 'linear',
          minFilter: 'linear',
          mipmapFilter: 'linear',
          addressModeU: 'repeat',
          addressModeV: 'repeat',
          addressModeW: 'repeat',
          maxAnisotropy: 4,
        }),
        colors.createView({ dimension: '2d-array' }),
        shapes.createView({ dimension: '2d-array' }),
      ].map((resource, binding) => ({ binding, resource })),
    }),
    dispose() {
      colors.destroy();
      shapes.destroy();
    },
  };
}
