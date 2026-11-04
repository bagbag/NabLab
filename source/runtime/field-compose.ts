import composeWgsl from '../fields/field-compose.wgsl?raw';
import type { WebGpuContext } from './webgpu-context';

export const composeSceneFormat = 'rgba16float' satisfies GPUTextureFormat;

export type FieldCompose = Readonly<{
  /** The linear frame art draws into. Its contents last until the encode of the same submission. */
  scene(width: number, height: number): GPUTextureView;
  /** Encodes the scene into a target of the output format, replacing what it held. */
  encode(
    encoder: GPUCommandEncoder,
    target: GPUTexture,
    dither: boolean,
    timestampWrites?: GPURenderPassTimestampWrites,
  ): void;
  readonly stats: Readonly<{ sceneAllocations: number }>;
  dispose(): void;
}>;

/** One per renderer: staged frames encode within their own submission, so a single scene frame serves them all. */
export async function createFieldCompose(
  shared: WebGpuContext,
  format: GPUTextureFormat,
): Promise<FieldCompose> {
  const gpu = shared.device.gpu;
  const module = shared.device.createShader(composeWgsl).gpu;
  const layout = gpu.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
    ],
  });
  const encodes = (dither: boolean) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'compose_vertex' },
      fragment: {
        module,
        entryPoint: 'compose_fragment',
        targets: [{ format }],
        constants: { dither: dither ? 1 : 0 },
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
  const [plain, dithered] = await Promise.all([encodes(false), encodes(true)]);
  let frame: GPUTexture | undefined, view: GPUTextureView | undefined, group: GPUBindGroup | undefined;
  const stats = { sceneAllocations: 0 };
  const release = () => {
    const old = frame;
    if (old) {
      shared.deferCleanup(() => old.destroy());
    }
    frame = view = group = undefined;
  };
  return {
    stats,
    scene(width, height) {
      if (frame?.width !== width || frame.height !== height) {
        release();
        frame = gpu.createTexture({
          size: [width, height],
          format: composeSceneFormat,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        view = frame.createView();
        group = gpu.createBindGroup({ layout, entries: [{ binding: 0, resource: view }] });
        stats.sceneAllocations++;
      }
      return view!;
    },
    encode(encoder, target, dither, timestampWrites) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
        ...(timestampWrites ? { timestampWrites } : {}),
      });
      pass.setPipeline(dither ? dithered : plain);
      pass.setBindGroup(0, group!);
      pass.draw(3);
      pass.end();
    },
    dispose: release,
  };
}
