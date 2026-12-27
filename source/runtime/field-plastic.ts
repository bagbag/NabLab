import plasticWgsl from '../fields/field-plastic.wgsl?raw';
import { plasticView } from '../model/plastic';
import { lightTable, whiteLight } from '../model/polarised-light';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { PlasticPicture } from './plastic-grid';
import type { WebGpuContext } from './webgpu-context';

/** A shape to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldPlastic = PlasticPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** Between crossed filters, where stress shows as colours. */
    filters: boolean;
  }>;

/** Built on first use. */
export async function createFieldPlastic(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { nx, ny } = plasticView,
    { gpu: module } = shared.device.createShader(
      `
const SIZE = vec2u(${nx}u, ${ny}u);
const PI = 3.14159265;
const LIGHT_STEP = ${lightTable.step}.0;
const LIGHT_COUNT = ${lightTable.count}u;
${plasticWgsl}`,
    ),
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4, 5, 6].map((binding) => ({
          binding,
          visibility: 3,
          buffer: { type: 'read-only-storage' as const },
        })),
      ],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (name: string) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${name}_vertex` },
        fragment: {
          module,
          entryPoint: `${name}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: over, alpha: over } }],
        },
        primitive: { topology: 'triangle-list' },
      }),
    [sheet, cell] = await Promise.all([pipeline('sheet'), pipeline('cell')]),
    params = gpu.createBuffer({ size: 48, usage: 0x40 | 0x08 }),
    white = gpu.createBuffer({ size: 16 * lightTable.count, usage: 0x80 | 0x08 });
  gpu.queue.writeBuffer(white, 0, whiteLight());
  let bound: Readonly<{ shift: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(plastic: FieldPlastic, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        { column, row, nodes } = plastic,
        // Nodes a cell, and the picture's middle in nodes.
        per = nodes[0] / nx,
        [midX, midY] = nodes.map((n) => (n - 1) / 2),
        first = viewWorldToCss(view, plastic.origin),
        across = [scale * per * column.x, scale * per * column.y],
        up = [-scale * per * row.x, -scale * per * row.y],
        middle = [
          dense * first.x + scale * (midX * column.x + midY * row.x),
          dense * first.y + scale * (midX * column.y + midY * row.y),
        ];
      ({ count } = plastic);
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...across,
          ...up,
          middle[0] - (nx * across[0] + ny * up[0]) / 2,
          middle[1] - (nx * across[1] + ny * up[1]) / 2,
          width,
          height,
          plastic.delay,
          plastic.single ? 1 : 0,
          plastic.filters ? 1 : 0,
          1 / Math.hypot(...across),
        ]),
      );
      if (bound?.shift !== plastic.shift) {
        const { filled, shift, sums, stress, depths } = plastic;
        bound = {
          shift,
          group: gpu.createBindGroup({
            layout,
            entries: [params, filled, shift, sums, stress, depths, white].map((buffer, binding) => ({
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
      pass.setPipeline(cell);
      pass.draw(6, count);
    },
    dispose() {
      params.destroy();
      white.destroy();
    },
  };
}
