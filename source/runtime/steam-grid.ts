import steamWgsl from '../fields/steam-gas.wgsl?raw';
import shapesWgsl from '../fields/steam-shapes.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { blastPipe, locoBoiler } from '../model/loco-boiler';
import { locoRules } from '../model/loco-crew';
import { indicatorMarks } from '../model/loco-gauges';
import { createLocomotive, locoHill, locomotive, railGrip, usualLocoSetup } from '../model/locomotive';
import {
  boilingAt,
  iron,
  lagging,
  layers,
  soaks,
  steamFlow,
  steamMachine,
  valveGear,
  wets,
} from '../model/steam-engine';
import {
  steamHands,
  steamMine,
  steamNames,
  steamReading,
  type SteamName,
  type SteamState,
} from '../model/steam-scene';
import { steamFrame } from '../model/steam-view';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What draws the locomotive (runtime/field-steam.ts). Borrowed until the grid's next advance. */
export type SteamPicture = Readonly<{
  /** `Machine`: all live numbers and the indicator; then the near cylinder's gas and film, and the chimney's last puffs. */
  machine: GPUBuffer;
  seen: GPUBuffer;
  film: GPUBuffer;
  puffs: GPUBuffer;
  /** Scene seconds, for what is only drawn. */
  since: number;
  /** Another number whenever the machine is not as it was. */
  changes: number;
}> &
  SteamState;

/** Kept puffs of the chimney, and seconds between two of them. */
const ring = { count: 256, every: 0.03 },
  /** Columns that a group of the solver takes, and its hands: set by measuring. */
  groups = { wide: 5, size: 256 },
  number = (value: number) => `${Math.fround(value).toExponential(8)}f`,
  list = (values: readonly number[], type = `array<f32, ${values.length}>`) =>
    `${type}(${values.map(number).join(', ')})`;
/** Numbers of the block that wait until they are big enough to add (`grow` in fields/steam-gas.wgsl). */
const rests = 10,
  /** Words of the block: its numbers, those, and the near cylinder's indicator, bar left and right of the piston at each mark of a turn. */
  indicatorAt = 2 * Math.ceil((steamNames.length + rests) / 2),
  machineWords = indicatorAt + 2 * indicatorMarks,
  machineWgsl = `struct Machine {
  ${steamNames.map((name) => `${name}: f32`).join(', ')},
  rests: array<f32, ${rests}>,
  indicator: array<vec2f, ${indicatorMarks}>,
}`;

/** What the shader is given in front of itself, and everything as it stands before the first step. */
export function steamChip(setup = usualLocoSetup, { wide, size } = groups) {
  const engine = createLocomotive(setup),
    [near] = engine.cylinders,
    { layout, measures } = near,
    { columns, height: rows, q } = layout,
    { size: cylinder } = locomotive,
    patches = near.film.length,
    mouths = (q + rows - layout.seat - 2 * q) * columns,
    /** Of the driven axle, in the gear's units. */
    shaft = valveGear.crosshead + (24 * cylinder.rod) / cylinder.stroke,
    mass = locomotive.weight + 3 * locomotive.carriage,
    counts = Object.entries({
      COLUMNS: columns,
      ROWS: rows,
      CELLS: columns * rows,
      BORE: layout.rows,
      SEAT: layout.seat,
      TOP: layout.seat + 2 * q,
      PORT_FOOT: layout.rows - 2 * q,
      FIRST0: layout.left,
      LAST1: layout.right - 1,
      PATCHES: patches,
      LAYERS: layers.length,
      MOUTHS: mouths,
      PORT_CELLS: measures.portCells,
      PORT_LEFT: measures.ports[0],
      PORT_RIGHT: measures.ports[1],
      WIDE: wide,
      SIZE: size,
      MARKS: indicatorMarks,
      PUFFS: ring.count,
      VEHICLES: locomotive.vehicles.length,
    }).map(([name, value]) => `const ${name} = ${value}i;`),
    sizes = Object.entries({
      STEP: setup.step,
      SLOW: soaks * setup.step,
      FINE: q,
      CELL: layout.cell,
      MIDDLE: layout.middle,
      PORT_NEAR: layout.port[0],
      PORT_FAR: layout.port[1],
      PISTON_REST: layout.left + layout.gap,
      THICK: layout.thick,
      // From the ends of the valve to its hollow, and that.
      LAND: layout.port[1] + layout.lap - layout.port[0] - layout.hollow,
      HOLLOW: 2 * (layout.port[0] + layout.hollow),
      VALVE_REST: layout.middle - layout.port[0] - layout.hollow,
      LAP: layout.lap * layout.cell,
      CRANK: cylinder.stroke / 2,
      ROD: cylinder.rod,
      STROKE: cylinder.stroke,
      INERTIA: locomotive.inertia,
      SLIDES: locomotive.slides,
      RINGS: locomotive.rings,
      BEARINGS: locomotive.bearings,
      STICKS: locomotive.sticks,
      BESIDE_ROD: 1 - cylinder.rodTakes,
      AIR: 1.013,
      AIR_ON_ROD: 1.013e5 * measures.area * cylinder.rodTakes,
      // Of a bar on a cell's edge.
      NEWTON: 1e5 * layout.cell * layout.depth,
      GEAR_DOWN: valveGear.axis - valveGear.radius + valveGear.tail,
      GEAR_FAR: shaft - valveGear.link,
      GEAR_TAIL: valveGear.tail,
      GEAR_THROWS: valveGear.throws,
      GEAR_REACH: valveGear.reach,
      GEAR_UP: (valveGear.valve - valveGear.radius) / (valveGear.radius - valveGear.foot),
      GEAR_ROD: Math.hypot(
        shaft - valveGear.link,
        valveGear.axis - valveGear.radius + valveGear.tail,
        valveGear.throws,
      ),
      GAMMA: steamMachine.gamma,
      GAS: steamMachine.gamma - 1,
      SHOCK: (steamMachine.gamma + 1) / (2 * steamMachine.gamma),
      CHOKES: (2 / (steamMachine.gamma + 1)) ** (steamMachine.gamma / (steamMachine.gamma - 1)),
      HEAVY: measures.heavy,
      VOLUME: measures.volume,
      JOULE: measures.joule,
      AREA: measures.area,
      BARREL: measures.barrel,
      PORT_WALLS: measures.portWalls,
      BORE_WIDE: cylinder.bore,
      PORT_WIDE: 4 * q * layout.cell,
      SLIPS: measures.slips,
      INLET: measures.inlet,
      OUTLET: measures.outlet,
      COCKS: locomotive.cocks,
      WETS: wets,
      LAGGING: lagging,
      LAYER: layers[0],
      CONDUCTS: iron.conducts,
      HOLDS: iron.holds,
      CONDUCTS_STEAM: steamFlow.conducts,
      TOUGH: steamFlow.tough,
      WHEEL: locomotive.wheel,
      DRIVEN: 9.81 * locomotive.driven,
      BLOCKS: locomotive.driven * locomotive.blocks[0] * locomotive.wheel,
      CARRIAGE_BLOCKS: 3 * locomotive.carriage * locomotive.blocks[1],
      MASS: mass,
      ROLLS: locomotive.weight * locomotive.rolls[0] + 3 * locomotive.carriage * locomotive.rolls[1],
      ROLLS_FASTER: locomotive.rollsFaster,
      AIR_DRAG: locomotive.air,
      AHEAD: locomotive.vehicles[0],
      GRIP_FIRM: railGrip.dew.firm,
      GRIP_SLIDES: railGrip.dew.slides,
      GRIP_BY: railGrip.dew.by,
      GRIP_STEEP: railGrip.steep,
      GRIP_SLOW: railGrip.slow,
      DEW_MOST: railGrip.dew.most,
      DEW_FALLS: railGrip.dew.falls,
      SAND_MOST: railGrip.sand.most,
      SAND_FALLS: railGrip.sand.falls,
      HILL_LONG: locoHill.length,
      STEEPEST: locoHill.steepest,
      TOP_AT: locoHill.top - locoHill.start,
      EVENS: locoHill.evens,
      CREW_SPEED: locoRules.speed,
      CREW_CALLS: locoRules.calls,
      CREW_CLIMBS: locoRules.climbs,
      GRATE: locoBoiler.grate,
      EMPTY: locoBoiler.empty,
      FULL: locoBoiler.full,
      GLASS: locoBoiler.glass,
      BEHIND: locoBoiler.behind,
      SAFETY: locoBoiler.safety,
      RESEATS: locoBoiler.reseats,
      BLOWS: locoBoiler.blows,
      INJECTS: locoBoiler.injects,
      NEEDS: locoBoiler.needs,
      MELTS: locoBoiler.melts,
      LEAKS: locoBoiler.leaks,
      CROWN: locoBoiler.crown,
      COAL: locoBoiler.coal,
      COAL_AIR: locoBoiler.air,
      SHOVEL: locoBoiler.shovel,
      KINDLES: locoBoiler.kindles,
      GIVES: locoBoiler.gives,
      COVERS: locoBoiler.covers,
      CHOKES_AIR: locoBoiler.chokes,
      BRICKS: locoBoiler.bricks,
      TUBES: locoBoiler.tubes,
      DRAWS: locoBoiler.draws,
      CHIMNEY: locoBoiler.chimney,
      SPREADS: locoBoiler.spreads,
      BLOWER: locoBoiler.blower,
      BLOWER_TAKES: locoBoiler.blowerTakes,
      WHISTLE: locoBoiler.whistle,
      FEED: steamMachine.feed,
      PIPE: blastPipe.volume,
      NOZZLE: blastPipe.nozzle,
      PUFF_TIME: ring.every,
    }).map(([name, value]) => `const ${name} = ${number(value)};`),
    constants = [
      ...counts,
      `const SOAK = ${soaks}u;`,
      ...sizes,
      `const HILL_UP = ${list(locoHill.up, 'vec4f')};`,
      `const HILL_DOWN = ${list(locoHill.down, 'vec4f')};`,
      `const STANDS = ${list(locomotive.vehicles)};`,
      `const WEIGHS = ${list(locomotive.vehicles.map((_, k) => (k ? locomotive.carriage : locomotive.weight)))};`,
      machineWgsl,
      shapesWgsl,
    ].join('\n'),
    // The state's words: the crank, both cylinders, the pistons' sides, the mouths, the cells.
    walls = 8 + 2 * 16 + 8,
    head = walls + 4 * layout.rows + 2 * mouths,
    cells = Math.ceil(head / 4) * 4,
    state = new Float32Array(cells + 8 * columns * rows),
    whole = new Int32Array(state.buffer),
    machine = new Float32Array(machineWords),
    { boiler, hands, train } = engine;
  state.set([setup.angle, 0, hands.lever, 0, 0, 0, steamMachine.back, 0]);
  engine.cylinders.forEach(({ gas, valveAt }, k) => {
    const at = 8 + 16 * k,
      { rooms, ends } = gas,
      stand = [
        rooms[0].right,
        layout.middle +
          valveAt(setup.angle + (k * Math.PI) / 2, hands.lever) -
          layout.port[0] -
          layout.hollow,
      ],
      last = [ends[0].last, ends[1].first, ends[2].last, ends[3].first, ends[3].last, ends[4].first];
    state.set([...stand, ...stand], at);
    whole.set([...last, ...last], at + 4);
    state.set([steamMachine.back, steamMachine.back * measures.heavy, 0, 0], 40 + 4 * k);
    state.set(gas.held, cells + 4 * k * columns * rows);
  });
  state.fill(steamMachine.back, walls, walls + 4 * layout.rows);
  const set = (values: Partial<Record<SteamName, number>>) =>
    Object.entries(values).forEach(
      ([name, value]) => (machine[steamNames.indexOf(name as SteamName)] = value),
    );
  set({
    ...hands,
    angle: setup.angle,
    gear: hands.lever,
    place: train.place,
    slope: engine.slope(),
    bar: boiler.state.bar,
    boiler_celsius: boilingAt(boiler.state.bar),
    level: boiler.level(),
    water: boiler.state.water,
    crown: boiler.state.crown,
    fire: boiler.state.fire,
    bed: boiler.state.bed,
    pipe: 1.013,
  });
  return {
    constants,
    columns,
    rows,
    patches,
    /** Groups of a step: the cylinders' and one more. */
    groups: (2 * columns) / wide + 1,
    start: {
      state,
      machine,
      metal: Float32Array.from([...near.metal, ...near.metal]),
      film: Float32Array.from({ length: 4 * patches }, (_, k) =>
        k % 2 ? 0 : boilingAt(steamMachine.back) + 15,
      ),
    },
  };
}
export const steamShader = (chip: { constants: string }) => `${chip.constants}\n${steamWgsl}`;

const chip = steamChip(),
  /** A slice of the grid: the steps between two of what changes slowly, an even number, so the state ends where it began. */
  slice = soaks * usualLocoSetup.step,
  /** Slices a picture takes at most; beyond, the scene falls behind. */
  mostSlices = 76,
  /** Scene seconds between two looks at the machine: several in each puff. */
  lookSeconds = 0.05,
  entries = {
    act: [0, 3],
    step: [0, 1, 2, 3, 4, 5, 6, 7],
    show: [1, 3, 6, 8],
    publish: [8, 9, 10],
  } as const;
type Entry = keyof typeof entries;
/** What the picture's shader is given in front of itself. */
export const steamPictureConstants = chip.constants;

async function buildSteamKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    { gpu: module } = context.device.createShader(steamShader(chip));
  return Object.fromEntries(
    await Promise.all(
      (Object.keys(entries) as Entry[]).map(async (name) => [
        name,
        await gpu.createComputePipelineAsync({
          layout: 'auto',
          compute: { module, entryPoint: `steam_${name}` },
        }),
      ]),
    ),
  ) as Record<Entry, GPUComputePipeline>;
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildSteamKernels> }
>();
/** The locomotive's pipelines, built once a context. */
export function steamKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildSteamKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

/**
 * The locomotive as a grid. Steam, metal, crank, fire, boiler, train and crew all run on the chip, in many small steps a
 * picture; the processor only passes on what the hands do, and reads the machine a little later.
 */
export async function createSteamAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    kernels = await steamKernelsOf(context).kernels,
    { start } = chip,
    owned: GPUBuffer[] = [],
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x08 copy target, 0x04 copy source.
    buffer = (size: number, usage = 0x8c) => {
      const made = gpu.createBuffer({ size, usage });
      owned.push(made);
      return made;
    },
    asked = buffer(48, 0x48),
    place = buffer(16, 0x48),
    state = buffer(start.state.byteLength),
    other = buffer(start.state.byteLength),
    machine = buffer(start.machine.byteLength),
    metal = buffer(start.metal.byteLength),
    film = buffer(start.film.byteLength),
    takes = buffer(8 * (2 * chip.patches + 2)),
    puffs = buffer(16 * ring.count),
    seen = buffer(16 * chip.columns * chip.rows),
    group = (name: Entry, old: GPUBuffer, next: GPUBuffer, outputs?: GPUBuffer) => {
      const bound = [asked, old, next, machine, metal, film, takes, puffs, seen, outputs!, place];
      return gpu.createBindGroup({
        layout: kernels[name].getBindGroupLayout(0),
        entries: entries[name].map((binding) => ({ binding, resource: { buffer: bound[binding] } })),
      });
    },
    act = group('act', state, other),
    to = group('step', state, other),
    fro = group('step', other, state),
    show = group('show', state, other);
  let current = node,
    disposed = false,
    time = 0,
    since = 0,
    owed = 0,
    rewinding = true,
    /** Rises with every change of the machine on the chip. */
    changes = 0,
    /** It was told to set off, or somebody gave steam: until then all stands still. */
    goes = false,
    /** Shovels to throw with the next picture. */
    coal = 0,
    reading = steamReading(start.machine),
    indicator: Float32Array = start.machine.subarray(indicatorAt),
    looked = -Infinity,
    looking = false,
    /** Rises with a Restart, which makes a look under way worthless. */
    looks = 0,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const begin = () => {
    time = since = owed = coal = 0;
    goes = false;
    reading = steamReading(start.machine);
    indicator = start.machine.subarray(indicatorAt);
    looked = -Infinity;
    looks++;
    rewinding = true;
  };
  const rewind = () => {
    const encoder = gpu.createCommandEncoder();
    [takes, puffs].forEach((item) => encoder.clearBuffer(item));
    context.submit(encoder);
    gpu.queue.writeBuffer(state, 0, start.state);
    gpu.queue.writeBuffer(machine, 0, start.machine);
    gpu.queue.writeBuffer(metal, 0, start.metal);
    gpu.queue.writeBuffer(film, 0, start.film);
  };
  /** Looks at the machine without holding up a picture for it. */
  const look = () => {
    const of = looks;
    looked = since;
    looking = true;
    readWords(context, machine, [{ word: 0, count: machineWords }])
      .then((read) => {
        if (of === looks && !disposed) {
          reading = steamReading(read);
          indicator = read.subarray(indicatorAt);
        }
      })
      .catch(() => {
        // The engine goes on; the panel stays as it is.
      })
      .finally(() => (looking = false));
  };
  const trigger = (event: string | undefined) => {
    if (event === 'coal') {
      coal++;
    }
    goes ||= event === 'go' || event === 'coal';
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes) => {
    alive();
    return () => {
      goes ||= pokes.length > 0;
    };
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
    nodes: [steamFrame.wide, steamFrame.high],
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
    get steam() {
      return { machine, seen, film, puffs, since, changes, reading, indicator };
    },
    fits: ({ grid }) => grid.solver === 'steam',
    update(next) {
      alive();
      // Opening the steam by hand sets it off too.
      const { ownThrottle, throttle } = next.grid.params;
      goes ||= !!ownThrottle && throttle > current.grid.params.throttle;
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
      trigger(event);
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
        changes++;
      }
      since += seconds;
      owed = goes ? owed + seconds / slice : 0;
      const slices = Math.min(mostSlices, Math.floor(owed)),
        { params } = current.grid,
        hands = new Float32Array([...steamHands.map(({ key }) => params[key]), 0, 0, coal]);
      new Uint32Array(hands.buffer).set([steamMine(params), +goes], steamHands.length);
      owed = Math.min(1, owed - slices);
      gpu.queue.writeBuffer(asked, 0, hands);
      gpu.queue.writeBuffer(place, 0, new Uint32Array([offset]));
      const work = gpu.createCommandEncoder(),
        pass = work.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(work, 'grid.steps'),
        }),
        run = (name: Entry, bound: GPUBindGroup, across: number) => {
          pass.setPipeline(kernels[name]);
          pass.setBindGroup(0, bound);
          pass.dispatchWorkgroups(across);
        };
      if (coal) {
        run('act', act, 1);
        coal = 0;
      }
      pass.setPipeline(kernels.step);
      for (let step = 0; step < slices * soaks; step++) {
        pass.setBindGroup(0, step % 2 ? fro : to);
        pass.dispatchWorkgroups(chip.groups);
      }
      if (output?.buffer !== outputs) {
        output = { buffer: outputs, group: group('publish', state, other, outputs) };
      }
      run('show', show, chip.rows);
      run('publish', output.group, chip.rows);
      pass.end();
      context.submit(work);
      if (goes && !looking && since - looked >= lookSeconds) {
        look();
      }
      time += slices * slice;
      changes += slices;
      return slices;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: state,
        previous: other,
        third: machine,
        meanSquare: metal,
        medium: seen,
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
