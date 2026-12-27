import cityRockWgsl from '../fields/city-rock.wgsl?raw';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import elasticWgsl from '../fields/grid-elastic.wgsl?raw';
import groundWgsl from '../fields/quake-ground.wgsl?raw';
import { cityQuake } from '../model/city-block';
import { elasticStabilityLimit } from './grid-solvers/elastic';
import type { WebGpuContext } from './webgpu-context';

/** Where a fault slips under the street, in metres, how strongly, and when on the city's clock. */
export type CityFault = Readonly<{ x: number; y: number; strength: number; start: number }>;

const { cell, left, columns, rows, band, faults: most } = cityQuake,
  nodes = [columns + 2 * band, rows + 2 * band] as const;
/** Where the tally keeps how the rock's top moves, and how long that is. */
export const rockTopBytes = 16 * columns;
export const cityRockConstantsWgsl = (topWord: number) =>
  [
    `const QUAKES = ${most}u;`,
    `const ROCK_CELL = ${cell.toFixed(2)};`,
    `const ROCK_LEFT = ${left}.0;`,
    `const ROCK_COLUMNS = ${columns}u;`,
    `const ROCK_ROWS = ${rows}u;`,
    `const ROCK_TOP = ${topWord}u;`,
    `const ROCK_SLIPS = ${cityQuake.slips};`,
    `const ROCK_LASTS = ${(cityQuake.breaks.at(-1)![0] + cityQuake.slips).toFixed(2)};`,
    `const BREAKS = ${cityQuake.breaks.length}u;`,
    `const ROCK_BREAKS = array<vec2f, ${cityQuake.breaks.length}>(${cityQuake.breaks.map(([after, share]) => `vec2f(${after.toFixed(2)}, ${share.toFixed(2)})`).join(', ')});`,
  ].join('\n');

const kernels = ['elastic_velocity', 'elastic_stress', 'rock_slip', 'rock_top', 'rock_look'] as const;
type Kernel = (typeof kernels)[number];

export async function createCityRockKernels(context: WebGpuContext, constants: string) {
  const gpu = context.device.gpu,
    layout = (...types: (readonly [number, GPUBufferBindingType | object])[]) =>
      gpu.createBindGroupLayout({
        entries: types.map(([binding, type]) => ({
          binding,
          // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
          visibility: 4,
          ...(typeof type === 'string' ? { buffer: { type } } : type),
        })),
      }),
    state = layout(
      [0, 'uniform'],
      [1, 'storage'],
      [4, 'read-only-storage'],
      [5, 'storage'],
      [6, 'storage'],
      [7, 'storage'],
    ),
    street = layout([0, 'uniform'], [1, 'storage'], [2, { storageTexture: { format: 'rgba16float' } }]),
    { gpu: module } = context.device.createShader(
      [constants, gridCommonWgsl, groundWgsl, elasticWgsl, cityRockWgsl].join('\n'),
    ),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [state, street] });
  const pipelines = Object.fromEntries(
    await Promise.all(
      kernels.map(async (entryPoint) => [
        entryPoint,
        await gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
      ]),
    ),
  ) as Record<Kernel, GPUComputePipeline>;
  return { state, street, pipelines };
}
export type CityRockKernels = Awaited<ReturnType<typeof createCityRockKernels>>;

/** The rock under one street. It rests, and costs nothing, until a fault slips. */
export function createCityRock(gpu: GPUDevice, set: CityRockKernels, tally: GPUBuffer, topAt: number) {
  const owned: (GPUBuffer | GPUTexture)[] = [],
    buffer = (size: number, usage = 0x80 | 0x08) => {
      const made = gpu.createBuffer({ size, usage });
      owned.push(made);
      return made;
    },
    count = nodes[0] * nodes[1],
    params = buffer(96, 0x40 | 0x08),
    slips = buffer(16 * most, 0x40 | 0x08),
    levels = [0, 1].map(() => buffer(20 * count)),
    // Nothing is set there: the rock is alike everywhere.
    medium = buffer(12 * count),
    motion = buffer(16 * count),
    status = buffer(4),
    look = gpu.createTexture({ size: [columns, rows], format: 'rgba16float', usage: 0x04 | 0x08 | 0x10 });
  owned.push(look);
  const view = look.createView(),
    groups = levels.map((level, k) =>
      gpu.createBindGroup({
        layout: set.state,
        entries: [params, level, medium, levels[1 - k], motion, status].map((item, i) => ({
          binding: [0, 1, 4, 5, 6, 7][i],
          resource: { buffer: item },
        })),
      }),
    ),
    street = gpu.createBindGroup({
      layout: set.street,
      entries: [
        { binding: 0, resource: { buffer: slips } },
        { binding: 1, resource: { buffer: tally } },
        { binding: 2, resource: view },
      ],
    });
  let now = 0,
    // Steps of the rock since it last lay still, and slices of the city to a step.
    steps = 0,
    every = 1,
    step = 1,
    until = -1,
    faults: readonly (CityFault & { from: number })[] = [];
  return {
    look,
    /** Whether it still moves. */
    moves: (time: number) => time < until,
    faults: (): readonly CityFault[] => faults,
    /** For slices of the city this long. */
    bind(slice: number) {
      const fastest = (0.9 * elasticStabilityLimit * cell) / cityQuake.squeeze;
      every = Math.floor(fastest / slice);
      step = every * slice;
      const bytes = new ArrayBuffer(96),
        f = new Float32Array(bytes);
      new Uint32Array(bytes).set([...nodes, 0, band]);
      f.set(
        [
          step / cell,
          (25 * cityQuake.squeeze) / (band * cell),
          step,
          1,
          cityQuake.squeeze,
          cityQuake.shear,
          1,
          0,
          0,
          0,
          0,
          cityQuake.wide / cell,
          (cityQuake.dip * Math.PI) / 180,
          0,
          0,
          -1,
        ],
        4,
      );
      gpu.queue.writeBuffer(params, 0, bytes);
    },
    slip(fault: CityFault) {
      faults = [{ ...fault, from: steps }, ...faults].slice(0, most);
      until = fault.start + cityQuake.rings;
      const f = new Float32Array(4 * most);
      faults.forEach(({ x, y, strength, from }, k) => f.set([x, -y, strength * cityQuake.size, from], 4 * k));
      gpu.queue.writeBuffer(slips, 0, f);
    },
    /** Lays it to rest. */
    still(encoder: GPUCommandEncoder) {
      [...levels, motion].forEach((item) => encoder.clearBuffer(item));
      encoder.clearBuffer(tally, topAt, rockTopBytes);
      steps = 0;
      until = -1;
      faults = [];
    },
    /** One slice of the city, the `taken`th. */
    run(pass: GPUComputePassEncoder, taken: number) {
      if (taken % every) {
        return;
      }
      const go = (name: Kernel, x = Math.ceil(nodes[0] / 8), y = Math.ceil(nodes[1] / 8)) => {
        pass.setPipeline(set.pipelines[name]);
        pass.setBindGroup(0, groups[now]);
        pass.setBindGroup(1, street);
        pass.dispatchWorkgroups(x, y);
      };
      go('elastic_velocity');
      go('elastic_stress');
      if (faults.some(({ from }) => (steps - from) * step < cityQuake.breaks.at(-1)![0] + cityQuake.slips)) {
        go('rock_slip');
      }
      go('rock_top', Math.ceil(columns / 64), 1);
      now = 1 - now;
      steps++;
    },
    /** Once a frame, for the drawing. */
    show(pass: GPUComputePassEncoder) {
      pass.setPipeline(set.pipelines.rock_look);
      pass.setBindGroup(0, groups[now]);
      pass.setBindGroup(1, street);
      pass.dispatchWorkgroups(Math.ceil(columns / 8), Math.ceil(rows / 8));
    },
    dispose: () => owned.forEach((made) => made.destroy()),
  };
}
