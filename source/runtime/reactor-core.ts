import coreWgsl from '../fields/reactor-core.wgsl?raw';
import {
  core,
  fullPower,
  lateShare,
  neutronFloats,
  neutronRoom,
  openedReactor,
  plateCells,
  reactorField,
  reactorGrid,
  reactorLaw,
  reactorPlates,
  rodHalf,
  rodPlaces,
  step,
  waiting,
} from '../model/reactor';
import type { WebGpuContext } from './webgpu-context';

const { nx, ny, cell } = reactorGrid,
  cells = nx * ny,
  /** Steps in one go at the most, and bytes from the settings of one to the next. */
  mostSteps = 8,
  /** The picture shows one of so many neutrons. */
  shownOf = 6,
  stride = 256;

const real = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);
/** The numbers of model/reactor.ts as the shaders name them. */
export const reactorConstants = [
  ...Object.entries(reactorLaw)
    .filter(([name]) => name !== 'source')
    .map(
      ([name, value]) =>
        `const ${name.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()} = ${real(value)};`,
    ),
  `const SOURCE = ${reactorLaw.source}u;`,
  `const STEP = ${real(step)};`,
  `const WAITING = ${real(waiting)};`,
  `const FULL_POWER = ${real(fullPower)};`,
  `const ROOM = ${neutronRoom}u;`,
  `const FIELD = vec2f(${real(reactorField.width)}, ${real(reactorField.height)});`,
  `const CELLS = vec2i(${nx}, ${ny});`,
  `const CELL = ${real(cell)};`,
  `const PLATES = vec4i(${reactorPlates.left}, ${reactorPlates.top}, ${reactorPlates.right}, ${reactorPlates.bottom});`,
  `const PLATE_PITCH = ${reactorPlates.pitch};`,
  `const PLATE_WIDE = ${reactorPlates.wide};`,
  `const PLATE_CELLS = ${plateCells};`,
  `const CORE_TOP = ${real(core.top)};`,
  `const CORE_BOTTOM = ${real(core.bottom)};`,
  // Only for the picture: which neutrons and splits it shows, and how long the light of a split lasts, in seconds.
  `const TURN = ${2 * Math.PI};`,
  `const SHOWN_OF = ${shownOf}u;`,
  'const FLASH = -2.0;',
  'const FLASH_OF = 12u;',
  'const FLASH_TIME = 0.2;',
  `const RODS = ${rodPlaces.length};`,
  `const ROD_FIRST = ${real(rodPlaces[0])};`,
  `const ROD_PITCH = ${real(Number((rodPlaces[1] - rodPlaces[0]).toFixed(6)))};`,
  `const ROD_HALF = ${real(rodHalf)};`,
].join('\n');

const bound = (binding: number, type: GPUBufferBindingType, dynamic = false) => ({
  binding,
  visibility: 4,
  buffer: { type, hasDynamicOffset: dynamic },
});

async function buildKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    layout = gpu.createBindGroupLayout({
      entries: [
        bound(0, 'uniform', true),
        bound(1, 'read-only-storage'),
        bound(2, 'storage'),
        bound(3, 'storage'),
        bound(4, 'storage'),
        bound(5, 'read-only-storage'),
        bound(6, 'storage'),
      ],
    }),
    // Apart, since a buffer cannot be written in the pass step that takes its counts.
    countLayout = gpu.createBindGroupLayout({ entries: [bound(0, 'storage')] }),
    { gpu: module } = context.device.createShader(`${reactorConstants}\n${coreWgsl}`),
    made = (entryPoint: string, ...layouts: GPUBindGroupLayout[]) =>
      gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: layouts }),
        compute: { module, entryPoint },
      }),
    [fly, warm, turn] = await Promise.all([
      made('reactor_fly', layout),
      made('reactor_warm', layout),
      made('reactor_turn', layout, countLayout),
    ]);
  return { layout, countLayout, fly, warm, turn };
}
const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: ReturnType<typeof buildKernels> }>();
/** The core's pipelines, built once a context. */
export function reactorKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

/** What draws the core: borrowed until its next step. */
export type CoreBuffers = Readonly<{
  neutrons: GPUBuffer;
  /** Heat of every cell, then the glow round it. */
  cells: GPUBuffer;
  /** An indirect draw of all neutrons from byte 16 on. */
  counts: GPUBuffer;
}>;

/** The core on the graphics chip. `counted` gets the splits and the seconds they took, a frame or two late. */
export async function createReactorCore(
  context: WebGpuContext,
  counted: (splits: number, seconds: number) => void,
) {
  const { gpu } = context.device,
    set = await reactorKernelsOf(context).kernels,
    buffer = (size: number, usage: number) => gpu.createBuffer({ size, usage }),
    // Uniform 0x40, storage 0x80, indirect 0x100, to copy into 0x08, from 0x04, to read 0x01: the globals are not in this build's types.
    settings = buffer(stride * mostSteps, 0x40 | 0x08),
    neutrons = [0, 1].map(() => buffer(4 * neutronFloats * neutronRoom, 0x80 | 0x08)),
    tally = buffer(16, 0x80 | 0x08 | 0x04),
    splits = buffer(4 * cells, 0x80 | 0x08),
    heats = [0, 1].map(() => buffer(8 * cells, 0x80 | 0x08 | 0x04)),
    counts = buffer(32, 0x80 | 0x08 | 0x100),
    staging = buffer(16, 0x01 | 0x08),
    groups = [0, 1].map((k) =>
      gpu.createBindGroup({
        layout: set.layout,
        entries: [
          { binding: 0, resource: { buffer: settings, size: 48 } },
          ...[neutrons[k], neutrons[1 - k], tally, splits, heats[k], heats[1 - k]].map((one, n) => ({
            binding: n + 1,
            resource: { buffer: one },
          })),
        ],
      }),
    ),
    countGroup = gpu.createBindGroup({
      layout: set.countLayout,
      entries: [{ binding: 0, resource: { buffer: counts } }],
    });
  let now = 0,
    steps = 0,
    fills = 0,
    read = { splits: 0, steps: 0 },
    reading = false,
    disposed = false;
  /** Takes what the chip tells, a frame or two late. */
  const tell = () => {
    const issued = fills,
      at = steps;
    reading = true;
    staging.mapAsync(0x01).then(
      () => {
        reading = false;
        if (disposed) {
          return;
        }
        const total = new Uint32Array(staging.getMappedRange())[2];
        staging.unmap();
        if (issued === fills && at > read.steps) {
          counted((total - read.splits) >>> 0, (at - read.steps) * step);
          read = { splits: total, steps: at };
        }
      },
      // Disposal destroys the staging buffer under a pending read.
      () => (reading = false),
    );
  };
  return {
    get buffers(): CoreBuffers {
      return { neutrons: neutrons[now], cells: heats[now], counts };
    },
    mostSteps,
    /** The core as the scene opens. */
    fill() {
      const { neutrons: first, count, heat } = openedReactor();
      const marked = first.slice();
      for (let n = 2; n < neutronFloats * count; n += neutronFloats * shownOf) {
        marked[n] += 2 * Math.PI;
      }
      now = 0;
      steps = 0;
      read = { splits: 0, steps: 0 };
      fills++;
      gpu.queue.writeBuffer(neutrons[0], 0, marked);
      gpu.queue.writeBuffer(tally, 0, new Uint32Array([count, 0, 0, 0]));
      gpu.queue.writeBuffer(splits, 0, new Uint32Array(cells));
      gpu.queue.writeBuffer(heats[0], 0, heat);
      gpu.queue.writeBuffer(heats[0], 4 * cells, new Float32Array(cells));
      gpu.queue.writeBuffer(counts, 0, new Uint32Array([Math.ceil(count / 64), 1, 1, 0, 4, count, 0, 0]));
    },
    /** One step for each entry of `rods`, which says how far every rod is in; then the heat goes to `outputs`. */
    run(rods: readonly (readonly number[])[], late: boolean, outputs: GPUBuffer, offset: number) {
      const bytes = new ArrayBuffer(stride * rods.length);
      rods.forEach((depths, k) => {
        new Uint32Array(bytes, stride * k, 1)[0] = Math.imul(steps + k + 1, 0x9e3779b9);
        new Float32Array(bytes, stride * k + 4, 1)[0] = late ? lateShare : 0;
        new Float32Array(bytes, stride * k + 16, depths.length).set(depths);
      });
      const encoder = gpu.createCommandEncoder();
      if (rods.length) {
        gpu.queue.writeBuffer(settings, 0, bytes);
        const pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
        for (let k = 0; k < rods.length; k++) {
          pass.setBindGroup(0, groups[now], [stride * k]);
          pass.setPipeline(set.fly);
          pass.dispatchWorkgroupsIndirect(counts, 0);
          pass.setPipeline(set.warm);
          pass.dispatchWorkgroups(Math.ceil(nx / 8), Math.ceil(ny / 8));
          pass.setPipeline(set.turn);
          pass.setBindGroup(1, countGroup);
          pass.dispatchWorkgroups(1);
          now = 1 - now;
        }
        pass.end();
        steps += rods.length;
      }
      encoder.copyBufferToBuffer(heats[now], 0, outputs, 4 * offset, 4 * cells);
      const reads = !reading && rods.length > 0;
      if (reads) {
        encoder.copyBufferToBuffer(tally, 0, staging, 0, 16);
      }
      context.submit(encoder);
      if (reads) {
        tell();
      }
    },
    dispose() {
      disposed = true;
      context.deferCleanup(() =>
        [settings, ...neutrons, tally, splits, ...heats, counts, staging].forEach((one) => one.destroy()),
      );
    },
  };
}
