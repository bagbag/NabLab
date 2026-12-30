import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

const code = `
@group(0) @binding(0) var picture: texture_2d<f32>;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.5, 1.0);
}
@fragment fn copy(@builtin(position) at: vec4f) -> @location(0) vec4f { return textureLoad(picture, vec2i(at.xy), 0); }`;

/** What the eye keeps of the pictures just gone: a picture is drawn into `moment`, and the light of all is summed up. */
export async function createEyeBlur(shared: WebGpuContext) {
  const { gpu } = shared.device,
    module = gpu.createShaderModule({ label: 'eye-blur', code }),
    layout = gpu.createBindGroupLayout({ entries: [{ binding: 0, visibility: 2, texture: {} }] }),
    share = { srcFactor: 'constant', dstFactor: 'one-minus-constant' } as const,
    pipeline = (blend?: GPUBlendState) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: 'corner' },
        fragment: {
          module,
          entryPoint: 'copy',
          targets: [{ format: composeSceneFormat, ...(blend && { blend }) }],
        },
      }),
    [add, show] = await Promise.all([pipeline({ color: share, alpha: share }), pipeline()]);
  let textures: readonly GPUTexture[] = [],
    groups: readonly GPUBindGroup[] = [];
  const drop = () => {
    const old = textures;
    shared.deferCleanup(() => old.forEach((one) => one.destroy()));
    textures = groups = [];
  };
  return {
    /** Takes one more picture. `follows`: how much of what is seen it makes up, 1 for all. */
    take(
      encoder: GPUCommandEncoder,
      [width, height]: readonly [number, number],
      follows: number,
      draw: (pass: GPURenderPassEncoder) => void,
    ) {
      const fresh = textures[0]?.width !== width || textures[0].height !== height;
      if (fresh) {
        drop();
        textures = ['moment', 'seen'].map((label) =>
          gpu.createTexture({ label, size: [width, height], format: composeSceneFormat, usage: 0x10 | 0x04 }),
        );
        groups = textures.map((one) =>
          gpu.createBindGroup({ layout, entries: [{ binding: 0, resource: one.createView() }] }),
        );
      }
      const into = (texture: GPUTexture, loadOp: GPULoadOp) =>
          encoder.beginRenderPass({
            colorAttachments: [
              { view: texture.createView(), loadOp, storeOp: 'store', clearValue: [0, 0, 0, 1] },
            ],
          }),
        one = into(textures[0]!, 'clear');
      draw(one);
      one.end();
      const all = into(textures[1]!, 'load'),
        part = fresh ? 1 : follows;
      all.setPipeline(add);
      all.setBlendConstant([part, part, part, part]);
      all.setBindGroup(0, groups[0]!);
      all.draw(3);
      all.end();
    },
    show(pass: GPURenderPassEncoder) {
      pass.setPipeline(show);
      pass.setBindGroup(0, groups[1]!);
      pass.draw(3);
    },
    /** Its memory goes once nothing needs it. */
    rest() {
      if (textures.length) {
        drop();
      }
    },
    dispose() {
      textures.forEach((one) => one.destroy());
    },
  };
}
