import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import airWgsl from '../fields/room-air.wgsl?raw';
import ribbonsWgsl from '../fields/room-ribbons.wgsl?raw';
import { roomBreaksUp, roomSpreads, type RoomAir } from '../model/room-air';
import {
  airPlaces,
  airWarms,
  blowing,
  machineRoom,
  machineSlice,
  type AirNews,
  type AirOrders,
} from '../model/two-machines';
import { machineRoomView } from '../model/two-machines-scene';
import { poissonSolveGroups, poissonSolveSequence, poissonSolveWgsl } from './poisson-solve';
import type { WebGpuContext } from './webgpu-context';

/** Cells of 4 cm: the wall unit's mouth is one of them. */
const nx = 146,
  cell = machineRoom.width / nx,
  ny = Math.round(machineRoom.height / cell),
  size = [nx, ny] as const,
  cells = nx * ny,
  /** Steps in which the heat of a slice goes along: in one, no air crosses more than half a cell. */
  parts = 12,
  /** Rows, then thirteen readings (`air_tell`). */
  told = ny + 13,
  places = airPlaces({ nx, ny, cell }),
  rates = airWarms({ cell });
export const roomGrid = { nx, ny, cell } as const;
export const ribbonsOf = {
  count: 1500,
  outdoors: 160,
  /** Places in a trail, and seconds between two of them. */
  long: 16,
  every: 0.1,
} as const;

const list = (values: readonly number[]) => values.join(', '),
  column = (x: number) => Math.max(0, Math.min(nx - 1, Math.floor(x / cell))),
  row = (y: number) => Math.max(0, Math.min(ny - 1, Math.floor(y / cell))),
  { candle } = machineRoomView;
/** What the shaders of the room share: its size, its cells and where things are. */
export const roomConstants = `const NX = ${nx};
const NY = ${ny};
const CELL = ${cell.toFixed(8)};
const WIDE = ${machineRoom.width.toFixed(6)};
const HIGH = ${machineRoom.height.toFixed(6)};
const UNIT_AT = ${machineRoomView.unitAt};
const LONG = ${ribbonsOf.long}u;
const RIBBONS = ${ribbonsOf.count}u;
const OUTDOORS = ${ribbonsOf.outdoors}u;
const BLOWS = vec2i(${list(places.blows)});
const INTAKE = vec4i(${list(places.intake)});
`;
export const roomAirWgsl = [
  gridCommonWgsl,
  'fn grid_value(index: u32) -> f32 { return 0.0; }\nfn grid_wall(index: u32) -> bool { return false; }',
  poissonSolveWgsl,
  roomConstants,
  `const PARTS = ${parts};
const GLASS = vec2i(${list(places.glass)});
const BODY = vec4i(${list(places.body)});
const ANKLES = vec4i(${list(places.ankles)});
const SEATED = vec4i(${list(places.seated)});
const HEAD_AT = vec4i(${list(places.head)});
const FLAME = vec4i(${list([column(candle[0]) - 1, column(candle[0]) + 2, row(candle[1]), row(candle[1]) + 3])});
const CURTAIN = vec4i(${list([nx - 4, nx - 1, row(0.3), row(2)])});
const BREAKUP = ${roomBreaksUp};
const SPREAD = ${roomSpreads};
const WALLS = ${rates.wall.toExponential(6)};
const SIDES = ${rates.sides.toExponential(6)};
const SEEPS = ${(rates.seeps / (places.glass[1] - places.glass[0])).toExponential(6)};
`,
  airWgsl,
].join('\n');
export const roomRibbonsWgsl = [
  roomConstants,
  `const FANS = array<vec4f, 2>(${machineRoomView.fans
    .map((fan) => `vec4f(${fan.map((value) => value.toFixed(4)).join(', ')})`)
    .join(', ')});`,
  ribbonsWgsl,
].join('\n');

const slice = [
    'air_rows',
    'air_tell',
    'air_walls',
    'air_move',
    ...poissonSolveSequence(size, 3),
    'air_project',
    ...Array.from({ length: parts }, (_, k) => (k % 2 ? 'air_warm_back' : 'air_warm')),
  ],
  bindings = [0, 1, 2, 5, 6, 7, 8, 9];

async function buildRoomKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: bindings.map((binding) => ({
        binding,
        visibility: 4,
        buffer: { type: binding ? 'storage' : 'uniform' },
      })),
    }),
    module = context.device.createShader(roomAirWgsl).gpu,
    drifting = context.device.createShader(roomRibbonsWgsl).gpu,
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    ribbonLayout = gpu.createBindGroupLayout({
      entries: (['uniform', 'read-only-storage', 'storage', 'storage'] as const).map((type, binding) => ({
        binding,
        visibility: 4,
        buffer: { type },
      })),
    }),
    names = [...new Set(slice)],
    [pipelines, [show, drift]] = await Promise.all([
      Promise.all(
        names.map((entryPoint) =>
          gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
        ),
      ),
      Promise.all(
        ['room_show', 'room_drift'].map((entryPoint) =>
          gpu.createComputePipelineAsync({
            layout: gpu.createPipelineLayout({ bindGroupLayouts: [ribbonLayout] }),
            compute: { module: drifting, entryPoint },
          }),
        ),
      ),
    ]);
  return {
    layout,
    ribbonLayout,
    pipelines: new Map(names.map((name, k) => [name, pipelines[k]])),
    show,
    drift,
  };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildRoomKernels> }
>();
/** The room's pipelines, built once a context. */
export function roomKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildRoomKernels(context) };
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
  name === 'air_rows'
    ? [Math.ceil(ny / 64), 1]
    : name === 'air_tell'
      ? [1, 1]
      : (poissonSolveGroups(name, size) ?? [Math.ceil(nx / 8), Math.ceil(ny / 8)]);

/** What the air told last, a few frames late; with it, m/s of the air to the right at the candle, the curtain and the balloon. */
export type RoomNews = AirNews & Readonly<{ flame: number; curtain: number; balloon: number }>;
export type RoomDrift = Readonly<{
  machine: 0 | 1 | 2;
  fans: readonly [number, number];
  leaves: number;
  cold: boolean;
}>;
export type RoomOnChip = Awaited<ReturnType<typeof createRoomAir>>;

/** The room's air on the graphics chip. */
export async function createRoomAir(context: WebGpuContext) {
  const { gpu } = context.device,
    set = await roomKernelsOf(context).kernels,
    // Usage numbers for the same reason: uniform 0x40, storage 0x80, to copy into 0x08, from 0x04, to read 0x01.
    storage = (words: number) => gpu.createBuffer({ size: 4 * words, usage: 0x80 | 0x08 | 0x04 }),
    frame = gpu.createBuffer({ size: 96, usage: 0x40 | 0x08 }),
    drifts = gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 }),
    planes = [4 * cells, 4 * cells, 4 * cells, cells, 4].map(storage),
    air = storage(6 * cells),
    tells = storage(told),
    shown = storage(4 * cells),
    trails = storage(4 * ribbonsOf.count * (ribbonsOf.long + 1)),
    staging = gpu.createBuffer({ size: 4 * told, usage: 0x01 | 0x08 }),
    buffers = [frame, ...planes, air, tells],
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: buffers.map((buffer, k) => ({ binding: bindings[k], resource: { buffer } })),
    }),
    ribbonGroup = gpu.createBindGroup({
      layout: set.ribbonLayout,
      entries: [drifts, air, shown, trails].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  let fills = 0,
    reading = false,
    disposed = false,
    since = 0,
    time = 0,
    news!: RoomNews,
    rows!: Float32Array;
  const take = (words: Float32Array) => {
    const [mean, left, right, glass, intake, body, speed, ankles, seated, head, flame, curtain, balloon] =
      words.subarray(ny);
    rows = words.subarray(0, ny);
    news = {
      mean,
      beside: { floor: words[0], ceiling: words[ny - 1], left, right, glass, sides: mean },
      intake,
      body,
      speed,
      ankles,
      seated,
      head,
      flame,
      curtain,
      balloon,
    };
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
  return {
    picture: { air: shown, trails },
    /** Fills the room with air as it is in a coarser one, between its cells. */
    fill(air0: RoomAir, first: AirNews) {
      fills++;
      since = 0;
      time = 0;
      const words = new Float32Array(6 * cells),
        between = (plane: Float32Array, wide: number, high: number, px: number, py: number) => {
          const x = Math.max(0, Math.min(wide - 1.001, px)),
            y = Math.max(0, Math.min(high - 1.001, py)),
            [i, j] = [Math.floor(x), Math.floor(y)],
            n = j * wide + i,
            [s, t] = [x - i, y - j];
          return (
            (plane[n] * (1 - s) + plane[n + 1] * s) * (1 - t) +
            (plane[n + wide] * (1 - s) + plane[n + wide + 1] * s) * t
          );
        },
        [sx, sy] = [air0.nx / nx, air0.ny / ny];
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const n = y * nx + x,
            [cx, cy] = [(x + 0.5) * sx - 0.5, (y + 0.5) * sy - 0.5];
          words[n] = words[cells + n] = between(air0.celsius, air0.nx, air0.ny, cx, cy);
          words[2 * cells + n] = x ? between(air0.across, air0.nx + 1, air0.ny, x * sx, cy) : 0;
          words[3 * cells + n] = y ? between(air0.up, air0.nx, air0.ny + 1, cx, y * sy) : 0;
        }
      }
      gpu.queue.writeBuffer(air, 0, words);
      gpu.queue.writeBuffer(planes[0], 0, new Float32Array(4 * cells));
      // Every ribbon starts anew in the first frame, and not all of them end at once.
      gpu.queue.writeBuffer(trails, 0, new Float32Array(4 * ribbonsOf.count * (ribbonsOf.long + 1)));
      rows = Float32Array.from({ length: ny }, (_, y) =>
        words.subarray(y * nx, (y + 1) * nx).reduce((sum, value) => sum + value / nx, 0),
      );
      news = { ...first, flame: 0, curtain: 0, balloon: 0 };
    },
    /** So many slices, each under the orders that `next` gives for it. */
    run(slices: number, next: () => AirOrders, balloon: number) {
      if (!slices) {
        return;
      }
      for (let k = 0; k < slices; k++) {
        const { surface, h, outside, warms, ...rest } = next(),
          { flow, across, up } = blowing(rest),
          data = new ArrayBuffer(frame.size);
        new Uint32Array(data).set([nx, ny, 0, 0]);
        new Float32Array(data, 16).set([
          machineSlice,
          outside,
          warms,
          flow,
          across,
          up,
          balloon,
          0,
          surface.floor,
          surface.ceiling,
          surface.left,
          surface.right,
          h.floor,
          h.ceiling,
          h.left,
          h.right,
          surface.glass,
          h.glass,
          surface.sides,
          h.sides,
        ]);
        gpu.queue.writeBuffer(frame, 0, data);
        const encoder = gpu.createCommandEncoder(),
          pass = encoder.beginComputePass({
            timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
          });
        pass.setBindGroup(0, group);
        for (const name of slice) {
          pass.setPipeline(set.pipelines.get(name)!);
          pass.dispatchWorkgroups(...groups(name));
        }
        pass.end();
        const reads = k === slices - 1 && !reading;
        if (reads) {
          encoder.copyBufferToBuffer(tells, 0, staging, 0, 4 * told);
        }
        context.submit(encoder);
        if (reads) {
          read();
        }
      }
    },
    /** What the picture shows of it after so many seconds. */
    show(seconds: number, { machine, fans, leaves, cold }: RoomDrift) {
      time += seconds;
      since += seconds;
      const shifts = since >= ribbonsOf.every;
      if (shifts) {
        since %= ribbonsOf.every;
      }
      const data = new ArrayBuffer(32);
      new Float32Array(data).set([seconds, time, 0, 0, ...fans, leaves, Number(cold)]);
      new Uint32Array(data, 8, 2).set([machine, Number(shifts)]);
      gpu.queue.writeBuffer(drifts, 0, data);
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass();
      pass.setBindGroup(0, ribbonGroup);
      pass.setPipeline(set.show);
      pass.dispatchWorkgroups(Math.ceil(nx / 8), Math.ceil(ny / 8));
      pass.setPipeline(set.drift);
      pass.dispatchWorkgroups(Math.ceil(ribbonsOf.count / 64));
      pass.end();
      context.submit(encoder);
    },
    news: () => news,
    /** Mean °C of each row of cells, from the floor up. */
    rows: () => rows,
    inspect: () => ({ air, told: tells, shown, trails }),
    dispose() {
      disposed = true;
      context.deferCleanup(() =>
        [...buffers, drifts, shown, trails, staging].forEach((buffer) => buffer.destroy()),
      );
    },
  };
}
