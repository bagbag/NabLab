import publishWgsl from '../fields/fault-publish.wgsl?raw';
import faultWgsl from '../fields/fault.wgsl?raw';
import {
  faultAhead,
  faultGround,
  faultKeeps,
  faultMagnitude,
  faultProfile,
  faultRoughness,
  faultStep,
  faultSticks,
  quakeCalm,
  quakeSlip,
} from '../model/fault';
import { faultLand, type FaultReading, type Quake } from '../model/fault-scene';
import type { GridFieldObject } from '../model/field-document';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What draws the two plates (runtime/field-fault.ts). Borrowed until the grid's next advance. */
export type FaultPicture = Readonly<{
  speeds: GPUBuffer;
  stress: GPUBuffer;
  moved: GPUBuffer;
  spots: GPUBuffer;
  clock: GPUBuffer;
  profile: GPUBuffer;
  marks: GPUBuffer;
  /** How far the new roads have taken the place of the old ones, 0 to 1. */
  mended: number;
  reading: FaultReading;
}>;

const { columns, rows, cell, ends, seed, pace, years } = faultLand,
  count = columns * rows,
  step = faultStep(cell),
  /** Scene seconds a slice, and the years it lasts between quakes. */
  slice = step / pace,
  yearly = slice * years,
  /** A frame never owes more: a slow machine shows a slower quake, not another one. */
  mostSteps = 64,
  /** The quakes that wait on the chip to be read, and the words before them. */
  logged = 32,
  head = 12,
  /** Scene seconds between two looks at the years and quakes, and in which new roads show. */
  lookSeconds = 0.08,
  mendSeconds = 1.5,
  /** MPa of load at which a part of it goes into the grid, and that part. */
  heavy = 40,
  folds = 30,
  /** Seconds after which waves have died away for good. */
  silent = 120,
  profile = faultProfile(rows, cell),
  number = (value: number) => `${Math.fround(value).toExponential(8)}f`,
  { shear, vs, vp, thick } = faultGround,
  density = shear / vs ** 2,
  mu = (step * shear) / cell,
  modulus = mu * (vp / vs) ** 2,
  constants = [
    ...Object.entries({ COLUMNS: columns, ROWS: rows, ROW: rows / 2 - 1, LOG: logged }).map(
      ([name, value]) => `const ${name} = ${value}u;`,
    ),
    ...Object.entries({
      STEP: step,
      CELL: cell,
      WIDE: columns * cell,
      SHEAR: shear,
      MU: mu,
      MODULUS: modulus,
      LAMBDA: modulus - 2 * mu,
      PUSH: step / (density * cell),
      BACK: step * (vs / thick) ** 2,
      AHEAD: faultAhead,
      MOVING: faultGround.moving,
      HOLD: faultGround.hold,
      SQUEEZED: faultGround.squeezed,
      WEAKENS: faultGround.weakens,
      HEALS: faultGround.heals,
      SOAKS: faultGround.soaks,
      JOLT: faultGround.jolt,
      JOLTWIDE: faultGround.joltWide,
      QUAKE: quakeSlip,
      CALM: quakeCalm,
      PROFILE: profile.ahead,
    }).map(([name, value]) => `const ${name} = ${number(value)};`),
  ].join('\n'),
  entries = ['clock', 'speeds', 'stress', 'slip', 'jolt', 'fold', 'mark'] as const;

async function buildFaultKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 4,
      buffer: { type },
    }),
    layout = gpu.createBindGroupLayout({
      entries: [
        entry(0, 'uniform'),
        ...[1, 2, 3, 4, 5, 7].map((k) => entry(k, 'storage')),
        entry(6, 'read-only-storage'),
      ],
    }),
    publishLayout = gpu.createBindGroupLayout({
      entries: [
        ...[0, 1, 2].map((k) => entry(k, 'read-only-storage')),
        entry(3, 'storage'),
        entry(4, 'uniform'),
      ],
    }),
    { gpu: module } = context.device.createShader(`${constants}\n${faultWgsl}`),
    shared = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    [publish, ...made] = await Promise.all([
      gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [publishLayout] }),
        compute: {
          module: context.device.createShader(`${constants}\n${publishWgsl}`).gpu,
          entryPoint: 'main',
        },
      }),
      ...entries.map((name) =>
        gpu.createComputePipelineAsync({ layout: shared, compute: { module, entryPoint: `fault_${name}` } }),
      ),
    ]);
  return {
    layout,
    publishLayout,
    publish,
    steps: Object.fromEntries(entries.map((name, k) => [name, made[k]])) as Record<
      (typeof entries)[number],
      GPUComputePipeline
    >,
  };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildFaultKernels> }
>();
/** The fault's pipelines, built once a context. */
export function faultKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildFaultKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const still: FaultReading = {
  year: 0,
  shaking: false,
  pushed: false,
  mending: false,
  shakes: [0, 0],
  quakes: [],
};

/**
 * Two plates along a fault as a grid. Its clock runs on the chip: the years stand still there from the slice in which a
 * quake begins. The processor only pushes, stops and jolts, and reads the years and the quakes a little later.
 */
export async function createFaultAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    set = await faultKernelsOf(context).kernels,
    owned: GPUBuffer[] = [],
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x08 copy target, 0x04 copy source.
    buffer = (size: number, usage = 0x8c) => {
      const made = gpu.createBuffer({ size, usage });
      owned.push(made);
      return made;
    },
    params = buffer(32, 0x48),
    place = buffer(16, 0x48),
    speeds = buffer(16 * count),
    stress = buffer(16 * count),
    moved = buffer(16 * count),
    spots = buffer(24 * columns),
    clock = buffer(4 * head + 16 * logged),
    byRow = buffer(8 * rows),
    marks = buffer(8 * count),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: [params, speeds, stress, moved, spots, clock, byRow, marks].map((item, binding) => ({
        binding,
        resource: { buffer: item },
      })),
    });
  let current = node,
    disposed = false,
    time = 0,
    since = 0,
    owed = 0,
    pushing = false,
    rewinding = true,
    /** Something was pushed or jolted, and may still move. */
    awake = false,
    jolts: readonly Readonly<{ x: number; y: number }>[] = [],
    reading = still,
    looked = -Infinity,
    looking = false,
    /** Rises with whatever makes a look under way worthless: a Restart, a jolt, a shifted load. */
    looks = 0,
    folding = false,
    /** Metres that the plates had passed each other when the roads were laid, and when that was. */
    laid = 0,
    laidAt = -Infinity,
    marking = true,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  gpu.queue.writeBuffer(
    byRow,
    0,
    Float32Array.from({ length: 2 * rows }, (_, k) => (k % 2 ? profile.lag : profile.stress)[k >> 1]),
  );
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const forget = () => {
    looks++;
  };
  const begin = () => {
    time = 0;
    since = 0;
    owed = 0;
    pushing = false;
    rewinding = true;
    awake = false;
    jolts = [];
    reading = still;
    looked = -Infinity;
    forget();
    folding = false;
    laid = 0;
    laidAt = -Infinity;
    marking = true;
  };
  const rewind = () => {
    const encoder = gpu.createCommandEncoder();
    [speeds, stress, clock].forEach((item) => encoder.clearBuffer(item));
    context.submit(encoder);
    // The load starts where moving friction holds, so nothing gives way for a while.
    gpu.queue.writeBuffer(clock, 12, new Float32Array([quakeCalm, faultGround.moving]));
    const keeps = faultKeeps({ columns, rows, cell, ends }),
      rest = new Float32Array(4 * count);
    keeps.forEach((keep, k) => (rest[4 * k + 2] = keep));
    gpu.queue.writeBuffer(moved, 0, rest);
    const rough = faultRoughness(columns, cell, seed),
      sticks = faultSticks(columns, cell, ends);
    gpu.queue.writeBuffer(
      spots,
      0,
      Float32Array.from({ length: 6 * columns }, (_, k) =>
        k % 6 === 0 ? rough[k / 6] : k % 6 === 1 ? sticks[(k - 1) / 6] : k % 6 === 3 ? faultGround.heals : 0,
      ),
    );
  };
  /** Looks at the clock without holding up a frame for it. */
  const look = () => {
    const of = looks;
    looked = since;
    looking = true;
    readWords(context, clock, [{ word: 0, count: head + 4 * logged }])
      .then((read) => {
        if (of !== looks || disposed) {
          return;
        }
        const words = new Uint32Array(read.buffer),
          made = words[2],
          known = reading.quakes.length,
          calm = read[3],
          load = read[4],
          quakes: Quake[] = [];
        for (let k = Math.max(known, made - logged); k < made; k++) {
          const at = head + 4 * (k % logged),
            [length, slip] = [read[at + 1], read[at + 2]];
          quakes.push({
            year: read[at] * yearly,
            length,
            slip,
            place: read[at + 3],
            magnitude: faultMagnitude(length, slip),
          });
        }
        reading = {
          year: words[1] * yearly,
          shaking: calm < quakeCalm,
          shakes: [read[8], read[9]],
          pushed: pushing,
          mending: false,
          quakes: quakes.length ? [...reading.quakes, ...quakes] : reading.quakes,
        };
        awake = pushing || calm < silent;
        folding ||= load > heavy;
        const gone = 2 * (load * profile.ahead + read[6]);
        if (!laid) {
          laid = gone;
        } else if (gone - laid > faultLand.mends && calm >= quakeCalm) {
          laid = gone;
          marking = true;
        }
      })
      .catch(() => {
        // The ground goes on; the panel stays as it is.
      })
      .finally(() => (looking = false));
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      const c = Math.cos(world.rotation),
        s = Math.sin(world.rotation),
        wide = columns * cell;
      jolts = pokes.map((poke) => {
        const dx = ((poke.x - world.x) / world.size) * wide,
          dy = ((poke.y - world.y) / world.size) * wide;
        return { x: c * dx + s * dy, y: c * dy - s * dx };
      });
    };
  };
  const write = (jolt: Readonly<{ x: number; y: number }>, fold = 0) => {
    const { push, rough, water } = current.grid.params;
    gpu.queue.writeBuffer(
      params,
      0,
      new Float32Array([
        jolt.x,
        jolt.y,
        pushing ? (shear * (push / 2000) * yearly) / thick : 0,
        pushing ? yearly : 0,
        rough,
        water,
        fold,
        0,
      ]),
    );
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice,
    get time() {
      return time;
    },
    nodes: [columns, rows],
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
    get fault() {
      return {
        speeds,
        stress,
        moved,
        spots,
        clock,
        profile: byRow,
        marks,
        mended: Math.min(1, (since - laidAt) / mendSeconds),
        reading: { ...reading, pushed: pushing, mending: since - laidAt < mendSeconds },
      };
    },
    fits: ({ grid }) => grid.solver === 'fault',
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
      pushing = event === 'push';
      awake ||= pushing;
    },
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      if (rewinding) {
        rewind();
        rewinding = false;
      }
      since += seconds;
      awake ||= jolts.length > 0;
      owed = awake ? owed + seconds / slice : 0;
      const steps = Math.min(mostSteps, Math.floor(owed));
      owed = Math.min(1, owed - steps);
      const run = (pass: GPUComputePassEncoder, name: (typeof entries)[number]) => {
        pass.setPipeline(set.steps[name]);
        if (name === 'clock') {
          pass.dispatchWorkgroups(1);
        } else if (name === 'slip') {
          pass.dispatchWorkgroups(Math.ceil(columns / 64));
        } else {
          pass.dispatchWorkgroups(Math.ceil(columns / 8), Math.ceil(rows / 8));
        }
      };
      // Every jolt has a place of its own in the settings, so each is sent off by itself.
      for (const jolt of jolts) {
        write(jolt);
        const one = gpu.createCommandEncoder(),
          pass = one.beginComputePass();
        pass.setBindGroup(0, group);
        run(pass, 'jolt');
        pass.end();
        context.submit(one);
        forget();
      }
      jolts = [];
      write({ x: 0, y: 0 }, folding ? folds : 0);
      const work = gpu.createCommandEncoder(),
        pass = work.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(work, 'grid.steps'),
        });
      pass.setBindGroup(0, group);
      if (folding) {
        run(pass, 'fold');
        folding = false;
        forget();
      }
      if (marking) {
        run(pass, 'mark');
        if (laid) {
          laidAt = since;
        }
        marking = false;
      }
      for (let k = 0; k < steps; k++) {
        for (const name of ['clock', 'speeds', 'stress', 'slip'] as const) {
          run(pass, name);
        }
      }
      gpu.queue.writeBuffer(place, 0, new Uint32Array([offset]));
      if (output?.buffer !== outputs) {
        output = {
          buffer: outputs,
          group: gpu.createBindGroup({
            layout: set.publishLayout,
            entries: [stress, byRow, clock, outputs, place].map((item, binding) => ({
              binding,
              resource: { buffer: item },
            })),
          }),
        };
      }
      pass.setPipeline(set.publish);
      pass.setBindGroup(0, output.group);
      pass.dispatchWorkgroups(Math.ceil(columns / 8), Math.ceil(rows / 8));
      pass.end();
      context.submit(work);
      if (steps > 0 && !looking && since - looked >= lookSeconds) {
        look();
      }
      time += steps * slice;
      return steps;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: speeds,
        previous: stress,
        third: spots,
        meanSquare: clock,
        medium: moved,
        mediumStride: 0,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        context.deferCleanup(() => owned.forEach((item) => item.destroy()));
      }
    },
  };
}
