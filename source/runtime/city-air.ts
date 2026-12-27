import cityAirWgsl from '../fields/city-air.wgsl?raw';
import fogWgsl from '../fields/fog.wgsl?raw';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import gasDynamicsWgsl from '../fields/grid-gas-dynamics.wgsl?raw';
import { cityBodies, cityMost, cityPiece, cityView, soilEdges, type CityBlock } from '../model/city-block';
import type { WebGpuContext } from './webgpu-context';

/** The side of the air's cells in metres, where they begin, and how many rows lie in the ground. */
const cell = 0.25,
  left = -21,
  inGround = 2;
/**
 * Cells over a street so many metres wide, and as far past its right end as before its left one. They end 60 m up, or 120
 * over a whole city, whose picture shows that much sky.
 */
export const cityCells = (width: number) =>
  [16 * Math.ceil((width - 2 * left) / cell / 16), width > cityView.width ? 480 : 240] as const;
/** Air at rest, over concrete's density: density, and pressure in m²/s². */
const rest = { density: 1.2 / 2400, pressure: 101325 / 2400 };
/** What a charge is before it bursts: its radius in metres, its density, and its pressure over its strength. */
const burst = { radius: 1, density: 0.01, pressure: 60 };
/** City slices from one look at the walls to the next. */
const wallsEvery = 2;
/**
 * Steps of the gas in a city slice at most, as a charge bursts. Once the GPU has told how fast the wind and the sound along
 * both axes together run, it takes as many as that needs, with this much to spare: fewer than one where slices are short.
 */
const burstSteps = 4,
  leastSteps = 0.5,
  spare = 1.05;
/** Seconds that fog takes to form and to vanish, as in Blast wave (runtime/field-air.ts). */
const fogSeconds = 0.015;
/** City seconds after which the air counts as at rest again. */
const airSeconds = 1;

export const cityAirConstantsWgsl = [
  `const AIR_CELL = ${cell};`,
  `const AIR_LEFT = ${left}.0;`,
  `const AIR_GROUND = ${inGround}.0;`,
  `const SOIL_LEFT = ${soilEdges.left}.0;`,
  `const SOIL_RIGHT = ${soilEdges.right}.0;`,
  // Seconds: the way to the front or the back of a building over the speed of sound.
  `const AIR_LEAVES = 0.08;`,
  `const AIR_FASTEST = 600.0;`,
  `const AIR_DENSITY = ${rest.density};`,
  // The words behind the bodies' in the tally: how much of its time the gas's last step took, and the fastest signal in it
  // in m/s, 0 where that is slow enough for the longest step.
  `const AIR_PACE = ${1 + cityMost + 3 * cityBodies}u;`,
  'const AIR_FASTEST_SEEN = AIR_PACE + 1u;',
].join('\n');

const kernels = ['air_pace', 'air_step', 'air_cover', 'air_walls', 'air_charge', 'air_look'] as const;
type Kernel = (typeof kernels)[number];

export async function createCityAirKernels(context: WebGpuContext, constants: string) {
  const gpu = context.device.gpu,
    layout = (...entries: (readonly [number, GPUBufferBindingType | object])[]) =>
      gpu.createBindGroupLayout({
        entries: entries.map(([binding, type]) => ({
          binding,
          // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
          visibility: 4,
          ...(typeof type === 'string' ? { buffer: { type } } : type),
        })),
      }),
    gas = layout(
      [0, 'uniform'],
      [1, 'storage'],
      [4, 'read-only-storage'],
      [5, 'storage'],
      [6, 'storage'],
      [7, 'storage'],
    ),
    // The walls are written by one kernel and read by the others, which takes layouts of their own.
    state = layout([0, 'uniform'], [1, 'storage'], [6, 'storage']),
    piece = layout([0, 'uniform'], [1, 'read-only-storage'], [2, 'storage']),
    wall = layout([0, 'uniform'], [2, 'storage'], [3, 'storage']),
    // What the pace tells, and how many groups of cells it lists for the step.
    pace = layout([0, 'uniform'], [6, 'storage'], [9, 'storage'], [10, 'storage']),
    show = layout([0, 'uniform'], [5, { storageTexture: { format: 'rgba16float' } }], [6, 'storage']),
    picture = layout(
      [0, 'uniform'],
      [4, { texture: {} }],
      [7, { storageTexture: { format: 'rgba16float' } }],
      [8, 'storage'],
    ),
    layouts: Record<Kernel, GPUBindGroupLayout[]> = {
      air_pace: [gas, pace],
      air_step: [gas, show],
      air_cover: [state, piece],
      air_walls: [state, wall],
      air_charge: [gas, show],
      air_look: [state, picture],
    };
  const made = async (side: number) => {
    const { gpu: module } = context.device.createShader(
      [
        constants,
        cityAirConstantsWgsl,
        `const SIDE = ${side};`,
        gridCommonWgsl,
        gasDynamicsWgsl,
        fogWgsl,
        cityAirWgsl,
      ].join('\n'),
    );
    return Object.fromEntries(
      await Promise.all(
        kernels.map(async (entryPoint) => [
          entryPoint,
          await gpu.createComputePipelineAsync({
            layout: gpu.createPipelineLayout({ bindGroupLayouts: layouts[entryPoint] }),
            compute: { module, entryPoint },
          }),
        ]),
      ),
    ) as Record<Kernel, GPUComputePipeline>;
  };
  const [coarse, fine] = await Promise.all([made(0.5), made(0.25)]);
  return { gas, state, piece, wall, pace, show, picture, pipelines: { 1: coarse, 2: fine } };
}
export type CityAirKernels = Awaited<ReturnType<typeof createCityAirKernels>>;

/** The air of one street. It rests, and costs nothing, until a charge goes off. */
export function createCityAir(
  gpu: GPUDevice,
  set: CityAirKernels,
  tally: GPUBuffer,
  cells: ReturnType<typeof cityCells>,
) {
  const count = cells[0] * cells[1],
    groups = count / 64,
    owned: (GPUBuffer | GPUTexture)[] = [],
    buffer = (size: number, usage = 0x80 | 0x08) => {
      const made = gpu.createBuffer({ size, usage });
      owned.push(made);
      return made;
    },
    gasParams = buffer(80, 0x40 | 0x08),
    params = buffer(64, 0x40 | 0x08),
    // Behind the cells, how awake each group of them is.
    states = [0, 1].map(() => buffer(16 * count + 4 * groups)),
    walls = buffer(4 * count),
    cover = buffer(4 * count),
    fog = buffer(4 * count),
    // The words of the pace, then the groups of cells the next step works on, and for each group whether it is one of them.
    haste = buffer(16 + 8 * groups),
    // How many those are, for the steps from the first state to the second and back.
    worked = [0, 1].map(() => buffer(12, 0x80 | 0x08 | 0x100)),
    everywhere = Uint32Array.from({ length: 2 * groups }, (_, k) => (k < groups ? k : 1)),
    status = buffer(4),
    [shown, look] = [0, 1].map(() =>
      gpu.createTexture({ size: [...cells], format: 'rgba16float', usage: 0x01 | 0x04 | 0x08 | 0x10 }),
    );
  owned.push(shown, look);
  const view = shown.createView(),
    lookView = look.createView(),
    bindTo = (layout: GPUBindGroupLayout, ...items: (readonly [number, GPUBuffer | GPUTextureView])[]) =>
      gpu.createBindGroup({
        layout,
        entries: items.map(([binding, item]) => ({
          binding,
          resource: item === view || item === lookView ? item : { buffer: item as GPUBuffer },
        })),
      }),
    // From the first state to the second, and back.
    gasGroups = states.map((state, k) =>
      bindTo(set.gas, [0, gasParams], [1, state], [4, walls], [5, states[1 - k]], [6, haste], [7, status]),
    ),
    stateGroups = states.map((state) => bindTo(set.state, [0, gasParams], [1, state], [6, haste])),
    wallGroup = bindTo(set.wall, [0, params], [2, cover], [3, walls]),
    showGroup = bindTo(set.show, [0, params], [5, view], [6, tally]),
    paceGroups = worked.map((own, k) =>
      bindTo(set.pace, [0, params], [6, tally], [9, own], [10, worked[1 - k]]),
    ),
    lookGroup = bindTo(set.picture, [0, params], [4, view], [7, lookView], [8, fog]);
  let now = 0,
    until = -1,
    waiting: Readonly<{ x: number; y: number; strength: number }>[] = [],
    due = false,
    /** A slice of the city in cells of the air per m/s. */
    courant = 0,
    /** Steps of the gas in a slice on average, and how much of the next one is due. */
    steps = 1,
    owed = 0,
    fastest: number | undefined,
    since = 0,
    holeUntil = 0,
    bound: Readonly<{ group: GPUBindGroup; count: number; split: 1 | 2; deep: number }>;
  return {
    /** The wind (`shown` in fields/city-air.wgsl) and what the picture shows of the air (`look`). */
    wind: view,
    look,
    /** Whether it still moves, or is about to. */
    moves: (time: number) => waiting.length > 0 || time < until,
    setOff: (charge: Readonly<{ x: number; y: number; strength: number }>) => void waiting.push(charge),
    /** To the pieces of a new block without the gas of a charge in its ground, and the seconds of its slices. */
    bind(pieces: GPUBuffer, block: CityBlock, slice: number) {
      bound = {
        group: bindTo(set.piece, [0, params], [1, pieces], [2, cover]),
        count: block.gas,
        split: Math.round(cityPiece / block.side) as 1 | 2,
        deep: block.ground,
      };
      const bytes = new ArrayBuffer(64);
      new Uint32Array(bytes).set(cells);
      new Float32Array(bytes).set([slice / cell / leastSteps, rest.density, rest.pressure, 1], 4);
      gpu.queue.writeBuffer(gasParams, 0, bytes);
      courant = slice / cell;
    },
    /** For another start: no charge waits or blows any more. */
    forget() {
      waiting = [];
      until = -1;
    },
    /** The fastest signal in it, as read at `time`. */
    heed(signal: number, time: number) {
      if (time > since) {
        fastest = signal;
      }
    },
    /** Puts what the street and the picture see of it to rest. */
    still(encoder: GPUCommandEncoder) {
      for (const target of [view, lookView]) {
        encoder
          .beginRenderPass({
            colorAttachments: [{ view: target, loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store' }],
          })
          .end();
      }
      encoder.clearBuffer(fog);
    },
    /** Writes what the slices of a submit that starts at `time` read. */
    prepare(time: number) {
      const charge = waiting.shift();
      due = charge !== undefined;
      if (charge) {
        const bytes = new ArrayBuffer(48);
        new Float32Array(bytes).set([
          charge.x,
          charge.y,
          burst.radius,
          burst.pressure * charge.strength,
          burst.density,
          time < until ? 0 : 1,
          1,
        ]);
        new Uint32Array(bytes)[7] = bound.count;
        gpu.queue.writeBuffer(params, 0, bytes);
        // The charge may lie in air at rest, whose walls are out of date: once they are renewed everywhere.
        gpu.queue.writeBuffer(haste, 16, everywhere);
        worked.forEach((own, k) =>
          gpu.queue.writeBuffer(own, 0, new Uint32Array([k === now ? 0 : groups, 1, 1])),
        );
        until = time + airSeconds;
        since = time;
        fastest = undefined;
        holeUntil = time + 0.03;
      } else if (time > holeUntil) {
        gpu.queue.writeBuffer(params, 24, new Float32Array([0]));
      }
      steps =
        fastest === undefined
          ? burstSteps
          : Math.max(leastSteps, Math.min(burstSteps, spare * courant * fastest));
      gpu.queue.writeBuffer(
        params,
        32,
        new Float32Array([Math.min(1, (until - time) / 0.3), bound.deep, courant / steps]),
      );
    },
    /** Once a frame, for the drawing: `seconds` since the last one, in air this humid. */
    show(pass: GPUComputePassEncoder, seconds: number, humidity: number) {
      gpu.queue.writeBuffer(params, 44, new Float32Array([humidity, 1 - Math.exp(-seconds / fogSeconds)]));
      pass.setPipeline(set.pipelines[bound.split].air_look);
      pass.setBindGroup(0, stateGroups[now]);
      pass.setBindGroup(1, lookGroup);
      pass.dispatchWorkgroups(cells[0] / 8, cells[1] / 8);
    },
    /** One slice of the city, the `taken`th. */
    run(pass: GPUComputePassEncoder, taken: number) {
      const go = (name: Kernel, binds: readonly GPUBindGroup[], over: number | GPUBuffer | 'all') => {
        pass.setPipeline(set.pipelines[bound.split][name]);
        binds.forEach((group, k) => pass.setBindGroup(k, group));
        if (over === 'all') {
          pass.dispatchWorkgroups(cells[0] / 8, cells[1] / 8);
        } else if (typeof over === 'number') {
          pass.dispatchWorkgroups(over);
        } else {
          pass.dispatchWorkgroupsIndirect(over, 0);
        }
      };
      if (due || taken % wallsEvery === 0) {
        go('air_cover', [stateGroups[now], bound.group], Math.ceil(bound.count / 64));
        go('air_walls', [stateGroups[now], wallGroup], worked[1 - now]);
      }
      if (due) {
        go('air_charge', [gasGroups[now], showGroup], 'all');
        due = false;
      }
      for (owed += steps; owed >= 1; owed--) {
        go('air_pace', [gasGroups[now], paceGroups[now]], Math.ceil(groups / 64));
        go('air_step', [gasGroups[now], showGroup], worked[now]);
        now = 1 - now;
      }
    },
    dispose: () => owned.forEach((made) => made.destroy()),
  };
}
