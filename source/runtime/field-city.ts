import cityWgsl from '../fields/field-city.wgsl?raw';
import { cityView } from '../model/city-block';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { cityConstantsWgsl, type CityPicture } from './city-grid';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A block of buildings to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldCity = CityPicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint; nodes: readonly [number, number] }>;

/** Built on first use. */
export async function createFieldCity(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(`${cityConstantsWgsl}\n${cityWgsl}`).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3].map((binding) => ({
          binding,
          visibility: 1,
          buffer: { type: 'read-only-storage' as const },
        })),
        { binding: 4, visibility: 2, texture: {} },
        { binding: 5, visibility: 2, sampler: {} },
        { binding: 6, visibility: 2, texture: {} },
      ],
    }),
    pipeline = (name: string, topology: GPUPrimitiveTopology, vertex = name, blend?: GPUBlendState) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${name}_fragment`,
          targets: [{ format: composeSceneFormat, ...(blend && { blend }) }],
        },
        primitive: { topology },
      }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
  const [sheet, heap, piece, dust] = await Promise.all([
    pipeline('sheet', 'triangle-list'),
    pipeline('heap', 'triangle-strip', 'dust', { color: over, alpha: over }),
    pipeline('piece', 'triangle-strip'),
    pipeline('dust', 'triangle-strip', 'dust', { color: over, alpha: over }),
  ]);
  const params = gpu.createBuffer({ size: 64, usage: 0x40 | 0x08 }),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  let bound: Readonly<{ pieces: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(city: FieldCity, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        // Nodes a metre, and the street's left end at ground height in nodes.
        perMetre = city.nodes[0] / cityView.width,
        left = -0.5,
        ground = city.nodes[1] - 0.5 - cityView.ground * perMetre,
        first = viewWorldToCss(view, city.origin),
        { column, row } = city;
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
          city.time,
          city.side,
          0,
          0,
          ...(city.charge
            ? [city.charge.x, city.charge.y, city.charge.strength, city.charge.start]
            : [0, 0, 0, 0]),
        ]),
      );
      count = city.count;
      if (bound?.pieces !== city.pieces) {
        bound = {
          pieces: city.pieces,
          group: gpu.createBindGroup({
            layout,
            entries: [
              { binding: 0, resource: { buffer: params } },
              ...[city.pieces, city.fixtures, city.bonds].map((buffer, k) => ({
                binding: k + 1,
                resource: { buffer },
              })),
              { binding: 4, resource: city.air.createView() },
              { binding: 5, resource: sampler },
              { binding: 6, resource: city.heap.createView() },
            ],
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(sheet);
      pass.draw(3);
      pass.setPipeline(heap);
      pass.draw(4);
      pass.setPipeline(piece);
      pass.draw(4, count);
      pass.setPipeline(dust);
      pass.draw(4);
    },
    dispose: () => params.destroy(),
  };
}
