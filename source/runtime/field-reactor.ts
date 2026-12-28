import reactorWgsl from '../fields/field-reactor.wgsl?raw';
import { cityLights, reactorGrid, reactorLaw } from '../model/reactor';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { reactorConstants } from './reactor-core';
import type { ReactorPicture } from './reactor-grid';
import type { WebGpuContext } from './webgpu-context';

/** The reactor to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldReactor = ReactorPicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint }>;

/** After so far the bubbles' pattern comes back: a whole number of bubbles of every size. */
const lap = 36;

/** Built on first use. */
export async function createFieldReactor(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(
      `${reactorConstants}\nconst LAP = ${lap}.0;\n${reactorWgsl}`,
    ),
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 2, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: 1, buffer: { type: 'read-only-storage' } },
      ],
    }),
    blend = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (name: string, topology: GPUPrimitiveTopology) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${name}_vertex` },
        fragment: {
          module,
          entryPoint: `${name}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: blend, alpha: blend } }],
        },
        primitive: { topology },
      }),
    [vessel, neutron] = await Promise.all([
      pipeline('vessel', 'triangle-list'),
      pipeline('neutron', 'triangle-strip'),
    ]),
    words = new Float32Array(20),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    groups = new WeakMap<GPUBuffer, GPUBindGroup>();
  let group: GPUBindGroup | undefined, counts: GPUBuffer | undefined;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(picture: FieldReactor, view: ViewTransform) {
      const { origin, column, row, cells, neutrons, reading, time } = picture,
        { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = (dense * view.pixelsPerWorld) / reactorGrid.cell,
        start = viewWorldToCss(view, origin),
        across = [scale * column.x, scale * column.y],
        down = [scale * row.x, scale * row.y],
        // The first node lies in the middle of its cell.
        half = reactorGrid.cell / 2;
      ({ counts } = picture);
      group = groups.get(neutrons);
      if (!group) {
        group = gpu.createBindGroup({
          layout,
          entries: [params, cells, neutrons].map((buffer, binding) => ({ binding, resource: { buffer } })),
        });
        groups.set(neutrons, group);
      }
      words.set([
        dense * start.x - half * (across[0] + down[0]),
        dense * start.y - half * (across[1] + down[1]),
        ...across,
        ...down,
        width,
        height,
        (reactorLaw.rise * time) % lap,
        cityLights(reading),
        reading.power,
        0,
        ...reading.rods,
      ]);
      gpu.queue.writeBuffer(params, 0, words);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group!);
      pass.setPipeline(vessel);
      pass.draw(3);
      pass.setPipeline(neutron);
      pass.drawIndirect(counts!, 16);
    },
    dispose() {
      params.destroy();
    },
  };
}
