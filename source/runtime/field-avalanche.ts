import avalancheWgsl from '../fields/field-avalanche.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import { barrierHeight, groundAt } from '../model/snowslide';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { avalancheConstantsWgsl, avalancheStands, boulder, snowfallHalf, snowLumps } from './avalanche-data';
import type { AvalanchePicture } from './avalanche-grid';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A mountainside to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldAvalanche = AvalanchePicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
  }>;

const viewFloats = 24 + 4 * avalancheStands,
  /** The sky is soft, so one pixel of it covers this many of the picture each way. */
  coarse = 4,
  hands = { saw: [1, 0.6], press: [2, boulder], snow: [3, snowfallHalf] } as const;

/** Built on first use. */
export async function createFieldAvalanche(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(
      `${avalancheConstantsWgsl}\n${hashWgsl}\n${noiseWgsl}\n${sheetWgsl}\n${avalancheWgsl}`,
    ).gpu,
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4, 5].map((binding) => ({ binding, visibility: 3, texture: {} })),
        { binding: 6, visibility: 3, sampler: {} },
        ...[7, 8].map((binding) => ({
          binding,
          visibility: 3,
          buffer: { type: 'read-only-storage' } as const,
        })),
      ],
    }),
    keptLayout = gpu.createBindGroupLayout({
      entries: [0, 1].map((binding) => ({ binding, visibility: 2, texture: {} })),
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (vertex: string, fragment: string, own = true) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: own ? [layout] : [layout, keptLayout] }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [{ format: composeSceneFormat, ...(!own && { blend: { color: over, alpha: over } }) }],
        },
        primitive: { topology: vertex === 'sheet' ? 'triangle-list' : 'triangle-strip' },
      });
  const [heaven, land, sheet, thing, near, lump, cloud] = await Promise.all([
    pipeline('sheet', 'heaven'),
    pipeline('sheet', 'land'),
    pipeline('sheet', 'sheet', false),
    pipeline('thing', 'thing', false),
    pipeline('sheet', 'near', false),
    pipeline('lump', 'lump', false),
    pipeline('sheet', 'cloud', false),
  ]);
  const params = gpu.createBuffer({ size: 4 * viewFloats, usage: 0x40 | 0x08 }),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  let bound: Readonly<{ points: GPUBuffer; group: GPUBindGroup }> | undefined,
    // The rock and the mountains beyond, the sky, how the sheets read them, and the view the first was drawn for.
    kept: Readonly<{ land: GPUTexture; heaven: GPUTexture; group: GPUBindGroup }> | undefined,
    drawn = '';
  shared.assertAlive();
  return {
    /** Writes what `draw` reads, draws the sky, and the land anew where the view or the slope changed. */
    prepare(encoder: GPUCommandEncoder, picture: FieldAvalanche, view: ViewTransform) {
      const { setup, nodes, column, row, origin, stands, points, hand, time } = picture,
        { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perMetre = nodes[0] / setup.width,
        // The corner of the ground's lower left end, in nodes.
        left = -0.5,
        level = nodes[1] - 0.5,
        start = viewWorldToCss(view, origin),
        a = (setup.slope.angle * Math.PI) / 180,
        { dam } = setup,
        [does, reach] = hand ? hands[hand.does] : [0, 0],
        values = new Float32Array(viewFloats);
      values.set([
        scale * perMetre * column.x,
        scale * perMetre * column.y,
        -scale * perMetre * row.x,
        -scale * perMetre * row.y,
        dense * start.x + scale * (left * column.x + level * row.x),
        dense * start.y + scale * (left * column.y + level * row.y),
        width,
        height,
        setup.width,
        setup.height,
        setup.cell,
        time,
        Math.sin(a),
        Math.cos(a),
        setup.slope.foot,
        setup.slope.radius,
        dam ?? 0,
        barrierHeight,
        dam === undefined ? 0 : groundAt(setup, dam).height,
        Number(dam !== undefined),
        hand?.x ?? 0,
        hand?.y ?? 0,
        does,
        reach,
      ]);
      setup.stands.forEach((s, k) => values.set([groundAt(setup, s.x).height, s.height], 24 + 4 * k));
      gpu.queue.writeBuffer(params, 0, values);
      if (bound?.points !== points) {
        const { filled, from, relief, haze, air } = picture;
        bound = {
          points,
          group: gpu.createBindGroup({
            layout,
            entries: [
              { binding: 0, resource: { buffer: params } },
              ...[filled, from, relief, haze, air].map((item, k) => ({
                binding: k + 1,
                resource: item.createView(),
              })),
              { binding: 6, resource: sampler },
              { binding: 7, resource: { buffer: stands } },
              { binding: 8, resource: { buffer: points } },
            ],
          }),
        };
      }
      if (kept?.land.width !== width || kept.land.height !== height) {
        const old = kept;
        shared.deferCleanup(() => [old?.land, old?.heaven].forEach((item) => item?.destroy()));
        const [own, sky] = [1, coarse].map((share) =>
          gpu.createTexture({
            size: [Math.ceil(width / share), Math.ceil(height / share)],
            format: composeSceneFormat,
            usage: 0x10 | 0x04,
          }),
        ) as [GPUTexture, GPUTexture];
        kept = {
          land: own,
          heaven: sky,
          group: gpu.createBindGroup({
            layout: keptLayout,
            entries: [own, sky].map((item, binding) => ({ binding, resource: item.createView() })),
          }),
        };
        drawn = '';
      }
      const paint = (what: GPURenderPipeline, target: GPUTexture) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
        });
        pass.setPipeline(what);
        pass.setBindGroup(0, bound!.group);
        pass.draw(3);
        pass.end();
      };
      paint(heaven, kept.heaven);
      // Of all that is written, the land reads where the picture lies and how the ground goes.
      const at = [...values.subarray(0, 11), ...values.subarray(12, 16)].join();
      if (at !== drawn) {
        drawn = at;
        paint(land, kept.land);
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setBindGroup(1, kept!.group);
      for (const [what, vertices, instances] of [
        [sheet, 3, 1],
        [thing, 4, avalancheStands],
        [near, 3, 1],
        [lump, 4, snowLumps],
        [cloud, 3, 1],
      ] as const) {
        pass.setPipeline(what);
        pass.draw(vertices, instances);
      }
    },
    dispose() {
      [params, kept?.land, kept?.heaven].forEach((item) => item?.destroy());
    },
  };
}
