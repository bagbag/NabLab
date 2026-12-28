import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import shipWgsl from '../fields/ship.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { floatingGravity, floatingParts, floatingSlice, inBody, waterDensity } from '../model/floating';
import type { GridDefinition } from '../model/grid-field';
import {
  crateSize,
  hullWalls,
  mostTrim,
  onCrate,
  restingCrane,
  shipBodies,
  shipCrane,
  shipGauge,
  shipHull,
  shipLift,
  shipLoad,
  shipScale,
  shipSwell,
  shipThings,
  shipView,
  shipWater,
  stepCrane,
  stormLasts,
  type Crane,
  type ShipBody,
  type ShipForce,
  type ShipPlace,
  type ShipState,
} from '../model/ship';
import type { GridAdapter } from './grid-webgpu';
import { poissonCoarsest, poissonSolveGroups, poissonSolveWgsl } from './poisson-solve';
import type { WebGpuContext } from './webgpu-context';

/** What the ship carries and how it fares, and where everything is, a frame or two late. */
export type ShipReading = Readonly<{
  /** The solver's kilograms (`shipTonnes`), as all the weights here. */
  load: number;
  /** Degrees, down by the bow; `trim` is the mean over the last swell. */
  lean: number;
  trim: number;
  /** Metres from the sea's height to the keel under her middle. */
  draught: number;
  /** Water in the hold. */
  flood: number;
  /** Her weight with what lies in her, and the water's push on them as a mean over a second. */
  weight: ShipForce;
  lift: ShipForce;
  state: ShipState;
  /** Real seconds she has lasted in this storm; undefined without one. It stops once she has failed it. */
  weathered: number | undefined;
  /** She went down, or lay too far down by one end. */
  failed: boolean;
  /** The most she has brought through a storm. */
  record: number;
  places: readonly ShipPlace[];
  crane: Readonly<Crane>;
}>;
/** What draws the ship and the sea (runtime/field-ship.ts). Borrowed until the grid's next advance. */
export type ShipPicture = Readonly<{
  planes: GPUBuffer;
  bodies: GPUBuffer;
  columns: number;
  rows: number;
  reading: ShipReading;
  /** 0 to 1, as the storm comes up and dies down. */
  storm: number;
  time: number;
}>;
/** What there is at the start, which a test may set. */
export type ShipPlan = Readonly<{
  columns: number;
  rows: number;
  cell: number;
  bodies: readonly ShipBody[];
  water: (x: number, y: number) => boolean;
  /** Real seconds for one of the solver's. */
  pace: number;
  /** Whether a line holds the hull, storms come and the far end swallows waves. */
  harbour: boolean;
}>;

const most = 10,
  slabs = 28,
  touches = 128,
  pairs = 900,
  tile = 16,
  perCell = 4,
  bodyWords = 16,
  /** Turns of the pressure solve a slice. */
  turns = 3,
  /** Sweeps before and after each coarser level. */
  sweeps = 2,
  /** Nodes that fit a workgroup's memory twice. */
  mostDeep = 1000,
  planes = 16,
  /** Slices a frame at most: a slow machine shows a slower sea. */
  mostSlices = 6,
  /** Levels of `ship_shade`: water is looked up through for 256 cells. */
  shades = [0, 1, 2, 3, 4, 5, 6, 7],
  hullSlot = 1,
  /** How hard the wave maker pushes the water at the far end in a full storm, chosen. */
  stormPush = 5.2;
/** Words of the bodies' buffer, in this order. */
const places = (() => {
  let next = 0;
  const take = (words: number) => (next += words) - words;
  return {
    BODY: take(bodyWords * most),
    SLAB: take(8 * slabs),
    WAS: take(4 * slabs),
    IS: take(4 * slabs),
    WHOLE: take(8 * most),
    MOVED: take(4 * most),
    FIRST: take(most + 1),
    PAIR: take(pairs),
    PART: take(3 * pairs),
    TOUCHES: take(1),
    TOUCH: take(12 * touches),
    words: next,
  };
})();
const { words, ...offsets } = places,
  fields = [
    'X', 'Y', 'TURN', 'VX', 'VY', 'SPIN', 'LIGHT', 'NIMBLE', 'FIRST', 'SLABS', 'GROUP', 'ON', 'RADIUS', 'THING', 'LIFT', 'MOMENT',
  ]; // prettier-ignore
const float = (value: number) => (Number.isInteger(value) ? value.toFixed(1) : String(value));
/** What the solver and the picture share. */
export const shipConstantsWgsl = [
  ...Object.entries(offsets).map(([name, value]) => `const ${name} = ${value}u;`),
  ...fields.map((name, k) => `const B_${name} = ${k}u;`),
  `const BODIES = ${most}u;`,
  `const SLABS = ${slabs}u;`,
  `const HULL = ${hullSlot}u;`,
  'const COVER = 11u;',
  'const FOAM = 12u;',
  'const LIGHT = 13u;',
  'const PRESSURE = 14u;',
  'const FILLED = 15u;',
].join('\n');
const constants = [
  shipConstantsWgsl,
  `const MOST = ${touches}u;`,
  `const PAIRS = ${pairs}u;`,
  `const TILE = ${float(tile)};`,
  `const PER_CELL = ${float(perCell)};`,
  `const GRAVITY = ${floatingGravity};`,
  `const WATER = ${float(waterDensity)};`,
  `const AIR = ${floatingParts.airWeight};`,
  `const FLIP = ${floatingParts.flip};`,
  `const JOINT = ${floatingParts.joint};`,
  `const FRICTION = ${floatingParts.friction};`,
  `const TURNS = ${floatingParts.touchTurns}u;`,
  // Newtons per length and per length a second, chosen: a line that hardly shows, but keeps her from drifting off.
  'const MOOR_PULL = 700.0;',
  'const MOOR_DRAG = 260.0;',
  'const WAVE_BAND = 0.85;',
  `const METRES = ${float(shipScale.metres)};`,
  // Real seconds in one of the solver's.
  `const PACE = ${Math.sqrt(shipScale.metres).toFixed(5)};`,
  // The hold between her plates about her middle of mass, and where the sea's height is taken.
  `const HOLD = vec4f(${[
    shipHull.aft + shipHull.plate - shipHull.centre[0],
    shipHull.rail - shipHull.centre[1],
    shipHull.fore - shipHull.plate - shipHull.centre[0],
    -shipHull.plate - shipHull.centre[1],
  ]
    .map((value) => value.toFixed(4))
    .join(', ')});`,
  `const GAUGE = vec2f(${shipGauge.from}, ${shipGauge.to});`,
  'const PI = 3.14159265;',
].join('\n');

/** The levels of the pressure solve from which one workgroup does the rest (`ship_deep`), and their nodes. */
const deepOf = (nodes: readonly [number, number]) => {
  const to = poissonCoarsest(nodes),
    countOf = (level: number) => Math.ceil(nodes[0] / 2 ** level) * Math.ceil(nodes[1] / 2 ** level);
  let from = to,
    count = countOf(to);
  while (from > 1 && count + countOf(from - 1) <= mostDeep) {
    count += countOf(--from);
  }
  return { from, to, count };
};
/**
 * The entries of the pressure solve: conjugate gradients with a V-cycle as in poisson-solve.ts, in fewer dispatches. One
 * cell under the sky grounds the pressure, so no mean has to be taken out.
 */
const solveOf = (nodes: readonly [number, number]) => {
  const { from } = deepOf(nodes),
    levels = Array.from({ length: from }, (_, level) => level),
    smooth = (level: number) => [`ps_smooth_red_${level}`, `ps_smooth_black_${level}`],
    repeated = (level: number, times: number) => Array.from({ length: times }, () => smooth(level)).flat(),
    cycle = [
      ...levels.flatMap((level) => [
        `ship_first_${level}`,
        ...repeated(level, sweeps - 1),
        `ps_restrict_${level}`,
      ]),
      'ship_deep',
      ...levels.toReversed().flatMap((level) => [`ps_prolong_${level}`, ...repeated(level, sweeps)]),
    ];
  return [
    'ps_begin',
    'ship_sum_phi',
    'ship_answer',
    'ship_residual',
    ...Array.from({ length: poissonCoarsest(nodes) }, (_, level) => `ps_coarsen_${level}`),
    ...cycle,
    'ps_copy_p',
    'ps_part_rz',
    'ps_final_rz',
    ...Array.from({ length: turns }, (_, k) => [
      'ship_sum_p',
      'ship_answer',
      'ship_ap',
      'ps_part_pap',
      'ps_final_pap',
      'ps_axpy',
      ...(k === turns - 1 ? [] : [...cycle, 'ps_part_rz', 'ps_final_rznew', 'ps_update_p']),
    ]).flat(),
  ];
};
const sorts = ['ship_clear', 'ship_tiles', 'ship_cover', 'ship_joint', 'ship_scatter', 'ship_grid'],
  sliceOf = (nodes: readonly [number, number]) => [
    ...sorts,
    'ship_kind',
    'ship_sky_columns',
    'ship_sky_rows',
    'ship_sky_columns',
    'ship_fall',
    'ship_sum_lift',
    'ship_gather',
    ...solveOf(nodes),
    'ship_sum_phi',
    'ship_act',
    'ship_project',
    'ship_touch',
    'ship_move',
  ],
  shown = [...sorts, 'ship_show', 'ship_fill', ...shades.map((level) => `ship_shade_${level}`), 'ship_gauge'],
  shadeWgsl = shades
    .map(
      (level) => `@compute @workgroup_size(8, 8)
fn ship_shade_${level}(@builtin(global_invocation_id) id: vec3u) { shade(id, ${level}u); }`,
    )
    .join('\n'),
  /** What depends on the grid's size. */
  solveWgsl = (nodes: readonly [number, number]) => {
    const { from, to, count } = deepOf(nodes);
    return [
      `const DEEP_FROM = ${from}u;`,
      `const DEEP_TO = ${to}u;`,
      `const DEEP_NODES = ${count}u;`,
      `const SWEEPS = ${sweeps}u;`,
      ...Array.from(
        { length: from },
        (_, level) => `@compute @workgroup_size(8, 8)
fn ship_first_${level}(@builtin(global_invocation_id) id: vec3u) { first_sweep(${level}u, id); }`,
      ),
    ].join('\n');
  },
  bindings = [0, 1, 2, 5, 6, 7, 8, 9, 10];

const sceneNodes = [
  Math.round(shipView.width / shipView.cell),
  Math.round(shipView.height / shipView.cell),
] as const;

const slot = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
  binding,
  // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
  visibility: 4,
  buffer: { type },
});
async function buildShipKernels(context: WebGpuContext, nodes: readonly [number, number]) {
  const { gpu } = context.device,
    layout = gpu.createBindGroupLayout({
      entries: bindings.map((binding) => slot(binding, binding ? 'storage' : 'uniform')),
    }),
    // Its two bindings beside the planes it reads: more than eight storage buffers are not sure to be had.
    outputLayout = gpu.createBindGroupLayout({ entries: [slot(0, 'uniform'), slot(1, 'storage')] }),
    planesLayout = gpu.createBindGroupLayout({ entries: [slot(0, 'uniform'), slot(6, 'storage')] }),
    module = context.device.createShader(
      [gridCommonWgsl, constants, solveWgsl(nodes), poissonSolveWgsl, shipWgsl, shadeWgsl].join('\n'),
    ).gpu,
    names = [...new Set([...sliceOf(nodes), ...shown])],
    make = (entryPoint: string, bindGroupLayouts: GPUBindGroupLayout[]) =>
      gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts }),
        compute: { module, entryPoint },
      }),
    [publish, ...pipelines] = await Promise.all([
      make('ship_publish', [planesLayout, outputLayout]),
      ...names.map((name) => make(name, [layout])),
    ]);
  return {
    layout,
    outputLayout,
    planesLayout,
    publish,
    pipelines: new Map(names.map((name, k) => [name, pipelines[k]])),
  };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildShipKernels> }
>();
/** The scene's pipelines, built once a context. */
export function shipKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildShipKernels(context, sceneNodes) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const planOf = ({ params }: GridDefinition): ShipPlan => ({
  columns: sceneNodes[0],
  rows: sceneNodes[1],
  cell: shipView.cell,
  bodies: shipBodies(params.hole > 0, params.bulkheads > 0),
  water: shipWater,
  pace: Math.sqrt(shipScale.metres),
  harbour: true,
});
const reachOf = ({ body }: ShipBody) =>
  Math.max(...body.slabs.map(([x, y, long, thick]) => Math.hypot(x, y) + Math.hypot(long, thick)));
/** A body as fields/ship.wgsl has it, in the order of `fields`. */
const wordsOf = (item: ShipBody, first: number) => {
  const { body, thing, still } = item;
  return [
    body.x,
    body.y,
    body.turn,
    body.vx,
    body.vy,
    body.spin,
    still ? 0 : 1 / body.mass,
    still ? 0 : 1 / body.inertia,
    first,
    body.slabs.length,
    0,
    1,
    reachOf(item),
    shipThings.indexOf(thing),
    // The water carries the ship from the start.
    thing === 'hull' ? floatingGravity * body.mass : 0,
    0,
  ];
};
const slabWords = ({ body }: ShipBody) => new Float32Array(body.slabs.flatMap((slab) => [...slab, 0, 0, 0]));

/** The ship, its cargo and the sea as a grid: they run in passes of their own (fields/ship.wgsl). */
export async function createShipAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  onHalt?: () => void,
  given?: ShipPlan,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    plan = given ?? planOf(node.grid),
    { columns, rows, cell, water, pace, harbour } = plan,
    lattice = [columns, rows] as const,
    cells = columns * rows,
    set = await (given ? buildShipKernels(context, lattice) : shipKernelsOf(context).kernels),
    slice = sliceOf(lattice);
  /** Particles at rest, four a cell on a slightly shaken lattice. */
  const seeds: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      for (let k = 0; k < perCell; k++) {
        const x = i + 0.25 + 0.5 * (k & 1) + 0.1 * (Math.random() - 0.5),
          y = j + 0.25 + 0.5 * (k >> 1) + 0.1 * (Math.random() - 0.5);
        if (water(x * cell, y * cell) && !plan.bodies.some(({ body }) => inBody(body, x * cell, y * cell))) {
          seeds.push(x, y, 0, 0, 0, 0, 0, 0);
        }
      }
    }
  }
  const laid = new Float32Array(seeds),
    slots = laid.length / 8,
    // Usage numbers for the same reason: uniform 0x40, storage 0x80, to copy into 0x08, from 0x04.
    storage = (bytes: number) => gpu.createBuffer({ size: bytes, usage: 0x80 | 0x08 | 0x04 }),
    params = gpu.createBuffer({ size: 64, usage: 0x40 | 0x08 }),
    outputWords = gpu.createBuffer({ size: 16, usage: 0x40 | 0x08 }),
    state = [16, 16, 16, 4 * planes].map((bytes) => storage(bytes * cells)),
    status = storage(4),
    particles = storage(laid.byteLength),
    counts = storage(24 * cells + 16),
    more = storage(4 * words),
    buffers = [params, ...state, status, particles, counts, more],
    // The bodies, then whether something ran away, and what `ship_gauge` found.
    readBytes = 4 * bodyWords * most + 12,
    staging = gpu.createBuffer({ size: readBytes, usage: 0x01 | 0x08 }),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: buffers.map((buffer, k) => ({ binding: bindings[k], resource: { buffer } })),
    }),
    planesGroup = gpu.createBindGroup({
      layout: set.planesLayout,
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 6, resource: { buffer: state[3] } },
      ],
    });
  let current = node,
    disposed = false,
    halted = false,
    reading = false,
    restarts = 0,
    since = 0,
    step = 0,
    /** Solver seconds that have passed but are not worked out yet. */
    owed = 0,
    /** The length of the last slice; 0 before the first. */
    lastDt = 0,
    /** Real seconds, and how far the storm has come up. */
    time = 0,
    storm = 0,
    /** The picture is behind what has been set. */
    stale = true,
    /** The water is sorted into the cells already: the picture did it, and nothing has moved since. */
    sorted = false,
    record = 0,
    weathered: number | undefined,
    failed = false,
    /** When the last reading was asked for, and the leans of the last swell. */
    readAt = 0,
    leans: (readonly [time: number, lean: number])[] = [],
    carried = 0,
    crane = restingCrane(),
    /** The hand is down, whether it is on a crate or not; where the crate's lid is to go. */
    pressed = false,
    goal: readonly [number, number] = [0, 0],
    /** From the hand to the middle of the crate it took. */
    grip = { dx: 0, dy: 0 },
    aboard: ShipBody[] = [],
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined,
    now: ShipReading;

  const slabAt = (k: number) => aboard.slice(0, k).reduce((sum, { body }) => sum + body.slabs.length, 0);
  const place = (item: ShipBody, k: number) => {
    const first = slabAt(k);
    gpu.queue.writeBuffer(more, 4 * (offsets.BODY + bodyWords * k), new Float32Array(wordsOf(item, first)));
    gpu.queue.writeBuffer(more, 4 * (offsets.SLAB + 8 * first), slabWords(item));
  };
  /** `gauges`: water in the hold and before the bow, in cells; undefined before the first slice. */
  const read = (from: ArrayLike<number>, at: number, gauges?: readonly [number, number]) => {
    const all = aboard.map(({ thing, body }, k) => ({
        thing,
        x: from[bodyWords * k],
        y: from[bodyWords * k + 1],
        turn: from[bodyWords * k + 2],
        mass: body.mass,
      })),
      held = crane.holds ? crane.crate : undefined,
      hull = all.find(({ thing }) => thing === 'hull'),
      nowhere = { x: 0, y: 0, mass: 0 },
      {
        load,
        lean,
        weight,
        state: fares,
      } = hull ? shipLoad(all, held) : { load: 0, lean: 0, weight: nowhere, state: 'floats' as const },
      before = gauges && now,
      ease = 1 - Math.exp(readAt - at),
      towards = (value: number, to: number) => value + (to - value) * ease,
      push = hull
        ? shipLift(all, held, (k) => ({
            lift: from[bodyWords * k + 14],
            moment: from[bodyWords * k + 15],
          }))
        : weight,
      level = gauges
        ? rows * cell - (gauges[1] * cell) / Math.round((shipGauge.to - shipGauge.from) / cell)
        : shipView.level,
      draught = hull
        ? shipScale.metres * (hull.y - shipHull.centre[1] * Math.cos(hull.turn) + shipHull.plate / 2 - level)
        : 0;
    readAt = at;
    leans = [...(before ? leans.filter(([time]) => time > at - shipSwell * pace) : []), [at, lean]];
    const trim = leans.reduce((sum, [, one]) => sum + one, 0) / leans.length;
    if (weathered !== undefined) {
      if (load > carried + 1) {
        // What comes aboard later has to last as long.
        weathered = 0;
        failed = false;
      } else if (!failed && weathered < stormLasts) {
        failed = fares === 'sunk' || (weathered > shipSwell * pace && Math.abs(trim) > mostTrim);
      } else if (!failed) {
        record = Math.max(record, load);
      }
    }
    carried = load;
    now = {
      load,
      lean,
      trim,
      draught: before ? towards(before.draught, draught) : draught,
      flood: gauges ? gauges[0] * cell * cell * waterDensity : 0,
      weight,
      lift: push,
      state: fares,
      weathered,
      failed,
      record,
      places: all,
      crane,
    };
  };
  const begin = () => {
    restarts++;
    halted = false;
    since = step = time = storm = readAt = owed = lastDt = 0;
    carried = 0;
    failed = false;
    weathered = harbour && current.grid.params.storm > 0 ? 0 : undefined;
    crane = restingCrane();
    stale = true;
    sorted = false;
    aboard = [...(given ?? planOf(current.grid)).bodies];
    gpu.queue.writeBuffer(particles, 0, laid);
    gpu.queue.writeBuffer(more, 0, new Float32Array(words));
    gpu.queue.writeBuffer(state[0], 0, new Float32Array(4 * cells));
    gpu.queue.writeBuffer(status, 0, new Uint32Array(1));
    aboard.forEach(place);
    read(
      aboard.flatMap((item) => wordsOf(item, 0)),
      0,
    );
  };
  begin();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const groups = (name: string): readonly [number, number] => {
    switch (name) {
      case 'ship_scatter':
      case 'ship_move':
        return [Math.ceil(slots / 64), 1];
      case 'ship_sky_columns':
        return [Math.ceil(columns / 64), 1];
      case 'ship_sky_rows':
        return [Math.ceil(rows / 64), 1];
      case 'ship_tiles':
      case 'ship_deep':
      case 'ship_gather':
      case 'ship_answer':
      case 'ship_act':
      case 'ship_touch':
        return [1, 1];
      case 'ship_sum_lift':
      case 'ship_sum_phi':
      case 'ship_sum_p':
        // As many tiles as the bodies can reach.
        return [
          Math.min(
            pairs,
            aboard.reduce(
              (sum, item) =>
                sum + (item.still ? 0 : Math.ceil((2 * (reachOf(item) / cell + 2)) / tile + 1) ** 2),
              0,
            ),
          ),
          1,
        ];
      default:
        return (
          poissonSolveGroups(name.replace(/^ship_first/, 'ps_prolong'), lattice) ?? [
            Math.ceil(columns / 8),
            Math.ceil(rows / 8),
          ]
        );
    }
  };
  const run = (names: readonly string[], dt: number) => {
    const bytes = new ArrayBuffer(64),
      f = new Float32Array(bytes);
    new Uint32Array(bytes).set([columns, rows, 0, 0]);
    f.set([dt, cell], 4);
    new Uint32Array(bytes).set([slots, step], 6);
    f.set([crane.x, shipCrane.arm, crane.length], 8);
    new Int32Array(bytes)[11] = crane.holds ? crane.crate! : -1;
    f.set(
      [
        stormPush * storm * Math.sin((2 * Math.PI * time) / pace / shipSwell),
        harbour ? 3 - 2.4 * Math.min(1, storm * 3) : 0,
        harbour ? shipHull.stern + shipHull.centre[0] : -1,
        dt / (lastDt || dt),
      ],
      12,
    );
    gpu.queue.writeBuffer(params, 0, bytes);
    lastDt = dt;
    const encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass({
        timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
      });
    pass.setBindGroup(0, group);
    for (const name of names) {
      pass.setPipeline(set.pipelines.get(name)!);
      pass.dispatchWorkgroups(...groups(name));
    }
    pass.end();
    context.submit(encoder);
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const poke of pokes) {
        if (!poke.holds) {
          crane.crate = undefined;
          crane.holds = pressed = false;
          continue;
        }
        const c = Math.cos(world.rotation),
          s = Math.sin(world.rotation),
          dx = (poke.x - world.x) / world.size,
          dy = (poke.y - world.y) / world.size,
          x = (columns * cell) / 2 + (c * dx + s * dy) * columns * cell,
          y = (rows * cell) / 2 + (c * dy - s * dx) * columns * cell;
        if (!pressed) {
          pressed = true;
          const found = now.places.findIndex((place) => onCrate(place, x, y));
          if (found >= 0) {
            crane.crate = found;
            grip = { dx: now.places[found].x - x, dy: now.places[found].y - y };
          }
        }
        // A press that meets no crate picks none up on its way either.
        goal = [x + grip.dx, y + grip.dy - crateSize / 2];
      }
    };
  };
  /** Reads where the bodies are, a frame or two late. */
  const look = () => {
    reading = true;
    const issued = restarts,
      at = time;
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
        const [ran, hold, sea] = new Uint32Array(bytes, 4 * bodyWords * most);
        read(new Float32Array(bytes, 0, bodyWords * most), at, [hold / 1000, sea / 1000]);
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
    slice: floatingSlice * pace,
    get time() {
      return time;
    },
    nodes: lattice,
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
    get ship() {
      return { planes: state[3], bodies: more, columns, rows, reading: now, storm, time };
    },
    fits: (next) => next.grid.solver === 'ship',
    update(next) {
      alive();
      const before = current.grid.params,
        { hole, bulkheads } = next.grid.params;
      current = next;
      // The storm's time runs from the switch.
      if (next.grid.params.storm > 0 && !(before.storm > 0)) {
        weathered = 0;
        failed = false;
      }
      if (!given && (before.hole !== hole || before.bulkheads !== bulkheads)) {
        const hull = aboard[hullSlot];
        aboard[hullSlot] = { ...hull, body: { ...hull.body, slabs: hullWalls(hole > 0, bulkheads > 0) } };
        gpu.queue.writeBuffer(more, 4 * (offsets.SLAB + 8 * slabAt(hullSlot)), slabWords(aboard[hullSlot]));
        stale = true;
        sorted = false;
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
    trigger: () => undefined,
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      // Slices of about `floatingSlice`, a little shorter or longer so that 60 pictures a second show no state twice.
      // Much shorter ones, or very uneven ones, would throw the ship about: a short frame leaves its time to the next.
      owed = halted ? 0 : Math.min(owed + seconds / pace, mostSlices * floatingSlice);
      const slices = owed < 0.8 * floatingSlice ? 0 : Math.round(owed / floatingSlice),
        // Without a slice the picture still needs the last one's length, for the pressure.
        dt = slices ? Math.min(owed / slices, 1.1 * floatingSlice) : lastDt || floatingSlice,
        stormy = harbour && current.grid.params.storm > 0;
      if (!stormy) {
        weathered = undefined;
      }
      owed -= slices * dt;
      for (let k = 0; k < slices; k++) {
        const place = crane.crate === undefined ? undefined : now.places[crane.crate];
        stepCrane(
          crane,
          goal,
          place && [
            place.x + (Math.sin(place.turn) * crateSize) / 2,
            place.y - (Math.cos(place.turn) * crateSize) / 2,
          ],
          dt,
        );
        storm += (Number(stormy) - storm) * (1 - Math.exp(-dt / 1.2));
        step++;
        time += dt * pace;
        if (weathered !== undefined && !failed) {
          weathered += dt * pace;
        }
        run(sorted ? slice.slice(sorts.length) : slice, dt);
        sorted = false;
      }
      if (slices || stale) {
        run(shown, dt);
        stale = false;
        sorted = true;
      }
      gpu.queue.writeBuffer(outputWords, 0, new Uint32Array([offset]));
      if (output?.buffer !== outputs) {
        output = {
          buffer: outputs,
          group: gpu.createBindGroup({
            layout: set.outputLayout,
            entries: [outputWords, outputs].map((buffer, binding) => ({ binding, resource: { buffer } })),
          }),
        };
      }
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass();
      pass.setPipeline(set.publish);
      pass.setBindGroup(0, planesGroup);
      pass.setBindGroup(1, output.group);
      pass.dispatchWorkgroups(Math.ceil(columns / 8), Math.ceil(rows / 8));
      pass.end();
      const check = !reading && !halted && slices > 0;
      if (check) {
        encoder.copyBufferToBuffer(more, 4 * offsets.BODY, staging, 0, readBytes - 12);
        encoder.copyBufferToBuffer(status, 0, staging, readBytes - 12, 4);
        encoder.copyBufferToBuffer(counts, 24 * cells, staging, readBytes - 8, 8);
      }
      context.submit(encoder);
      if (check) {
        look();
      }
      return slices;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: particles,
        previous: more,
        third: state[2],
        meanSquare: state[3],
        medium: counts,
        mediumStride: 0,
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(() => {
        [...buffers, outputWords, staging].forEach((buffer) => buffer.destroy());
      });
    },
  };
}
