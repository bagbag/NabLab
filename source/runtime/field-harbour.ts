import type { CompositionFrame } from '../composition';
import boxDistanceWgsl from '../fields/box-distance.wgsl?raw';
import harbourWgsl from '../fields/field-harbour.wgsl?raw';
import type { GridDefinition } from '../model/grid-field';
import { bayGround, groundMap, moleHeads } from '../model/harbour';
import { glowMap, glowSeconds } from '../model/harbour-glow';
import { bayPlace } from '../model/harbour-scene';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { HarbourPicture } from './harbour-grid';
import type { WebGpuContext } from './webgpu-context';

/** The bay to draw: its grid, where that is in the world, and the first word of its outgoing wave in the outputs. */
export type FieldHarbour = HarbourPicture &
  Readonly<{ frame: CompositionFrame; grid: GridDefinition; word: number }>;

/** The land's picture: texels a wave, the place of its first one, and how many. */
const groundPicture = { fine: 28, x: -72, y: -16, across: 4032, up: 2352 } as const;
/** Pixels between two values of the fog, which is soft. */
const fogCoarse = 8;

/** Built on first use. */
export async function createFieldHarbour(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    pair = ({ x, y }: Readonly<{ x: number; y: number }>) => `vec2f(${x.toFixed(4)}, ${y.toFixed(4)})`,
    size = (type: 'f' | 'u', { across, up }: Readonly<{ across: number; up: number }>) =>
      `vec2${type}(${across}, ${up})`,
    constants = [
      `const HEAD_FAR = ${pair(moleHeads.far)};`,
      `const HEAD_NEAR = ${pair(moleHeads.near)};`,
      `const LAND_LOW = ${pair(groundMap)};`,
      `const LAND_FINE = ${groundMap.fine}.0;`,
      `const LAND_NODES = ${size('u', groundMap)};`,
      `const GROUND_LOW = ${pair(groundPicture)};`,
      `const GROUND_FINE = ${groundPicture.fine}.0;`,
      `const GROUND_NODES = ${size('f', groundPicture)};`,
      `const GLOW_LOW = ${pair(glowMap)};`,
      `const GLOW_FINE = ${glowMap.fine}.0;`,
      `const GLOW_NODES = ${size('u', glowMap)};`,
      `const GLOW_SECONDS = ${glowSeconds};`,
      `const FOG_COARSE = ${fogCoarse}.0;`,
    ].join('\n'),
    module = shared.device.createShader(`${constants}\n${boxDistanceWgsl}\n${harbourWgsl}`).gpu,
    pipeline = (name: string, format: GPUTextureFormat) =>
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'all_vertex' },
        fragment: { module, entryPoint: `${name}_fragment`, targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      }),
    [relief, ground, fog, ear, picture] = await Promise.all([
      pipeline('relief', 'rg16float'),
      pipeline('ground', 'rgba16float'),
      pipeline('fog', 'rg16float'),
      pipeline('ear', 'rgba16float'),
      pipeline('picture', composeSceneFormat),
    ]);
  shared.assertAlive();
  // GPUTextureUsage and GPUBufferUsage values as numbers: the globals are not in this build's types.
  const texture = (width: number, height: number, format: GPUTextureFormat) =>
      gpu.createTexture({ size: [width, height], format, usage: 0x10 | 0x04 }),
    buffer = (bytes: number, usage: number) => gpu.createBuffer({ size: bytes, usage: usage | 0x08 }),
    entry = (binding: number, item: GPUBuffer | GPUTexture | GPUSampler): GPUBindGroupEntry => ({
      binding,
      resource: 'createView' in item ? item.createView() : 'size' in item ? { buffer: item } : item,
    }),
    group = (of: GPURenderPipeline, entries: GPUBindGroupEntry[]) =>
      gpu.createBindGroup({ layout: of.getBindGroupLayout(0), entries }),
    run = (
      encoder: GPUCommandEncoder,
      of: GPURenderPipeline,
      to: GPUTexture,
      entries: GPUBindGroupEntry[],
    ) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: to.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(of);
      pass.setBindGroup(0, group(of, entries));
      pass.draw(3);
      pass.end();
    };
  const words = new ArrayBuffer(208),
    params = buffer(words.byteLength, 0x40),
    glow = buffer(8 * glowMap.across * glowMap.up, 0x80),
    smooth = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    grounds = texture(groundPicture.across, groundPicture.up, 'rgba16float');
  let fogs = texture(1, 1, 'rg16float'),
    ears = texture(1, 1, 'rgba16float'),
    drawn = false,
    heard: Float32Array | undefined,
    version = -1,
    look: GPUBindGroup | undefined;
  /** The land stays as it is, so its picture is made once. */
  const drawGround = (encoder: GPUCommandEncoder) => {
    const map = bayGround(),
      land = buffer(map.byteLength, 0x80),
      heights = texture(groundPicture.across, groundPicture.up, 'rg16float');
    gpu.queue.writeBuffer(land, 0, map as Float32Array<ArrayBuffer>);
    run(encoder, relief, heights, [entry(1, land)]);
    run(encoder, ground, grounds, [entry(1, land), entry(4, heights)]);
    shared.deferCleanup(() => {
      land.destroy();
      heights.destroy();
    });
    drawn = true;
  };
  return {
    /** Makes the maps that `draw` reads; `outputs` are the planes of all grids. */
    prepare(encoder: GPUCommandEncoder, bay: FieldHarbour, outputs: GPUBuffer, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        { origin, wave } = bayPlace(bay.frame, bay.grid),
        middle = viewWorldToCss(view, origin),
        [across, up] = bay.picture;
      if (!drawn) {
        drawGround(encoder);
      }
      const { boats, goal, bump } = bay;
      new Float32Array(words).set([
        dense * middle.x,
        dense * middle.y,
        width,
        height,
        dense * view.pixelsPerWorld * wave,
        bay.now,
        bay.fog,
        Number(bay.quick),
        ...(goal ? [goal.x, goal.y, 1, 0] : [0, 0, 0, 0]),
        ...(bump ? [bump.x, bump.y, bump.open, 0] : [0, 0, 0, 0]),
        bay.sweep.aim,
        bay.sweep.bright,
        0,
        0,
        bay.node.x,
        bay.node.y,
        bay.node.fine,
        boats.reduce((bits, { moves }, k) => bits + (moves ? 1 << k : 0), 0),
        0,
        0,
        0,
        0,
        ...boats.flatMap(({ x, y, heading, half }) => [x, y, heading, half]),
      ]);
      new Uint32Array(words, 96, 3).set([bay.word, across, up]);
      gpu.queue.writeBuffer(params, 0, words);
      if (heard !== bay.glow || version !== bay.glowVersion) {
        heard = bay.glow;
        version = bay.glowVersion;
        gpu.queue.writeBuffer(glow, 0, bay.glow as Float32Array<ArrayBuffer>);
      }
      const fit = (now: GPUTexture, to: readonly [number, number]) => {
        if (now.width === to[0] && now.height === to[1]) {
          return now;
        }
        look = undefined;
        shared.deferCleanup(() => now.destroy());
        return texture(...to, now.format);
      };
      fogs = fit(fogs, [Math.ceil(width / fogCoarse), Math.ceil(height / fogCoarse)]);
      ears = fit(ears, [across, up]);
      run(encoder, fog, fogs, [entry(0, params)]);
      run(encoder, ear, ears, [entry(0, params), entry(2, outputs), entry(3, glow)]);
      look ??= group(picture, [
        entry(0, params),
        entry(5, grounds),
        entry(6, fogs),
        entry(7, ears),
        entry(8, smooth),
      ]);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(picture);
      pass.setBindGroup(0, look!);
      pass.draw(3);
    },
    dispose() {
      [params, glow, grounds, fogs, ears].forEach((item) => item.destroy());
    },
  };
}
