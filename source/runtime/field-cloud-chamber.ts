import chamberWgsl from '../fields/field-cloud-chamber.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import type { PlateMaterial } from '../model/cloud-chamber-particles';
import { chamberSize } from '../model/cloud-chamber-vapour';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { CloudChamberPicture } from './cloud-chamber-grid';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A chamber to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldCloudChamber = CloudChamberPicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint; nodes: readonly [number, number] }>;

const materials: readonly PlateMaterial[] = ['paper', 'aluminium', 'lead'];
/** How large a droplet's soft spot is, in cm, and how much of what is behind it one of 1 µm covers. Set by eye, after
 * photographs of real chambers. */
const constants = `const SIZE = vec2f(${chamberSize[0]}, ${chamberSize[1]});\nconst GRAIN = 0.0055;\nconst GAIN = 0.0042;`;

/** Built on first use. */
export async function createFieldCloudChamber(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(`${constants}\n${hashWgsl}\n${chamberWgsl}`).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 1, buffer: { type: 'read-only-storage' } },
      ],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (name: string, topology: GPUPrimitiveTopology) =>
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
    [sheet, grain] = await Promise.all([
      pipeline('sheet', 'triangle-list'),
      pipeline('grain', 'triangle-strip'),
    ]),
    params = gpu.createBuffer({ size: 96, usage: 0x40 | 0x08 });
  let bound: Readonly<{ drops: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(chamber: FieldCloudChamber, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        { column, row, time } = chamber,
        { source, plates } = chamber.reading,
        first = viewWorldToCss(view, chamber.origin),
        // Pixels a node.
        scale = dense * view.pixelsPerWorld,
        perCm = (scale * chamber.nodes[0]) / chamberSize[0],
        [one, two] = [0, 1].map((n) => {
          const plate = plates[n];
          return plate ? [plate.x, plate.y, plate.thickness, plate.length] : [0, 0, 0, 0];
        });
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          perCm * column.x,
          perCm * column.y,
          perCm * row.x,
          perCm * row.y,
          dense * first.x - (scale * (column.x + row.x)) / 2,
          dense * first.y - (scale * (column.y + row.y)) / 2,
          width,
          height,
          source?.x ?? 0,
          source?.y ?? 0,
          source ? 1 : 0,
          time,
          ...one,
          ...two,
          ...[0, 1, 2, 3].map((n) => (plates[n] ? materials.indexOf(plates[n].material) + 1 : 0)),
        ]),
      );
      ({ count } = chamber);
      if (bound?.drops !== chamber.drops) {
        bound = {
          drops: chamber.drops,
          group: gpu.createBindGroup({
            layout,
            entries: [params, chamber.drops].map((buffer, binding) => ({ binding, resource: { buffer } })),
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(sheet);
      pass.draw(3);
      pass.setPipeline(grain);
      pass.draw(4, count);
    },
    dispose: () => params.destroy(),
  };
}
