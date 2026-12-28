import dropWgsl from '../fields/field-drop.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import pushColoursWgsl from '../fields/push-colours.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import type { SkinView } from '../looks';
import { dropStage } from '../model/drop-scene';
import { dropRadius, glassDrop } from '../model/glass-drop';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { crackedThrough, dropCells, dropNet, type DropPicture } from './drop-grid';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A drop to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldDrop = DropPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    shown: SkinView | undefined;
  }>;

/** As `View.shown` in field-drop.wgsl counts them. */
const views: readonly (SkinView | undefined)[] = [undefined, 'forces', 'tension'];
/** Crumbs drawn for each cell, and the corners of one. */
const crumbs = 4,
  corners = 24,
  tip = glassDrop.end - dropRadius(glassDrop.end - glassDrop.tail),
  { bench, jar, shots } = dropStage,
  constants = `${Object.entries({
    away: dropStage.away,
    tilt: dropStage.tilt,
    head: glassDrop.head,
    tail: glassDrop.tail,
    neck: glassDrop.neck,
    end: glassDrop.end,
    tip,
    tip_radius: glassDrop.end - tip,
    table: dropStage.table,
    jar: jar.radius,
    jar_top: jar.high,
    water_top: jar.water,
    bench: bench.head,
    bench_at: bench.middle,
    bench_x: bench.wide,
    bench_z: bench.deep,
    stand: dropStage.stand,
    net_step: dropNet.step,
    size: dropCells,
  })
    .map(([name, value]) => `const ${name.toUpperCase()}: f32 = ${value.toFixed(5)};`)
    .join('\n')}\nconst NET_LOW = vec3f(${dropNet.low.join(', ')});\nconst CRUMBS = ${crumbs}u;\n`;

/** All that the shader is made of. */
export const dropPictureWgsl = [
  constants,
  hashWgsl,
  noiseWgsl,
  sheetWgsl,
  dropWgsl,
  fringesWgsl,
  pushColoursWgsl,
].join('\n');

/** Built on first use. */
export async function createFieldDrop(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(dropPictureWgsl),
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2].map((binding) => ({
          binding,
          visibility: 1,
          buffer: { type: 'read-only-storage' as const },
        })),
        ...[3, 4].map((binding) => ({
          binding,
          visibility: 2,
          texture: { sampleType: 'float' as const, viewDimension: '3d' as const },
        })),
        { binding: 5, visibility: 2, sampler: { type: 'filtering' } },
      ],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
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
    [sheet, crumb] = await Promise.all([pipeline('sheet'), pipeline('crumb', { color: over, alpha: over })]),
    smoothly = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    params = gpu.createBuffer({ size: 112, usage: 0x40 | 0x08 });
  let bound: Readonly<{ cells: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(drop: FieldDrop, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        // The picture's middle in nodes.
        [midX, midY] = drop.nodes.map((n) => (n - 1) / 2),
        first = viewWorldToCss(view, drop.origin),
        { column, row, pose } = drop,
        [from, to] = shots,
        between = (a: number, b: number) => a + (b - a) * pose.shot;
      // Crumbs come up where cells leave their places.
      count = drop.reading.torn > crackedThrough ? crumbs * drop.count : 0;
      gpu.queue.writeBuffer(
        params,
        0,
        dropView({
          across: [scale * drop.nodes[0] * column.x, scale * drop.nodes[0] * column.y],
          up: [-scale * drop.nodes[0] * row.x, -scale * drop.nodes[0] * row.y],
          origin: [
            dense * first.x + scale * (midX * column.x + midY * row.x),
            dense * first.y + scale * (midX * column.y + midY * row.y),
          ],
          raster: [width, height],
          middle: [between(from.x, to.x), between(from.y, to.y)],
          // As if one came nearer at an even pace.
          wide: from.width * (to.width / from.width) ** pose.shot,
          drop,
        }),
      );
      if (bound?.cells !== drop.cells) {
        const { places, cells, inside, across } = drop;
        bound = {
          cells,
          group: gpu.createBindGroup({
            layout,
            entries: [
              { binding: 0, resource: { buffer: params } },
              { binding: 1, resource: { buffer: places } },
              { binding: 2, resource: { buffer: cells } },
              { binding: 3, resource: inside },
              { binding: 4, resource: across },
              { binding: 5, resource: smoothly },
            ],
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(sheet);
      pass.draw(3);
      if (count) {
        pass.setPipeline(crumb);
        pass.draw(corners, count);
      }
    },
    dispose: () => params.destroy(),
  };
}

/** `View` as the shader lays it out. */
export function dropView({
  across,
  up,
  origin,
  raster,
  middle,
  wide,
  drop,
}: Readonly<{
  across: readonly number[];
  up: readonly number[];
  origin: readonly number[];
  raster: readonly number[];
  middle: readonly number[];
  wide: number;
  drop: Pick<
    FieldDrop,
    'pose' | 'shown' | 'warmth' | 'hammer' | 'blades' | 'cut' | 'dropped' | 'boils' | 'flown' | 'since'
  > & { reading: Pick<FieldDrop['reading'], 'torn' | 'state' | 'slowly'> };
}>) {
  const { pose } = drop;
  return new Float32Array([
    ...across,
    ...up,
    ...origin,
    ...raster,
    ...middle,
    wide,
    Math.max(0, views.indexOf(drop.shown)),
    pose.x,
    pose.y,
    Math.cos(pose.turn),
    Math.sin(pose.turn),
    drop.warmth ?? -1,
    drop.hammer,
    drop.blades,
    drop.cut,
    drop.dropped,
    drop.boils,
    drop.flown,
    // Small enough for the noise to stay fine.
    drop.since % 1000,
    drop.reading.torn,
    drop.reading.state === 'cracks' && !drop.reading.slowly ? 1 : 0,
    0,
    0,
  ]);
}
