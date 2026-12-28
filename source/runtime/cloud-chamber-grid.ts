import chamberWgsl from '../fields/cloud-chamber.wgsl?raw';
import type { Plate } from '../model/cloud-chamber-particles';
import { chamberPlates, flyFirst, flyPhoton, flyRays, type ChamberPlace } from '../model/cloud-chamber-rays';
import { chamberPace, photonSlow } from '../model/cloud-chamber-scene';
import {
  alcohol,
  chamberCells,
  chamberLevels,
  chamberLid,
  chamberFloor,
  chamberSize,
  chamberStep,
  coldAir,
  gravity,
  ions,
  mostRise,
  seedRadius,
  spreadIons,
  swirl,
  swirls,
  toLine,
} from '../model/cloud-chamber-vapour';
import type { GridFieldObject } from '../model/field-document';
import { gridCellTransform, gridLattice } from '../model/grid-field';
import { seededStream } from './grid-solvers/quantum-detector';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** What stands in the chamber, in cm from its corner. */
export type CloudChamberReading = Readonly<{
  /** Undefined until someone puts it in. */
  source: ChamberPlace | undefined;
  plates: readonly Plate[];
  /** Whether time runs slower, for a hard photon. */
  slow: boolean;
  /** The muons the sky has sent and the chamber's seconds they took; undefined while it is shut out. */
  sky: Readonly<{ muons: number; seconds: number }> | undefined;
}>;
/** What draws the chamber (runtime/field-cloud-chamber.ts). Borrowed until the grid's next advance. */
export type CloudChamberPicture = Readonly<{
  drops: GPUBuffer;
  count: number;
  /** Seconds since the start, for the mist, which creeps even while no particle has flown yet. */
  time: number;
  reading: CloudChamberReading;
}>;

const [nx, ny, nz] = chamberCells,
  cells = nx * ny * nz,
  /** The oldest of the list make room for new ones, which takes three to four seconds: longer than droplets last. */
  capacity = 1 << 18,
  dropWords = 8,
  /** A frame never owes more: a slow machine shows a slower chamber, not a frozen page. */
  mostSeconds = 2.5 * chamberStep,
  /** Steps before the picture opens, in which the fine rain gets going. */
  settling = 150,
  levels = chamberLevels(nz, chamberSize[2]);
const constants = [
  ...Object.entries({ NX: nx, NY: ny, NZ: nz }).map(([name, value]) => `const ${name} = ${value}u;`),
  ...Object.entries({
    SEED: seedRadius,
    ION_LIFE: ions.life,
    ION_DIFFUSION: ions.diffusion,
    DIFFUSION: alcohol.diffusion,
    DENSITY: alcohol.density,
    WARMS: alcohol.heat / (coldAir.density * coldAir.heatCapacity),
    AIR_DENSITY: coldAir.density,
    VISCOSITY: coldAir.viscosity,
    HEAT_DIFFUSION: coldAir.heatDiffusion,
    GRAVITY: gravity,
    SWIRL: swirl,
    MOST_RISE: mostRise,
    LINE_FLOW: toLine(chamberSize[0] / nx, chamberSize[1] / ny, chamberSize[2] / nz),
    WARMER_UP: (chamberLid - chamberFloor) / chamberSize[2],
    FLOOR_VAPOUR: levels.floorVapour,
    LID_VAPOUR: levels.lidVapour,
  }).map(([name, value]) => `const ${name} = f32(${value});`),
  `const SIZE = vec3f(${chamberSize.join(', ')});`,
  `const SWIRLS = ${swirls.length};`,
  `const swirls = array<vec4f, SWIRLS>(${swirls.map((wave) => `vec4f(${wave.join(', ')})`).join(', ')});`,
].join('\n');

const kernels = ['feed', 'take', 'level', 'grow', 'spread', 'publish'] as const;

async function buildCloudChamberKernels(context: WebGpuContext) {
  const gpu = context.device.gpu,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 4,
      buffer: { type },
    }),
    layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3, 4, 5, 6].map((k) => entry(k, k > 1 ? 'storage' : 'uniform')),
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [entry(0, 'storage'), entry(1, 'uniform')] }),
    module = context.device.createShader(`${constants}\n${chamberWgsl}`).gpu;
  const pipelines = Object.fromEntries(
    await Promise.all(
      kernels.map(
        async (name) =>
          [
            name,
            await gpu.createComputePipelineAsync({
              layout: gpu.createPipelineLayout({
                bindGroupLayouts: name === 'publish' ? [layout, outputLayout] : [layout],
              }),
              compute: { module, entryPoint: `chamber_${name}` },
            }),
          ] as const,
      ),
    ),
  ) as Record<(typeof kernels)[number], GPUComputePipeline>;
  return { layout, outputLayout, pipelines };
}
type CloudChamberKernels = Awaited<ReturnType<typeof buildCloudChamberKernels>>;

const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: Promise<CloudChamberKernels> }>();
/** The chamber's pipelines, built once a context. */
export function cloudChamberKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildCloudChamberKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

/**
 * A cloud chamber as a grid: particles are flown here, and what they leave grows, sinks and fades in passes of its own.
 * The grid's nodes publish the liquid over them. Its time stands still until a source is put in, a photon is sent or the
 * sky is let in.
 */
export async function createCloudChamberAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const gpu = context.device.gpu,
    set = await cloudChamberKernelsOf(context).kernels,
    owned: GPUBuffer[] = [],
    buffer = (size: number, usage = 0x80 | 0x08 | 0x04) => {
      const made = gpu.createBuffer({ size, usage });
      owned.push(made);
      return made;
    },
    now = buffer(16, 0x40 | 0x08),
    levelData = buffer(32 * nz, 0x40 | 0x08),
    air = [buffer(16 * cells), buffer(16 * cells)] as const,
    drops = buffer(4 * dropWords * capacity),
    sums = buffer(8 * cells),
    fed = buffer(8 * (cells + nz)),
    nodeWords = buffer(16, 0x40 | 0x08),
    groups = [air, air.toReversed()].map((pair) =>
      gpu.createBindGroup({
        layout: set.layout,
        entries: [now, levelData, ...pair, drops, sums, fed].map((item, binding) => ({
          binding,
          resource: { buffer: item },
        })),
      }),
    ),
    still = new Float32Array(4 * cells);
  gpu.queue.writeBuffer(
    levelData,
    0,
    new Float32Array(
      levels.full.flatMap((full, k) => [
        full,
        levels.fullRise[k],
        levels.onIons[k],
        levels.inAir[k],
        levels.rest[k],
        levels.celsius[k] + 273.15,
        0,
        0,
      ]),
    ),
  );
  for (let i = 0; i < cells; i++) {
    still[4 * i] = levels.rest[Math.floor(i / (nx * ny))];
  }

  let current = node,
    disposed = false,
    settled = false,
    // Whether anything has set the time going since the start.
    going = false,
    source: ChamberPlace | undefined,
    held = false,
    photons = 0,
    fresh = 0,
    owed = 0,
    steps = 0,
    time = 0,
    since = 0,
    muons = 0,
    skySeconds = 0,
    // The share of its speed time runs at, and the seconds of slow motion left.
    pace = 1,
    slowLeft = 0,
    // Ions not yet on the chip, where the next goes, and how much of the list was ever used.
    waiting = new Float32Array(dropWords * 4096),
    count = 0,
    newest = 0,
    used = 0,
    random = seededStream(31),
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const add = (x: number, y: number, z: number, pairs: number, rain = 0) => {
    // Never so many at once that they would run over themselves.
    if (x <= 0 || x >= chamberSize[0] || y <= 0 || y >= chamberSize[1] || z <= 0 || count >= capacity / 2) {
      return;
    }
    if (dropWords * count === waiting.length) {
      const wider = new Float32Array(2 * waiting.length);
      wider.set(waiting);
      waiting = wider;
    }
    waiting.set([x, y, z, 0, pairs, 0, 0, rain], dropWords * count++);
  };
  let ion = spreadIons(levels, random, add);
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx: across, ny: down } = gridLattice(current.grid, current.frame);
    return [across, down];
  };
  const upload = () => {
    const room = Math.min(count, capacity - newest);
    if (room) {
      gpu.queue.writeBuffer(drops, 4 * dropWords * newest, waiting, 0, dropWords * room);
    }
    if (count > room) {
      gpu.queue.writeBuffer(drops, 0, waiting, dropWords * room, dropWords * (count - room));
    }
    used = Math.min(capacity, Math.max(used, newest + count));
    newest = (newest + count) % capacity;
    count = 0;
  };
  /** `dt` is shorter in slow motion, so that it stays smooth. */
  const step = (dt: number) => {
    const { params } = current.grid,
      [low, high] = levels.layer,
      volume = chamberSize[0] * chamberSize[1] * (high - low);
    for (let n = Math.floor(ions.stray * volume * dt + random()); n > 0; n--) {
      add(chamberSize[0] * random(), chamberSize[1] * random(), low + (high - low) * random(), 1, 1);
    }
    if (settled) {
      for (; source && fresh; fresh--) {
        flyFirst(params, source, random, ion);
      }
      for (; photons; photons--) {
        flyPhoton(params, source, random, ion);
      }
      muons += flyRays(params, source, dt, random, ion);
      skySeconds += params.sky ? dt : 0;
    }
    upload();
    const words = new ArrayBuffer(16);
    new Uint32Array(words)[0] = steps;
    new Float32Array(words).set([dt, time], 1);
    gpu.queue.writeBuffer(now, 0, words);
    const encoder = gpu.createCommandEncoder();
    encoder.clearBuffer(sums);
    const pass = encoder.beginComputePass({
      timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
    });
    pass.setBindGroup(0, groups[steps % 2]);
    for (const [name, size] of [
      ['feed', used / 64],
      ['take', cells / 64],
      ['level', nz],
      ['grow', used / 64],
      ['spread', cells / 64],
    ] as const) {
      pass.setPipeline(set.pipelines[name]);
      pass.dispatchWorkgroups(Math.ceil(size));
    }
    pass.end();
    context.submit(encoder);
    steps++;
    time += dt;
  };
  const begin = () => {
    settled = false;
    going = false;
    source = undefined;
    held = false;
    photons = 0;
    fresh = 0;
    owed = 0;
    steps = 0;
    time = 0;
    since = 0;
    muons = 0;
    skySeconds = 0;
    pace = 1;
    slowLeft = 0;
    count = 0;
    newest = 0;
    used = 0;
    random = seededStream(31);
    ion = spreadIons(levels, random, add);
  };
  const settle = () => {
    // Zeroed slots are ions that stand for none.
    const encoder = gpu.createCommandEncoder();
    encoder.clearBuffer(drops);
    context.submit(encoder);
    gpu.queue.writeBuffer(air[0], 0, still);
    while (steps < settling) {
      step(chamberStep);
    }
    time = 0;
    settled = true;
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const { x, y, holds } of pokes) {
        if (holds) {
          const [a, b, c, d, e, f] = gridCellTransform(current, world),
            size = chamberSize[0] / nodes()[0],
            within = (value: number, most: number) => Math.max(1, Math.min(most - 1, value));
          source = {
            x: within((a * x + b * y + c + 0.5) * size, chamberSize[0]),
            y: within((d * x + e * y + f + 0.5) * size, chamberSize[1]),
          };
          going = true;
          fresh = held ? fresh : 1;
        }
        held = holds === true;
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: chamberStep,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    // Its steps cannot run away: the air's speed is held where a step stays safe.
    halted: false,
    get since() {
      return since;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get cloudChamber() {
      return {
        drops,
        count: used,
        time: since,
        reading: {
          source,
          plates: chamberPlates(current.grid.params, source),
          slow: pace < 0.9,
          sky: current.grid.params.sky ? { muons, seconds: skySeconds } : undefined,
        },
      };
    },
    fits: (next) => next.grid.solver === 'cloud-chamber',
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
    trigger(event) {
      alive();
      if (event === 'photon') {
        photons++;
        slowLeft = photonSlow.seconds;
        going = true;
      }
    },
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      if (!settled) {
        settle();
      }
      since += seconds;
      slowLeft = Math.max(0, slowLeft - seconds);
      pace = chamberPace(pace, slowLeft, seconds);
      going ||= current.grid.params.sky === 1;
      owed = going ? Math.min(mostSeconds, owed + seconds) : 0;
      const slices = Math.floor(owed / chamberStep + 0.01);
      for (let n = 0; n < slices; n++) {
        step(chamberStep * pace);
      }
      owed = Math.max(0, owed - slices * chamberStep);
      const lattice = nodes();
      gpu.queue.writeBuffer(nodeWords, 0, new Uint32Array([offset, ...lattice, 0]));
      if (output?.buffer !== outputs) {
        output = {
          buffer: outputs,
          group: gpu.createBindGroup({
            layout: set.outputLayout,
            entries: [outputs, nodeWords].map((item, binding) => ({ binding, resource: { buffer: item } })),
          }),
        };
      }
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass();
      pass.setPipeline(set.pipelines.publish);
      pass.setBindGroup(0, groups[0]);
      pass.setBindGroup(1, output.group);
      pass.dispatchWorkgroups(Math.ceil(lattice[0] / 8), Math.ceil(lattice[1] / 8));
      pass.end();
      context.submit(encoder);
      return slices;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: air[steps % 2],
        previous: air[(steps + 1) % 2],
        third: drops,
        meanSquare: sums,
        medium: fed,
        mediumStride: 0,
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(() => owned.forEach((item) => item.destroy()));
    },
  };
}
