import sandWgsl from '../fields/sand.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice, type GridDefinition } from '../model/grid-field';
import {
  handRadius,
  layGrains,
  sandGravity,
  sandPlaces,
  sandReach,
  sandRolling,
  sandSilo,
  sandStep,
  sandStiffness,
  sandView,
  sandWalls,
  sandWallsOf,
  type SandGrains,
  type SandPlace,
} from '../model/sand';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** Where the load of the sand goes, as shares of its weight, and where the parts that move by hand are, in metres. */
export type SandReading = Readonly<{
  place: SandPlace;
  floor: number;
  sides: number;
  /** The weight itself, over the grains' density. */
  weight: number;
  plate: number;
  slide: number;
  /** Grains left to pour. */
  waiting: number;
  /** What rubs and knocks in the left and the right half: energy a second over the grains' density, per metre of depth. */
  stirred: readonly [number, number];
}>;
/** What draws the sand (runtime/field-sand.ts) and its readout. Borrowed until the grid's next advance. */
export type SandPicture = Readonly<{
  grains: GPUBuffer;
  touches: GPUBuffer;
  walls: GPUBuffer;
  count: number;
  reading: SandReading;
}>;

const near = 16,
  row = 8,
  /** Slices between two searches for neighbours. */
  rebuild = 8,
  /** A frame never owes more: a slow machine shows slower sand, not a frozen page. */
  mostSeconds = 0.02,
  slicesPerSubmit = 512,
  wallBytes = 32 * sandWalls.length,
  sumBytes = 16 * sandWalls.length,
  tools = { hand: 0, pour: 1 };
const number = (wall: (typeof sandWalls)[number]) => sandWalls.indexOf(wall);
/** What the solver and the picture share. */
export const sandConstantsWgsl = [
  `const NEAR = ${near}u;`,
  `const ROW = ${row}u;`,
  `const WALLS = ${sandWalls.length}u;`,
  `const PLATE = ${number('plate')}u;`,
  `const SLIDE = ${number('slide')}u;`,
  `const HAND = ${number('hand')}u;`,
  `const HAND_RADIUS = ${handRadius};`,
  `const WIDTH = ${sandView.width.toFixed(1)};`,
  `const PLATE_REACH = vec2f(${sandReach.plate.join(', ')});`,
  `const SLIDE_REACH = vec2f(${sandReach.slide.join(', ')});`,
].join('\n');

const kernels = ['gather', 'move', 'empty', 'bin', 'pour', 'list', 'weigh', 'publish'] as const;

async function buildSandKernels(context: WebGpuContext) {
  const gpu = context.device.gpu,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 4,
      buffer: { type },
    }),
    layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3, 4, 5, 6].map((k) => entry(k, k ? 'storage' : 'uniform')),
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [entry(0, 'storage'), entry(1, 'uniform')] }),
    module = context.device.createShader(`${sandConstantsWgsl}\n${sandWgsl}`).gpu;
  const pipelines = Object.fromEntries(
    await Promise.all(
      kernels.map(
        async (name) =>
          [
            name,
            await gpu.createComputePipelineAsync({
              layout: gpu.createPipelineLayout({
                bindGroupLayouts: name === 'publish' ? [layout, outputLayout] : [layout],
              }),
              compute: { module, entryPoint: `sand_${name}` },
            }),
          ] as const,
      ),
    ),
  ) as Record<(typeof kernels)[number], GPUComputePipeline>;
  return { layout, outputLayout, pipelines };
}
type SandKernels = Awaited<ReturnType<typeof buildSandKernels>>;

const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: Promise<SandKernels> }>();
/** The sand's pipelines, built once a context. */
export function sandKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildSandKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const ease = (from: number, to: number) => from + 0.2 * (to - from);
const placeOf = ({ params }: GridDefinition) => sandPlaces[params.place];

/** All that depends on the grains: where they are, what they touch and what stands round them. */
function createSandState(gpu: GPUDevice, set: SandKernels, definition: GridDefinition, sand: SandGrains) {
  const place = placeOf(definition),
    mean = definition.params.grain,
    count = sand.x.length,
    // As wide as the two largest grains that just count as near.
    cell = 1.62 * mean,
    bins = [Math.ceil(40 / cell), Math.ceil(26 / cell)] as const,
    owned: GPUBuffer[] = [],
    buffer = (size: number, data?: ArrayBuffer) => {
      const made = gpu.createBuffer({ size, usage: 0x80 | 0x08 | 0x04 });
      owned.push(made);
      if (data) {
        gpu.queue.writeBuffer(made, 0, data);
      }
      return made;
    };
  const grainData = new ArrayBuffer(32 * count),
    f = new Float32Array(grainData),
    words = new Int32Array(grainData),
    touchData = new Uint32Array(4 * count * (near + sandWalls.length));
  for (let i = 0; i < count; i++) {
    const x = Math.round(sand.x[i]),
      y = Math.round(sand.y[i]);
    f.set([sand.x[i] - x, sand.y[i] - y], 8 * i);
    words[8 * i + 6] = (x & 0xffff) | (y << 16);
    f[8 * i + 7] = i < sand.laid ? sand.radius[i] : -sand.radius[i];
    touchData[4 * near * i] = 0xffffffff;
  }
  const wallData = new Float32Array(8 * sandWalls.length);
  for (const [name, line] of Object.entries(sandWallsOf(place, 0))) {
    const [ax, ay, bx, by, radius] = line;
    const up = name.startsWith('floor') ? sandSilo.sinks : 0;
    wallData.set([ax, ay + up, bx, by + up, 0, 0, radius, 1], 8 * number(name as (typeof sandWalls)[number]));
  }
  const params = gpu.createBuffer({ size: 80, usage: 0x40 | 0x08 });
  owned.push(params);
  const grains = buffer(grainData.byteLength, grainData),
    touches = buffer(touchData.byteLength, touchData.buffer),
    forces = buffer(16 * count + sumBytes),
    walls = buffer(wallBytes, wallData.buffer),
    tally = buffer(8 * sandWalls.length + 20),
    kept = [grains, touches, forces, walls].map((from) => ({ from, to: buffer(from.size) })),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: [params, grains, touches, forces, buffer(4 * (bins[0] * bins[1] + count)), walls, tally].map(
        (item, binding) => ({ binding, resource: { buffer: item } }),
      ),
    });
  return {
    place,
    mean,
    count,
    laid: sand.laid,
    params,
    grains,
    touches,
    forces,
    walls,
    tally,
    bins: [cell, ...bins] as const,
    slice: sandStep(mean),
    /** Slices since the start, which times the search for neighbours. */
    taken: 0,
    settled: false,
    run(pass: GPUComputePassEncoder, name: (typeof kernels)[number]) {
      pass.setPipeline(set.pipelines[name]);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(
        name === 'empty'
          ? Math.ceil((bins[0] * bins[1]) / 256)
          : name === 'pour'
            ? 1
            : Math.ceil((count + sandWalls.length) / 64),
      );
    },
    keep: (encoder: GPUCommandEncoder) =>
      kept.forEach(({ from, to }) => encoder.copyBufferToBuffer(from, 0, to, 0, from.size)),
    rewind(encoder: GPUCommandEncoder) {
      kept.forEach(({ from, to }) => encoder.copyBufferToBuffer(to, 0, from, 0, from.size));
      encoder.clearBuffer(tally);
    },
    free: () => owned.forEach((item) => item.destroy()),
  };
}

/**
 * Sand as a grid: its grains run in passes of their own, and the grid's nodes publish how hard they are pressed. It has
 * settled before the clock starts, and then rests until someone does something to it.
 */
export async function createSandAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  onHalt?: () => void,
  lay: (definition: GridDefinition) => SandGrains = (definition) =>
    layGrains(placeOf(definition), definition.params.grain),
): Promise<GridAdapter> {
  const gpu = context.device.gpu,
    set = await sandKernelsOf(context).kernels,
    nodeWords = gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 }),
    staging = gpu.createBuffer({ size: wallBytes + sumBytes + 20, usage: 0x01 | 0x08 });
  let current = node,
    disposed = false,
    halted = false,
    reading = false,
    restarts = 0,
    rewinding = false,
    owed = 0,
    time = 0,
    since = 0,
    // How far the silo's floor is open now: it follows the slider at a hand's pace.
    outlet = 0,
    // Which wall the hand holds, where it caught it, where it pulls to and since when.
    held: { wall: number; dx: number; dy: number; x: number; y: number; from: number } | undefined,
    letGo = false,
    pouring: Readonly<{ x: number; y: number }> | undefined,
    // The next row to pour, and when.
    nextRow = 0,
    pourAt = 0,
    // Slices whose pushes the walls have added up.
    summed = 0,
    state = createSandState(gpu, set, node.grid, lay(node.grid)),
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined,
    now: SandReading;
  const atRest = (): SandReading => {
    const walls = sandWallsOf(state.place, 0);
    return {
      place: state.place,
      floor: 1,
      sides: 0,
      weight: 0,
      plate: walls.plate?.[1] ?? 0,
      slide: walls.slide?.[0] ?? 0,
      waiting: state.count - state.laid,
      stirred: [0, 0],
    };
  };
  const begin = () => {
    halted = false;
    restarts++;
    rewinding = true;
    owed = 0;
    time = 0;
    since = 0;
    outlet = 0;
    held = undefined;
    letGo = false;
    pouring = undefined;
    nextRow = state.laid;
    pourAt = 0;
    summed = 0;
    now = atRest();
  };
  begin();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const cellMetres = () => sandView.width / nodes()[0];
  const toMetres = (poke: Readonly<{ x: number; y: number }>, world: Parameters<GridAdapter['poke']>[1]) => {
    const c = Math.cos(world.rotation),
      s = Math.sin(world.rotation),
      dx = (poke.x - world.x) / world.size,
      dy = (poke.y - world.y) / world.size,
      metres = cellMetres() * current.grid.size;
    return {
      x: sandView.width / 2 + (c * dx + s * dy) * metres,
      y: (nodes()[1] * cellMetres()) / 2 - sandView.ground - (c * dy - s * dx) * metres,
    };
  };
  const write = (drag: number, pours = false) => {
    const bytes = new ArrayBuffer(80),
      f = new Float32Array(bytes),
      { friction } = current.grid.params;
    f.set([state.slice, sandGravity, drag, sandStiffness, friction, sandRolling * friction, state.mean]);
    new Uint32Array(bytes)[7] = state.count;
    f.set(
      [
        ...state.bins,
        state.place === 'silo' ? sandSilo.floor : -9,
        held?.x ?? 0,
        held?.y ?? 0,
        held?.wall ?? -1,
        0,
        pouring?.x ?? 0,
        pouring?.y ?? 0,
        nextRow,
        pours ? 1 : 0,
      ],
      8,
    );
    gpu.queue.writeBuffer(state.params, 0, bytes);
  };
  const take = (slices: number, encoder: GPUCommandEncoder, pours = false) => {
    for (let k = 0; k < slices;) {
      if (k) {
        context.submit(encoder);
        encoder = gpu.createCommandEncoder();
      }
      const pass = encoder.beginComputePass({
        timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
      });
      for (const end = Math.min(slices, k + slicesPerSubmit); k < end; k++) {
        if (state.taken++ % rebuild === 0) {
          state.run(pass, 'empty');
          state.run(pass, 'bin');
          if (pours) {
            state.run(pass, 'pour');
            pours = false;
          }
          state.run(pass, 'list');
        }
        state.run(pass, 'gather');
        state.run(pass, 'move');
      }
      pass.end();
    }
    return encoder;
  };
  const settle = (drag: number, seconds: number) => {
    write(drag);
    context.submit(take(Math.ceil(seconds / state.slice), gpu.createCommandEncoder()));
  };
  /**
   * Sand that is poured in slides down the walls as it packs, and so hangs on them. All of it at once would not: so the
   * silo's floor sinks into place under it.
   */
  const sinkFloor = () => {
    const steps = 60;
    for (let k = 1; k <= steps; k++) {
      const { floorLeft, floorRight } = sandWallsOf(state.place, 0);
      for (const [name, line] of [
        ['floorLeft', floorLeft!],
        ['floorRight', floorRight!],
      ] as const) {
        const y = line[1] + sandSilo.sinks * (1 - k / steps);
        gpu.queue.writeBuffer(state.walls, 32 * number(name), new Float32Array([line[0], y, line[2], y]));
      }
      settle(1, 0.008);
    }
  };
  const moveOutlet = (seconds: number) => {
    const goal = state.place === 'silo' ? current.grid.params.outlet : 0;
    if (outlet === goal) {
      return;
    }
    outlet += Math.max(-3 * seconds, Math.min(3 * seconds, goal - outlet));
    const { floorLeft, floorRight } = sandWallsOf(state.place, outlet);
    gpu.queue.writeBuffer(
      state.walls,
      32 * number('floorLeft') + 8,
      new Float32Array(floorLeft!.slice(2, 4)),
    );
    gpu.queue.writeBuffer(state.walls, 32 * number('floorRight'), new Float32Array(floorRight!.slice(0, 2)));
  };
  /** The wall under the hand, or a fist of its own. */
  const grasp = ({ x, y }: Readonly<{ x: number; y: number }>) => {
    const { place, plate, slide } = now;
    if (place === 'box' && Math.abs(x - slide) < 0.7 && y < 12.8) {
      return { wall: number('slide'), dx: slide - x, dy: 0 };
    }
    if (place === 'box' && Math.abs(y - plate) < 0.7 && x > 5 && x < slide) {
      return { wall: number('plate'), dx: 0, dy: plate - y };
    }
    gpu.queue.writeBuffer(state.walls, 32 * number('hand'), new Float32Array([x, y, x, y, 0, 0, 0, 0]));
    return { wall: number('hand'), dx: 0, dy: 0 };
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const poke of pokes) {
        const at = toMetres(poke, world);
        if (!poke.holds) {
          pouring = undefined;
          letGo = true;
        } else if (current.grid.params.tool === tools.pour) {
          pouring = at;
        } else {
          if (!held || letGo) {
            held = { ...grasp(at), x: 0, y: 0, from: time };
            letGo = false;
          }
          held.x = at.x + held.dx;
          held.y = at.y + held.dy;
        }
      }
    };
  };
  /** Reads where the load went and where the walls are, a few frames late. */
  const read = () => {
    reading = true;
    const issued = restarts,
      slices = summed;
    staging.mapAsync(0x01).then(
      () => {
        reading = false;
        if (disposed) {
          return;
        }
        const bytes = staging.getMappedRange().slice(0);
        staging.unmap();
        if (issued !== restarts) {
          return;
        }
        const walls = new Float32Array(bytes, 0, wallBytes / 4),
          sums = new Float32Array(bytes, wallBytes, sumBytes / 4),
          [ran, units, waiting, left, right] = new Int32Array(bytes, wallBytes + sumBytes, 5),
          weight = units / 256,
          down = (...names: (typeof sandWalls)[number][]) =>
            names.reduce((sum, name) => sum - sums[4 * number(name) + 1], 0) /
            slices /
            Math.max(weight, 1e-6);
        now = {
          place: state.place,
          // Eased, so that the numbers can be read while grains fall.
          floor: ease(now.floor, state.place === 'silo' ? down('floorLeft', 'floorRight') : down('ground')),
          sides: ease(now.sides, down('left', 'right', 'slide')),
          weight,
          plate: walls[8 * number('plate') + 1],
          slide: walls[8 * number('slide')],
          waiting,
          stirred: [left / 256, right / 256],
        };
        if (ran && !halted) {
          halted = true;
          onHalt?.();
        }
      },
      // Disposal destroys the staging buffer under a pending read.
      () => (reading = false),
    );
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    get slice() {
      return state.slice;
    },
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    get halted() {
      return halted;
    },
    get since() {
      return since;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get sand() {
      const { grains, touches, walls, count } = state;
      return { grains, touches, walls, count, reading: now };
    },
    fits: (next) => next.grid.solver === 'sand',
    update(next) {
      alive();
      const before = current.grid.params,
        after = next.grid.params;
      current = next;
      if (before.place !== after.place || before.grain !== after.grain) {
        context.deferCleanup(state.free);
        state = createSandState(gpu, set, next.grid, lay(next.grid));
        begin();
      } else if (before.tool !== after.tool) {
        pouring = undefined;
        letGo = true;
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
    trigger: alive,
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      let encoder = gpu.createCommandEncoder();
      if (!state.settled) {
        // First thick as honey, so that nothing bounces, then as it stays.
        settle(3, 1.6);
        if (state.place === 'silo') {
          sinkFloor();
        }
        settle(0.05, 0.8);
        encoder.clearBuffer(state.forces, 16 * state.count, sumBytes);
        state.keep(encoder);
        state.settled = true;
        rewinding = false;
      }
      if (rewinding) {
        rewinding = false;
        state.taken = 0;
        state.rewind(encoder);
      }
      context.submit(encoder);
      encoder = gpu.createCommandEncoder();
      since += seconds;
      owed = halted ? 0 : Math.min(mostSeconds, owed + seconds);
      const slices = Math.floor(owed / state.slice + 0.05),
        step = slices * state.slice;
      owed -= step;
      moveOutlet(step);
      if (held && letGo && time > held.from + 0.15) {
        held = undefined;
        letGo = false;
      }
      const pours = pouring !== undefined && time >= pourAt && slices >= rebuild;
      write(0.05, pours);
      if (pours) {
        nextRow = nextRow + 2 * row > state.count ? state.laid : nextRow + row;
        // The last row has fallen out of the way by then.
        pourAt = time + 0.35 * state.mean;
      }
      encoder = take(slices, encoder, pours);
      time += step;
      summed += slices;
      const lattice = nodes(),
        words = new ArrayBuffer(32);
      new Uint32Array(words).set([offset, ...lattice]);
      new Float32Array(words).set([cellMetres(), sandView.ground], 4);
      gpu.queue.writeBuffer(nodeWords, 0, words);
      if (output?.buffer !== outputs) {
        output = {
          buffer: outputs,
          group: gpu.createBindGroup({
            layout: set.outputLayout,
            entries: [outputs, nodeWords].map((item, binding) => ({ binding, resource: { buffer: item } })),
          }),
        };
      }
      // A runaway stays on record until Restart.
      const counts = 8 * sandWalls.length + 4;
      encoder.clearBuffer(state.tally, counts, 16);
      const pass = encoder.beginComputePass();
      state.run(pass, 'weigh');
      pass.setPipeline(set.pipelines.publish);
      pass.setBindGroup(1, output.group);
      pass.dispatchWorkgroups(Math.ceil(lattice[0] / 8), Math.ceil(lattice[1] / 8));
      pass.end();
      const check = !reading && !halted && summed > 0;
      if (check) {
        encoder.copyBufferToBuffer(state.walls, 0, staging, 0, wallBytes);
        encoder.copyBufferToBuffer(state.forces, 16 * state.count, staging, wallBytes, sumBytes);
        encoder.copyBufferToBuffer(state.tally, counts - 4, staging, wallBytes + sumBytes, 20);
        encoder.clearBuffer(state.forces, 16 * state.count, sumBytes);
      }
      context.submit(encoder);
      if (check) {
        read();
        summed = 0;
      }
      return slices;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: state.grains,
        previous: state.touches,
        third: state.walls,
        meanSquare: state.forces,
        medium: state.tally,
        mediumStride: 0,
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(() => {
        state.free();
        nodeWords.destroy();
        staging.destroy();
      });
    },
  };
}
