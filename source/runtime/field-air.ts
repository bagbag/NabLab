import { bind, createBindGroupLayout, createSampler, type Texture } from 'vgpu/core';

import airWgsl from '../fields/field-air.wgsl?raw';
import blastWgsl from '../fields/field-blast.wgsl?raw';
import boomWgsl from '../fields/field-boom.wgsl?raw';
import bubbleWgsl from '../fields/field-bubble.wgsl?raw';
import bulletWgsl from '../fields/field-bullet.wgsl?raw';
import radarWgsl from '../fields/field-radar.wgsl?raw';
import thunderWgsl from '../fields/field-thunder.wgsl?raw';
import tubeWgsl from '../fields/field-tube.wgsl?raw';
import fogWgsl from '../fields/fog.wgsl?raw';
import type { ViewTransform } from '../model/view-transform';
import { airShowsWord, type AirKind, type AirPicture } from './air-pictures';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

export type FieldAir = Readonly<{
  /** `common` is the view's group 0. */
  prepare(
    encoder: GPUCommandEncoder,
    common: GPUBindGroup,
    picture: AirPicture,
    outputs: GPUBuffer,
    view: ViewTransform,
  ): void;
  /** Draws the prepared picture, which covers the view. Group 0 is the view. */
  draw(pass: GPURenderPassEncoder): void;
  dispose(): void;
}>;

/**
 * Per picture its shader, and the entries that draw what stands still behind the gas, the light the gas gives off (for
 * thunder how strong the sound is all around) and the gas itself, over which the picture then draws what is sharp.
 */
const pictures: Readonly<
  Record<
    AirKind,
    Readonly<{
      wgsl: string;
      gather?: string;
      backdrop?: string;
      light?: readonly [string, string];
      air?: string;
      /** Scene seconds fog takes to form and to vanish; 0 where the air runs through the picture and brings it along. */
      fog?: number;
    }>
  >
> = {
  blast: {
    wgsl: blastWgsl,
    backdrop: 'blast_backdrop',
    light: ['blast_light', 'blast_soft'],
    air: 'blast_air',
    // Some 15 ms of life.
    fog: 0.33,
  },
  tube: { wgsl: tubeWgsl, backdrop: 'tube_backdrop' },
  bullet: { wgsl: bulletWgsl, air: 'bullet_air' },
  thunder: {
    wgsl: thunderWgsl,
    gather: 'thunder_gather',
    backdrop: 'thunder_backdrop',
    light: ['thunder_tiles', 'thunder_around'],
    air: 'thunder_air',
  },
  radar: { wgsl: radarWgsl, gather: 'radar_gather' },
  boom: { wgsl: boomWgsl, air: 'boom_air', fog: 0 },
  bubble: { wgsl: bubbleWgsl, air: 'bubble_air' },
};
const uniformBytes = 192;
/** Cells along a texel of the light. */
const lightCells = 32;
/** The pixels of a view past which what lies behind is drawn with half of them each way: a 4K screen's 8.3 million do. */
const finePixels = 6e6;

/** Built on first use, as `createFieldCaustics` is; one per kind of picture. */
export async function createFieldAir(
  shared: WebGpuContext,
  commonLayout: GPUBindGroupLayout,
  viewWgsl: string,
  kind: AirKind,
): Promise<FieldAir> {
  const gpu = shared.device.gpu,
    {
      wgsl,
      gather: gatherEntry = 'air_gather',
      backdrop: backdropEntry,
      light: lightEntries,
      air: airEntry,
      fog: fogTime,
    } = pictures[kind];
  const uniform = bind.uniform(8, 'fragment', { minBindingSize: uniformBytes }),
    texture = (binding: number) => bind.texture(binding, 'fragment', { sampleType: 'float' }),
    sampler = bind.sampler(11, 'fragment', { type: 'filtering' }),
    words = bind.readonlyStorage(9, 'fragment', { minBindingSize: 4 }),
    wordsLayout = createBindGroupLayout(shared.device, { entries: [uniform, words] }),
    stateLayout = createBindGroupLayout(shared.device, { entries: [uniform, texture(10), sampler] }),
    layout = createBindGroupLayout(shared.device, {
      entries: [uniform, words, texture(10), sampler, texture(12), texture(13), texture(14)],
    });
  const bilinear = createSampler(shared.device, { magFilter: 'linear', minFilter: 'linear' });
  const module = shared.device.createShader(`${viewWgsl}\n${fogWgsl}\n${airWgsl}\n${wgsl}`).gpu;
  const pipeline = (entryPoint: string, group: GPUBindGroupLayout, target: GPUColorTargetState) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, group] }),
      vertex: { module, entryPoint: 'air_vertex' },
      fragment: { module, entryPoint, targets: [target] },
    });
  const plain = { format: composeSceneFormat } as const,
    towards = { srcFactor: 'constant', dstFactor: 'one-minus-constant' } as const;
  const [draw, gather, backdropDraw, light, soften, airDraw, condense] = await Promise.all([
    pipeline(`${kind}_picture`, layout, {
      ...plain,
      // The frame keeps its alpha, which bloom reads as line emission.
      blend: {
        color: { srcFactor: 'one', dstFactor: 'zero' },
        alpha: { srcFactor: 'zero', dstFactor: 'one' },
      },
    }),
    pipeline(gatherEntry, wordsLayout, plain),
    backdropEntry && pipeline(backdropEntry, wordsLayout, plain),
    lightEntries && pipeline(lightEntries[0], stateLayout, plain),
    lightEntries && pipeline(lightEntries[1], stateLayout, plain),
    airEntry && pipeline(airEntry, layout, plain),
    fogTime !== undefined &&
      pipeline('air_condense', stateLayout, { ...plain, blend: { color: towards, alpha: towards } }),
  ]);
  const params = shared.device.createBuffer({ size: uniformBytes, usage: ['uniform', 'copy_dst'] });
  const sized = (old: Texture | undefined, size: readonly [number, number]) => {
    if (old?.gpu.width === size[0] && old.gpu.height === size[1]) {
      return old;
    }
    if (old) {
      shared.deferCleanup(() => old.destroy());
    }
    return shared.device.createTexture({
      kind: '2d',
      size,
      format: composeSceneFormat,
      usage: ['render_attachment', 'texture_binding'],
    });
  };
  const own = { binding: 8, resource: { buffer: params.gpu } };
  type Kept = Readonly<{
    outputs: GPUBuffer;
    state: Texture;
    backdrop: Texture;
    light: Texture;
    soft: Texture;
    air: Texture;
    fog: Texture;
    fromState: GPUBindGroup;
    fromLight: GPUBindGroup;
    behind: GPUBindGroup;
    group: GPUBindGroup;
  }>;
  let source: Readonly<{ outputs: GPUBuffer; group: GPUBindGroup }> | undefined,
    kept: Kept | undefined,
    // The view the backdrop was drawn for, and what all the rest was.
    drawn = '',
    shown = '',
    // The air the fog has followed so far, and until when.
    fogged: Readonly<{ outputs: GPUBuffer; fog: Texture; humidity: number; time: number }> | undefined;
  return {
    prepare(encoder, common, picture, outputs, view) {
      const { x, y, things } = picture,
        { width, height } = view.raster,
        // What lies behind is soft: a front is a few cells wide. On a very fine screen half its pixels do.
        shrink = width * height > finePixels ? 2 : 1,
        half: readonly [number, number] = [Math.ceil(width / shrink), Math.ceil(height / shrink)],
        lit: readonly [number, number] = light
          ? [Math.ceil(x[3] / lightCells), Math.ceil(y[3] / lightCells)]
          : [1, 1];
      const bytes = new ArrayBuffer(uniformBytes);
      new Float32Array(bytes).set([
        ...x,
        ...y,
        0,
        0,
        picture.density,
        picture.pressure,
        picture.ground,
        airShowsWord(picture.shows),
        width / half[0],
        height / half[1],
        ...things.flat(),
      ]);
      new Uint32Array(bytes, 32, 2).set(picture.words);
      gpu.queue.writeBuffer(params.gpu, 0, bytes);
      if (source?.outputs !== outputs) {
        source = {
          outputs,
          group: gpu.createBindGroup({
            layout: wordsLayout,
            entries: [own, { binding: 9, resource: { buffer: outputs } }],
          }),
        };
      }
      const next = {
        outputs,
        state: sized(kept?.state, [x[3], y[3]]),
        backdrop: sized(kept?.backdrop, backdropDraw ? half : [1, 1]),
        light: sized(kept?.light, lit),
        soft: sized(kept?.soft, lit),
        air: sized(kept?.air, airDraw ? half : [1, 1]),
        fog: sized(kept?.fog, condense ? [x[3], y[3]] : [1, 1]),
      };
      if (
        outputs !== kept?.outputs ||
        next.state !== kept.state ||
        next.backdrop !== kept.backdrop ||
        next.light !== kept.light ||
        next.soft !== kept.soft ||
        next.air !== kept.air ||
        next.fog !== kept.fog
      ) {
        const image = (binding: number, item: Texture) => ({ binding, resource: item.gpu.createView() }),
          linear = { binding: 11, resource: bilinear },
          reads = (item: Texture) =>
            gpu.createBindGroup({ layout: stateLayout, entries: [own, image(10, item), linear] }),
          before = (behind: Texture) =>
            gpu.createBindGroup({
              layout,
              entries: [
                own,
                { binding: 9, resource: { buffer: outputs } },
                image(10, next.state),
                linear,
                image(12, behind),
                image(13, next.soft),
                image(14, next.fog),
              ],
            });
        kept = {
          ...next,
          fromState: reads(next.state),
          fromLight: reads(next.light),
          behind: before(next.backdrop),
          group: before(airDraw ? next.air : next.backdrop),
        };
        drawn = shown = '';
      }
      // Fog goes on changing by itself.
      const all =
        picture.state === undefined || condense ? '' : JSON.stringify([view, { ...picture, time: 0 }]);
      if (all && all === shown) {
        return;
      }
      shown = all;
      const fill = (target: Texture, pipe: GPURenderPipeline, group: GPUBindGroup, share?: number) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: target.gpu.createView(),
              loadOp: share === undefined ? 'clear' : 'load',
              storeOp: 'store',
            },
          ],
        });
        pass.setPipeline(pipe);
        if (share !== undefined) {
          pass.setBlendConstant([share, share, share, share]);
        }
        pass.setBindGroup(0, common);
        pass.setBindGroup(1, group);
        pass.draw(3);
        pass.end();
      };
      fill(next.state, gather, source.group);
      if (condense) {
        const now = { outputs, fog: next.fog, humidity: things[2][0], time: picture.time },
          follows =
            fogTime &&
            fogged?.outputs === outputs &&
            fogged.fog === next.fog &&
            fogged.humidity === now.humidity &&
            now.time >= fogged.time;
        // A paused scene keeps its fog; new humidity shows at once.
        fill(
          next.fog,
          condense,
          kept!.fromState,
          follows ? 1 - Math.exp((fogged!.time - now.time) / fogTime) : 1,
        );
        fogged = now;
      }
      if (light && soften) {
        fill(next.light, light, kept!.fromState);
        fill(next.soft, soften, kept!.fromLight);
      }
      if (backdropDraw) {
        const at = JSON.stringify([view, picture.ground, kind === 'tube' && things[0]]);
        if (at !== drawn) {
          drawn = at;
          fill(next.backdrop, backdropDraw, source.group);
        }
      }
      if (airDraw) {
        fill(next.air, airDraw, kept!.behind);
      }
    },
    draw(pass) {
      pass.setPipeline(draw);
      pass.setBindGroup(1, kept!.group);
      pass.draw(3);
    },
    dispose() {
      params.destroy();
      [kept?.state, kept?.backdrop, kept?.light, kept?.soft, kept?.air, kept?.fog].forEach((item) =>
        item?.destroy(),
      );
    },
  };
}
