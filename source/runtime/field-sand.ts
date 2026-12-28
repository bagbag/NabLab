import sandWgsl from '../fields/field-sand.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import placedWgsl from '../fields/placed.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import { skinViews, type SkinView } from '../looks';
import { sandFringe, sandSilo, sandView, sandWalls } from '../model/sand';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { sandConstantsWgsl, type SandPicture } from './sand-grid';
import type { WebGpuContext } from './webgpu-context';

/** Sand to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldSand = SandPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** What it shows in place of its own colours. */
    shown: SkinView | undefined;
  }>;

/** Built on first use. */
export async function createFieldSand(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(
      [sandConstantsWgsl, fringesWgsl, sheetWgsl, placedWgsl, sandWgsl].join('\n'),
    ).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3].map((binding) => ({
          binding,
          visibility: 3,
          buffer: { type: 'read-only-storage' as const },
        })),
      ],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (name: string, topology: GPUPrimitiveTopology = 'triangle-strip') =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${name}_vertex` },
        fragment: {
          module,
          entryPoint: `${name}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: over, alpha: over } }],
        },
        primitive: { topology },
      }),
    [sheet, back, grain, wall] = await Promise.all([
      pipeline('sheet', 'triangle-list'),
      pipeline('back'),
      pipeline('grain'),
      pipeline('wall'),
    ]),
    params = gpu.createBuffer({ size: 48, usage: 0x40 | 0x08 });
  let bound: Readonly<{ grains: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0,
    solid = false;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(sand: FieldSand, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perMetre = sand.nodes[0] / sandView.width,
        // The ground's left end in nodes.
        left = -0.5,
        ground = sand.nodes[1] - 0.5 - sandView.ground * perMetre,
        first = viewWorldToCss(view, sand.origin),
        { column, row } = sand,
        silo = sand.reading.place === 'silo';
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          scale * perMetre * column.x,
          scale * perMetre * column.y,
          -scale * perMetre * row.x,
          -scale * perMetre * row.y,
          dense * first.x + scale * (left * column.x + ground * row.x),
          dense * first.y + scale * (left * column.y + ground * row.y),
          width,
          height,
          sand.shown ? skinViews.indexOf(sand.shown) + 1 : 0,
          sandFringe[sand.reading.place],
          silo ? sandSilo.floor : 0,
          silo ? sandSilo.top : 12,
        ]),
      );
      count = sand.count;
      solid = sand.shown !== 'forces';
      if (bound?.grains !== sand.grains) {
        bound = {
          grains: sand.grains,
          group: gpu.createBindGroup({
            layout,
            entries: [params, sand.grains, sand.touches, sand.walls].map((buffer, binding) => ({
              binding,
              resource: { buffer },
            })),
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(sheet);
      pass.draw(3);
      if (solid) {
        pass.setPipeline(back);
        pass.draw(4, count);
      }
      pass.setPipeline(grain);
      pass.draw(4, count);
      pass.setPipeline(wall);
      pass.draw(4, sandWalls.length + 2);
    },
    dispose: () => params.destroy(),
  };
}
