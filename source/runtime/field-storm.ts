import fieldWgsl from '../fields/field-storm.wgsl?raw';
import wavesWgsl from '../fields/rain-waves.wgsl?raw';
import skyWgsl from '../fields/rain.wgsl?raw';
import cloudWgsl from '../fields/storm-cloud.wgsl?raw';
import houseWgsl from '../fields/storm-house.wgsl?raw';
import landWgsl from '../fields/storm-land.wgsl?raw';
import townWgsl from '../fields/storm-town.wgsl?raw';
import viewWgsl from '../fields/storm-view.wgsl?raw';
import { rainColours, rainKm, rainSlant } from '../model/rain';
import { stormClouds, stormTown, type StormCloud } from '../model/rain-storm';
import { clearEdges, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { linear, windColoursWgsl, type FieldRain } from './field-rain';
import { createFieldRainClose } from './field-rain-close';
import { houseKindsWgsl, type StormPicture } from './rain-storm';
import type { WebGpuContext } from './webgpu-context';

/** Up to this width the land's sheet has all pixels of the picture across, and half of them above. */
const sharpest = 2560;
const fogSize = 96,
  lightSize = [48, 48, 32] as const,
  shadeSize = 192;
/** Height to height on the screen, against a km from north to south. */
const upright = Math.sqrt(1 - rainSlant ** 2);

/** `rain_soft(mm)`: the map's colours for an amount of rain, run into each other, and `a` 0 for none. */
const softWgsl = () => {
  const [[least, first], ...others] = rainColours,
    light = (hex: string) => `vec3f(${linear(hex).join(', ')})`,
    log = Math.log2;
  return `fn rain_soft(mm: f32) -> vec4f {
  let x = log2(max(mm, 0.01));
  var colour = ${light(first)};
${others.map(([from, hex]) => `  colour = mix(colour, ${light(hex)}, smoothstep(${log(from) - 0.3}, ${log(from) + 0.3}, x));`).join('\n')}
  return vec4f(colour, smoothstep(${log(least) - 0.8}, ${log(least) + 0.5}, x));
}`;
};
/** The box around all clouds in km: east, south and up. */
function boxOf(clouds: readonly StormCloud[]) {
  const sides = clouds.map(({ east, south, wide, top, anvil }) => {
    const far = wide * (1.1 + 0.6 * anvil);
    return [
      [east - far, south - far],
      [east + far + 0.6 * anvil * wide, south + far, 1.12 * top],
    ] as const;
  });
  return {
    low: [0, 1].map((k) => Math.min(...sides.map(([low]) => low[k]!))),
    high: [0, 1, 2].map((k) => Math.max(...sides.map(([, high]) => high[k]!))),
  };
}

/** The land that a storm comes over, with the radar's map on it. Built on first use. */
export async function createFieldStorm(shared: WebGpuContext) {
  const { gpu } = shared.device,
    module = (...code: readonly string[]) =>
      shared.device.createShader([skyWgsl, `const SIN: f32 = ${rainSlant};`, viewWgsl, ...code].join('\n'))
        .gpu,
    cloud = module(cloudWgsl),
    land = module(landWgsl),
    whole = module(windColoursWgsl, softWgsl(), houseKindsWgsl, houseWgsl, townWgsl, fieldWgsl, wavesWgsl),
    compute = (entryPoint: string) =>
      gpu.createComputePipelineAsync({ layout: 'auto', compute: { module: cloud, entryPoint } }),
    render = (from: GPUShaderModule, entryPoint: string, format: GPUTextureFormat) =>
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: from, entryPoint: 'storm_vertex' },
        fragment: { module: from, entryPoint, targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      }),
    [fogs, lights, shades, lands, clouds, picture] = await Promise.all([
      compute('storm_fog'),
      compute('storm_light'),
      render(cloud, 'shade_fragment', 'rgba8unorm'),
      render(land, 'land_fragment', composeSceneFormat),
      render(cloud, 'cloud_fragment', composeSceneFormat),
      render(whole, 'storm_fragment', composeSceneFormat),
    ]),
    // GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    params = gpu.createBuffer({ size: 16 * (7 + 2 * stormClouds), usage: 0x40 | 0x08 }),
    room = (size: readonly number[]) =>
      gpu.createTexture({ size: [...size], dimension: '3d', format: 'rgba8unorm', usage: 0x08 | 0x04 }),
    sheet = (width: number, height: number, format: GPUTextureFormat = composeSceneFormat) =>
      gpu.createTexture({ size: [width, height], format, usage: 0x10 | 0x04 }),
    fog = room([fogSize, fogSize, fogSize]),
    lit = room(lightSize),
    shade = sheet(shadeSize, shadeSize, 'rgba8unorm'),
    views = { fog: fog.createView(), lit: lit.createView(), shade: shade.createView() },
    linearly = { magFilter: 'linear', minFilter: 'linear' } as const,
    sampler = gpu.createSampler(linearly),
    around = gpu.createSampler({
      ...linearly,
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      addressModeW: 'repeat',
    }),
    group = (
      of: GPUComputePipeline | GPURenderPipeline,
      items: Readonly<Record<number, GPUBindingResource>>,
    ) =>
      gpu.createBindGroup({
        layout: of.getBindGroupLayout(0),
        entries: Object.entries(items).map(([binding, resource]) => ({ binding: Number(binding), resource })),
      }),
    near = await createFieldRainClose(shared),
    fogGroup = group(fogs, { 0: views.fog }),
    lightGroup = group(lights, { 0: views.lit, 1: { buffer: params }, 2: views.fog, 3: around }),
    shadeGroup = group(shades, { 1: { buffer: params }, 2: views.fog, 3: around });
  shared.assertAlive();
  const size = (width: number, height: number, fine: number) => {
      const ground = sheet(Math.ceil(width / fine), Math.ceil(height / fine)),
        clouded = sheet(Math.ceil(width / (2 * fine)), Math.ceil(height / (2 * fine)));
      return { width, height, ground, clouded, seen: [ground.createView(), clouded.createView()] as const };
    },
    bind = (rain: FieldRain, storm: StormPicture, { seen: [ground, clouded] }: ReturnType<typeof size>) => ({
      rain: rain.sky,
      ground,
      land: group(lands, { 1: { buffer: params }, 4: rain.land, 5: sampler }),
      clouds: group(clouds, {
        1: { buffer: params },
        2: views.fog,
        3: around,
        4: rain.rain,
        5: sampler,
        6: views.lit,
        7: ground,
      }),
      picture: group(picture, {
        0: { buffer: rain.sky },
        1: { buffer: params },
        2: { buffer: rain.path },
        3: { buffer: rain.echo },
        4: ground,
        5: views.shade,
        6: clouded,
        7: sampler,
        8: { buffer: storm.houses },
        9: { buffer: storm.struck },
      }),
    });
  let foggy = false,
    sheets: ReturnType<typeof size> | undefined,
    bound: ReturnType<typeof bind> | undefined,
    // What the land's sheet shows.
    drawn = '',
    close = false;
  return {
    /** Draws the sheets that the picture is put together from. */
    prepare(encoder: GPUCommandEncoder, rain: FieldRain, storm: StormPicture, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        middle = viewWorldToCss(view, rain.frame),
        km = (dense * view.pixelsPerWorld * rain.frame.size) / rainKm,
        [x, y] = [dense * middle.x, dense * middle.y],
        fine = width > sharpest ? 2 : 1,
        // The clouds' sheet is by far the most work, and soft anyway.
        coarse = 2 * fine,
        { low, high } = boxOf(storm.clouds);
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array(
          [
            [x, y, km, upright * km],
            [width, height, rainSlant * km, dense],
            [stormTown.east, stormTown.south, storm.cover, storm.bolt.light],
            [storm.bolt.x, storm.bolt.y, rain.turns > 0 ? 1 : 0, storm.clouds.length],
            [...low, 9, coarse],
            [...high, shadeSize],
            [rain.close ? 1 : 0, rain.sided ? 1 : 0, rain.since, fine],
            ...storm.clouds.flatMap(({ east, south, wide, top, base, anvil }, k) => [
              [east, south, wide, top],
              [base, anvil, k ? 0 : storm.bolt.seed, 0],
            ]),
          ].flat(),
        ),
      );
      if (sheets?.width !== width || sheets.height !== height) {
        const old = sheets;
        shared.deferCleanup(() => {
          old?.ground.destroy();
          old?.clouded.destroy();
        });
        sheets = size(width, height, fine);
        drawn = '';
      }
      const [ground, clouded] = sheets.seen;
      if (bound?.rain !== rain.sky || bound.ground !== ground) {
        bound = bind(rain, storm, sheets);
        drawn = '';
      }
      const making = encoder.beginComputePass();
      if (!foggy) {
        making.setPipeline(fogs);
        making.setBindGroup(0, fogGroup);
        making.dispatchWorkgroups(fogSize / 4, fogSize / 4, fogSize / 4);
        foggy = true;
      }
      making.setPipeline(lights);
      making.setBindGroup(0, lightGroup);
      making.dispatchWorkgroups(lightSize[0] / 4, lightSize[1] / 4, lightSize[2] / 4);
      making.end();
      const draw = (
        target: GPUTextureView,
        pipeline: GPURenderPipeline,
        with_: GPUBindGroup,
        scissor?: readonly [number, number, number, number],
      ) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            { view: target, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' },
          ],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, with_);
        if (scissor) {
          pass.setScissorRect(...scissor);
        }
        pass.draw(3);
        pass.end();
      };
      // Before the first advance there is no land to show yet (runtime/rain-grid.ts).
      const place = [x, y, km, rain.since > 0].join();
      if (drawn !== place) {
        draw(ground, lands, bound.land);
        drawn = place;
      }
      draw(views.shade, shades, shadeGroup);
      // Only where the clouds and their rain can be seen.
      const across = [x - (high[1]! + 4) * km, x - (low[1]! - 4) * km],
        down = [y + (low[0]! * rainSlant - high[2]! * upright) * km, y + (high[0]! + 4) * rainSlant * km],
        within = (at: number, most: number) => Math.max(0, Math.min(most, at)),
        [left, right] = across.map((at) => Math.round(within(at / coarse, sheets!.clouded.width))),
        [top, bottom] = down.map((at) => Math.round(within(at / coarse, sheets!.clouded.height)));
      draw(clouded, clouds, bound.clouds, [left!, top!, right! - left!, bottom! - top!]);
      close = !!rain.close;
      if (rain.close) {
        near.prepare(rain.close, clearEdges(view.raster).right, view);
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(picture);
      pass.setBindGroup(0, bound!.picture);
      pass.draw(3);
      if (close) {
        near.draw(pass);
      }
    },
    dispose() {
      [params, fog, lit, shade, sheets?.ground, sheets?.clouded].forEach((item) => item?.destroy());
      near.dispose();
    },
  };
}
