import { bind, createBindGroupLayout, createSampler, type Texture } from 'vgpu/core';

import { sourceSrgbToLinear } from '../colors';
import countrysideWgsl from '../fields/countryside.wgsl?raw';
import airWgsl from '../fields/field-air.wgsl?raw';
import blastWgsl from '../fields/field-blast.wgsl?raw';
import boomWgsl from '../fields/field-boom.wgsl?raw';
import bubbleWgsl from '../fields/field-bubble.wgsl?raw';
import bulletWgsl from '../fields/field-bullet.wgsl?raw';
import campfireWgsl from '../fields/field-campfire.wgsl?raw';
import districtWgsl from '../fields/field-district.wgsl?raw';
import lightningWgsl from '../fields/field-lightning.wgsl?raw';
import radarWgsl from '../fields/field-radar.wgsl?raw';
import thunderWgsl from '../fields/field-thunder.wgsl?raw';
import tubeWgsl from '../fields/field-tube.wgsl?raw';
import fogWgsl from '../fields/fog.wgsl?raw';
import pushColoursWgsl from '../fields/push-colours.wgsl?raw';
import tiltPlaceWgsl from '../fields/tilt-place.wgsl?raw';
import { districtSteps } from '../model/district-scene';
import { reliefColumns } from '../model/view-tilt';
import type { ViewTransform } from '../model/view-transform';
import { airShowsWord, laidUnder, type AirKind, type AirPicture } from './air-pictures';
import { composeSceneFormat } from './field-compose';
import { reliefFormat, tiltDepthFormat, tiltSamples, tiltUniformBytes } from './field-tilt';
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
  /** Where the picture has heights of its own: draws them for the tilted view, then the walls that stand on it. */
  stand?: Readonly<{
    heights(pass: GPURenderPassEncoder, common: GPUBindGroup): void;
    walls(pass: GPURenderPassEncoder, common: GPUBindGroup, tilt: GPUBuffer): void;
  }>;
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
      /** That has sharp edges and is drawn once, so in every pixel even of a very fine screen. */
      fine?: true;
      light?: readonly [string, string];
      /** How far fronts still have to come, on the light's texels, from what the picture says alone. */
      ahead?: string;
      /**
       * In place of that: land that runs past, kept on strips that repeat; so many world units wide and high in all. They
       * are drawn anew only where a pixel of the view takes another length.
       */
      strips?: Readonly<{ entry: string; wide: number; high: number }>;
      /** Pictures of `ahead`, one under the other, 1 where not said. */
      aheads?: number;
      /** Cells along a texel of the light, 32 where not said. */
      lightCells?: number;
      /**
       * What stands near, drawn once like the backdrop but in every pixel; both are then kept while the view moves.
       */
      land?: string;
      /** From which to before which of the things say where that stands. */
      stands?: readonly [from: number, to: number];
      /** How many of those, the first, only the backdrop shows: the land is kept while they move. */
      aloft?: number;
      /**
       * Times a scene second that the air is drawn anew while no light falls on it: that of things 2 to 5, their last
       * number. Every frame where not said.
       */
      drifts?: number;
      air?: string;
      /** Scene seconds fog takes to form and to vanish; 0 where the air runs through the picture and brings it along. */
      fog?: number;
      /** The entries of its heights and of its walls, and the most vertices those have. */
      stand?: Readonly<{ heights: string; walls: readonly [string, string]; vertices: number }>;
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
  district: {
    wgsl: [
      blastWgsl,
      tiltPlaceWgsl,
      `const DISTRICT_COLUMNS = ${reliefColumns}.0;`,
      `const DISTRICT_STEPS = vec3f(${districtSteps.map(({ from }) => from).join()});`,
      ...districtSteps.map(
        ({ colour }, k) =>
          `const DISTRICT_COLOUR_${k} = vec3f(${[1, 3, 5].map((at) => sourceSrgbToLinear(parseInt(colour.slice(at, at + 2), 16))).join()});`,
      ),
      districtWgsl,
    ].join('\n'),
    backdrop: 'district_backdrop',
    light: ['blast_light', 'blast_soft'],
    // Two triangles for each side of up to 12 houses.
    stand: {
      heights: 'district_heights',
      walls: ['district_wall_vertex', 'district_wall_fragment'],
      vertices: 288,
    },
  },
  tube: { wgsl: tubeWgsl, backdrop: 'tube_backdrop' },
  bullet: { wgsl: bulletWgsl, air: 'bullet_air' },
  thunder: {
    wgsl: thunderWgsl,
    gather: 'thunder_gather',
    backdrop: 'thunder_backdrop',
    light: ['thunder_tiles', 'thunder_around'],
    ahead: 'thunder_ahead',
    // THUNDER_WAYS in its shader.
    aheads: 6,
    // THUNDER_TILE in its shader.
    lightCells: 4,
    land: 'thunder_land',
    stands: [10, 12],
    // Its cloud goes by some 4 pixels a second.
    drifts: 10,
    air: 'thunder_air',
  },
  radar: { wgsl: radarWgsl, gather: 'radar_gather' },
  lightning: {
    wgsl: `${countrysideWgsl}\n${lightningWgsl}`,
    gather: 'lightning_gather',
    backdrop: 'lightning_sky',
    land: 'lightning_land',
    stands: [0, 5],
    aloft: 1,
  },
  boom: {
    wgsl: `${countrysideWgsl}\n${boomWgsl}`,
    backdrop: 'boom_backdrop',
    // BOOM_WIDE and BOOM_HIGH in its shader.
    strips: { entry: 'boom_strips', wide: 2.76, high: 0.6 },
    air: 'boom_air',
    fog: 0,
  },
  campfire: {
    wgsl: `${countrysideWgsl}\n${campfireWgsl}`,
    gather: 'campfire_gather',
    backdrop: 'campfire_backdrop',
    fine: true,
    light: ['campfire_light', 'campfire_soft'],
  },
  bubble: { wgsl: bubbleWgsl, air: 'bubble_air' },
};
/** Bytes before what tells how the still parts lie: four rows and then the things of field-air.wgsl. */
const thingsEnd = 1792,
  uniformBytes = thingsEnd + 32;
/** Milliseconds a view must rest before what was kept while it moved is drawn afresh in full. */
const restsAfter = 150;
/** The pixels of a view past which what lies behind is drawn with half of them each way: a 4K screen's 8.3 million do. */
const finePixels = 6e6;
/** What strips grow by in pixels, so that a slow zoom draws them seldom, and the widest that every graphics card takes. */
const stripStep = 1024,
  stripMost = 8192;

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
      fine,
      light: lightEntries,
      ahead: aheadEntry,
      aheads = 1,
      strips,
      lightCells = 32,
      land: landEntry,
      stands: standing = [0, 0],
      aloft = 0,
      drifts = 0,
      air: airEntry,
      fog: fogTime,
      stand,
    } = pictures[kind];
  const uniform = bind.uniform(8, 'vertex|fragment', { minBindingSize: uniformBytes }),
    texture = (binding: number) => bind.texture(binding, 'fragment', { sampleType: 'float' }),
    sampler = bind.sampler(11, 'fragment', { type: 'filtering' }),
    words = bind.readonlyStorage(9, 'fragment', { minBindingSize: 4 }),
    wordsLayout = createBindGroupLayout(shared.device, { entries: [uniform, words] }),
    stateLayout = createBindGroupLayout(shared.device, { entries: [uniform, texture(10), sampler] }),
    layout = createBindGroupLayout(shared.device, {
      entries: [uniform, words, texture(10), sampler, texture(12), texture(13), texture(14), texture(15)],
    });
  const bilinear = createSampler(shared.device, { magFilter: 'linear', minFilter: 'linear' });
  const module = shared.device.createShader(
    `${viewWgsl}\n${fogWgsl}\n${pushColoursWgsl}\n${airWgsl}\n${wgsl}`,
  ).gpu;
  const pipeline = (entryPoint: string, group: GPUBindGroupLayout, target: GPUColorTargetState) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, group] }),
      vertex: { module, entryPoint: 'air_vertex' },
      fragment: { module, entryPoint, targets: [target] },
    });
  const plain = { format: composeSceneFormat } as const,
    towards = { srcFactor: 'constant', dstFactor: 'one-minus-constant' } as const;
  const [draw, gather, backdropDraw, light, soften, airDraw, condense, landDraw, aheadDraw, stripsDraw] =
    await Promise.all([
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
      lightEntries && pipeline(lightEntries[0], layout, plain),
      lightEntries && pipeline(lightEntries[1], stateLayout, plain),
      airEntry && pipeline(airEntry, layout, plain),
      fogTime !== undefined &&
        pipeline('air_condense', stateLayout, { ...plain, blend: { color: towards, alpha: towards } }),
      landEntry && pipeline(landEntry, wordsLayout, plain),
      aheadEntry && pipeline(aheadEntry, wordsLayout, plain),
      strips && pipeline(strips.entry, wordsLayout, plain),
    ]);
  const tiltLayout =
      stand &&
      createBindGroupLayout(shared.device, {
        entries: [bind.uniform(0, 'vertex', { minBindingSize: tiltUniformBytes })],
      }),
    [heightsDraw, wallsDraw] = await Promise.all([
      stand && pipeline(stand.heights, layout, { format: reliefFormat }),
      stand &&
        tiltLayout &&
        gpu.createRenderPipelineAsync({
          layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, layout, tiltLayout] }),
          vertex: { module, entryPoint: stand.walls[0] },
          fragment: { module, entryPoint: stand.walls[1], targets: [plain] },
          depthStencil: { format: tiltDepthFormat, depthWriteEnabled: true, depthCompare: 'less' },
          multisample: { count: tiltSamples },
        }),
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
    ahead: Texture;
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
    // For a picture with land: the view its still parts were drawn for, how many pixels one of theirs takes and what stood
    // where; then the last view and scene time, and since when that view rests.
    still: Readonly<{ view: ViewTransform; coarse: 1 | 2; stands: string }> | undefined,
    // How coarse the land is, and what it was drawn for.
    land: Readonly<{ coarse: number; name: string }> = { coarse: 1, name: '' },
    last: Readonly<{ view: string; time: number; since: number }> | undefined,
    // The view and the moment that the kept air was drawn for.
    aired = '',
    // The air the fog has followed so far, and until when.
    fogged: Readonly<{ outputs: GPUBuffer; fog: Texture; humidity: number; time: number }> | undefined;
  /**
   * How coarse to draw the still parts now, 0 to go on with those there are: while the view moves they are only laid under
   * it, and drawn with half the pixels each way where that leaves too much bare or a mountain moves.
   */
  const stillFor = (view: ViewTransform, { things, ground, time }: AirPicture): 0 | 1 | 2 => {
    const name = JSON.stringify(view),
      now = performance.now(),
      stands = JSON.stringify([ground, things.slice(...standing)]),
      // A scene that stands still draws no later frame that could make up for a coarse one.
      halted = last?.time === time;
    last = { view: name, time, since: last?.view === name && still?.stands === stands ? last.since : now };
    const fits = still?.stands === stands && laidUnder(still.view, view),
      settled = still?.coarse === 1 && still.stands === stands && JSON.stringify(still.view) === name;
    const coarse = !still || halted || now - last.since > restsAfter ? (settled ? 0 : 1) : fits ? 0 : 2;
    if (coarse) {
      still = { view, coarse, stands };
    }
    return coarse;
  };
  return {
    prepare(encoder, common, picture, outputs, view) {
      const { x, y, things } = picture,
        { width, height } = view.raster,
        // What else lies behind is soft: a front is a few cells wide. On a very fine screen half its pixels do.
        shrink = !fine && width * height > finePixels ? 2 : 1,
        half: readonly [number, number] = [Math.ceil(width / shrink), Math.ceil(height / shrink)],
        lit: readonly [number, number] = light
          ? [Math.ceil(x[3] / lightCells), Math.ceil(y[3] / lightCells)]
          : [1, 1],
        across =
          strips &&
          Math.min(
            stripMost,
            stripStep *
              Math.ceil((strips.wide * view.pixelsPerWorld * width) / view.raster.cssWidth / stripStep),
          ),
        strip: readonly [number, number] = across
          ? [across, Math.ceil((across * strips.high) / strips.wide)]
          : [1, 1];
      const redrawn = landDraw && stillFor(view, picture),
        laid = (still && laidUnder(still.view, view)) ?? { scale: 1, x: 0, y: 0 };
      let relaid = 0;
      if (redrawn) {
        const name = JSON.stringify([view, picture.ground, things.slice(standing[0] + aloft, standing[1])]);
        if (!aloft || land.coarse > 1 || land.name !== name) {
          relaid = redrawn;
          land = { coarse: redrawn, name };
        }
      }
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
      new Float32Array(bytes, thingsEnd).set([
        laid.scale,
        laid.x,
        laid.y,
        still?.coarse ?? 1,
        picture.time,
        land.coarse,
        ...strip,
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
      const fill = (
        target: Texture,
        pipe: GPURenderPipeline,
        group: GPUBindGroup,
        share?: number,
        coarse = 1,
      ) => {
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
        if (coarse > 1) {
          pass.setViewport(0, 0, target.gpu.width / coarse, target.gpu.height / coarse, 0, 1);
        }
        if (share !== undefined) {
          pass.setBlendConstant([share, share, share, share]);
        }
        pass.setBindGroup(0, common);
        pass.setBindGroup(1, group);
        pass.draw(3);
        pass.end();
      };
      const next = {
        outputs,
        state: sized(kept?.state, [x[3], y[3]]),
        backdrop: sized(kept?.backdrop, backdropDraw ? half : [1, 1]),
        light: sized(kept?.light, lit),
        soft: sized(kept?.soft, lit),
        ahead: sized(kept?.ahead, aheadDraw ? [lit[0], aheads * lit[1]] : strip),
        air: sized(kept?.air, airDraw ? half : [1, 1]),
        // The land takes the place of the fog, which no picture has with it.
        fog: sized(kept?.fog, condense ? [x[3], y[3]] : landDraw ? [width, height] : [1, 1]),
      };
      if (
        outputs !== kept?.outputs ||
        next.state !== kept.state ||
        next.backdrop !== kept.backdrop ||
        next.light !== kept.light ||
        next.soft !== kept.soft ||
        next.ahead !== kept.ahead ||
        next.air !== kept.air ||
        next.fog !== kept.fog
      ) {
        if (stripsDraw && next.ahead !== kept?.ahead) {
          fill(next.ahead, stripsDraw, source.group);
        }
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
                image(13, light ? next.soft : next.backdrop),
                image(14, next.fog),
                image(15, next.ahead),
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
      const same = !!all && all === shown,
        flash = things.slice(2, 6).some(([, , , light]) => light > 0.002),
        tick = JSON.stringify([view, flash || Math.floor(picture.time * drifts)]),
        // The cloud stays as it is while only the sound runs on; `all` is empty once its targets are new.
        airs = !drifts || flash || redrawn || !shown || tick !== aired;
      if (same && !airs) {
        return;
      }
      shown = all;
      aired = tick;
      if (redrawn && backdropDraw) {
        fill(next.backdrop, backdropDraw, source.group, undefined, redrawn);
        if (relaid) {
          fill(next.fog, landDraw, source.group, undefined, relaid);
        }
      }
      if (same) {
        if (airDraw) {
          fill(next.air, airDraw, kept!.behind);
        }
        return;
      }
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
        fill(next.light, light, kept!.behind);
        fill(next.soft, soften, kept!.fromLight);
      }
      if (aheadDraw) {
        fill(next.ahead, aheadDraw, source.group);
      }
      if (backdropDraw && !landDraw) {
        const at = JSON.stringify([
          view,
          picture.ground,
          kind === 'tube' ? things[0] : kind === 'district' && things,
        ]);
        if (at !== drawn) {
          drawn = at;
          fill(next.backdrop, backdropDraw, source.group);
        }
      }
      if (airDraw && airs) {
        fill(next.air, airDraw, kept!.behind);
      }
    },
    draw(pass) {
      pass.setPipeline(draw);
      pass.setBindGroup(1, kept!.group);
      pass.draw(3);
    },
    ...(stand &&
      heightsDraw &&
      wallsDraw &&
      tiltLayout && {
        stand: {
          heights(pass: GPURenderPassEncoder, common: GPUBindGroup) {
            pass.setPipeline(heightsDraw);
            pass.setBindGroup(0, common);
            pass.setBindGroup(1, kept!.group);
            pass.draw(3);
          },
          walls(pass: GPURenderPassEncoder, common: GPUBindGroup, tilt: GPUBuffer) {
            pass.setPipeline(wallsDraw);
            pass.setBindGroup(0, common);
            pass.setBindGroup(1, kept!.group);
            pass.setBindGroup(
              2,
              gpu.createBindGroup({
                layout: tiltLayout,
                entries: [{ binding: 0, resource: { buffer: tilt } }],
              }),
            );
            pass.draw(stand.vertices);
          },
        },
      }),
    dispose() {
      params.destroy();
      [kept?.state, kept?.backdrop, kept?.light, kept?.soft, kept?.ahead, kept?.air, kept?.fog].forEach(
        (item) => item?.destroy(),
      );
    },
  };
}
