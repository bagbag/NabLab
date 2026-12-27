import plasticWgsl from '../fields/plastic-grid.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { plastic, plasticSheet, plasticShapes, plasticView, type PlasticSheet } from '../model/plastic';
import type { GridAdapter } from './grid-webgpu';
import { compilePlasticSolver, solveNumbers } from './plastic-solve';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What the pull on the shape is now. */
export type PlasticReading = Readonly<{
  /** N. */
  force: number;
  /** The hand has gone further than the plastic follows. */
  most: boolean;
  /** Where the pull that waits at the start takes hold, and which way, as shares of the width from the lower left. */
  waits: PlasticSheet['start'] | undefined;
  /** The hand presses down and cannot pull. */
  presses: boolean;
}>;
/** What draws a shape of plastic (runtime/field-plastic.ts). Borrowed until the grid's next advance. */
export type PlasticPicture = Readonly<{
  shift: GPUBuffer;
  stress: GPUBuffer;
  depths: GPUBuffer;
  filled: GPUBuffer;
  sums: GPUBuffer;
  /** How many cells have anything in them. */
  count: number;
  /** Nanometres by which the light's halves part, for a stretch of 1. */
  delay: number;
  /** One colour in place of white. */
  single: boolean;
  reading: PlasticReading;
}>;

const { nx: wide, ny: high, width } = plasticView,
  /** Enough for the stripes to stand still in every shape (docs/field-experiments.md). */
  rounds = 35,
  /** Rounds in one frame while the clock runs: the first few already show nearly everything. */
  roundsPerFrame = 7,
  /** The swing after the hand lets go: how fast it fades, and swings a second. */
  fade = 0.11,
  swings = 5,
  kernels = [
    'hold',
    'share_out',
    'sum_hold',
    'sum_gives',
    'total_gives',
    'stresses',
    'nearness',
    'nearest',
    'lead',
    'publish',
  ] as const;

async function buildPlasticKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    constants = `
const SIZE = vec2u(${wide}u, ${high}u);
const NUMBERS = ${solveNumbers}u;
const POISSON = ${plastic.poisson};
const STRETCH = ${plastic.stretch};
const TURN = ${plastic.turn};
const FINGER = ${(plastic.finger * wide).toFixed(4)};
const PI = 3.14159265;
`,
    { gpu: module } = context.device.createShader(constants + plasticWgsl),
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 4,
      buffer: { type },
    }),
    layout = gpu.createBindGroupLayout({
      entries: [
        entry(0, 'uniform'),
        entry(1, 'read-only-storage'),
        ...[2, 3, 4].map((k) => entry(k, 'storage')),
      ],
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [entry(0, 'storage')] }),
    shared = gpu.createPipelineLayout({ bindGroupLayouts: [layout, outputLayout] }),
    [solver, ...made] = await Promise.all([
      compilePlasticSolver(context, wide, high, plastic.poisson),
      ...kernels.map((entryPoint) =>
        gpu.createComputePipelineAsync({ layout: shared, compute: { module, entryPoint } }),
      ),
    ]);
  return {
    solver,
    layout,
    outputLayout,
    pipelines: Object.fromEntries(kernels.map((name, k) => [name, made[k]])) as Readonly<
      Record<(typeof kernels)[number], GPUComputePipeline>
    >,
  };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildPlasticKernels> }
>();
/** The passes of the plastic, built once a context. */
export function plasticKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildPlasticKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const shapeOf = ({ grid }: GridFieldObject) => plasticShapes[grid.params.shape];

/**
 * A shape of clear plastic as a grid: a hand holds it at a spot, and it comes to rest at once under every pull. The
 * grid's nodes publish the difference between the greatest and the least pull there, in N/mm².
 */
export async function createPlasticAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    { solver: begun, layout, outputLayout, pipelines } = await plasticKernelsOf(context).kernels,
    solver = begun(),
    owned: GPUBuffer[] = [],
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x08 copy destination.
    buffer = (size: number, usage = 0x80) => {
      const made = gpu.createBuffer({ size, usage: usage | 0x08 });
      owned.push(made);
      return made;
    },
    params = buffer(64, 0x40),
    stress = buffer(16 * solver.nodes),
    depths = buffer(8 * solver.nodes),
    filled = buffer(4 * wide * high),
    group = gpu.createBindGroup({
      layout,
      entries: [params, solver.cells, solver.outer, solver.sums, stress].map((item, binding) => ({
        binding,
        resource: { buffer: item },
      })),
    });
  let current = node,
    disposed = false,
    time = 0,
    sheet = plasticSheet(shapeOf(node)),
    // Where the hand took hold and where it is now, in cells from the lower left.
    held: { x: number; y: number; toX: number; toY: number } | undefined,
    /** What the pull does: waits as at the start, follows the hand, stays, swings back, or is gone. */
    pull: 'waits' | 'follows' | 'stays' | 'swings' | 'gone' = 'waits',
    letGo = 0,
    turning = 0,
    left = 0,
    /** What has to be worked out anew before the next round. */
    fresh: 'shape' | 'hold' | 'flank' | undefined,
    force = { x: 0, y: 0, near: 0 },
    reading = false,
    /** Shapes and restarts so far: what was read of an old one says nothing about the next. */
    begins = 0,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const begin = () => {
    time = 0;
    held = undefined;
    pull = 'waits';
    turning = sheet.turn(sheet.start.x, sheet.start.y, ...sheet.start.way);
    fresh = 'shape';
    force = { x: 0, y: 0, near: 0 };
    begins++;
  };
  begin();
  const writeFlanks = () => {
    sheet.flanks.forEach((cells, way) => {
      for (const e of cells) {
        gpu.queue.writeBuffer(solver.cells, 16 * e, new Float32Array([way === turning ? 1 : 0]));
      }
    });
  };
  const outputGroup = (outputs: GPUBuffer) => {
    if (output?.buffer !== outputs) {
      output = {
        buffer: outputs,
        group: gpu.createBindGroup({
          layout: outputLayout,
          entries: [{ binding: 0, resource: { buffer: outputs } }],
        }),
      };
    }
    return output.group;
  };
  const swing = () =>
    pull === 'gone'
      ? 0
      : pull === 'swings'
        ? Math.exp((letGo - time) / fade) * Math.cos(2 * Math.PI * swings * (time - letGo))
        : 1;
  const write = (offset: number) => {
    const { start, presses } = sheet,
      spot = held ?? { x: start.x * wide, y: start.y * wide, toX: 0, toY: 0 },
      length = Math.hypot(...start.way),
      bytes = new ArrayBuffer(64),
      f = new Float32Array(bytes),
      words = new Uint32Array(bytes);
    f.set([
      spot.x,
      spot.y,
      spot.toX - spot.x,
      spot.toY - spot.y,
      start.way[0] / length,
      start.way[1] / length,
      start.share,
    ]);
    words[7] = pull === 'follows' ? 0 : pull === 'waits' ? 1 : 2;
    f[8] = swing();
    words.set([presses ? 1 : 0, offset], 9);
    f[11] = current.grid.params.stiffness;
    words.set(nodes(), 12);
    gpu.queue.writeBuffer(params, 0, bytes);
  };
  /** Reads how hard the hand pulls, without holding up a frame for it. */
  const feel = () => {
    const of = begins;
    reading = true;
    readWords(context, solver.sums, [{ word: 4 * 7, count: 5 }])
      .then(([, , x, y, near]) => {
        if (of === begins && !disposed) {
          force = { x, y, near };
        }
      })
      .catch(() => {
        // The number stands still; the picture goes on.
      })
      .finally(() => (reading = false));
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      const poke = pokes.at(-1);
      if (!poke) {
        return;
      }
      if (!poke.holds) {
        if (held && pull === 'follows') {
          pull = current.grid.params.keep ? 'stays' : 'swings';
          letGo = time;
        }
        return;
      }
      const c = Math.cos(world.rotation),
        s = Math.sin(world.rotation),
        dx = (poke.x - world.x) / world.size,
        dy = (poke.y - world.y) / world.size,
        x = (0.5 + c * dx + s * dy) * wide,
        y = high / 2 - (c * dy - s * dx) * wide;
      if (held && pull === 'follows') {
        held.toX = x;
        held.toY = y;
        const next = sheet.turn(held.x / wide, held.y / wide, x - held.x, y - held.y);
        if (next !== turning && sheet.flanks[0].length) {
          turning = next;
          fresh ??= 'flank';
        }
      } else if (sheet.holds(x / wide, y / wide)) {
        held = { x, y, toX: x, toY: y };
        pull = 'follows';
        fresh = fresh === 'shape' ? fresh : 'hold';
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / 120,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return time;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get plastic() {
      const { thickness, stiffness, light } = current.grid.params;
      return {
        shift: solver.outer,
        stress,
        depths,
        filled,
        sums: solver.sums,
        count: sheet.filled.length,
        delay: plastic.delay * thickness * stiffness,
        single: light === 1,
        reading: {
          // A pull of 1 stretches a strip one cell wide by 1.
          force: Math.hypot(force.x, force.y) * (width / wide) * thickness * stiffness,
          most: pull === 'follows' && force.near > 1,
          waits: pull === 'waits' ? sheet.start : undefined,
          presses: sheet.presses,
        },
      };
    },
    fits: ({ grid }) => grid.solver === 'plastic',
    update(next) {
      alive();
      const before = shapeOf(current);
      current = next;
      if (before !== shapeOf(next)) {
        sheet = plasticSheet(shapeOf(next));
        begin();
      }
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
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      time += seconds;
      if (pull === 'swings' && time - letGo > 8 * fade) {
        pull = 'gone';
      }
      if (fresh === 'shape') {
        gpu.queue.writeBuffer(solver.cells, 0, sheet.cells);
        gpu.queue.writeBuffer(depths, 0, sheet.depths);
        gpu.queue.writeBuffer(filled, 0, sheet.filled);
      }
      if (fresh && fresh !== 'hold') {
        writeFlanks();
      }
      write(offset);
      const encoder = gpu.createCommandEncoder();
      if (fresh && fresh !== 'flank') {
        encoder.clearBuffer(solver.outer, 0, 16 * solver.nodes);
      }
      const pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        }),
        run = (name: (typeof kernels)[number], x: number, y = 1) => {
          pass.setPipeline(pipelines[name]);
          pass.setBindGroup(0, group);
          pass.dispatchWorkgroups(x, y);
        },
        every = [Math.ceil((wide + 1) / 8), Math.ceil((high + 1) / 8)] as const,
        groups = Math.ceil(solver.nodes / 256);
      pass.setBindGroup(1, outputGroup(outputs));
      if (fresh) {
        if (fresh !== 'hold') {
          solver.setup(pass);
        }
        if (fresh !== 'flank') {
          run('hold', ...every);
          run('sum_hold', groups);
          run('total_gives', 1);
          run('share_out', ...every);
        }
        solver.resume(pass);
        left = rounds;
        fresh = undefined;
      }
      if (left) {
        // A clock that stands gives no more frames, except those of the hand.
        const now = seconds || held ? Math.min(left, roundsPerFrame) : left;
        for (let k = 0; k < now; k++) {
          solver.round(pass);
        }
        left -= now;
        pass.setBindGroup(1, outputGroup(outputs));
        run('stresses', ...every);
        run('sum_gives', groups);
        run('total_gives', 1);
        run('nearness', Math.ceil(wide / 32), Math.ceil(high / 32));
        run('nearest', 1);
      }
      run('lead', 1);
      const [nx, ny] = nodes();
      run('publish', Math.ceil(nx / 8), Math.ceil(ny / 8));
      pass.end();
      context.submit(encoder);
      if (!reading) {
        feel();
      }
      return 1;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: solver.outer,
        previous: solver.sums,
        third: stress,
        meanSquare: stress,
        medium: stress,
        mediumStride: 0,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        context.deferCleanup(() => {
          solver.dispose();
          owned.forEach((item) => item.destroy());
        });
      }
    },
  };
}
