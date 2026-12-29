import { grow, growthKinds, pieceWords } from '../model/loco-growth';
import { cuttingChunks, layPlaces, locoSpans, placeNear } from '../model/loco-places';
import type { createSolidScene } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

const side = 1024,
  strip = [4096, 512] as const,
  dome = [4096, 1024] as const,
  light = 'rgba8unorm-srgb',
  shape = 'rgba8unorm',
  deep = 'depth32float',
  over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
  /** How many trees `stood_vertex` tries on the two nearer slopes, each twice, so that the strip joins up with itself. */
  stands = [
    [2 * 48 * 14, 0],
    [2 * 110 * 34, 4096],
  ] as const;

/**
 * The valley's pictures (fields/loco-bake.wgsl), painted once out of the scene's own shader: each kind of tree and grass, the three
 * slopes in the distance with trees on them, the sky. Gives them as entries of the scene's group 0.
 */
export async function paintLocoLand(shared: WebGpuContext, module: GPUShaderModule) {
  const { gpu } = shared.device,
    // GPUTextureUsage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    texture = (width: number, height: number, layers: number, format: GPUTextureFormat, levels = 1) =>
      gpu.createTexture({
        size: [width, height, layers],
        mipLevelCount: levels,
        format,
        usage: 0x10 | 0x04,
      }),
    levels = Math.log2(side) + 1,
    kinds = growthKinds.length,
    [grown, grownShape] = [light, shape].map((format) =>
      texture(side, side, kinds, format as GPUTextureFormat, levels),
    ),
    slopes = texture(...strip, 3, light, 10),
    sky = texture(...dome, 1, light),
    // Twice as large, so that thin twigs come out even.
    [large, largeShape, largeDepth] = [light, shape, deep].map((format) =>
      texture(2 * side, 2 * side, 1, format as GPUTextureFormat),
    ),
    pipeline = (
      vertexEntry: string,
      fragmentEntry: string,
      targets: GPUColorTargetState[],
      topology: GPUPrimitiveTopology,
      depth = false,
    ) =>
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: vertexEntry },
        fragment: { module, entryPoint: fragmentEntry, targets },
        primitive: { topology },
        ...(depth && {
          depthStencil: { format: deep, depthWriteEnabled: true, depthCompare: 'greater' as const },
        }),
      }),
    both: GPUColorTargetState[] = [{ format: light }, { format: shape }],
    [bits, smaller, halved, slope, stood, heaven] = await Promise.all([
      pipeline('bit_vertex', 'bit_fragment', both, 'triangle-strip', true),
      pipeline('heavens_vertex', 'smaller_fragment', both, 'triangle-list'),
      pipeline('heavens_vertex', 'halved_fragment', [{ format: light }], 'triangle-list'),
      pipeline('slope_vertex', 'slope_fragment', [{ format: light }], 'triangle-strip'),
      pipeline(
        'stood_vertex',
        'stood_fragment',
        [{ format: light, blend: { color: over, alpha: over } }],
        'triangle-list',
      ),
      pipeline('heavens_vertex', 'sky_fragment', [{ format: light }], 'triangle-list'),
    ]);
  shared.assertAlive();
  const encoder = gpu.createCommandEncoder(),
    level = (of: GPUTexture, layer: number, mip: number) =>
      of.createView({
        dimension: '2d',
        baseArrayLayer: layer,
        arrayLayerCount: 1,
        baseMipLevel: mip,
        mipLevelCount: 1,
      }),
    group = (what: GPURenderPipeline, entries: Readonly<Record<number, GPUBindingResource>>) =>
      gpu.createBindGroup({
        layout: what.getBindGroupLayout(0),
        entries: Object.entries(entries).map(([binding, resource]) => ({ binding: +binding, resource })),
      }),
    begin = (views: readonly GPUTextureView[], depth?: GPUTexture) =>
      encoder.beginRenderPass({
        colorAttachments: views.map((view) => ({ view, loadOp: 'clear', storeOp: 'store' })),
        ...(depth && {
          depthStencilAttachment: {
            view: depth.createView(),
            depthClearValue: 0,
            depthLoadOp: 'clear',
            depthStoreOp: 'discard',
          },
        }),
      }),
    whole = (
      views: readonly GPUTextureView[],
      what: GPURenderPipeline,
      entries?: Readonly<Record<number, GPUBindingResource>>,
    ) => {
      const pass = begin(views);
      pass.setPipeline(what);
      if (entries) {
        pass.setBindGroup(0, group(what, entries));
      }
      pass.draw(3);
      pass.end();
    },
    buffers = grow().map((pieces, kind) => {
      const buffer = gpu.createBuffer({ size: pieces.byteLength, usage: 0x80 | 0x08 });
      gpu.queue.writeBuffer(buffer, 0, pieces);
      const pass = begin([large.createView(), largeShape.createView()], largeDepth);
      pass.setPipeline(bits);
      pass.setBindGroup(0, group(bits, { 12: { buffer } }));
      pass.draw(4, pieces.length / pieceWords);
      pass.end();
      for (let mip = 0; mip < levels; mip++) {
        whole([level(grown, kind, mip), level(grownShape, kind, mip)], smaller, {
          14: mip ? level(grown, kind, mip - 1) : large.createView(),
          15: mip ? level(grownShape, kind, mip - 1) : largeShape.createView(),
        });
      }
      return buffer;
    }),
    sampler = (goesOn: boolean) =>
      gpu.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        mipmapFilter: 'linear',
        addressModeU: goesOn ? 'repeat' : 'clamp-to-edge',
      }),
    [along, framed] = [true, false].map(sampler),
    views = [grown, grownShape, slopes].map((one) => one.createView({ dimension: '2d-array' }));
  for (let k = 0; k < 3; k++) {
    const pass = begin([level(slopes, k, 0)]);
    pass.setPipeline(slope);
    pass.draw(4, 1, 0, k);
    if (k < 2) {
      pass.setPipeline(stood);
      pass.setBindGroup(0, group(stood, { 6: views[0], 7: views[1], 11: framed }));
      pass.draw(6, stands[k][0], 0, stands[k][1]);
    }
    pass.end();
    for (let mip = 1; mip < slopes.mipLevelCount; mip++) {
      whole([level(slopes, k, mip)], halved, { 14: level(slopes, k, mip - 1) });
    }
  }
  whole([sky.createView()], heaven);
  gpu.queue.submit([encoder.finish()]);
  [large, largeShape, largeDepth, ...buffers].forEach((one) => one.destroy());
  return {
    entries: [...views, sky.createView(), along, framed].map((resource, k) => ({ binding: 6 + k, resource })),
    dispose: () => [grown, grownShape, slopes, sky].forEach((one) => one.destroy()),
  };
}

/** As `WOODS` and `BUSHES` in fields/loco-land.wgsl. */
const woods = 56,
  bushes = 16,
  /** Copies of a stretch of fence, as `built_part` lays them. */
  stretches = 6;
/** The places along the line: their bodies, drawn only near the train, and what grows beside it. */
export async function createLocoPlaces(
  scene: Awaited<ReturnType<typeof createSolidScene>>,
  laid: ReturnType<typeof layPlaces>,
) {
  const [built, beside] = await Promise.all([
      scene.pipeline('place', 'place', { bodies: true }),
      scene.pipeline('beside', 'tree'),
    ]),
    spans = [
      [locoSpans.station, scene.bodies(laid.station), 30],
      [locoSpans.bridge, scene.bodies(laid.bridge), 30],
      ...cuttingChunks.map((span, k) => [span, scene.bodies(laid.cutting[k]), 18] as const),
    ] as const,
    fence = scene.bodies(laid.fence),
    near = (place: number) => spans.filter(([span, , about]) => placeNear(span, place, about));
  return {
    draw(pass: GPURenderPassEncoder, place: number) {
      pass.setPipeline(built);
      near(place).forEach(([, bodies]) => bodies.draw(pass));
      fence.draw(pass, stretches);
      pass.setPipeline(beside);
      // The woods far down come into view before the girders do.
      if (placeNear(locoSpans.bridge, place, 50)) {
        pass.draw(6, woods);
      }
      pass.draw(6, bushes, 0, woods);
      if (placeNear(locoSpans.cutting, place)) {
        pass.draw(6, laid.ferns.length, 0, woods + bushes);
      }
    },
    /** Into the shadows, with the pipeline that is set for them. */
    cast(pass: GPURenderPassEncoder, place: number) {
      near(place).forEach(([, bodies]) => bodies.draw(pass, 1, false));
      fence.draw(pass, stretches, false);
    },
    dispose() {
      spans.forEach(([, bodies]) => bodies.dispose());
      fence.dispose();
    },
  };
}
