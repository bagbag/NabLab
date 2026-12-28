import poolWgsl from '../fields/coil-pool.wgsl?raw';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import { heatPumpMachine, type HeatPumpReading } from '../model/heat-pump';
import { cutaway } from '../model/heat-pump-scene';
import { takeFixedSteps } from './fixed-steps';
import { poissonSolveGroups, poissonSolveSequence, poissonSolveWgsl } from './poisson-solve';
import type { WebGpuContext } from './webgpu-context';

const { coil, pipe } = cutaway,
  { cells: pieces, volume } = heatPumpMachine,
  /** A cell is a unit of the scene. */
  size = [coil.right - coil.left, 2 * coil.half] as const,
  cells = size[0] * size[1],
  wide = size[0] / pieces,
  /** Square units that a cubic metre takes. */
  scale = cells / volume;
/** The pool's picture, a float a cell in rows from the coil's upper left corner: over 0.5 is liquid. */
export const poolSize = size;
/** `lower`: in which coil it lies; `share`: how well it is seen, 0 to 1. */
export type PoolPicture = Readonly<{ buffer: GPUBuffer; offset: number; lower: boolean; share: number }>;
export type CoilPool = Awaited<ReturnType<typeof createCoilPool>>;

const perCell = 4,
  mostParticles = Math.ceil((1.1 * perCell * cells) / 64) * 64,
  bubbles = 256,
  spots = 68,
  bins = Math.ceil(size[0] / 8),
  /** Words before the picture: the bubbles, the spots, the columns, the pieces, then up to where a binding may start. */
  before = Math.ceil((12 * bubbles + spots + 4 * size[0] + 2 * pieces + 1) / 64) * 64,
  countWords = 8 * cells + 64 + 2 * bubbles + bins,
  headBytes = 64,
  pieceBytes = 32,
  /** Slices a second at least. */
  slices = 120,
  /** Seconds in which bubbles find their places when a pool is laid anew. */
  settling = 1.2,
  /** And in which it goes from the picture of one coil and comes in the other's. */
  fades = 0.5;
type Evaporator = HeatPumpReading['evaporator'];

/**
 * How many times its real volume the liquid is drawn: 3.5 times where there is little, or the pool would be a film,
 * and the less the fuller the coil is, up to a full one, which is.
 */
export function drawnLarger({ stock, liquidDensity }: Evaporator): number {
  let fullest = 1e-6;
  for (let k = 1; k <= pieces; k++) {
    fullest = Math.max(fullest, stock.liquid[k] / liquidDensity / (volume / pieces));
  }
  return fullest < 0.2 ? 3.5 : (0.7 + (0.3 * (fullest - 0.2)) / 0.8) / fullest;
}
/** Units that the liquid stands over the floor, by the model's cells from the compressor on. */
export function poolDepths(evaporator: Evaporator): number[] {
  const larger = (drawnLarger(evaporator) * scale) / evaporator.liquidDensity / wide;
  return Array.from({ length: pieces }, (_, k) => Math.min(size[1], larger * evaporator.stock.liquid[k + 1]));
}

const constants = `const NX = ${size[0]};
const NY = ${size[1]};
const PIECES = ${pieces};
const BUBBLES = ${bubbles}u;
const SPOTS = ${spots}u;
const BINS = ${bins}u;
const PICTURE = ${before}u;`;
/** One open cell grounds the pressure, so the passes that take out a mean have no work. */
const mean = /^ps_(part|final|shift)_(held|s?r|s?z|s?phi)$/;
const solve = poissonSolveSequence(size, 3).filter((name) => !mean.test(name));
const slice = [
    'pool_clear',
    'pool_stamp',
    'pool_scatter',
    'pool_columns',
    'pool_hold',
    'pool_grid',
    ...solve,
    'pool_project',
    'pool_lift',
    'pool_carry',
    'pool_bubbles',
  ],
  shown = ['pool_clear', 'pool_stamp', 'pool_scatter', 'pool_columns', 'pool_show'],
  /** Binding numbers beside the solve's own. */
  bindings = [0, 1, 2, 5, 6, 7, 8, 9, 10];

async function buildPoolKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: bindings.map((binding) => ({
        binding,
        visibility: 4,
        buffer: { type: binding ? 'storage' : 'uniform' },
      })),
    }),
    module = context.device.createShader(
      [
        gridCommonWgsl,
        'fn grid_value(index: u32) -> f32 { return 0.0; }\nfn grid_wall(index: u32) -> bool { return false; }',
        poissonSolveWgsl,
        constants,
        poolWgsl,
      ].join('\n'),
    ).gpu,
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    names = [...new Set([...slice, ...shown])],
    pipelines = await Promise.all(
      names.map((entryPoint) =>
        gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
      ),
    );
  return { layout, pipelines: new Map(names.map((name, k) => [name, pipelines[k]])) };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildPoolKernels> }
>();
/** The pool's pipelines, built once a context. */
export function poolKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildPoolKernels(context) };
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
 * The cold coil's liquid, in the upper coil or the lower one, as a pool that boils, on the graphics chip (fields/coil-pool.wgsl). The model says what comes in
 * and goes out, what boils in each of its pieces and how fast it runs there, and the pool is held to its mass; nothing
 * goes back to the model.
 */
export async function createCoilPool(context: WebGpuContext) {
  const { gpu } = context.device,
    set = await poolKernelsOf(context).kernels,
    // Usage numbers for the same reason: uniform 0x40, storage 0x80, to copy into 0x08, from 0x04.
    storage = (bytes: number) => gpu.createBuffer({ size: bytes, usage: 0x80 | 0x08 | 0x04 }),
    frame = gpu.createBuffer({ size: headBytes + pieceBytes * pieces, usage: 0x40 | 0x08 }),
    particles = storage(32 * mostParticles),
    counts = storage(4 * countWords),
    more = storage(4 * (before + cells)),
    planes = [16, 16, 16, 28, 4].map((bytes) => storage(bytes * cells)),
    buffers = [frame, ...planes, particles, counts, more],
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: buffers.map((buffer, k) => ({ binding: bindings[k], resource: { buffer } })),
    });
  let step = 0,
    /** So many particles have been in use at most. */
    slots = 0,
    /** Whether it lies in the lower coil. */
    lower = false,
    share = 1,
    /** Particles that the valve still owes, and kg boiled in each piece as it was last. */
    owed = 0,
    /** Slices that the clock is ahead of it. */
    due = 0,
    boiled: readonly number[] | undefined;

  /** What the model asks of the pool, in particles and to the right. */
  function asked({ evaporator, heating }: HeatPumpReading, seconds: number) {
    const { stock, wall, boiling, gasDensity, liquidDensity } = evaporator,
      larger = drawnLarger(evaporator),
      mass = liquidDensity / perCell / larger / scale,
      depths = poolDepths(evaporator),
      was = boiled ?? stock.boiled;
    boiled = [...stock.boiled];
    return {
      comes: (-stock.liquidFlow[pieces + 1] * seconds) / mass,
      leaves: (-stock.liquidFlow[1] * seconds) / mass,
      // How much of each pipe's mouth lies in the pool: from the valve, and to the compressor.
      mouths: [
        { depth: depths[pieces - 1], half: heating ? pipe.low : pipe.high },
        { depth: depths[0], half: pipe.low },
      ].map(({ depth, half }) => ({
        high: Math.max(5, Math.min(2 * half, depth - (coil.half - half))),
        bottom: coil.half + half - 0.5,
      })),
      pieces: Array.from({ length: pieces }, (_, n) => {
        // The model counts from the compressor's end.
        const k = pieces - n,
          liquid = stock.liquid[k],
          gas = stock.gas[k],
          real = (mass / gasDensity) * scale,
          left = (wide * (size[1] - depths[k - 1]) * mass) / Math.max(gas, 1e-9);
        return {
          boils: Math.max(0, (stock.boiled[k] - was[k]) / mass),
          over: wall[k - 1] - boiling,
          pace: Math.max(
            -400,
            Math.min(
              400,
              ((-(stock.liquidFlow[k] + stock.liquidFlow[k + 1]) / 2) * wide) / Math.max(liquid, 5e-6),
            ),
          ),
          // The gas has the room that the liquid, drawn too large, leaves it.
          room: Math.max(0.3 * real, Math.min(real, left)),
          holds: liquid / mass,
        };
      }),
    };
  }
  const run = (reading: HeatPumpReading, seconds: number, least = slices) => {
    const count = Math.round(seconds * least);
    const wants = asked(reading, seconds),
      dt = seconds / count,
      [inlet, outlet] = wants.mouths;
    slots = Math.min(
      mostParticles,
      Math.max(
        slots,
        64 * Math.ceil((1.2 * wants.pieces.reduce((sum, { holds }) => sum + holds, 0) + 8192) / 64),
      ),
    );
    for (let n = 0; n < count; n++) {
      owed = Math.max(0, owed + wants.comes / count);
      const comes = Math.floor(owed),
        data = new ArrayBuffer(frame.size);
      owed -= comes;
      new Uint32Array(data).set([...size, 0, 0]);
      new Float32Array(data, 16, 6).set([
        dt,
        0,
        Math.max(0, wants.comes) / seconds / perCell / inlet.high,
        Math.max(0, wants.leaves) / count,
        inlet.bottom - inlet.high,
        outlet.bottom,
      ]);
      new Uint32Array(data, 20, 1)[0] = comes;
      new Uint32Array(data, 40, 2).set([slots, ++step]);
      new Float32Array(data, 48, 3).set([
        Math.max(0, wants.leaves) / seconds / perCell / outlet.high,
        outlet.bottom - outlet.high,
        inlet.bottom,
      ]);
      wants.pieces.forEach(({ boils, over, pace, room, holds }, k) =>
        new Float32Array(data, headBytes + pieceBytes * k, 5).set([boils / count, over, pace, room, holds]),
      );
      gpu.queue.writeBuffer(frame, 0, data);
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
      pass.setBindGroup(0, group);
      for (const name of n === count - 1 ? [...slice, ...shown] : slice) {
        pass.setPipeline(set.pipelines.get(name)!);
        pass.dispatchWorkgroups(...groups(name));
      }
      pass.end();
      context.submit(encoder);
    }
  };
  const groups = (name: string): readonly [number, number] => {
    switch (name) {
      case 'pool_scatter':
      case 'pool_carry':
        return [slots / 64, 1];
      case 'pool_stamp':
      case 'pool_lift':
        return [bubbles, 1];
      case 'pool_columns':
        return [Math.ceil(size[0] / 64), 1];
      case 'pool_hold':
      case 'pool_bubbles':
        return [1, 1];
      default:
        return poissonSolveGroups(name, size) ?? [Math.ceil(size[0] / 8), Math.ceil(size[1] / 8)];
    }
  };
  /** Lays the pool as the model has it; `boils`: and lets it come to the boil as it does there. */
  function fill(reading: HeatPumpReading, boils: boolean) {
    const { stock } = reading.evaporator;
    lower = reading.heating;
    boiled = undefined;
    owed = 0;
    due = 0;
    slots = 0;
    const wants = asked(reading, 1),
      data = new Float32Array(8 * mostParticles);
    let next = 0,
      rest = 0;
    wants.pieces.forEach(({ holds, pace }, n) => {
      for (rest += holds; rest >= 1 && next < mostParticles; rest--) {
        const x = (n + Math.random()) * wide - 0.5,
          y = size[1] - 0.55 - (Math.random() * holds) / perCell / wide;
        data.set([x, y, pace], 8 * next++);
      }
    });
    for (; next < mostParticles; next++) {
      data[8 * next + 7] = -1;
    }
    gpu.queue.writeBuffer(particles, 0, data);
    gpu.queue.writeBuffer(counts, 0, new Int32Array(countWords));
    gpu.queue.writeBuffer(planes[0], 0, new Float32Array(4 * cells));
    const words = new Float32Array(before + cells);
    for (let k = 0; k < spots; k++) {
      words[12 * bubbles + k] = 0.4 * Math.random();
    }
    gpu.queue.writeBuffer(more, 0, words);
    // It boils at the model's present rate meanwhile: what a piece sends on as gas and did not get as gas.
    const steps = boils ? Math.round(settling * 30) : 0;
    for (let k = 1; k <= steps; k++) {
      boiled = stock.boiled.map((kilograms, n) => kilograms - (stock.gasFlow[n + 1] - stock.gasFlow[n]) / 30);
      run(reading, 1 / 30, 60);
    }
    boiled = [...stock.boiled];
  }
  return {
    picture: {
      buffer: more,
      offset: 4 * before,
      get lower() {
        return lower;
      },
      get share() {
        return share;
      },
    } satisfies PoolPicture,
    fill,
    /**
     * Once the other coil has the lower pressure, the pool goes from the picture and is laid there, still: it comes to the
     * boil as that pressure falls. Meanwhile the liquid's level is drawn (heat-pump-flow.ts).
     */
    run(reading: HeatPumpReading, seconds: number) {
      if (reading.heating !== lower) {
        share -= seconds / fades;
        if (share > 0) {
          return;
        }
        share = 0;
        fill(reading, false);
      }
      share = Math.min(1, share + seconds / fades);
      due += seconds * slices;
      const taken = takeFixedSteps(due);
      if (taken) {
        due -= taken;
        run(reading, taken / slices);
      }
    },
    inspect: () => ({ particles, counts, more, slots }),
    dispose() {
      context.deferCleanup(() => buffers.forEach((buffer) => buffer.destroy()));
    },
  };
}
