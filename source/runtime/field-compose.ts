import { bind, createBindGroupLayout, createSampler, type Texture } from 'vgpu/core';

import { sourceSrgbToLinear } from '../colors';
import bloomWgsl from '../fields/field-bloom.wgsl?raw';
import composeWgsl from '../fields/field-compose.wgsl?raw';
import { bloomSettings, bloomTintDefault, type LookSettings } from '../looks';
import type { OutputConfig, WebGpuContext } from './webgpu-context';

export const composeSceneFormat = 'rgba16float' satisfies GPUTextureFormat;

export type FieldComposeOptions = Readonly<{
  dither: boolean;
  bloom: boolean;
  /** HDR canvas only: how far over white color may go, as a multiple of white. */
  headroom: number;
  /** Sets the bloom radius, which is a fixed size on screen at any device pixel ratio. */
  devicePerCss: number;
  /** Bloom and brightness, resolved: they go to the shaders as uniforms, so a change never recompiles. */
  glow: Readonly<{
    line: number;
    field: number;
    threshold: number;
    spreadCss: number;
    /** Linear color the glow is multiplied by. */
    tint: readonly [number, number, number];
    brightness: number;
    brightnessBeforeBloom: boolean;
  }>;
}>;

/** The Look's bloom and brightness settings, with absent ones at their defaults. */
export function composeGlow(look: LookSettings): FieldComposeOptions['glow'] {
  const tint = look.bloomTint ?? bloomTintDefault;
  return {
    line: look.bloomLine ?? bloomSettings.line.value,
    field: look.bloomField ?? bloomSettings.field.value,
    threshold: look.bloomThreshold ?? bloomSettings.threshold.value,
    spreadCss: look.bloomSpread ?? bloomSettings.spread.value,
    tint: [1, 3, 5].map((at) => sourceSrgbToLinear(parseInt(tint.slice(at, at + 2), 16))) as [
      number,
      number,
      number,
    ],
    brightness: look.brightness ?? bloomSettings.brightness.value,
    brightnessBeforeBloom: look.brightnessAt === 'before',
  };
}

export type FieldCompose = Readonly<{
  /** The linear frame art draws into. Its contents last until the encode of the same submission. */
  scene(width: number, height: number): GPUTextureView;
  /** Encodes the scene into a target of the output format, replacing what it held. */
  encode(
    encoder: GPUCommandEncoder,
    target: GPUTexture,
    options: FieldComposeOptions,
    timestamps?: Readonly<{ bloom?: GPURenderPassTimestampWrites; encode?: GPURenderPassTimestampWrites }>,
  ): void;
  readonly stats: Readonly<{ sceneAllocations: number; bloomAllocations: number }>;
  dispose(): void;
}>;

/** The field-strength ramp from threshold to full. */
const fieldRamp = 0.5;
type Chain = Readonly<{ texture: Texture; whole: GPUTextureView; levels: readonly GPUTextureView[] }>;

/** One per renderer: a frame encodes within its own submission, so one scene frame and chain serve them all. */
export async function createFieldCompose(shared: WebGpuContext, output: OutputConfig): Promise<FieldCompose> {
  const format = output.format;
  const gpu = shared.device.gpu;
  const module = shared.device.createShader(composeWgsl).gpu,
    bloomModule = shared.device.createShader(bloomWgsl).gpu;
  const layout = createBindGroupLayout(shared.device, {
    entries: [
      bind.texture(0, 'fragment', { sampleType: 'float' }),
      bind.texture(1, 'fragment', { sampleType: 'float' }),
      bind.sampler(2, 'fragment', { type: 'filtering' }),
      bind.uniform(3, 'fragment', { minBindingSize: 48 }),
    ],
  });
  const bloomLayout = createBindGroupLayout(shared.device, {
    entries: [
      bind.texture(0, 'fragment', { sampleType: 'float' }),
      bind.sampler(1, 'fragment', { type: 'filtering' }),
      bind.uniform(2, 'fragment', { minBindingSize: 48 }),
    ],
  });
  const bilinear = createSampler(shared.device, { magFilter: 'linear', minFilter: 'linear' });
  const encodes = (dither: boolean, bloom: boolean) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'compose_vertex' },
      fragment: {
        module,
        entryPoint: 'compose_fragment',
        targets: [{ format }],
        constants: {
          dither: dither ? 1 : 0,
          bloom: bloom ? 1 : 0,
          p3: output.colorSpace === 'display-p3' ? 1 : 0,
          hdr: format === 'rgba16float' ? 1 : 0,
        },
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
  const bloomStep = (entryPoint: string, blend?: GPUBlendState) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [bloomLayout] }),
      vertex: { module: bloomModule, entryPoint: 'bloom_vertex' },
      fragment: {
        module: bloomModule,
        entryPoint,
        targets: [{ format: composeSceneFormat, ...(blend ? { blend } : {}) }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
  const add = { srcFactor: 'one', dstFactor: 'one', operation: 'add' } as const;
  const [plain, dithered, glowing, glowingDithered, prefilter, down, up] = await Promise.all([
    encodes(false, false),
    encodes(true, false),
    encodes(false, true),
    encodes(true, true),
    bloomStep('bloom_prefilter'),
    bloomStep('bloom_down'),
    bloomStep('bloom_up', { color: add, alpha: add }),
  ]);
  const paramsBuffer = shared.device.createBuffer({ size: 48, usage: ['uniform', 'copy_dst'] }),
    params = paramsBuffer.gpu;
  const unlit = shared.device.createTexture({
    kind: '2d',
    size: [1, 1],
    format: composeSceneFormat,
    usage: ['texture_binding'],
  });
  const unlitView = unlit.gpu.createView();
  let frame: Texture | undefined, view: GPUTextureView | undefined, chain: Chain | undefined;
  const stats = { sceneAllocations: 0, bloomAllocations: 0 };
  // Keyed by the views they bind, so both empty when a frame or chain they name is replaced.
  const stepGroups = new Map<GPUTextureView, GPUBindGroup>(),
    encodeGroups = new Map<GPUTextureView, GPUBindGroup>();
  const forgetGroups = () => {
    stepGroups.clear();
    encodeGroups.clear();
  };
  const retire = (texture: Texture | undefined) => {
    if (texture) {
      shared.deferCleanup(() => texture.destroy());
    }
  };
  const bloomChain = (width: number, height: number, radius: number): Chain => {
    const baseWidth = Math.max(1, Math.ceil(width / 2)),
      baseHeight = Math.max(1, Math.ceil(height / 2));
    const levels = Math.max(
      1,
      Math.min(Math.round(Math.log2(radius)), Math.floor(Math.log2(Math.min(baseWidth, baseHeight))) + 1),
    );
    if (
      chain?.texture.gpu.width !== baseWidth ||
      chain.texture.gpu.height !== baseHeight ||
      chain.levels.length !== levels
    ) {
      retire(chain?.texture);
      forgetGroups();
      const texture = shared.device.createTexture({
        kind: '2d',
        size: [baseWidth, baseHeight],
        format: composeSceneFormat,
        mipLevelCount: levels,
        usage: ['render_attachment', 'texture_binding'],
      });
      chain = {
        texture,
        whole: texture.gpu.createView(),
        levels: Array.from({ length: levels }, (_, baseMipLevel) =>
          texture.gpu.createView({ baseMipLevel, mipLevelCount: 1 }),
        ),
      };
      stats.bloomAllocations++;
    }
    return chain;
  };
  const step = (
    encoder: GPUCommandEncoder,
    pipeline: GPURenderPipeline,
    source: GPUTextureView,
    target: GPUTextureView,
    loadOp: GPULoadOp,
    timestampWrites?: GPURenderPassTimestampWrites,
  ) => {
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target, loadOp, storeOp: 'store' }],
      ...(timestampWrites ? { timestampWrites } : {}),
    });
    pass.setPipeline(pipeline);
    let group = stepGroups.get(source);
    if (!group) {
      group = gpu.createBindGroup({
        layout: bloomLayout,
        entries: [
          { binding: 0, resource: source },
          { binding: 1, resource: bilinear },
          { binding: 2, resource: { buffer: params } },
        ],
      });
      stepGroups.set(source, group);
    }
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  };
  return {
    stats,
    scene(width, height) {
      if (frame?.gpu.width !== width || frame.gpu.height !== height) {
        retire(frame);
        forgetGroups();
        frame = shared.device.createTexture({
          kind: '2d',
          size: [width, height],
          format: composeSceneFormat,
          usage: ['render_attachment', 'texture_binding'],
        });
        view = frame.gpu.createView();
        stats.sceneAllocations++;
      }
      return view!;
    },
    encode(encoder, target, { dither, bloom, devicePerCss, headroom, glow: look }, timestamps) {
      const after = look.brightnessBeforeBloom ? 1 : look.brightness;
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          look.line,
          look.field,
          look.threshold,
          look.threshold + fieldRamp,
          ...look.tint,
          after,
          look.brightnessBeforeBloom ? look.brightness : 1,
          headroom,
          0,
          0,
        ]),
      );
      let glow = unlitView;
      if (bloom) {
        const { whole, levels } = bloomChain(
          frame!.gpu.width,
          frame!.gpu.height,
          look.spreadCss * devicePerCss,
        );
        // One span over the chain: the first pass opens it and the last closes it.
        const writes = timestamps?.bloom,
          steps = levels.length * 2 - 1;
        let taken = 0;
        const span = (): GPURenderPassTimestampWrites | undefined => {
          const at = taken++;
          if (!writes || (at !== 0 && at !== steps - 1)) {
            return undefined;
          }
          return {
            querySet: writes.querySet,
            ...(at === 0 ? { beginningOfPassWriteIndex: writes.beginningOfPassWriteIndex } : {}),
            ...(at === steps - 1 ? { endOfPassWriteIndex: writes.endOfPassWriteIndex } : {}),
          };
        };
        step(encoder, prefilter, view!, levels[0], 'clear', span());
        for (let level = 1; level < levels.length; level++) {
          step(encoder, down, levels[level - 1], levels[level], 'clear', span());
        }
        for (let level = levels.length - 2; level >= 0; level--) {
          step(encoder, up, levels[level + 1], levels[level], 'load', span());
        }
        glow = whole;
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
        ...(timestamps?.encode ? { timestampWrites: timestamps.encode } : {}),
      });
      pass.setPipeline(bloom ? (dither ? glowingDithered : glowing) : dither ? dithered : plain);
      let group = encodeGroups.get(glow);
      if (!group) {
        group = gpu.createBindGroup({
          layout,
          entries: [
            { binding: 0, resource: view! },
            { binding: 1, resource: glow },
            { binding: 2, resource: bilinear },
            { binding: 3, resource: { buffer: params } },
          ],
        });
        encodeGroups.set(glow, group);
      }
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
    },
    dispose() {
      retire(frame);
      retire(chain?.texture);
      retire(unlit);
      paramsBuffer.destroy();
      frame = view = chain = undefined;
    },
  };
}
