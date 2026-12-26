import vesselWgsl from '../fields/field-vessel.wgsl?raw';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A stirred bowl to draw. Borrowed until the grid's next advance. */
export type FieldVessel = Readonly<{
  buffer: GPUBuffer;
  count: number;
  /** The first node in the world, and the steps to the next one along x and y. */
  origin: ViewPoint;
  column: ViewPoint;
  row: ViewPoint;
  nodes: readonly [number, number];
  /** Radii and distances in nodes, the angle in radians clockwise. */
  bowl: number;
  rod: number;
  arm: number;
  angle: number;
  /** 1 is corn syrup, 0 water. */
  thick: number;
}>;

const levels = 5,
  layerFormat = 'rgba16float',
  surfaceFormat = 'r16float',
  uniformBytes = 80;
/** The drops' radius in bowl radii (VESSEL_DROP in fields/grid-vessel.wgsl). */
const dropRadius = 0.1,
  drops = 6;

/** Built on first use. */
export async function createFieldVessel(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(vesselWgsl).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    entry = (binding: number, visibility: number, rest: object): GPUBindGroupLayoutEntry => ({
      binding,
      visibility,
      ...rest,
    }),
    uniform = entry(0, 3, { buffer: { type: 'uniform' } }),
    texture = (binding: number) => entry(binding, 2, { texture: { sampleType: 'float' } }),
    sampler = entry(4, 2, { sampler: { type: 'filtering' } }),
    splatLayout = gpu.createBindGroupLayout({
      entries: [uniform, entry(1, 1, { buffer: { type: 'read-only-storage' } })],
    }),
    filterLayout = gpu.createBindGroupLayout({ entries: [texture(2), sampler] }),
    pictureLayout = gpu.createBindGroupLayout({ entries: [uniform, texture(2), texture(3), sampler] });
  const pipeline = (
    layout: GPUBindGroupLayout,
    vertex: string,
    fragment: string,
    target: GPUColorTargetState,
    topology: GPUPrimitiveTopology = 'triangle-list',
  ) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: vertex },
      fragment: { module, entryPoint: fragment, targets: [target] },
      primitive: { topology },
    });
  const add = { srcFactor: 'one', dstFactor: 'one' } as const;
  const [splat, shrink, surface, picture] = await Promise.all([
    pipeline(
      splatLayout,
      'vessel_splat_vertex',
      'vessel_splat',
      { format: layerFormat, blend: { color: add, alpha: add } },
      'triangle-strip',
    ),
    pipeline(filterLayout, 'vessel_cover', 'vessel_shrink', { format: layerFormat }),
    pipeline(filterLayout, 'vessel_cover', 'vessel_surface', { format: surfaceFormat }),
    pipeline(pictureLayout, 'vessel_cover', 'vessel_picture', { format: composeSceneFormat }),
  ]);
  const params = gpu.createBuffer({ size: uniformBytes, usage: 0x40 | 0x08 }),
    linear = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
  let sized: ReturnType<typeof size> | undefined, source: GPUBuffer | undefined, points: GPUBindGroup;
  function size(width: number, height: number) {
    const usage = 0x10 | 0x04,
      layer = gpu.createTexture({
        size: [width, height],
        mipLevelCount: Math.min(levels, 1 + Math.floor(Math.log2(Math.min(width, height)))),
        format: layerFormat,
        usage,
      }),
      lit = gpu.createTexture({ size: [width, height], format: surfaceFormat, usage }),
      mips = Array.from({ length: layer.mipLevelCount }, (_, baseMipLevel) =>
        layer.createView({ baseMipLevel, mipLevelCount: 1 }),
      ),
      filter = (view: GPUTextureView) =>
        gpu.createBindGroup({
          layout: filterLayout,
          entries: [
            { binding: 2, resource: view },
            { binding: 4, resource: linear },
          ],
        });
    return {
      width,
      height,
      mips,
      shrinks: mips.slice(1).map((target, k) => ({ target, group: filter(mips[k]) })),
      lit: lit.createView(),
      whole: filter(layer.createView()),
      picture: gpu.createBindGroup({
        layout: pictureLayout,
        entries: [
          { binding: 0, resource: { buffer: params } },
          { binding: 2, resource: layer.createView() },
          { binding: 3, resource: lit.createView() },
          { binding: 4, resource: linear },
        ],
      }),
      free: () => [layer, lit].forEach((item) => item.destroy()),
    };
  }
  shared.assertAlive();
  return {
    /** The dye's layer and its surface, ahead of the pass that `draw` draws into. */
    prepare(
      encoder: GPUCommandEncoder,
      vessel: FieldVessel,
      view: ViewTransform,
      timestamps: () => GPURenderPassTimestampWrites | undefined,
    ) {
      const { width, height, cssWidth } = view.raster,
        [w, h] = [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
      if (sized?.width !== w || sized.height !== h) {
        const old = sized;
        if (old) {
          shared.deferCleanup(old.free);
        }
        sized = size(w, h);
      }
      if (vessel.buffer !== source) {
        source = vessel.buffer;
        points = gpu.createBindGroup({
          layout: splatLayout,
          entries: [
            { binding: 0, resource: { buffer: params } },
            { binding: 1, resource: { buffer: source } },
          ],
        });
      }
      const dense = width / cssWidth,
        first = viewWorldToCss(view, vessel.origin),
        scale = dense * view.pixelsPerWorld,
        [cx, cy] = vessel.nodes.map((count) => (count - 1) / 2),
        { column, row, bowl } = vessel,
        along = [scale * column.x * bowl, scale * column.y * bowl],
        down = [scale * row.x * bowl, scale * row.y * bowl],
        // Points on a pixel of the layer where the dye is undiluted; each reaches far enough for a dozen to overlap.
        drop = Math.PI * (0.5 * dropRadius * Math.hypot(...along)) ** 2,
        crowd = vessel.count / drops / drop,
        dot = Math.max(2.4, Math.sqrt(36 / (Math.PI * crowd)));
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          dense * first.x + scale * (cx * column.x + cy * row.x),
          dense * first.y + scale * (cx * column.y + cy * row.y),
          ...along,
          ...down,
          width,
          height,
          vessel.rod / bowl,
          vessel.arm / bowl,
          vessel.angle,
          vessel.thick,
          cx,
          cy,
          bowl,
          dot,
          3 / (Math.PI * dot * dot * crowd),
        ]),
      );
      const pass = (
        target: GPUTextureView,
        pipe: GPURenderPipeline,
        group: GPUBindGroup,
        vertices: number,
        instances: number,
        timestampWrites?: GPURenderPassTimestampWrites,
      ) => {
        const drawing = encoder.beginRenderPass({
          colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store' }],
          timestampWrites,
        });
        drawing.setPipeline(pipe);
        drawing.setBindGroup(0, group);
        drawing.draw(vertices, instances);
        drawing.end();
      };
      pass(sized.mips[0], splat, points, 4, vessel.count, timestamps());
      sized.shrinks.forEach(({ target, group }) => pass(target, shrink, group, 3, 1));
      pass(sized.lit, surface, sized.whole, 3, 1);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(picture);
      pass.setBindGroup(0, sized!.picture);
      pass.draw(3);
    },
    dispose() {
      sized?.free();
      params.destroy();
    },
  };
}
