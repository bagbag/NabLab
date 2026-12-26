import chainWgsl from '../fields/field-chain.wgsl?raw';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { neutronFloats, nucleusFloats, nucleusRadius, type ChainPicture } from './chain-reaction';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A sheet of nuclei to draw. */
export type FieldChain = ChainPicture &
  Readonly<{
    /** The first node in the world, and the steps to the next one along x and y. */
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    /** Nodes per unit of the sheet, and how many there are. */
    size: number;
    nodes: readonly [number, number];
    /** The word of `gridOutputs` where the grid's heat starts. */
    word: number;
  }>;

const uniformBytes = 96;

/** Built on first use. */
export async function createFieldChain(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(chainWgsl).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: (['uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage'] as const).map(
        (type, binding) => ({ binding, visibility: 3, buffer: { type } }),
      ),
    });
  // Colour with its cover multiplied in; light adds with a cover of 0.
  const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
  const pipeline = (vertex: string, fragment: string, topology: GPUPrimitiveTopology) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: vertex },
      fragment: {
        module,
        entryPoint: fragment,
        targets: [
          {
            format: composeSceneFormat,
            ...(topology === 'triangle-strip' && { blend: { color: over, alpha: over } }),
          },
        ],
      },
      primitive: { topology },
    });
  const [sheet, nucleus, flash, neutron] = await Promise.all([
    pipeline('chain_cover', 'chain_sheet', 'triangle-list'),
    pipeline('chain_nucleus', 'chain_nucleus_paint', 'triangle-strip'),
    pipeline('chain_flash', 'chain_flash_paint', 'triangle-strip'),
    pipeline('chain_neutron', 'chain_neutron_paint', 'triangle-strip'),
  ]);
  const params = gpu.createBuffer({ size: uniformBytes, usage: 0x40 | 0x08 }),
    storage = (size: number) => gpu.createBuffer({ size, usage: 0x80 | 0x08 });
  let nuclei = storage(4 * nucleusFloats * 1024),
    neutrons = storage(4 * neutronFloats * 1024),
    group: GPUBindGroup | undefined,
    outputs: GPUBuffer | undefined,
    drawn: { source: Float32Array; revision: number } | undefined,
    nucleusCount = 0,
    neutronCount = 0;
  const fitting = (buffer: GPUBuffer, bytes: number) => {
    if (buffer.size >= bytes) {
      return buffer;
    }
    shared.deferCleanup(() => buffer.destroy());
    group = undefined;
    return storage(2 * bytes);
  };
  shared.assertAlive();
  return {
    /** Uploads what `draw` draws, ahead of its pass. */
    prepare(chain: FieldChain, gridOutputs: GPUBuffer, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        { origin, column, row, size, nodes, bounds, time } = chain,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        first = viewWorldToCss(view, origin);
      ({ nucleusCount, neutronCount } = chain);
      nuclei = fitting(nuclei, chain.nuclei.byteLength);
      neutrons = fitting(neutrons, 4 * neutronFloats * neutronCount);
      if (nucleusCount && (drawn?.source !== chain.nuclei || drawn.revision !== chain.revision || !group)) {
        gpu.queue.writeBuffer(nuclei, 0, chain.nuclei);
        drawn = { source: chain.nuclei, revision: chain.revision };
      }
      if (neutronCount) {
        gpu.queue.writeBuffer(neutrons, 0, chain.neutrons, 0, neutronFloats * neutronCount);
      }
      if (!group || outputs !== gridOutputs) {
        outputs = gridOutputs;
        group = gpu.createBindGroup({
          layout,
          entries: [params, nuclei, neutrons, gridOutputs].map((buffer, binding) => ({
            binding,
            resource: { buffer },
          })),
        });
      }
      const words = new ArrayBuffer(uniformBytes);
      new Float32Array(words).set([
        ...bounds,
        // The sheet's corner lies half a node before the first one.
        dense * first.x - 0.5 * scale * (column.x + row.x),
        dense * first.y - 0.5 * scale * (column.y + row.y),
        width,
        height,
        scale * size * column.x,
        scale * size * column.y,
        scale * size * row.x,
        scale * size * row.y,
        ...nodes,
        size,
        time,
        nucleusRadius,
        dense,
      ]);
      new Uint32Array(words, 72, 1)[0] = chain.word;
      gpu.queue.writeBuffer(params, 0, words);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group!);
      pass.setPipeline(sheet);
      pass.draw(3);
      pass.setPipeline(nucleus);
      pass.draw(4, nucleusCount);
      pass.setPipeline(flash);
      pass.draw(4, nucleusCount);
      pass.setPipeline(neutron);
      pass.draw(4, neutronCount);
    },
    dispose() {
      [params, nuclei, neutrons].forEach((item) => item.destroy());
    },
  };
}
