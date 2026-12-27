import gasWgsl from '../fields/compressor-gas.wgsl?raw';
import { compressorKinds, type CompressorKind } from '../model/heat-pump';
import { gasPlaces, metalWgsl, near, pipes, placeAt, roomsOf, valveRoom, vessel } from './compressor-metal';
import type { WebGpuContext } from './webgpu-context';

/**
 * The gas from the liquid separator through the compressor and the four-way valve's chamber: the graphics chip moves its
 * particles (fields/compressor-gas.wgsl). A particle keeps its place in the buffer on that way, and whose
 * parcels it carries is known only to the flow (heat-pump-flow.ts), which puts it in and takes it out.
 */
export const mostParticles = 2500;
/** The most parcels that one carries. */
export const mostCarried = 16;
/** Sent on into the warm coil, and no particle at all: in the buffer, beside the places in the machine. */
const none = 101;
const words = 12,
  bytes = 4 * words,
  /** Neighbours a particle; at its widest it has about twenty. */
  neighbours = 64,
  /** Those that have left are told so many at a time. */
  most = 64,
  /** The rooms before those that have left. */
  roomFloats = 8 + gasPlaces.all,
  roomBytes = 4 * roomFloats + 16 * most,
  handed = 18,
  tallyWords = 20 + 3 * gasPlaces.all,
  span = 17,
  /** What the separator, the compressor and the valve reach to, from the compressor's middle. */
  reaches = { left: -80, right: valveRoom.right + 2, top: valveRoom.ends - 2, bottom: vessel.bottom },
  corner = [reaches.left - span, reaches.top - span],
  grid = [
    Math.ceil((reaches.right - corner[0]) / span) + 1,
    Math.ceil((reaches.bottom - corner[1]) / span) + 1,
  ],
  /** Steps between two searches for neighbours. */
  search = 3,
  /** Gas as thin as this, in particles to a square unit, is as stiff as it is asked to be. */
  thin = 0.055,
  /** The compressor is drawn far slower than it turns: its gas shows a longer streak than the pipes'. */
  trail = 0.09;

/** A smooth hill about a particle, 1 wide and with a volume of 1. */
const hill = (q: number) => (7 / Math.PI) * (1 - q) ** 4 * (4 * q + 1);
/** By the distance from a wall: how much of the hill lies behind it, and how hard gas as dense there would push. */
const fine = 64,
  behindWall = Array<number>(fine + 2).fill(0),
  wallPush = Array<number>(fine + 2).fill(0);
for (let k = 0; k <= fine; k++) {
  const d = k / fine,
    reach = Math.sqrt(1 - d * d);
  for (let n = 0; n < 100; n++) {
    wallPush[k] += (2 * reach * hill(Math.min(1, Math.hypot(d, (reach * (n + 0.5)) / 100)))) / 100;
  }
}
for (let k = fine - 1; k >= 0; k--) {
  behindWall[k] = behindWall[k + 1] + (wallPush[k] + wallPush[k + 1]) / 2 / fine;
}
const table = (name: string, values: readonly number[]) =>
    `const ${name} = array<f32, ${values.length}>(${values.map((value) => value.toFixed(6)).join(', ')});`,
  constants = [
    metalWgsl,
    `const NEAR = ${neighbours}u;`,
    `const TOLD = ${most}u;`,
    `const PLACES = ${gasPlaces.all}u;`,
    `const VESSEL = ${gasPlaces.separator}u;`,
    `const MOST_CARRIED = ${mostCarried}.0;`,
    `const SPAN = ${span}.0;`,
    `const CORNER = vec2f(${corner.join(', ')});`,
    `const GRID = vec2i(${grid.join(', ')});`,
    `const THIN = ${thin};`,
    // Times as dense as squeezed gas: up from there a particle's reach shrinks no more. In narrow gaps it only seems denser.
    'const DENSEST = 2.5;',
    'const THICKNESS = 0.4;',
    // Spring steel follows in about this many seconds, and gas takes a wheel's speed at this rate, 1/s.
    'const SPRINGS = 0.055;',
    'const GRIP = 40.0;',
    // Gas takes the speed of what is round it at this rate, 1/s: else what rushes in shakes on for a whole turn.
    'const CALMS = 25.0;',
    `const TRAIL = ${trail};`,
    'const STREAK = 4.0;',
    'const HAZE = 5.0;',
    `const FINE = ${fine}.0;`,
    table('BEHIND_WALL', behindWall),
    table('WALL_PUSH', wallPush),
  ].join('\n');

const kernels = ['gate', 'empty', 'bin', 'list', 'gather', 'move', 'scale', 'show', 'rooms'] as const;
type Kernel = (typeof kernels)[number];
async function buildGasKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: Array.from({ length: 9 }, (_, binding) => ({
        binding,
        visibility: 4,
        buffer: { type: binding ? 'storage' : 'uniform' },
      })),
    }),
    module = context.device.createShader(`${constants}\n${gasWgsl}`).gpu,
    pipelines = await Promise.all(
      kernels.map((name) =>
        gpu.createComputePipelineAsync({
          layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
          compute: { module, entryPoint: `gas_${name}` },
        }),
      ),
    );
  return {
    layout,
    pipelines: Object.fromEntries(kernels.map((name, k) => [name, pipelines[k]])) as Record<
      Kernel,
      GPUComputePipeline
    >,
  };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildGasKernels> }
>();
/** The gas's pipelines, built once a context. */
export function gasKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildGasKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

export type GasParticle = Readonly<{
  x: number;
  y: number;
  speed: number;
  dense: number;
  place: number;
  carries: number;
}>;
/** What the gas is asked to do: densities in particles to a square unit, paces in units a second. */
export type GasOrder = Readonly<{
  turn: number;
  /** Turns a second. */
  rate: number;
  /** How dense gas comes in, and times how much denser it leaves. */
  usual: number;
  tight: number;
  /** Particles and parcels a second. */
  flow: number;
  leaves: number;
  /** The paces in the pipe where it comes and in the port where it leaves. */
  streams: number;
  coast: number;
  /** °C in the two pipes. */
  suction: number;
  discharge: number;
  /** The particle that carries the parcel to follow, or -1. */
  marked: number;
  /** The middle of the four-way valve's cup, and units a second that it slides. */
  cup: number;
  slides: number;
  /** Where the liquid in the separator stands; undefined without one, where both pipes run straight. */
  surface: number | undefined;
}>;
/** As the chip had it when it was read; `ago` are the seconds of gas since then. */
export type GasNews = Readonly<{
  ago: number;
  left: readonly Readonly<{ slot: number; x: number; y: number }>[];
  drop?: Readonly<{ x: number; y: number; squeezed: number; place: number }>;
  /** Where the metal stood, and how far the gas in each place was squeezed, 0 as before the compressor and 1 as behind it. */
  turn: number;
  ways: ArrayLike<number>;
  /** How many parcels are in each place. */
  holds: ArrayLike<number>;
}>;
/** What draws the gas (runtime/field-heat-pump.ts). */
export type GasPicture = Readonly<{ grains: GPUBuffer; room: GPUBuffer; count: number }>;
export type CompressorGas = Awaited<ReturnType<typeof createCompressorGas>>;

/** Seconds that gas which was laid evenly gets to find its places. */
const settling = 2;
const before = ({ turn, rate }: GasOrder, seconds: number) => (((turn - rate * seconds) % 1) + 1) % 1;
/** Gas laid evenly in the separator, both pipes and the compressor, for `fill`. */
export function evenGas(kind: CompressorKind, order: GasOrder): Omit<GasParticle, 'carries'>[] {
  const turn = before(order, settling),
    all: Omit<GasParticle, 'carries'>[] = [];
  for (const hot of [false, true]) {
    const dense = order.usual * (hot ? order.tight : 1),
      apart = 1 / Math.sqrt(dense);
    for (let y = reaches.top; y < reaches.bottom; y += apart) {
      for (let x = reaches.left; x < reaches.right; x += apart) {
        const place = placeAt(kind, x, y, turn, order.cup, order.surface);
        if (place !== undefined && (place === gasPlaces.pressed) === hot && all.length < mostParticles) {
          all.push({ x, y, speed: 0, dense, place });
        }
      }
    }
  }
  return all;
}

export async function createCompressorGas(context: WebGpuContext) {
  const { gpu } = context.device,
    set = await gasKernelsOf(context).kernels,
    // Usage numbers for the same reason: uniform 0x40, storage 0x80, to copy into 0x08, from 0x04, to read 0x01.
    storage = (size: number) => gpu.createBuffer({ size, usage: 0x80 | 0x08 | 0x04 }),
    frame = gpu.createBuffer({ size: 96, usage: 0x40 | 0x08 }),
    particles = storage(bytes * mostParticles),
    machine = storage(112),
    tally = storage(4 * tallyWords),
    grains = storage(32 * 3 * mostParticles),
    room = storage(roomBytes),
    others = [
      storage(24 * mostParticles),
      storage(4 * (grid[0] * grid[1] + mostParticles)),
      storage(4 * neighbours * mostParticles),
    ],
    [pushes, bins, lists] = others,
    staging = gpu.createBuffer({ size: roomBytes + 4 * tallyWords, usage: 0x01 | 0x08 }),
    buffers = [frame, particles, pushes, machine, bins, lists, tally, grains, room],
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  let kind: CompressorKind = 'rolling',
    /** Seconds of gas so far, and how often it was filled anew. */
    clock = 0,
    fills = 0,
    reading = false,
    news: (Omit<GasNews, 'ago'> & { at: number }) | undefined,
    disposed = false;
  const record = ({ x, y, speed, dense, place, carries }: GasParticle, into: ArrayBuffer, slot: number) => {
    new Float32Array(into, bytes * slot, 10).set([
      x,
      y,
      0,
      speed,
      0,
      speed,
      dense,
      dense,
      0,
      place === gasPlaces.pressed ? 1 : 0,
    ]);
    new Uint32Array(into, bytes * slot + 40, 2).set([place, carries]);
  };
  const run = (order: GasOrder, seconds: number, loops = false) => {
    const { rate } = order,
      firm = roomsOf(kind).stiff * Math.max(700, (950 * rate) / 0.75),
      steps = Math.max(1, Math.ceil((firm * Math.sqrt(thin) * seconds) / 0.66)),
      data = new ArrayBuffer(96);
    new Uint32Array(data).set([compressorKinds.indexOf(kind), mostParticles, +loops, order.marked]);
    new Float32Array(data, 16).set([
      order.turn,
      (rate * seconds) / steps,
      rate,
      seconds / steps,
      seconds,
      order.usual,
      order.tight,
      order.flow,
      firm,
      order.coast,
      order.streams,
      order.leaves,
      order.suction,
      order.discharge,
      order.cup,
      loops ? 0 : order.slides,
      order.surface ?? 0,
      +(order.surface === undefined),
    ]);
    gpu.queue.writeBuffer(frame, 0, data);
    // The frame's own count of steps starts anew.
    gpu.queue.writeBuffer(machine, 0, new Uint32Array(1));
    const encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass({
        timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
      }),
      dispatch = (name: Kernel, groups = Math.ceil(mostParticles / 64)) => {
        pass.setPipeline(set.pipelines[name]);
        pass.dispatchWorkgroups(groups);
      };
    pass.setBindGroup(0, group);
    for (let k = 0; k < steps; k++) {
      dispatch('gate', 1);
      if (k % search === 0) {
        dispatch('empty', Math.ceil((grid[0] * grid[1]) / 256));
        dispatch('bin');
        dispatch('list');
      }
      dispatch('gather');
      dispatch('move');
    }
    dispatch('scale', 1);
    dispatch('show');
    dispatch('rooms', 1);
    pass.end();
    clock += seconds;
    const reads = !reading && !loops;
    if (reads) {
      encoder.copyBufferToBuffer(room, 0, staging, 0, roomBytes);
      encoder.copyBufferToBuffer(tally, 0, staging, roomBytes, 4 * tallyWords);
    }
    context.submit(encoder);
    if (reads) {
      read();
    }
  };
  /** Takes what the chip tells, a few frames late. */
  const read = () => {
    const issued = fills,
      at = clock;
    reading = true;
    staging.mapAsync(0x01).then(
      () => {
        reading = false;
        if (disposed) {
          return;
        }
        const copy = staging.getMappedRange().slice(0);
        staging.unmap();
        if (issued !== fills) {
          return;
        }
        const f = new Float32Array(copy),
          many = Math.min(most, new Uint32Array(copy, roomBytes)[handed]);
        news = {
          at,
          left: Array.from({ length: many }, (_, k) => {
            const [slot, x, y] = f.subarray(roomFloats + 4 * k);
            return { slot, x, y };
          }),
          turn: f[7],
          ways: f.slice(8, roomFloats),
          holds: new Uint32Array(copy, roomBytes + 4 * (tallyWords - gasPlaces.all)),
          drop: f[2] ? { x: f[0], y: f[1], squeezed: f[3], place: f[4] } : undefined,
        };
      },
      // Disposal destroys the staging buffer under a pending read.
      () => (reading = false),
    );
  };
  return {
    picture: { grains, room, count: 3 * mostParticles } satisfies GasPicture,
    /** Puts in another compressor with these particles, and lets them find their places while it turns. */
    fill(next: CompressorKind, all: readonly GasParticle[], order: GasOrder) {
      kind = next;
      fills++;
      news = undefined;
      const data = new ArrayBuffer(bytes * mostParticles);
      for (let slot = 0; slot < mostParticles; slot++) {
        record(all[slot].carries ? all[slot] : { ...all[slot], place: none }, data, slot);
      }
      gpu.queue.writeBuffer(particles, 0, data);
      gpu.queue.writeBuffer(machine, 0, new Uint8Array(machine.size));
      gpu.queue.writeBuffer(tally, 0, new Uint32Array(tallyWords).fill(0xffffffff, 10, 12));
      for (let k = 30 * settling; k > 0; k--) {
        run({ ...order, turn: before(order, k / 30) }, 1 / 30, true);
      }
    },
    /** One comes from the cold coil into the separator, or into the straight pipe. */
    enter(
      slot: number,
      aside: number,
      along: number,
      { usual, streams, surface }: GasOrder,
      carries: number,
    ) {
      const data = new ArrayBuffer(bytes),
        straight = surface === undefined;
      record(
        {
          x: straight ? pipes.x + aside : vessel.inlet + aside,
          y: straight ? pipes.turns - near - along : vessel.top + near + along,
          speed: straight ? -streams : streams,
          dense: usual,
          place: straight ? gasPlaces.suction : gasPlaces.separator,
          carries,
        },
        data,
        0,
      );
      gpu.queue.writeBuffer(particles, bytes * slot, data);
    },
    /** One comes from the branch for injection into a room of the compressor. */
    join(
      slot: number,
      at: Pick<GasParticle, 'x' | 'y' | 'speed' | 'place'>,
      { usual }: GasOrder,
      carries: number,
    ) {
      const data = new ArrayBuffer(bytes);
      record({ ...at, dense: 2 * usual, carries }, data, 0);
      gpu.queue.writeBuffer(particles, bytes * slot, data);
    },
    /** The pipe to the warm coil has taken it over. */
    free: (slot: number) => gpu.queue.writeBuffer(particles, bytes * slot + 40, new Uint32Array([none, 0])),
    run: (order: GasOrder, seconds: number) => run(order, seconds),
    /** What has been read since the last call. */
    news(): GasNews | undefined {
      const last = news;
      news = undefined;
      return last && { ...last, ago: clock - last.at };
    },
    inspect: () => ({ particles, tally, machine }),
    dispose() {
      disposed = true;
      context.deferCleanup(() => [...buffers, staging].forEach((buffer) => buffer.destroy()));
    },
  };
}
