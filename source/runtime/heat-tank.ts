import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import tankWgsl from '../fields/heat-tank.wgsl?raw';
import { heatTank, litre } from '../model/heat-pump-scene';
import { takeFixedSteps } from './fixed-steps';
import { poissonSolveGroups, poissonSolveSequence, poissonSolveWgsl } from './poisson-solve';
import type { WebGpuContext } from './webgpu-context';

const { cells: size, cell, openings, litres, start, cold, faster, coil } = heatTank,
  [wide, high] = size,
  cells = wide * high,
  /** Of the slice of water, in metres. */
  deep = litres / 1000 / (cells * cell ** 2),
  /** Seconds of the tank's time in a slice, and the steps in which the heat goes along: no water crosses more than a cell in one. */
  dt = 0.2,
  parts = 8,
  /** What the kernels tell: °C by row, what the machine and the tap draw, what comes from the machine at which row, and the kJ that the tap took; then the °C in the coil at each of its cuts, from its inlet on. */
  cuts = 2 * coil.turns,
  told = high + 5 + cuts;
/** kJ that a cell takes for each kelvin. */
export const cellHolds = ((litre * 60) / cells) * litres;
/** m² of the coil's outside for each of its cuts. */
const share = (Math.PI * coil.tube * Math.PI * (coil.right - coil.left) * cell) / 2;
/**
 * m²·K/kW, for the coil's outside, that its wall of steel and the water that streams in it hold back at so many litres a
 * minute: Dittus and Boelter's formula for a turbulent stream of water at about 40 °C (0.63 W/m·K, 0.66 mm²/s, Pr 4.3).
 */
const inTube = (perMinute: number) => {
  const { tube, inside } = coil,
    reynolds = (4 * perMinute) / 60_000 / (Math.PI * inside * 0.66e-6),
    passes = (0.023 * reynolds ** 0.8 * 4.3 ** 0.4 * 0.63e-3) / inside;
  return tube / inside / passes + (tube * Math.log(tube / inside)) / 2 / 0.05;
};
/** m/s through an opening for so many litres a minute. */
const speedOf = (perMinute: number) => perMinute / 60_000 / deep / (openings.high * cell);

/** The row of cells under the middle of the coil's first turn; its last one is at the lower opening. */
const coilTop = high - openings.from - openings.high / 2 - (coil.turns - 1) * coil.pitch;

export type TankPicture = Readonly<{ water: GPUBuffer; told: GPUBuffer }>;
/** What the tank told last, a few frames late. */
export type TankNews = Readonly<{
  rows: Float32Array;
  drawn: number;
  tapped: number;
  taken: number;
  gap: number;
}>;
export type HeatTank = Awaited<ReturnType<typeof createHeatTank>>;

const slice = [
    'tank_rows',
    'tank_openings',
    'tank_move',
    ...poissonSolveSequence(size, 3),
    'tank_project',
    ...Array.from({ length: parts }, (_, k) => (k % 2 ? 'tank_warm_back' : 'tank_warm')),
  ],
  bindings = [0, 1, 2, 5, 6, 7, 8, 9];

async function buildTankKernels(context: WebGpuContext) {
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
        `const NX = ${wide};\nconst NY = ${high};\nconst CELL = ${cell};\nconst PARTS = ${parts};
const SLOT = ${openings.high};
const HIGH = ${openings.from};
const CELL_HOLDS = ${cellHolds};
const CUTS = ${cuts};
const COIL_SHARE = ${share};
const COIL_TUBE = ${coil.tube};
const COIL_LEFT = ${coil.left};
const COIL_RIGHT = ${coil.right};
const COIL_PITCH = ${coil.pitch};
const COIL_TOP = ${coilTop};`,
        tankWgsl,
      ].join('\n'),
    ).gpu,
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    names = [...new Set(slice)],
    pipelines = await Promise.all(
      names.map((entryPoint) =>
        gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
      ),
    );
  return { layout, pipelines: new Map(names.map((name, k) => [name, pipelines[k]])) };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildTankKernels> }
>();
/** The tank's pipelines, built once a context. */
export function tankKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildTankKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const groups = (name: string): readonly [number, number] =>
  name === 'tank_rows'
    ? [Math.ceil(high / 64), 1]
    : name === 'tank_openings'
      ? [1, 1]
      : (poissonSolveGroups(name, size) ?? [Math.ceil(wide / 8), Math.ceil(high / 8)]);

/**
 * The heat pump's buffer tank: a slice of water on the graphics chip (fields/heat-tank.wgsl), which layers itself by its
 * weight. The machine gives heat and a flow, and learns a few frames late how warm the water is at the bottom.
 */
export async function createHeatTank(context: WebGpuContext) {
  const { gpu } = context.device,
    set = await tankKernelsOf(context).kernels,
    // Usage numbers for the same reason: uniform 0x40, storage 0x80, to copy into 0x08, from 0x04, to read 0x01.
    storage = (words: number) => gpu.createBuffer({ size: 4 * words, usage: 0x80 | 0x08 | 0x04 }),
    frame = gpu.createBuffer({ size: 48, usage: 0x40 | 0x08 }),
    planes = [4 * cells, 4 * cells, 4 * cells, cells, 4].map(storage),
    water = storage(6 * cells),
    tells = storage(told),
    staging = gpu.createBuffer({ size: 4 * told, usage: 0x01 | 0x08 }),
    buffers = [frame, ...planes, water, tells],
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: buffers.map((buffer, k) => ({ binding: bindings[k], resource: { buffer } })),
    });
  let due = 0,
    fills = 0,
    reading = false,
    disposed = false,
    news!: TankNews;
  const take = (words: Float32Array) => {
    const [drawn, tapped, , , taken] = words.subarray(high);
    const rows = words.slice(0, high),
      mean = (all: Float32Array) => all.reduce((sum, each) => sum + each, 0) / all.length;
    news = { rows, drawn, tapped, taken, gap: mean(words.subarray(high + 5)) - mean(rows.subarray(coilTop)) };
  };
  const read = () => {
    const issued = fills;
    reading = true;
    staging.mapAsync(0x01).then(
      () => {
        reading = false;
        if (disposed) {
          return;
        }
        const words = new Float32Array(staging.getMappedRange().slice(0));
        staging.unmap();
        if (issued === fills) {
          take(words);
        }
      },
      // Disposal destroys the staging buffer under a pending read.
      () => (reading = false),
    );
  };
  /** Fills it with fresh water, which stands still. */
  function fill() {
    fills++;
    due = 0;
    const words = new Float32Array(told).fill(start);
    words[high + 4] = 0;
    words[high + 3] = openings.from;
    gpu.queue.writeBuffer(tells, 0, words);
    gpu.queue.writeBuffer(water, 0, new Float32Array(6 * cells).fill(start, 0, 2 * cells));
    gpu.queue.writeBuffer(planes[0], 0, new Float32Array(4 * cells));
    take(words);
  }
  fill();
  return {
    picture: { water, told: tells } satisfies TankPicture,
    fill,
    /** So many seconds of the machine's time: its heat in kW, the litres a minute that it moves, whether through the coil, and those that the tap draws. */
    run(
      { heat, flow, draws, coiled }: Readonly<{ heat: number; flow: number; draws: number; coiled: boolean }>,
      seconds: number,
    ) {
      due += (seconds * faster) / dt;
      const taken = takeFixedSteps(due);
      due -= taken;
      if (!taken) {
        return;
      }
      const data = new ArrayBuffer(frame.size);
      new Uint32Array(data).set([wide, high, 0, 0]);
      new Float32Array(data, 16).set([
        dt,
        heat / (litre * flow),
        coiled ? 0 : speedOf(flow),
        speedOf(draws),
        cold,
        litre * draws * dt,
        coiled ? litre * flow : 0,
        inTube(flow),
      ]);
      gpu.queue.writeBuffer(frame, 0, data);
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
      pass.setBindGroup(0, group);
      for (let k = 0; k < taken; k++) {
        for (const name of slice) {
          pass.setPipeline(set.pipelines.get(name)!);
          pass.dispatchWorkgroups(...groups(name));
        }
      }
      pass.end();
      const reads = !reading;
      if (reads) {
        encoder.copyBufferToBuffer(tells, 0, staging, 0, 4 * told);
      }
      context.submit(encoder);
      if (reads) {
        read();
      }
    },
    news: () => news,
    inspect: () => ({ water, told: tells }),
    dispose() {
      disposed = true;
      context.deferCleanup(() => [...buffers, staging].forEach((buffer) => buffer.destroy()));
    },
  };
}
