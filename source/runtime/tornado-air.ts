import airWgsl from '../fields/tornado-air.wgsl?raw';
import lookWgsl from '../fields/tornado-look.wgsl?raw';
import { coreLayers, stormCore, tornadoNumbers, tornadoScale, type StormCore } from '../model/tornado';
import { landShader, layLand } from '../model/tornado-land';
import type { WebGpuContext } from './webgpu-context';

// Uniform 0x40, storage 0x80, to copy into 0x08, from 0x04, to read 0x01: the globals are not in this build's types.
const usage = { uniform: 0x40 | 0x08, storage: 0x80 | 0x08 | 0x04, reading: 0x01 | 0x08 } as const,
  across = 2 * tornadoScale.cells,
  up = tornadoScale.cells,
  cells = across * across * up,
  marks = Number(tornadoNumbers.MARKS),
  noise = Number(tornadoNumbers.NOISE);

const airPasses = ['ride', 'mend', 'push', 'pile', 'sweep', 'gather', 'spread', 'still'] as const;
const lookPasses = ['level_out', 'publish', 'light', 'refine', 'noise', 'mark', 'fly', 'measure'] as const;

/** The grids the pressure is worked out on, each of cells twice as wide as the one before. */
export const pressureLevels = (() => {
  const all: { across: number; up: number; start: number }[] = [];
  let start = 0;
  for (let [a, b] = [across, up]; ; a /= 2, b /= 2) {
    all.push({ across: a, up: b, start });
    start += a * a * b;
    if (b % 2 || b <= 4) {
      return all;
    }
  }
})();
/** How often the smallest of them is gone over: enough to settle it. */
const settles = 12;

async function buildKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    layout = (entries: readonly GPUBufferBindingLayout[]) =>
      gpu.createBindGroupLayout({
        entries: entries.map((buffer, binding) => ({ binding, visibility: 4, buffer })),
      }),
    level = layout([{ type: 'uniform', hasDynamicOffset: true }, { type: 'uniform' }]),
    state = layout(
      (
        [
          'read-only-storage',
          'storage',
          'storage',
          'read-only-storage',
          'storage',
          'storage',
          'storage',
        ] as const
      ).map((type) => ({ type })),
    ),
    shared = gpu.createPipelineLayout({ bindGroupLayouts: [level, state] }),
    pipelines = async <Name extends string>(
      wgsl: string,
      entries: readonly Name[],
      own: GPUPipelineLayout | 'auto',
    ) => {
      const { gpu: module } = context.device.createShader(landShader(wgsl)),
        made = await Promise.all(
          entries.map((entryPoint) =>
            gpu.createComputePipelineAsync({ layout: own, compute: { module, entryPoint } }),
          ),
        );
      return Object.fromEntries(entries.map((name, k) => [name, made[k]])) as Record<
        Name,
        GPUComputePipeline
      >;
    },
    [air, look] = await Promise.all([
      pipelines(airWgsl, airPasses, shared),
      pipelines(lookWgsl, lookPasses, 'auto'),
    ]);
  return { level, state, air, look };
}
const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: ReturnType<typeof buildKernels> }>();
/** The storm's pipelines, built once a context. */
export function tornadoKernelsOf(context: WebGpuContext) {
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

/** What acts on the storm in one step. Places are on the land, whose middle is 0, in heights of the box. */
export type StormStep = Readonly<{
  /** Steps since the start. */
  step: number;
  place: readonly [number, number];
  /** Heights in a time of 1. */
  moves: readonly [number, number];
  /** The updraft and the turning of the surroundings, as shares of `tornadoScale.speed`. */
  lift: number;
  spin: number;
  /** How hard the ground holds the wind (`groundDrag`). */
  drag: number;
  cold?: readonly [number, number];
}>;
/** Set: how wide cold air comes down, and how strong gusts are. */
const heap = 0.7,
  gusts = 0.1;
/** Steps from the start of one of the two swirls to that of the other: carried for longer, noise is drawn out into cloth. */
const half = 18;
/** How much each of the two swirls counts: nothing as it begins anew. */
export const swirlShares = (step: number): readonly [number, number] => {
  const share = (at: number) => 1 - Math.abs((at % (2 * half)) / half - 1);
  return [share(step), share(step + half)];
};

/** The land's own turning air, before anything rises. */
function turningAir(spin: number) {
  const core = Number(tornadoNumbers.CORE) ** 2,
    values = new Float32Array(8 * cells),
    edge = 0.5 / up;
  for (let j = 0; j < across; j++) {
    for (let i = 0; i < across; i++) {
      const x = i / up - 1,
        y = j / up - 1,
        u = i && (-spin * (y + edge)) / (x * x + (y + edge) ** 2 + core),
        v = j && (spin * (x + edge)) / ((x + edge) ** 2 + y * y + core);
      for (let k = 0; k < up; k++) {
        const o = 4 * ((k * across + j) * across + i);
        values[o] = u;
        values[o + 1] = v;
      }
    }
  }
  return values;
}

export type StormMeasure = Readonly<{
  /** The strongest wind up to 700 m, in m/s, and the deepest fall of the pressure at 1.2 kg/m³, in hPa. */
  wind: number;
  drop: number;
  /** How high over the ground the cloud ends, in metres. */
  foot: number;
  /** How many °C the coldest air at the ground is colder than that around it. */
  chill: number;
}>;

/** The air of a storm on the chip, with what flies in it and what its picture reads. */
export async function createTornadoAir(
  context: WebGpuContext,
  onMeasure: (measure: StormMeasure) => void,
  onCore: (core: StormCore) => void,
) {
  const { gpu } = context.device,
    { level, state, air, look } = await tornadoKernelsOf(context).kernels,
    owned: { destroy(): void }[] = [],
    own = <Item extends { destroy(): void }>(item: Item) => {
      owned.push(item);
      return item;
    },
    buffer = (size: number, kind: keyof typeof usage) => own(gpu.createBuffer({ size, usage: usage[kind] })),
    volume = (size: readonly number[], format: GPUTextureFormat = 'rgba16float') =>
      own(
        gpu.createTexture({
          size: [...size],
          dimension: size.length === 3 ? '3d' : '2d',
          format,
          // To sample, and to write from a compute shader.
          usage: 0x04 | 0x08,
        }),
      ),
    states = [0, 1].map(() => buffer(32 * cells, 'storage')),
    swirls = [0, 1].map(() => buffer(32 * cells, 'storage')),
    there = buffer(32 * cells, 'storage'),
    last = pressureLevels.at(-1)!,
    values = 4 * (last.start + last.across ** 2 * last.up),
    pressure = buffer(values, 'storage'),
    missing = buffer(values, 'storage'),
    around = buffer(4, 'storage'),
    felt = buffer(8 * marks * marks, 'storage'),
    reading = buffer(16, 'storage'),
    staging = buffer(16, 'reading'),
    // Three layers of the wind and one of the pressure.
    layer = across * across,
    core = buffer(4 * 13 * layer, 'reading'),
    levels = buffer(2 * 256 * pressureLevels.length, 'uniform'),
    hands = buffer(64, 'uniform'),
    hour = buffer(32, 'uniform'),
    land = layLand().pieces,
    pieces = buffer(32 * land.length, 'storage'),
    flights = buffer(32 * land.length, 'storage'),
    [wind, first, second, rough, light] = Array.from({ length: 5 }, () => volume([across, across, up])),
    fine = volume([2 * across, 2 * across, 2 * up]),
    noises = volume([noise, noise, noise], 'rgba8unorm'),
    felts = volume([marks, marks]),
    smoothly = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  gpu.queue.writeBuffer(pieces, 0, new Float32Array(land.flat()));
  pressureLevels.forEach((one, k) => {
    for (const colour of [0, 1]) {
      const start = pressureLevels[k + 1]?.start ?? 0;
      gpu.queue.writeBuffer(
        levels,
        256 * (2 * k + colour),
        new Int32Array([one.across, one.up, one.start, start, colour]),
      );
    }
  });
  const group = (
      layout: GPUBindGroupLayout,
      resources: Readonly<Record<number, GPUBindingResource | GPUBuffer>>,
    ) =>
      gpu.createBindGroup({
        layout,
        entries: Object.entries(resources).map(([binding, of]) => ({
          binding: Number(binding),
          resource: 'mapState' in of ? { buffer: of } : of,
        })),
      }),
    view = (texture: GPUTexture) => texture.createView(),
    levelGroup = group(level, { 0: { buffer: levels, size: 32 }, 1: hands }),
    /** By which of the two states is the older. */
    stateGroups = [0, 1].map((k) =>
      group(state, {
        0: states[k],
        1: there,
        2: states[1 - k],
        3: swirls[k],
        4: swirls[1 - k],
        5: pressure,
        6: missing,
      }),
    ),
    of = (pass: (typeof lookPasses)[number], k: number, resources: Parameters<typeof group>[1]) =>
      group(look[pass].getBindGroupLayout(k), resources),
    lookGroups = [0, 1].map((k) => ({
      level_out: { 0: of('level_out', 0, { 3: pressure, 6: around }) },
      publish: {
        0: of('publish', 0, { 1: states[k], 2: swirls[k], 3: pressure, 6: around }),
        1: of('publish', 1, { 0: view(wind), 1: view(first), 2: view(second), 3: view(rough) }),
      },
      light: { 0: of('light', 0, { 0: smoothly }), 2: of('light', 2, { 0: view(rough), 1: view(light) }) },
      refine: {
        0: of('refine', 0, { 0: smoothly }),
        2: of('refine', 2, { 0: view(rough), 2: view(light), 3: view(fine) }),
      },
      mark: {
        0: of('mark', 0, { 1: states[k], 7: hour }),
        3: of('mark', 3, { 0: felt, 1: view(felts) }),
      },
      fly: { 0: of('fly', 0, { 1: states[k], 4: pieces, 5: flights, 7: hour }) },
      measure: {
        0: of('measure', 0, { 1: states[k], 3: pressure, 6: around, 7: hour }),
        3: of('measure', 3, { 3: reading }),
      },
    }));
  {
    const encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass();
    pass.setPipeline(look.noise);
    pass.setBindGroup(3, of('noise', 3, { 2: view(noises) }));
    pass.dispatchWorkgroups(noise / 4, noise / 4, noise / 4);
    pass.end();
    context.submit(encoder);
  }
  let now = 0,
    fills = 0,
    changes = 0,
    waits = false,
    coreWaits = false,
    disposed = false;
  const run = (
    pass: GPUComputePassEncoder,
    name: Exclude<(typeof lookPasses)[number], 'noise'>,
    ...size: [number, number?, number?]
  ) => {
    pass.setPipeline(look[name]);
    Object.entries(lookGroups[now][name]).forEach(([k, bound]) => pass.setBindGroup(Number(k), bound));
    pass.dispatchWorkgroups(...size);
  };
  /** One step in a pass of its own, since each has its own hands. */
  const step = (pass: GPUComputePassEncoder) => {
    const go = (
        name: (typeof airPasses)[number],
        k: number,
        colour: number,
        ...size: [number, number, number]
      ) => {
        pass.setPipeline(air[name]);
        pass.setBindGroup(0, levelGroup, [256 * (2 * k + colour)]);
        pass.dispatchWorkgroups(...(size.map((side) => Math.ceil(side / 4)) as [number, number, number]));
      },
      each = (name: (typeof airPasses)[number]) => go(name, 0, 0, across, across, up),
      sweep = (k: number, colour: number) => {
        const { across: a, up: b } = pressureLevels[k];
        go('sweep', k, colour, a / 2, a, b);
      },
      most = pressureLevels.length - 1;
    pass.setBindGroup(1, stateGroups[now]);
    each('ride');
    each('mend');
    each('push');
    each('pile');
    for (let k = 0; k < most; k++) {
      const { across: a, up: b } = pressureLevels[k];
      sweep(k, 0);
      sweep(k, 1);
      go('gather', k, 0, a / 2, a / 2, b / 2);
    }
    for (let n = 0; n < settles; n++) {
      sweep(most, 0);
      sweep(most, 1);
    }
    for (let k = most - 1; k >= 0; k--) {
      const { across: a, up: b } = pressureLevels[k];
      go('spread', k, 0, a, a, b);
      sweep(k, 1);
      sweep(k, 0);
    }
    each('still');
    now = 1 - now;
    run(pass, 'mark', marks / 8, marks / 8);
    run(pass, 'fly', Math.ceil(land.length / 64));
  };
  const show = (pass: GPUComputePassEncoder) => {
    run(pass, 'level_out', 1);
    run(pass, 'publish', across / 4, across / 4, up / 4);
    run(pass, 'light', across / 4, across / 4, up / 4);
    run(pass, 'refine', across / 2, across / 2, up / 2);
  };
  const read = () => {
    const issued = fills;
    waits = true;
    staging.mapAsync(0x01).then(
      () => {
        waits = false;
        if (disposed) {
          return;
        }
        const [speed, falls, foot, chill] = new Uint32Array(staging.getMappedRange().slice(0));
        staging.unmap();
        if (issued === fills) {
          const { speed: unit, height, cells } = tornadoScale;
          onMeasure({
            wind: (speed / 1000) * unit,
            drop: ((falls / 1000) * unit ** 2 * 1.2) / 100,
            foot: (Math.min(foot, cells) / cells) * height,
            chill: (chill / 1000) * tornadoScale.chill,
          });
        }
      },
      // Disposal destroys the staging buffer under a pending read.
      () => (waits = false),
    );
  };
  return {
    wind,
    first,
    second,
    fine,
    noises,
    felts,
    flights,
    pieces,
    count: land.length,
    /** Grows whenever what the picture reads was worked out again. */
    get changes() {
      return changes;
    },
    /** The land as it was, under air that turns slowly. */
    fill(spin: number) {
      fills++;
      changes++;
      now = 0;
      gpu.queue.writeBuffer(states[0], 0, turningAir(spin));
      const encoder = gpu.createCommandEncoder();
      for (const one of [swirls[0], pressure, felt, flights]) {
        encoder.clearBuffer(one);
      }
      const pass = encoder.beginComputePass();
      show(pass);
      run(pass, 'mark', marks / 8, marks / 8);
      pass.end();
      context.submit(encoder);
    },
    /** Steps, and then what the picture reads. */
    run(steps: readonly StormStep[]) {
      changes++;
      steps.forEach((one, k) => {
        const time = one.step * tornadoScale.step,
          relative = (at: readonly [number, number] | undefined, x: number, y: number) =>
            at ? [at[0] - one.place[0], at[1] - one.place[1], x, y] : [0, 0, 0, 0],
          fresh = [one.step % (2 * half) === 0 ? 1 : 0, one.step % (2 * half) === half ? 1 : 0];
        gpu.queue.writeBuffer(
          hands,
          0,
          new Float32Array([
            ...one.moves,
            one.lift,
            one.spin,
            gusts,
            time,
            ...fresh,
            ...relative(one.cold, 0, heap),
            ...one.place,
            one.drag,
          ]),
        );
        gpu.queue.writeBuffer(hour, 0, new Float32Array([...one.place, ...one.moves, time]));
        const encoder = gpu.createCommandEncoder(),
          lastOne = k === steps.length - 1,
          measures = lastOne && !waits;
        if (measures) {
          gpu.queue.writeBuffer(reading, 0, new Uint32Array([0, 0, 0xffff, 0]));
        }
        const pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
        step(pass);
        if (lastOne) {
          show(pass);
        }
        if (measures) {
          run(pass, 'measure', across / 4, across / 4, up / 4);
        }
        pass.end();
        if (measures) {
          encoder.copyBufferToBuffer(reading, 0, staging, 0, 16);
        }
        context.submit(encoder);
        if (measures) {
          read();
        }
      });
    },
    /** Reads where the axis stands and how the air goes round it, unless the last answer is still on its way. */
    readCore() {
      if (coreWaits) {
        return;
      }
      coreWaits = true;
      const issued = fills,
        encoder = gpu.createCommandEncoder(),
        { low, whole } = coreLayers;
      [low, low + 1, whole].forEach((k, n) =>
        encoder.copyBufferToBuffer(states[now], 16 * layer * k, core, 16 * layer * n, 16 * layer),
      );
      encoder.copyBufferToBuffer(pressure, 4 * layer * whole, core, 48 * layer, 4 * layer);
      context.submit(encoder);
      core.mapAsync(0x01).then(
        () => {
          coreWaits = false;
          if (disposed) {
            return;
          }
          const all = new Float32Array(core.getMappedRange()),
            part = (n: number, size = 4) => all.subarray(4 * layer * n, 4 * layer * n + size * layer);
          if (issued === fills) {
            onCore(stormCore(part(3, 1), part(2), part(0), part(1)));
          }
          core.unmap();
        },
        () => (coreWaits = false),
      );
    },
    dispose() {
      disposed = true;
      context.deferCleanup(() => owned.forEach((one) => one.destroy()));
    },
  };
}
export type TornadoAir = Awaited<ReturnType<typeof createTornadoAir>>;
