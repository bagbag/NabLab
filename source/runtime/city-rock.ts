import cityRockWgsl from '../fields/city-rock.wgsl?raw';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import elasticWgsl from '../fields/grid-elastic.wgsl?raw';
import groundWgsl from '../fields/quake-ground.wgsl?raw';
import { cityQuake, faultPatches } from '../model/city-block';
import { elasticStabilityLimit } from './grid-solvers/elastic';
import type { WebGpuContext } from './webgpu-context';

/** Where a fault slips under the street, in metres, how strongly, and when on the city's clock. */
export type CityFault = Readonly<{ x: number; y: number; strength: number; start: number }>;

const { cell, left, columns, rows, band, faults: most, weathered } = cityQuake,
  nodes = [columns + 2 * band, rows + 2 * band] as const,
  /** Metres between the places where the soil and the picture read the rock: finer than its cells, for a sharp edge at a fault. */
  sample = 0.25,
  samples = [(columns * cell) / sample, (rows * cell) / sample] as const,
  lasts = Math.max(...faultPatches.map(([after]) => after)) + cityQuake.slips,
  number = (value: number) => value.toFixed(4);
/** Where the tally keeps how the rock's top moves, and how long that is. */
export const rockTopBytes = 16 * samples[0];
export const cityRockConstantsWgsl = (topWord: number) =>
  [
    `const QUAKES = ${most}u;`,
    `const ROCK_CELL = ${number(cell)};`,
    `const ROCK_LEFT = ${number(left)};`,
    `const ROCK_COLUMNS = ${columns}u;`,
    `const ROCK_ROWS = ${rows}u;`,
    `const ROCK_SAMPLE = ${number(sample)};`,
    `const ROCK_SAMPLES = ${samples[0]}u;`,
    `const ROCK_TOP = ${topWord}u;`,
    `const ROCK_DIP = ${number((cityQuake.dip * Math.PI) / 180)};`,
    `const RUPTURE = ${number(cityQuake.runs)};`,
    `const ROCK_PATCH_LASTS = ${number(cityQuake.slips)};`,
    `const ROCK_TOP_LASTS = ${number(cityQuake.top.slips)};`,
    `const ROCK_SETTLES = ${number(cityQuake.settles)};`,
    `const ROCK_LASTS = ${number(lasts)};`,
    `const BREAKS = ${faultPatches.length}u;`,
    `const ROCK_BREAKS = array<vec4f, ${faultPatches.length}>(${faultPatches.map((own) => `vec4f(${own.map(number).join(', ')})`).join(', ')});`,
  ].join('\n');

const kernels = [
  'elastic_velocity',
  'elastic_stress',
  'rock_slip',
  'rock_way',
  'rock_top',
  'rock_look',
] as const;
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
    // P speed, S speed and weight, each plus one, where the rock is weathered.
    medium = buffer(12 * count),
    motion = buffer(16 * count),
    status = buffer(4),
    look = gpu.createTexture({ size: [...samples], format: 'rgba16float', usage: 0x04 | 0x08 | 0x10 });
  owned.push(look);
  gpu.queue.writeBuffer(
    medium,
    0,
    Float32Array.from({ length: 3 * count }, (_, i) => {
      const row = Math.floor((i % count) / nodes[0]) - band;
      return (row + 0.5) * cell < weathered.deep
        ? 1 + [weathered.squeeze, weathered.shear, weathered.weight][Math.floor(i / count)]
        : 0;
    }),
  );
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
  const show = (pass: GPUComputePassEncoder) => {
      pass.setPipeline(set.pipelines.rock_look);
      pass.setBindGroup(0, groups[now]);
      pass.setBindGroup(1, street);
      pass.dispatchWorkgroups(Math.ceil(samples[0] / 8), Math.ceil(samples[1] / 8));
    },
    calm = (encoder: GPUCommandEncoder) => {
      levels.forEach((level) => encoder.clearBuffer(level));
      encoder.clearBuffer(tally, topAt, rockTopBytes / 2);
    };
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
          // No quake of its own.
          ...Array<number>(8).fill(0),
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
    /** Lays it to rest where it is now. */
    rest(encoder: GPUCommandEncoder) {
      calm(encoder);
      const pass = encoder.beginComputePass();
      show(pass);
      pass.end();
      until = -1;
    },
    /** Puts it back in its place. */
    still(encoder: GPUCommandEncoder) {
      calm(encoder);
      encoder.clearBuffer(motion);
      encoder.clearBuffer(tally, topAt + rockTopBytes / 2, rockTopBytes / 2);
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
      if (faults.some(({ from }) => (steps - from) * step < lasts)) {
        go('rock_slip');
      }
      go('rock_way');
      go('rock_top', Math.ceil(samples[0] / 64), 1);
      now = 1 - now;
      steps++;
    },
    /** Once a frame, for the drawing. */
    show,
    dispose: () => owned.forEach((made) => made.destroy()),
  };
}
