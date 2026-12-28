import steamLandWgsl from '../fields/field-steam-land.wgsl?raw';
import steamPictureWgsl from '../fields/field-steam.wgsl?raw';
import {
  steamClose,
  steamColoursWgsl,
  steamLayout,
  steamStands,
  steamTells,
  type SteamAxes,
} from '../model/steam-view';
import type { ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { steamPictureConstants, type SteamPicture } from './steam-grid';
import type { WebGpuContext } from './webgpu-context';

/** A locomotive to draw. */
export type FieldSteam = SteamPicture &
  SteamAxes &
  Readonly<{
    /** Temperatures in place of pressures. */
    heat: boolean;
    /** The board with all controls is open: it stands where the enlarged cylinder would. */
    board: boolean;
  }>;

/** Texels across the still parts: the least that is a good sixth more than the picture shows, so that turning them blurs nothing. */
const widths = [2048, 3072, 4608, 6144] as const,
  /** Metres of them across and up, and the boxes: as `KEPT` and `BOXES` in the shader. */
  kept = { across: 11.2, up: 4.05 },
  /** Texels round each of the valley's four rings, and up: `LAND_LONG` and from `LAND_FOOT` to `LAND_TOP` in its shader. */
  landSize = [4096, 1024, 4] as const,
  /** The air is kept about this many pixels wide. */
  airWide = 1280,
  words = 16;
/** What the shader is given in front of itself. */
export const steamPictureShader = `${steamPictureConstants}\n${steamColoursWgsl}\nconst LAND_WIDE = ${landSize[0]}.0;\n${steamPictureWgsl}\n${steamLandWgsl}`;

/** Built on first use. */
export async function createFieldSteam(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(steamPictureShader),
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 3, buffer: { type: 'read-only-storage' } },
        ...[2, 3, 4].map((binding) => ({
          binding,
          visibility: 2,
          buffer: { type: 'read-only-storage' as const },
        })),
        { binding: 5, visibility: 2, texture: {} },
        { binding: 6, visibility: 2, texture: {} },
        { binding: 7, visibility: 2, sampler: {} },
        { binding: 8, visibility: 2, texture: { viewDimension: '2d-array' } },
        { binding: 9, visibility: 2, sampler: {} },
      ],
    }),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    blend = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (
      vertex: 'whole' | 'part' | 'close' | 'land',
      fragment: string,
      format = composeSceneFormat as GPUTextureFormat,
    ) =>
      gpu.createRenderPipelineAsync({
        layout: pipelineLayout,
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [
            { format, ...(format === composeSceneFormat && { blend: { color: blend, alpha: blend } }) },
          ],
        },
        primitive: { topology: vertex === 'whole' || vertex === 'land' ? 'triangle-list' : 'triangle-strip' },
      }),
    [lands, keeps, breathes, sky, inside, still, handles, carriage, rolls, ground, close] = await Promise.all(
      [
        pipeline('land', 'land', 'rgba8unorm'),
        pipeline('whole', 'keep', 'rgba8unorm'),
        pipeline('whole', 'air', 'rgba16float'),
        pipeline('whole', 'sky'),
        pipeline('part', 'inside'),
        pipeline('part', 'kept'),
        pipeline('part', 'handles'),
        pipeline('part', 'carriage'),
        pipeline('part', 'rolls'),
        pipeline('whole', 'ground'),
        pipeline('close', 'close'),
      ],
    ),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    rings = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat' }),
    texture = (size: readonly number[], format: GPUTextureFormat) =>
      gpu.createTexture({ size: [...size], format, usage: 0x10 | 0x04 }),
    uniform = () => gpu.createBuffer({ size: 4 * words, usage: 0x40 | 0x08 }),
    params = uniform(),
    keepParams = uniform(),
    blank = texture([1, 1], 'rgba8unorm'),
    /** Hills, woods and hedges: drawn before the first picture. */
    land = texture(landSize, 'rgba8unorm');
  let landed = false,
    parts: GPUTexture | undefined,
    air: GPUTexture | undefined,
    /** What the still parts were drawn for. */
    drawnFor = '',
    enlarged = false,
    bound:
      | Readonly<{
          machine: GPUBuffer;
          land: GPUBindGroup;
          keep: GPUBindGroup;
          breathe: GPUBindGroup;
          draw: GPUBindGroup;
        }>
      | undefined;
  shared.assertAlive();
  return {
    /** Draws the still parts where they changed, the small air, and writes what `draw` reads. */
    prepare(encoder: GPUCommandEncoder, steam: FieldSteam, view: ViewTransform) {
      const { machine, seen, film, puffs, reading, heat } = steam,
        { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        { scale, rail } = steamStands(steam, view),
        plan = steamLayout(view.raster, steam, heat),
        enlarge = !steam.board && steamTells(steam, heat) ? plan.close : undefined,
        smaller = Math.max(1, Math.round(width / airWide)),
        needs = 1.16 * kept.across * scale * dense,
        wide = widths.find((most) => most >= needs) ?? widths[widths.length - 1],
        partsSize = [wide, Math.round((wide * kept.up) / kept.across)] as const,
        airSize = [Math.ceil(width / smaller), Math.ceil(height / smaller)] as const,
        renew = (old: GPUTexture | undefined, size: readonly [number, number], format: GPUTextureFormat) => {
          if (old?.width === size[0] && old.height === size[1]) {
            return old;
          }
          shared.deferCleanup(() => old?.destroy());
          bound = undefined;
          return texture(size, format);
        },
        paint = (target: GPUTexture, pipeline_: GPURenderPipeline, group: GPUBindGroup, layer = 0) => {
          const pass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: target.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 }),
                loadOp: 'clear',
                storeOp: 'store',
              },
            ],
          });
          pass.setPipeline(pipeline_);
          pass.setBindGroup(0, group);
          pass.draw(3, 1, 0, layer);
          pass.end();
        };
      const before = parts;
      parts = renew(parts, partsSize, 'rgba8unorm');
      air = renew(air, airSize, 'rgba16float');
      if (bound?.machine !== machine) {
        const group = (buffer: GPUBuffer, parts_: GPUTexture, air_: GPUTexture, land_ = land) =>
          gpu.createBindGroup({
            layout,
            entries: [
              ...[buffer, machine, seen, film, puffs].map((item) => ({ buffer: item })),
              parts_.createView(),
              air_.createView(),
              sampler,
              land_.createView({ dimension: '2d-array' }),
              rings,
            ].map((resource, binding) => ({ binding, resource })),
          });
        bound = {
          machine,
          land: group(params, blank, blank, blank),
          keep: group(keepParams, blank, blank),
          breathe: group(params, blank, blank),
          draw: group(params, parts, air),
        };
      }
      const box = enlarge ?? { left: 0, top: 0, right: 0, bottom: 0 },
        data = new Float32Array([
          width,
          height,
          dense,
          scale * dense,
          rail.x * dense,
          rail.y * dense,
          steam.since,
          +heat,
          ...[box.left, box.top, box.right, box.bottom].map((side) => side * dense),
          steamClose.x,
          steamClose.y,
          ((box.right - box.left) * dense) / steamClose.wide,
          smaller,
        ]);
      enlarged = !!enlarge;
      gpu.queue.writeBuffer(params, 0, data);
      if (!landed) {
        landed = true;
        for (let layer = 0; layer < landSize[2]; layer++) {
          paint(land, lands, bound.land, layer);
        }
      }
      // In the temperature view the walls follow water and fire, a few degrees at a time.
      const now = [
        wide,
        (scale * 1000).toFixed(0),
        dense,
        heat && [Math.round(reading.boiler_celsius / 5), Math.round(reading.fire / 40)],
      ].join();
      if (parts !== before || now !== drawnFor) {
        drawnFor = now;
        gpu.queue.writeBuffer(keepParams, 0, data.with(0, partsSize[0]).with(1, partsSize[1]));
        paint(parts, keeps, bound.keep);
      }
      paint(air, breathes, bound.breathe);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.draw);
      // Which box of the shader's `BOXES`, and how many.
      for (const [what, vertices, first = 0, count = 1] of [
        [sky, 3],
        [carriage, 4, 6],
        [inside, 4, 1, 2],
        [still, 4],
        [handles, 4, 3, 3],
        [rolls, 4, 7],
        [ground, 3],
        ...(enlarged ? [[close, 4] as const] : []),
      ] as const) {
        pass.setPipeline(what);
        pass.draw(vertices, count, 0, first);
      }
    },
    dispose() {
      [params, keepParams, blank, land, parts, air].forEach((item) => item?.destroy());
    },
  };
}
