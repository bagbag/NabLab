import glassWgsl from '../fields/field-glass.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import placedWgsl from '../fields/placed.wgsl?raw';
import pushColoursWgsl from '../fields/push-colours.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import type { SkinView } from '../looks';
import { glassPane, glassView } from '../model/glass-pane';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { GlassPicture } from './glass-grid';
import type { WebGpuContext } from './webgpu-context';

/** A pane to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldGlass = GlassPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** Its stress, what pushes and pulls in it or its cracks in place of the glass itself. */
    shown: SkinView | undefined;
  }>;

/** As `View.shown` in field-glass.wgsl counts them. */
const views: readonly (SkinView | undefined)[] = [undefined, 'forces', 'tension', 'cracks'];

/** Built on first use. */
export async function createFieldGlass(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(
      [
        `const HALF = vec2f(${glassPane.wide}.0, ${glassPane.high}.0);`,
        sheetWgsl,
        placedWgsl,
        glassWgsl,
        fringesWgsl,
        pushColoursWgsl,
      ].join('\n'),
    ),
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4, 5, 6].map((binding) => ({
          binding,
          visibility: 1,
          buffer: { type: 'read-only-storage' as const },
        })),
      ],
    }),
    pipeline = (name: string, blend?: GPUBlendState) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${name}_vertex` },
        fragment: {
          module,
          entryPoint: `${name}_fragment`,
          targets: [{ format: composeSceneFormat, ...(blend && { blend }) }],
        },
        primitive: { topology: 'triangle-list' },
      }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    [sheet, shadow, chunk] = await Promise.all([
      pipeline('sheet'),
      pipeline('shadow', { color: over, alpha: over }),
      pipeline('chunk'),
    ]),
    params = gpu.createBuffer({ size: 64, usage: 0x40 | 0x08 });
  let bound: Readonly<{ cells: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0,
    clear = true;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(glass: FieldGlass, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        // Nodes a millimetre, and the pane's middle in nodes.
        perMm = glass.nodes[0] / glassView.width,
        [midX, midY] = glass.nodes.map((n) => (n - 1) / 2),
        first = viewWorldToCss(view, glass.origin),
        { column, row, blow } = glass,
        across = [scale * perMm * column.x, scale * perMm * column.y];
      count = glass.count;
      clear = !glass.shown;
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...across,
          -scale * perMm * row.x,
          -scale * perMm * row.y,
          dense * first.x + scale * (midX * column.x + midY * row.x),
          dense * first.y + scale * (midX * column.y + midY * row.y),
          width,
          height,
          blow?.x ?? 0,
          blow?.y ?? 0,
          blow?.since ?? 0,
          blow ? 1 : 0,
          1 / Math.hypot(...across),
          Math.max(0, views.indexOf(glass.shown)),
          blow?.start ?? 0,
        ]),
      );
      if (bound?.cells !== glass.cells) {
        const { places, sides, cells, bonds, stress, joints } = glass;
        bound = {
          cells,
          group: gpu.createBindGroup({
            layout,
            entries: [params, places, sides, cells, bonds, stress, joints].map((buffer, binding) => ({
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
      if (clear) {
        // Shards beside each other darken the mat once.
        pass.setPipeline(shadow);
        pass.draw(3, count);
      }
      pass.setPipeline(chunk);
      pass.draw(3, count);
    },
    dispose: () => params.destroy(),
  };
}
