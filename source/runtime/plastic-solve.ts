import solveWgsl from '../fields/plastic-solve.wgsl?raw';
import type { WebGpuContext } from './webgpu-context';

/** What a square cell's corners pull with when each moves by one: 4 x 4 blocks of xx, xy, yx, yy. Stiffness 1. */
export function cellStiffness(poisson: number): readonly (readonly number[])[] {
  const c = 1 / (1 - poisson ** 2),
    shear = (c * (1 - poisson)) / 2,
    g = 0.5 / Math.sqrt(3),
    blocks = Array.from({ length: 16 }, () => [0, 0, 0, 0]);
  for (let q = 0; q < 4; q++) {
    const x = 0.5 + (q & 1 ? g : -g),
      y = 0.5 + (q & 2 ? g : -g),
      slope = [0, 1, 2, 3].map((k) => [
        (k & 1 ? 1 : -1) * (k & 2 ? y : 1 - y),
        (k & 2 ? 1 : -1) * (k & 1 ? x : 1 - x),
      ]);
    for (let k = 0; k < 4; k++) {
      for (let b = 0; b < 4; b++) {
        const [kx, ky] = slope[k],
          [bx, by] = slope[b],
          to = blocks[4 * k + b];
        to[0] += 0.25 * (c * kx * bx + shear * ky * by);
        to[1] += 0.25 * (c * poisson * kx * by + shear * ky * bx);
        to[2] += 0.25 * (c * poisson * ky * bx + shear * kx * by);
        to[3] += 0.25 * (c * ky * by + shear * kx * bx);
      }
    }
  }
  return blocks;
}

/** Single numbers at the start of `sums`, in fours; the picture and the hand keep theirs there too. */
export const solveNumbers = 16;
const slot = 256,
  /** Of a smoothing step: a little above the greatest a cell pattern can have (2.34). */
  highest = 2.45,
  lowest = highest / 6,
  coarsestSweeps = 24;
/** The planes of answers (fields/plastic-solve.wgsl). */
const first = 1,
  second = 2;

const names = [
  'mean',
  'coarsen',
  'own',
  'begin',
  'sweep',
  'rest',
  'down',
  'up',
  'resume',
  'turn',
  'try_way',
  'advance',
  'sum_gain',
  'sum_way',
  'total_gain',
  'total_way',
] as const;
type Name = (typeof names)[number];

/** The grids from the finest on: halves while both sides can be halved and more than a handful of cells are left. */
function gridsOf(nx: number, ny: number) {
  const grids: Readonly<Record<'level' | 'nx' | 'ny' | 'node' | 'cell' | 'block', number>>[] = [];
  for (let node = 0, cell = 0, block = 0; ;) {
    const level = grids.length;
    grids.push({ level, nx, ny, node, cell, block });
    node += (nx + 1) * (ny + 1);
    cell += level < 2 ? nx * ny : 0;
    block += level < 2 ? 0 : 64 * nx * ny;
    if (nx % 2 || ny % 2 || Math.min(nx, ny) <= 6) {
      return { grids, nodes: node, cells: cell, blocks: Math.max(64, block) };
    }
    nx /= 2;
    ny /= 2;
  }
}

/** Builds the passes for `nx` x `ny` cells of a body that narrows by `poisson`; each call of the result gives a body. */
export async function compilePlasticSolver(context: WebGpuContext, nx: number, ny: number, poisson: number) {
  const { gpu } = context.device,
    { grids, nodes, cells: cellCount, blocks } = gridsOf(nx, ny),
    fine = (nx + 1) * (ny + 1),
    constants = `
const NODES = ${nodes}u;
const FINE = ${fine}u;
const NUMBERS = ${solveNumbers}u;
const STIFF = array<vec4f, 16>(${cellStiffness(poisson)
      .map((four) => `vec4f(${four.map((v) => v.toFixed(9)).join(', ')})`)
      .join(', ')});
`,
    { gpu: module } = context.device.createShader(constants + solveWgsl),
    // GPUShaderStage.COMPUTE and GPUBufferUsage as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: 4,
          buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 },
        },
        ...[1, 2, 3, 4, 5, 6].map((binding) => ({
          binding,
          visibility: 4,
          buffer: { type: 'storage' as const },
        })),
      ],
    }),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    pipelines = Object.fromEntries(
      await Promise.all(
        names.map(async (entryPoint) => [
          entryPoint,
          await gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
        ]),
      ),
    ) as Readonly<Record<Name, GPUComputePipeline>>;
  return () => {
    const owned: GPUBuffer[] = [],
      buffer = (size: number, usage = 0x80 | 0x08 | 0x04) => {
        const made = gpu.createBuffer({ size, usage });
        owned.push(made);
        return made;
      },
      cells = buffer(16 * cellCount),
      outer = buffer(16 * 4 * fine),
      sums = buffer(16 * (solveNumbers + Math.ceil(fine / 256)));

    type Op = Readonly<{ name: Name; at: number; groups: readonly [number, number] }>;
    const words: ArrayBuffer[] = [];
    const op = (
      name: Name,
      level: number,
      {
        from = 0,
        to = 0,
        near = level,
        nearPlane = 0,
        keep = 0,
        step = 0,
        groups,
      }: Partial<
        Readonly<{
          from: number;
          to: number;
          near: number;
          nearPlane: number;
          keep: number;
          step: number;
          groups: readonly [number, number];
        }>
      > = {},
    ): Op => {
      const own = grids[level],
        beside = grids[near],
        data = new ArrayBuffer(slot);
      new Uint32Array(data).set([
        own.nx,
        own.ny,
        own.node,
        own.cell,
        own.block,
        level,
        from,
        to,
        beside.nx,
        beside.ny,
        beside.node,
        beside.cell,
        beside.block,
        nearPlane,
      ]);
      new Float32Array(data).set([keep, step], 14);
      words.push(data);
      const side = name === 'coarsen' ? 4 : 8;
      return {
        name,
        at: slot * (words.length - 1),
        groups: groups ?? [Math.ceil((own.nx + 1) / side), Math.ceil((own.ny + 1) / side)],
      };
    };
    const middle = (highest + lowest) / 2,
      half = (highest - lowest) / 2;
    /** The steps of a smoothing after the first. */
    const steps = (count: number) => {
      let last = half / middle;
      return Array.from({ length: count - 1 }, () => {
        const next = 1 / ((2 * middle) / half - last),
          made = { keep: next * last, step: (2 * next) / half };
        last = next;
        return made;
      });
    };
    const cycle = (level: number): readonly Op[] => {
      const start = op('begin', level, { to: first, step: 1 / middle });
      if (level === grids.length - 1) {
        return [
          start,
          ...steps(coarsestSweeps).map((step, k) =>
            op('sweep', level, { from: k % 2 ? second : first, to: k % 2 ? first : second, ...step }),
          ),
        ];
      }
      const [next] = steps(2);
      return [
        start,
        op('sweep', level, { from: first, to: second, ...next }),
        op('rest', level, { from: second }),
        op('down', level + 1, { near: level }),
        ...cycle(level + 1),
        op('up', level, { to: second, near: level + 1, nearPlane: second }),
        op('sweep', level, { from: second, to: first, step: 1 / middle }),
        op('sweep', level, { from: first, to: second, ...next }),
      ];
    };
    const all = [Math.ceil(fine / 256), 1] as const,
      one = [1, 1] as const,
      setup = [
        op('own', 0),
        ...grids
          .slice(1)
          .flatMap(({ level }) => [
            op(level === 1 ? 'mean' : 'coarsen', level, { near: level - 1 }),
            op('own', level),
          ]),
      ],
      resume = [op('resume', 0)],
      round = [
        ...cycle(0),
        op('sum_gain', 0, { from: second, groups: all }),
        op('total_gain', 0, { groups: one }),
        op('turn', 0, { from: second }),
        op('try_way', 0),
        op('sum_way', 0, { groups: all }),
        op('total_way', 0, { groups: one }),
        op('advance', 0),
      ],
      ops = buffer(slot * words.length, 0x40 | 0x08);
    words.forEach((data, k) => gpu.queue.writeBuffer(ops, slot * k, data));
    const group = gpu.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: ops, size: 64 } },
        ...[cells, buffer(4 * blocks), buffer(16 * nodes), buffer(16 * 4 * nodes), outer, sums].map(
          (item, k) => ({ binding: k + 1, resource: { buffer: item } }),
        ),
      ],
    });
    const run = (pass: GPUComputePassEncoder, list: readonly Op[]) => {
      for (const { name, at, groups } of list) {
        pass.setPipeline(pipelines[name]);
        pass.setBindGroup(0, group, [at]);
        pass.dispatchWorkgroups(...groups);
      }
    };
    return {
      /** Nodes of the finest grid. */
      nodes: fine,
      /** Four numbers a cell: how much of it is there, and how firmly it is held along x, across and along y. */
      cells,
      /** Four planes over the nodes; the first is the shift under both loads and the last the loads. */
      outer,
      sums,
      /** After the cells have changed. */
      setup: (pass: GPUComputePassEncoder) => run(pass, setup),
      /** After the loads or the cells have changed; the shift so far is where it starts from. */
      resume: (pass: GPUComputePassEncoder) => run(pass, resume),
      /** Each round brings the shift closer. */
      round: (pass: GPUComputePassEncoder) => run(pass, round),
      dispose: () => owned.forEach((item) => item.destroy()),
    };
  };
}
/** The loads among the planes of `outer`. */
export const loadPlane = 3;
