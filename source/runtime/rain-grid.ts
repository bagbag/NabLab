import landWgsl from '../fields/rain-land.wgsl?raw';
import publishWgsl from '../fields/rain-publish.wgsl?raw';
import sumWgsl from '../fields/rain-sum.wgsl?raw';
import skyWgsl from '../fields/rain.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import {
  dropTable,
  mostShowers,
  pulseSeconds,
  rainBeam,
  rainGates,
  rainKm,
  rainRays,
  rainRows,
  rainSizes,
  rainWaves,
  slantedKm,
  slantedPlace,
  windward,
} from '../model/rain';
import { nearDrops } from '../model/rain-close';
import { showerCloud, stormCells, stormStill } from '../model/rain-storm';
import { meltStep, meltSteps } from '../model/snow';
import type { ViewPoint } from '../model/view-transform';
import type { GridAdapter } from './grid-webgpu';
import { createRainClose, type RainClosePicture } from './rain-close';
import { createRainStorm, type StormPicture } from './rain-storm';
import type { WebGpuContext } from './webgpu-context';

/** A shower at its place in the world. `share` is its rain against the scene's amount; `seed` gives it its shape. */
export type Shower = Readonly<{ x: number; y: number; size: number; share: number; seed: number }>;
/** What draws the land with its rain and the radar's map (runtime/field-rain.ts). Borrowed until the next advance. */
export type RainPicture = Readonly<{
  sky: GPUBuffer;
  path: GPUBuffer;
  echo: GPUBuffer;
  land: GPUTextureView;
  rain: GPUTextureView;
  turning: boolean;
  /** Turns the beam has made. */
  turns: number;
  /** Scene seconds. */
  since: number;
  showers: number;
  /** The window with single drops, while it is open, and the middle of the rain they are in. */
  close?: RainClosePicture;
  inside?: ViewPoint;
  /** The storm and its town, where one heads for one. */
  storm?: StormPicture;
}>;

const skyFloats = 4 * 4 + 4 * 2 * mostShowers + 4 * 8;
/** Scene seconds from one pulse that the picture shows to the next. */
const between = 0.3;
/** What the sum of the drops shares with the side view (model/rain-side.ts). */
const beamWgsl = Object.entries({
  PULSE_SECONDS: pulseSeconds,
  TOWER: rainBeam.tower,
  FREEZING: rainBeam.freezing,
  HALF: rainBeam.half,
  BEND: rainBeam.bend,
  MELT_STEP: meltStep,
  MELT_STEPS: meltSteps,
})
  .map(([name, value]) => `const ${name}: f32 = ${value};`)
  .join('\n')
  .concat(`\nconst WINDWARD = vec2f(${windward.join(', ')});`);
const landSize = 2048,
  skySize = 768;

// GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
const entry = (binding: number, what: Omit<GPUBindGroupLayoutEntry, 'binding' | 'visibility'>) => ({
  binding,
  visibility: 4,
  ...what,
});
async function buildRainKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    uniform = { buffer: { type: 'uniform' } } as const,
    storage = { buffer: { type: 'storage' } } as const,
    looked = { texture: {} } as const,
    sheetLayout = gpu.createBindGroupLayout({
      entries: [entry(0, uniform), entry(1, { storageTexture: { format: 'rgba16float' } })],
    }),
    sumLayout = gpu.createBindGroupLayout({
      entries: [
        entry(0, uniform),
        entry(1, { buffer: { type: 'read-only-storage' } }),
        entry(2, storage),
        entry(3, storage),
        entry(4, looked),
        entry(5, looked),
        entry(6, { sampler: {} }),
      ],
    }),
    publishLayout = gpu.createBindGroupLayout({
      entries: [entry(0, looked), entry(1, { sampler: {} }), entry(2, uniform), entry(3, storage)],
    }),
    module = (code: string) => context.device.createShader(`${skyWgsl}\n${code}`).gpu,
    [sheets, sums, publishes] = [landWgsl, `${beamWgsl}\n${sumWgsl}`, publishWgsl].map(module),
    pipeline = (of: GPUShaderModule, layout: GPUBindGroupLayout, entryPoint: string) =>
      gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module: of, entryPoint },
      }),
    [lay, fall, follow, listen, publish] = await Promise.all([
      pipeline(sheets, sheetLayout, 'rain_land'),
      pipeline(sheets, sheetLayout, 'rain_fall'),
      pipeline(sums, sumLayout, 'rain_path'),
      pipeline(sums, sumLayout, 'rain_listen'),
      pipeline(publishes, publishLayout, 'rain_publish'),
    ]);
  return { sheetLayout, sumLayout, publishLayout, lay, fall, follow, listen, publish };
}
type RainKernels = Awaited<ReturnType<typeof buildRainKernels>>;

const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: Promise<RainKernels> }>();
/** The weather radar's pipelines, built once a context. */
export function rainKernelsOf(context: WebGpuContext) {
  let known = compiled.get(context);
  if (!known) {
    const made = { ready: false, kernels: buildRainKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    known = made;
  }
  return known;
}

/** The land as a map that a storm comes over, seen slanted (`slantedPlace`). */
const stormy = ({ appearance }: GridFieldObject) => appearance === 'storm-land';

/**
 * A weather radar as a grid: the event `turn` lets its beam go round, or stops it, and every direction it passes is
 * heard anew (fields/rain-sum.wgsl). The grid's nodes publish the rain that falls. On a
 * `storm-land` a storm heads for a town (runtime/rain-storm.ts).
 */
export async function createRainAdapter(context: WebGpuContext, node: GridFieldObject): Promise<GridAdapter> {
  const { gpu } = context.device,
    set = await rainKernelsOf(context).kernels,
    close = await createRainClose(context),
    // GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    storage = (size: number) => gpu.createBuffer({ size, usage: 0x80 | 0x08 | 0x04 }),
    sheet = (size: number) =>
      gpu.createTexture({ size: [size, size], format: 'rgba16float', usage: 0x08 | 0x04 }),
    sky = gpu.createBuffer({ size: 4 * skyFloats, usage: 0x40 | 0x08 }),
    nodeWords = gpu.createBuffer({ size: 16, usage: 0x40 | 0x08 }),
    table = storage(4 * 3 * rainRows * rainSizes),
    path = storage(16 * rainRays * rainGates),
    echo = storage(16 * rainRays * rainGates),
    // MAP_READ and COPY_DST.
    ears = stormy(node)
      ? gpu.createBuffer({ size: 16 * rainRays * rainGates, usage: 0x01 | 0x08 })
      : undefined,
    land = sheet(landSize),
    rain = sheet(skySize),
    views = { land: land.createView(), rain: rain.createView() },
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    storm = stormy(node) ? await createRainStorm(context, views.rain, sampler) : undefined,
    group = (layout: GPUBindGroupLayout, resources: readonly GPUBindingResource[]) =>
      gpu.createBindGroup({ layout, entries: resources.map((resource, binding) => ({ binding, resource })) }),
    sheetGroup = (view: GPUTextureView) => group(set.sheetLayout, [{ buffer: sky }, view]),
    [landGroup, fallGroup] = [views.land, views.rain].map(sheetGroup),
    sumGroup = group(set.sumLayout, [
      { buffer: sky },
      { buffer: table },
      { buffer: path },
      { buffer: echo },
      views.land,
      views.rain,
      sampler,
    ]);
  let current = node,
    disposed = false,
    laid = false,
    wave = -1,
    since = 0,
    turning = false,
    turns = 0,
    // Directions that have been heard since the start.
    heard = 0,
    cleared = false,
    // For the reading under the pointer: what was read of the echoes, when, and whether there is more by now.
    told: Float32Array | undefined,
    toldAt = -1,
    untold = false,
    telling = false,
    begins = 0,
    pulses: readonly Readonly<{ turns: number; at: number }>[] = [],
    count = 0,
    inside: ViewPoint | undefined,
    clouds: StormPicture['clouds'] = [],
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const alive = () => {
      if (disposed) {
        throw Error(`Grid '${node.id}' is disposed`);
      }
    },
    nodes = (): readonly [number, number] => {
      const { nx, ny } = gridLattice(current.grid, current.frame);
      return [nx, ny];
    },
    stormPicture = (picture: StormPicture): StormPicture => ({
      ...picture,
      reading: { ...picture.reading, echo: told },
    }),
    forget = () => {
      cleared = true;
      told = undefined;
      untold = false;
      toldAt = -1;
      begins++;
    },
    preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
      alive();
      return () => {
        for (const { x, y, holds } of pokes) {
          if (holds !== undefined) {
            storm?.hold(holds ? slantedKm(world, { x, y }) : undefined);
          }
        }
      };
    };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / 60,
    get time() {
      return since;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return since;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get rain() {
      return {
        sky,
        path,
        echo,
        ...views,
        turning,
        turns,
        since,
        showers: count,
        ...(current.grid.params.close && { close: close.picture, inside }),
        ...(storm && { storm: stormPicture(storm.picture(clouds)) }),
      };
    },
    fits: (next) => next.grid.solver === 'rain' && stormy(next) === stormy(node),
    update(next) {
      alive();
      current = next;
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes,
    poke: (pokes, world) => preparePokes(pokes, world)(),
    restart() {
      alive();
      turning = false;
      turns = heard = since = 0;
      pulses = [];
      forget();
      storm?.restart();
    },
    trigger(event) {
      alive();
      if (event === 'turn') {
        turning = !turning;
      } else if (storm) {
        storm.trigger(event);
        // Nothing of the last storm stays on the map.
        if (event === 'next') {
          forget();
        }
      }
    },
    advance(seconds, outputs, offset, medium) {
      alive();
      const { params } = current.grid,
        world = medium?.world ?? current.frame,
        km = rainKm / world.size,
        showers = (medium?.showers ?? []).slice(storm ? stormCells - mostShowers : -mostShowers),
        made = showers.map(({ x, y, size, share, seed }) => {
          const { x: east, y: south } = storm
            ? slantedKm(world, { x, y })
            : { x: (x - world.x) * km, y: (y - world.y) * km };
          // What the player makes over the storm's land is rain alone.
          return { east, south, size: size * km, share, seed, hail: storm ? 0 : 1 };
        });
      since += seconds;
      storm?.advance(seconds, turning, params);
      const falls = [...(storm?.cells() ?? []), ...made],
        core = storm?.cells()[2];
      count = falls.length;
      clouds = made.map(({ east, south, size }) => showerCloud(east, south, size));
      inside = showers.at(-1) ?? (core && slantedPlace(world, { x: core.east, y: core.south }));
      if (turning) {
        turns += seconds / params.turn;
        if (!pulses.length || since - pulses.at(-1)!.at >= between) {
          pulses = [...pulses.slice(-7), { turns, at: since }];
        }
      }
      if (wave !== params.wave) {
        wave = params.wave;
        gpu.queue.writeBuffer(table, 0, dropTable(rainWaves[wave]));
      }
      // Once round is all there is to hear.
      const due = Math.floor(turns * rainRays),
        from = Math.max(heard, due - rainRays),
        words = new Float32Array(skyFloats);
      words.set([since, params.wide, params.hail, rainWaves[wave].mm]);
      words.set([turns, from % rainRays, due - from, Math.floor(from / rainRays)], 4);
      words.set(
        [
          count,
          params.turn,
          turning ? 1 : 0,
          (params.tilt * Math.PI) / 180,
          params.wind,
          params.show,
          storm ? stormStill : 0,
        ],
        8,
      );
      falls.forEach(({ east, south, size, share, seed, hail }, k) =>
        words.set([east, south, size, share * params.amount, seed, hail], 16 + 8 * k),
      );
      for (let k = 0; k < 8; k++) {
        const pulse = pulses[k];
        words.set(pulse ? [pulse.turns % 1, since - pulse.at] : [0, -1], 16 + 8 * mostShowers + 4 * k);
      }
      gpu.queue.writeBuffer(sky, 0, words);
      const [across, down] = nodes();
      gpu.queue.writeBuffer(nodeWords, 0, new Uint32Array([offset, across, down, storm ? 1 : 0]));
      if (output?.buffer !== outputs) {
        output = {
          buffer: outputs,
          group: group(set.publishLayout, [views.rain, sampler, { buffer: nodeWords }, { buffer: outputs }]),
        };
      }
      const encoder = gpu.createCommandEncoder();
      if (cleared) {
        encoder.clearBuffer(echo);
        close.clear(encoder);
        cleared = false;
      }
      if (params.close) {
        close.advance(
          encoder,
          seconds,
          rainWaves[wave].mm,
          nearDrops({ amount: params.amount, wide: params.wide }, since),
        );
      }
      const pass = encoder.beginComputePass(),
        run = (pipeline: GPUComputePipeline, bound: GPUBindGroup, x: number, y = 1) => {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, bound);
          pass.dispatchWorkgroups(x, y);
        };
      if (!laid) {
        run(set.lay, landGroup, landSize / 8, landSize / 8);
        laid = true;
      }
      run(set.fall, fallGroup, skySize / 8, skySize / 8);
      if (due > from) {
        // Each hears a little of the directions beside it.
        run(set.follow, sumGroup, due - from + 2);
        run(set.listen, sumGroup, rainGates / 60, due - from);
        heard = due;
        untold = true;
      }
      run(set.publish, output.group, Math.ceil(across / 8), Math.ceil(down / 8));
      pass.end();
      storm?.count(encoder);
      const tells = !!ears && untold && !telling && since - toldAt >= 0.25;
      if (tells) {
        encoder.copyBufferToBuffer(echo, 0, ears, 0, ears.size);
      }
      context.submit(encoder);
      storm?.listen();
      if (tells) {
        const issued = begins;
        untold = false;
        telling = true;
        toldAt = since;
        ears.mapAsync(0x01).then(
          () => {
            telling = false;
            if (disposed) {
              return;
            }
            if (issued === begins) {
              told = new Float32Array(ears.getMappedRange().slice(0));
            }
            ears.unmap();
          },
          () => {
            telling = false;
          },
        );
      }
      return Math.round(60 * seconds);
    },
    body: () => undefined,
    inspect() {
      alive();
      return { current: echo, previous: path, third: table, meanSquare: sky, medium: sky, mediumStride: 0 };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(() => close.dispose());
      context.deferCleanup(() => storm?.dispose());
      context.deferCleanup(() => {
        [sky, nodeWords, table, path, echo, ears, land, rain].forEach((item) => item?.destroy());
      });
    },
  };
}
