import boxDistanceWgsl from '../fields/box-distance.wgsl?raw';
import stringsWgsl from '../fields/field-strings.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import segmentDistanceWgsl from '../fields/segment-distance.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import { celloMap, celloMapped } from '../model/cello';
import { stringPoints } from '../model/strings';
import { stringsSite } from '../model/strings-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { StringsPicture } from './strings-grid';
import type { WebGpuContext } from './webgpu-context';

/** The strings to draw: their grid's first node in the world and the steps to the next one along x and y. */
export type FieldStrings = StringsPicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint; nodes: readonly [number, number] }>;

const { nut, bridge, y: lies, wide, hair } = stringsSite,
  constants = [
    ...Object.entries({ NUT: nut, BRIDGE: bridge, LOW: lies[0], HIGH: lies[1], WIDE: wide, HAIR: hair }),
    ...Object.entries({ MAP_CELL: celloMap.cell, MAP_X: celloMap.x }),
  ]
    .map(([name, value]) => `const ${name} = f32(${value});`)
    .concat(`const POINTS = ${stringPoints}u;`, `const MAP = vec2i(${celloMap.across}, ${celloMap.up});`)
    .join('\n');

/** Built on first use. */
export async function createFieldStrings(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(
      `${constants}\n${hashWgsl}\n${noiseWgsl}\n${sheetWgsl}\n${boxDistanceWgsl}\n${segmentDistanceWgsl}\n${stringsWgsl}`,
    ).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2].map((binding) => ({
          binding,
          visibility: 2,
          buffer: { type: 'read-only-storage' as const },
        })),
      ],
    }),
    pipeline = await gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'sheet_vertex' },
      fragment: { module, entryPoint: 'sheet_fragment', targets: [{ format: composeSceneFormat }] },
      primitive: { topology: 'triangle-list' },
    }),
    words = new Float32Array(20),
    points = new Float32Array(4 * stringPoints),
    shape = celloMapped(),
    [params, line, map] = (
      [
        [words.byteLength, 0x40],
        [points.byteLength, 0x80],
        [shape.byteLength, 0x80],
      ] as const
    ).map(([size, usage]) => gpu.createBuffer({ size, usage: usage | 0x08 })),
    group = gpu.createBindGroup({
      layout,
      entries: [params, line, map].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  gpu.queue.writeBuffer(map, 0, shape as Float32Array<ArrayBuffer>);
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(
      { swing, reach, bow, pull, finger, second, nodes, column, row, origin }: FieldStrings,
      view: ViewTransform,
    ) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perMetre = nodes[0] / stringsSite.width,
        start = viewWorldToCss(view, origin),
        middle = nodes.map((count) => count / 2 - 0.5);
      words.set([
        scale * perMetre * column.x,
        scale * perMetre * column.y,
        -scale * perMetre * row.x,
        -scale * perMetre * row.y,
        dense * start.x + scale * (middle[0] * column.x + middle[1] * row.x),
        dense * start.y + scale * (middle[0] * column.y + middle[1] * row.y),
        width,
        height,
        bow.x,
        bow.y,
        bow.on ?? -1,
        // The peg turns with the pitch.
        (second - 98) * 0.11,
        pull ? nut + pull.at * (bridge - nut) : 0,
        pull ? lies[pull.string] + wide * swing[pull.string][Math.round(pull.at * (stringPoints - 1))] : 0,
        Number(!!pull),
        finger ? nut + finger * (bridge - nut) : -9,
      ]);
      for (let i = 0; i < stringPoints; i++) {
        points.set([swing[0][i], swing[1][i], reach[0][i], reach[1][i]], 4 * i);
      }
      gpu.queue.writeBuffer(params, 0, words);
      gpu.queue.writeBuffer(line, 0, points);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group);
      pass.setPipeline(pipeline);
      pass.draw(3);
    },
    dispose() {
      [params, line, map].forEach((buffer) => buffer.destroy());
    },
  };
}
