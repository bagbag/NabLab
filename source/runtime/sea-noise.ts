import seaNoiseWgsl from '../fields/sea-noise.wgsl?raw';
import type { WebGpuContext } from './webgpu-context';

/** The noise texture of real water, drawn once. */
export async function createSeaNoise(shared: WebGpuContext): Promise<GPUTextureView> {
  const gpu = shared.device.gpu,
    format = 'rgba8unorm' as const,
    module = shared.device.createShader(seaNoiseWgsl).gpu,
    pipeline = await gpu.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'sea_noise_vertex' },
      fragment: { module, entryPoint: 'sea_noise_fragment', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    }),
    view = shared.device
      .createTexture({
        kind: '2d',
        size: [512, 512],
        format,
        usage: ['render_attachment', 'texture_binding'],
      })
      .gpu.createView(),
    encoder = gpu.createCommandEncoder(),
    pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] });
  pass.setPipeline(pipeline);
  pass.draw(3);
  pass.end();
  shared.submit(encoder);
  return view;
}
