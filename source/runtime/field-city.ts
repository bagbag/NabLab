import craneWgsl from '../fields/field-city-crane.wgsl?raw';
import viewsWgsl from '../fields/field-city-views.wgsl?raw';
import cityWgsl from '../fields/field-city.wgsl?raw';
import fogWgsl from '../fields/fog.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import { skinViews, type SkinView } from '../looks';
import { cityBodies, cityQuake, cityView, soilEdges } from '../model/city-block';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { fieldPalette } from '../palettes';
import { cityAirConstantsWgsl } from './city-air';
import { crumbsPerJoint } from './city-crumbs';
import { cityConstantsWgsl, type CityPicture } from './city-grid';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A block of buildings to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldCity = CityPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** What it shows in place of its own colours. */
    shown: SkinView | undefined;
  }>;

/** `View` in fields/field-city.wgsl. */
const viewBytes = 144 + 16 * cityQuake.faults;
/** The bars of fields/field-city-crane.wgsl, as [first, how many]: what stands behind the pieces and what is before them. */
const bars = {
  ball: { behind: [0, 46], before: [46, 49] },
  stone: { behind: [95, 3], before: [98, 2 + cityBodies] },
} as const;

/** The project's palette for heat, in steps close enough to blend. */
const thermalSteps = 17,
  thermal = Array.from({ length: thermalSteps }, (_, k) => {
    const at = 4 * Math.round((255 * k) / (thermalSteps - 1));
    return `vec3f(${[0, 1, 2].map((c) => (fieldPalette('inferno').rgba[at + c] / 255).toFixed(4)).join(', ')})`;
  });

/** Built on first use. */
export async function createFieldCity(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(
      [
        cityConstantsWgsl,
        cityAirConstantsWgsl,
        `const THERMAL_STEPS = ${thermalSteps}.0;`,
        `const THERMAL = array<vec3f, ${thermalSteps}>(${thermal.join(', ')});`,
        fogWgsl,
        cityWgsl,
        fringesWgsl,
        viewsWgsl,
        craneWgsl,
      ].join('\n'),
    ).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 8, 10, 11].map((binding) => ({
          binding,
          visibility: 1,
          buffer: { type: 'read-only-storage' as const },
        })),
        { binding: 4, visibility: 3, texture: {} },
        { binding: 5, visibility: 3, sampler: {} },
        { binding: 6, visibility: 2, texture: {} },
        { binding: 7, visibility: 3, texture: {} },
        { binding: 9, visibility: 2, texture: {} },
        { binding: 12, visibility: 2, texture: {} },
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
  const [sheet, built, heap, piece, crumb, dust, crane] = await Promise.all([
    pipeline('sheet', 'triangle-list'),
    pipeline('built', 'triangle-strip'),
    pipeline('heap', 'triangle-strip', 'dust', { color: over, alpha: over }),
    pipeline('piece', 'triangle-strip'),
    pipeline('crumb', 'triangle-strip'),
    pipeline('dust', 'triangle-strip', 'dust', { color: over, alpha: over }),
    pipeline('crane', 'triangle-strip', 'crane', { color: over, alpha: over }),
  ]);
  const params = gpu.createBuffer({ size: viewBytes, usage: 0x40 | 0x08 }),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  let bound: Readonly<{ pieces: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0,
    moves = false,
    rig: (typeof bars)[keyof typeof bars] | undefined;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(city: FieldCity, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        // Nodes a metre, and the street's left end at ground height in nodes.
        perMetre = city.nodes[0] / city.width,
        left = -0.5,
        ground = city.nodes[1] - 0.5 - cityView.ground * perMetre,
        first = viewWorldToCss(view, city.origin),
        { column, row } = city;
      const values = new Float32Array(viewBytes / 4);
      values.set([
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
        city.ground,
        city.street,
        ...city.charges.flatMap(({ x, y, strength, start }) => [x, y, strength, start]),
      ]);
      values.set(
        [
          city.gas.first,
          city.gas.start,
          soilEdges.left,
          soilEdges.right,
          city.shown ? skinViews.indexOf(city.shown) + 1 : 0,
          city.groundSpeed,
          city.country ? 1 : 0,
          city.sling,
          city.crane,
          0,
          city.width > cityView.width ? 1 : 0,
        ],
        24,
      );
      city.faults.forEach(({ x, y, strength, start }, k) =>
        values.set([x, y, strength, city.time - start], 36 + 4 * k),
      );
      gpu.queue.writeBuffer(params, 0, values);
      count = city.count;
      moves = city.shown === 'movement';
      rig = city.ball && bars[city.ball.stone ? 'stone' : 'ball'];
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
              { binding: 7, resource: city.haze.createView() },
              { binding: 8, resource: { buffer: city.crumbs } },
              { binding: 10, resource: { buffer: city.forces } },
              { binding: 11, resource: { buffer: city.warmth } },
              { binding: 9, resource: city.blast.createView() },
              { binding: 12, resource: city.rock.createView() },
            ],
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(sheet);
      pass.draw(3);
      if (rig) {
        const [first, parts] = rig.behind;
        pass.setPipeline(crane);
        pass.draw(4, parts, 0, first);
      }
      if (moves) {
        pass.setPipeline(built);
        pass.draw(4, count);
      }
      pass.setPipeline(heap);
      pass.draw(4);
      pass.setPipeline(piece);
      pass.draw(4, count);
      if (rig) {
        const [first, parts] = rig.before;
        pass.setPipeline(crane);
        pass.draw(4, parts, 0, first);
      }
      pass.setPipeline(crumb);
      pass.draw(4, 2 * count * crumbsPerJoint);
      pass.setPipeline(dust);
      pass.draw(4);
    },
    dispose: () => params.destroy(),
  };
}
