import landWgsl from '../fields/fault-land.wgsl?raw';
import faultWgsl from '../fields/field-fault.wgsl?raw';
import type { SkinView } from '../looks';
import { faultGround, faultProfile } from '../model/fault';
import { faultFullLoad, faultLand } from '../model/fault-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { FaultPicture } from './fault-grid';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** Two plates to draw: their grid's first node in the world and the steps to the next one along x and y. */
export type FieldFault = FaultPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** The load alone or the waves in place of the land. */
    shown: SkinView | undefined;
  }>;

const { columns, rows, cell, enlarged } = faultLand,
  /** Kilometres of the land that is worked out; it repeats as in a mirror beyond. */
  land = [160, 90] as const,
  constants = [
    `const COLUMNS = ${columns}u;`,
    `const ROWS = ${rows}u;`,
    `const ROW = ${rows / 2 - 1}u;`,
    `const LAND = vec2f(${land[0]}.0, ${land[1]}.0);`,
    ...Object.entries({
      CELL: cell,
      ENLARGED: enlarged,
      MOVING: faultGround.moving,
      FULL: faultFullLoad,
      PROFILE: faultProfile(rows, cell).ahead,
    }).map(([name, value]) => `const ${name} = ${value.toFixed(8)};`),
    // A number from 0 to 1 that belongs to a place.
    `fn chance(p: vec2i, seed: u32) -> f32 {
  var h = (bitcast<u32>(p.x) * 0x8da6b343u) ^ (bitcast<u32>(p.y) * 0xd8163841u) ^ (seed * 0xcb1ab31fu);
  h = (h ^ (h >> 13u)) * 0x5bd1e995u;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32((h ^ (h >> 16u)) >> 8u) / 16777216.0;
}`,
  ].join('\n');

/** Built on first use. */
export async function createFieldFault(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(`${constants}\n${faultWgsl}`),
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 2, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4, 5, 6, 7].map((binding) => ({
          binding,
          visibility: 2,
          buffer: { type: 'read-only-storage' as const },
        })),
        { binding: 8, visibility: 2, texture: {} },
        { binding: 9, visibility: 2, sampler: {} },
      ],
    }),
    [pipeline, lays] = await Promise.all([
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: 'fault_vertex' },
        fragment: { module, entryPoint: 'fault_fragment', targets: [{ format: composeSceneFormat }] },
      }),
      gpu.createComputePipelineAsync({
        layout: 'auto',
        compute: {
          module: shared.device.createShader(`${constants}\n${landWgsl}`).gpu,
          entryPoint: 'fault_land',
        },
      }),
    ]),
    params = gpu.createBuffer({ size: 48, usage: 0x40 | 0x08 }),
    sheet = gpu.createTexture({ size: [4096, 2304], format: 'rgba8unorm', usage: 0x08 | 0x04 }),
    sampler = gpu.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'mirror-repeat',
      addressModeV: 'mirror-repeat',
    });
  let bound: Readonly<{ speeds: GPUBuffer; group: GPUBindGroup }> | undefined;
  const encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  pass.setPipeline(lays);
  pass.setBindGroup(
    0,
    gpu.createBindGroup({
      layout: lays.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: sheet.createView() }],
    }),
  );
  pass.dispatchWorkgroups(sheet.width / 8, sheet.height / 8);
  pass.end();
  shared.submit(encoder);
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(fault: FieldFault, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        [midX, midY] = fault.nodes.map((n) => (n - 1) / 2),
        first = viewWorldToCss(view, fault.origin),
        { column, row } = fault,
        across = [(scale * column.x) / cell, (scale * column.y) / cell];
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...across,
          (scale * row.x) / cell,
          (scale * row.y) / cell,
          dense * first.x + scale * (midX * column.x + midY * row.x),
          dense * first.y + scale * (midX * column.y + midY * row.y),
          width,
          height,
          1 / Math.hypot(...across),
          fault.shown === 'forces' ? 1 : fault.shown === 'movement' ? 2 : 0,
          fault.mended,
          0,
        ]),
      );
      if (bound?.speeds !== fault.speeds) {
        const { speeds, stress, moved, spots, clock, profile, marks } = fault;
        bound = {
          speeds,
          group: gpu.createBindGroup({
            layout,
            entries: [
              ...[params, speeds, stress, moved, spots, clock, profile, marks].map((buffer, binding) => ({
                binding,
                resource: { buffer },
              })),
              { binding: 8, resource: sheet.createView() },
              { binding: 9, resource: sampler },
            ],
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(pipeline);
      pass.draw(3);
    },
    dispose() {
      params.destroy();
      sheet.destroy();
    },
  };
}
