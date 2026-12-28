import pistonWgsl from '../fields/field-piston.wgsl?raw';
import { pistonParts } from '../model/piston-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A cylinder to draw with its atoms; lengths in atom sizes. Borrowed until the grid's next advance. */
export type FieldPiston = Readonly<{
  buffer: GPUBuffer;
  count: number;
  /** Where the atoms' centres begin in the world, and the steps of one atom size along the cylinder and down. */
  origin: ViewPoint;
  along: ViewPoint;
  down: ViewPoint;
  /** An atom size, and that beginning, in cells. */
  sigma: number;
  first: number;
  /** How far the picture lags the state, in cells per unit of an atom's velocity. */
  behind: number;
  height: number;
  longest: number;
  length: number;
  /** Where the heater and the cooler stand along the cylinder, and how far the glass over the cooler has frosted. */
  heater: number;
  cooler: number;
  frost: number;
  /** What the gauge shows, and scene seconds. */
  bar: number;
  time: number;
}>;

const layerFormat = 'rgba16float',
  uniformBytes = 112;

/** Built on first use. */
export async function createFieldPiston(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(pistonWgsl).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    entry = (binding: number, visibility: number, rest: object): GPUBindGroupLayoutEntry => ({
      binding,
      visibility,
      ...rest,
    }),
    uniform = entry(0, 3, { buffer: { type: 'uniform' } }),
    splatLayout = gpu.createBindGroupLayout({
      entries: [uniform, entry(1, 1, { buffer: { type: 'read-only-storage' } })],
    }),
    pictureLayout = gpu.createBindGroupLayout({
      entries: [
        uniform,
        entry(2, 2, { texture: { sampleType: 'float' } }),
        entry(3, 2, { sampler: { type: 'filtering' } }),
      ],
    });
  const pipeline = (
    layout: GPUBindGroupLayout,
    vertex: string,
    fragment: string,
    target: GPUColorTargetState,
    topology: GPUPrimitiveTopology,
  ) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: vertex },
      fragment: { module, entryPoint: fragment, targets: [target] },
      primitive: { topology },
    });
  const add = { srcFactor: 'one', dstFactor: 'one' } as const;
  const [splat, picture, bead] = await Promise.all([
    pipeline(
      splatLayout,
      'piston_splat_vertex',
      'piston_splat',
      { format: layerFormat, blend: { color: add, alpha: add } },
      'triangle-strip',
    ),
    pipeline(
      pictureLayout,
      'piston_cover',
      'piston_picture',
      { format: composeSceneFormat },
      'triangle-list',
    ),
    pipeline(
      splatLayout,
      'piston_bead_vertex',
      'piston_bead',
      {
        format: composeSceneFormat,
        blend: {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
        },
      },
      'triangle-strip',
    ),
  ]);
  const params = gpu.createBuffer({ size: uniformBytes, usage: 0x40 | 0x08 }),
    linear = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  let sized: Readonly<{ width: number; height: number; layer: GPUTexture; group: GPUBindGroup }> | undefined,
    source: GPUBuffer | undefined,
    atoms: GPUBindGroup,
    count = 0;
  shared.assertAlive();
  return {
    /** The liquid's layer, ahead of the pass that `draw` draws into. */
    prepare(
      encoder: GPUCommandEncoder,
      piston: FieldPiston,
      view: ViewTransform,
      timestamps: () => GPURenderPassTimestampWrites | undefined,
    ) {
      const { width, height, cssWidth } = view.raster,
        // The liquid's edge is as soft as an atom is wide, so a quarter of the pixels shows all of it.
        [w, h] = [Math.max(1, Math.ceil(width / 4)), Math.max(1, Math.ceil(height / 4))];
      if (sized?.width !== w || sized.height !== h) {
        const old = sized?.layer;
        if (old) {
          shared.deferCleanup(() => old.destroy());
        }
        const layer = gpu.createTexture({ size: [w, h], format: layerFormat, usage: 0x10 | 0x04 });
        sized = {
          width: w,
          height: h,
          layer,
          group: gpu.createBindGroup({
            layout: pictureLayout,
            entries: [
              { binding: 0, resource: { buffer: params } },
              { binding: 2, resource: layer.createView() },
              { binding: 3, resource: linear },
            ],
          }),
        };
      }
      if (piston.buffer !== source) {
        source = piston.buffer;
        atoms = gpu.createBindGroup({
          layout: splatLayout,
          entries: [
            { binding: 0, resource: { buffer: params } },
            { binding: 1, resource: { buffer: source } },
          ],
        });
      }
      const dense = width / cssWidth,
        first = viewWorldToCss(view, piston.origin),
        scale = dense * view.pixelsPerWorld;
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          dense * first.x,
          dense * first.y,
          scale * piston.along.x,
          scale * piston.along.y,
          scale * piston.down.x,
          scale * piston.down.y,
          width,
          height,
          piston.sigma,
          piston.first,
          piston.behind,
          piston.height,
          piston.longest,
          piston.length,
          pistonParts.piston,
          pistonParts.rod,
          piston.heater,
          piston.cooler,
          piston.frost,
          piston.bar,
          piston.time,
          scale * Math.hypot(piston.along.x, piston.along.y),
          piston.count,
        ]),
      );
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: sized.layer.createView(), loadOp: 'clear', storeOp: 'store' }],
        timestampWrites: timestamps(),
      });
      pass.setPipeline(splat);
      pass.setBindGroup(0, atoms);
      // The liquid's share of every atom, then the haze's.
      pass.draw(4, 2 * piston.count);
      count = piston.count;
      pass.end();
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(picture);
      pass.setBindGroup(0, sized!.group);
      pass.draw(3);
      pass.setPipeline(bead);
      pass.setBindGroup(0, atoms);
      pass.draw(4, count);
    },
    dispose() {
      sized?.layer.destroy();
      params.destroy();
    },
  };
}
