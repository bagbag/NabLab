import buildingWgsl from '../fields/building.wgsl?raw';
import {
  buildingJoints,
  buildingKinds,
  buildingLinks,
  buildingPieces,
  buildingQuarters,
  buildingView,
  pieceMass,
} from '../model/building';
import { buildingLandedUnits, type BuildingCharge, type BuildingHeard } from '../model/building-sound';
import { buildingBalls, streetBodies, streetThings } from '../model/building-street';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What draws the house (runtime/field-building.ts) and its gauge. Borrowed until the grid's next advance. */
export type BuildingPicture = Readonly<{
  pieces: GPUBuffer;
  built: GPUBuffer;
  bonds: GPUBuffer;
  pushes: GPUBuffer;
  links: GPUBuffer;
  sums: GPUBuffer;
  charge: GPUBuffer;
  /** The pieces where they came to rest under their own weight. */
  rest: GPUBuffer;
  /** The pieces of the house; the balls and the street come after them. */
  count: number;
  joints: number;
  /** The first pane: all pieces from there on are glass. */
  panes: number;
  /** Seconds of the house's clock, which runs from the first charge on. */
  time: number;
  /** Counts the changes of the pieces, so that a picture knows when its shadows are old. */
  moved: number;
  /** The share of concrete and brick that is still where it was built. */
  standing: number;
  /** Whether its dust is drawn. */
  dusty: boolean;
  heard: BuildingHeard | undefined;
  /** Since the Restart, once it is known where they burst. */
  charges: readonly BuildingCharge[];
}>;

/** Seconds a step: longer ones let the stiffest joints fly apart. */
export const buildingStep = 0.0005;
/** ε of a charge of size 1 in metres (fields/building.wgsl): so far away its front is half the air's pressure over it. */
export const chargeReach = 23;
/** The radius of a ball of size 1 in metres, and steel over concrete's density. */
const ballRadius = 1,
  steel = 3.27;
const bodies = streetBodies(streetThings());
const near = 32,
  /** Steps between two searches for neighbours. */
  rebuild = 8,
  /** 1/s: what the air holds back. */
  airDrag = 0.02,
  /** What Set it off aims at: its ray comes level from the street, so the charge bursts in the shop before it. */
  first = [-1, 0, 1] as const,
  /** What Throw it aims at: the row of columns at one end. All of the house comes down. */
  firstBall = [6, 0, 1.3] as const,
  slotsPerSubmit = 128,
  slotStride = 256,
  /** Room for four times the pairs of the heap, in workgroups of 64. */
  pairGroups = 256,
  stands = 2 * buildingKinds.length * buildingQuarters.length,
  /** Scene seconds between two looks at what broke, landed and stands. */
  lookSeconds = 0.05,
  /** Once all is this slow, in m/s, so long after a charge, in s, nothing more is worked out until the next one. */
  calm = { speed: 0.03, after: 20 },
  constants = [
    `const LINKS = ${buildingLinks}u;`,
    `const KINDS = ${buildingKinds.length}u;`,
    `const STANDS = ${stands}u;`,
    `const LANDED_UNITS = ${buildingLandedUnits}.0;`,
    // m/s²: a harder stop than this is a landing.
    'const LANDS = 600.0;',
    // The share of a charge's push that each piece in its way lets by.
    'const SHELTERED = 0.3;',
    // 1/s: a sway of one swing a second loses 2 % of its critical damping with it.
    'const SWAY_EASE = 0.25;',
    // How much over the air's pressure a pane of middling luck bears for so short a push, its kg/m², and its fastest shards.
    'const PANE_BEARS = 0.1;',
    'const PANE_WEIGHS = 15.0;',
    'const PANE_FASTEST = 25.0;',
    // A ball starts so many metres before what it is thrown at, and is there so many seconds later; as fast from nearer.
    'const THROWN_FROM = 16.0;',
    'const THROWN_FOR = 0.6;',
    `const BALLS = ${buildingBalls}u;`,
    `const PARKED = ${bodies.filter(({ parked }) => parked).length}u;`,
    // From the middle of the largest piece to its corner.
    `const LARGEST = ${Math.max(...buildingPieces().map(({ half }) => Math.hypot(...half)))};`,
  ].join('\n'),
  // What each kernel takes of the bindings: together they are more than a pass can hold.
  kernels = {
    joints: [1, 2, 3, 4, 9],
    press: [1, 2, 6, 12, 13],
    gather: [1, 2, 4, 5, 6, 8, 10, 13],
    move_: [1, 2, 8, 9],
    empty_: [7, 12],
    sort_: [1, 2, 3, 5, 7, 11],
    list_: [1, 2, 3, 5, 6, 7, 11],
    pair_: [6, 12],
    aim: [1, 2, 10],
    shelter: [1, 2, 10],
    count_: [1, 2, 9],
    publish: [1, 2],
  } as const;
type Kernel = keyof typeof kernels;
const kernelNames = Object.keys(kernels) as Kernel[],
  readOnly: readonly number[] = [2, 5];

async function buildBuildingKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, buffer: GPUBufferBindingLayout): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 4,
      buffer,
    }),
    { gpu: module } = context.device.createShader(`${constants}\n${buildingWgsl}`),
    outputLayout = gpu.createBindGroupLayout({
      entries: [entry(0, { type: 'storage' }), entry(1, { type: 'uniform' })],
    }),
    made = await Promise.all(
      kernelNames.map(async (name) => {
        const layout = gpu.createBindGroupLayout({
          entries: [
            entry(0, { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 }),
            ...kernels[name].map((k) =>
              entry(k, { type: readOnly.includes(k) ? 'read-only-storage' : 'storage' }),
            ),
          ],
        });
        const pipeline = await gpu.createComputePipelineAsync({
          layout: gpu.createPipelineLayout({
            bindGroupLayouts: name === 'publish' ? [layout, outputLayout] : [layout],
          }),
          compute: { module, entryPoint: name },
        });
        return [name, { layout, pipeline }] as const;
      }),
    );
  return {
    outputLayout,
    kernels: Object.fromEntries(made) as Record<Kernel, (typeof made)[number][1]>,
  };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildBuildingKernels> }
>();
/** The house's pipelines, built once a context. */
export function buildingKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildBuildingKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

let packed: ReturnType<typeof packBuilding> | undefined;
/** The house as it came to rest, once a context: nothing it depends on can be chosen. */
const rested = new WeakMap<WebGpuContext, readonly GPUBuffer[]>();

/** A car over concrete's density: a tonne and a bit in all. */
const carDensity = 0.075;
/** What holds the cabin of a car on it, whatever happens: as `BuildingJoint`. */
const carJoints = (first: number) =>
  bodies.flatMap(({ at, half, joined }, k) => {
    if (!joined) {
      return [];
    }
    const under = bodies[k - 1],
      spot = [at[0], at[1], at[2] - half[2]],
      stiff = 4000;
    return [
      {
        a: first + k - 1,
        b: first + k,
        numbers: [
          ...spot.map((x, n) => x - under.at[n]),
          0,
          ...spot.map((x, n) => x - at[n]),
          0,
          0,
          0,
          1,
          stiff,
          // Against turning, and across.
          ...Array.from({ length: 4 }, () => stiff),
          ...Array.from({ length: 4 }, () => 1),
          ...Array.from({ length: 4 }, () => 0),
          // Whole, and as good as unbreakable.
          1,
          0,
          1e9,
          0,
        ],
      },
    ];
  });
/** The house as the kernels take it, before anything bears on anything. */
export function packBuilding() {
  const pieces = buildingPieces(),
    own = pieces.length,
    cars = own + buildingBalls,
    joints = [...buildingJoints(pieces), ...carJoints(cars)],
    count = cars + bodies.length,
    states = new Float32Array(16 * count),
    built = new Float32Array(12 * count),
    bonds = new ArrayBuffer(128 * joints.length),
    links = new Int32Array(buildingLinks * count),
    filled = Array.from({ length: count }, () => 0);
  pieces.forEach((piece, i) => {
    states.set([0, 0, 0, piece.kind, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], 16 * i);
    built.set(
      [
        ...piece.half,
        pieceMass(piece),
        piece.storey,
        piece.face,
        piece.seed,
        piece.storey < 0 ? 1 : 0,
        ...piece.at,
        0,
      ],
      12 * i,
    );
  });
  // A ball is nowhere until it is thrown.
  for (let i = own; i < cars; i++) {
    states.set([0, 0, 0, 3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], 16 * i);
  }
  bodies.forEach(({ at, half, parked }, k) => {
    const i = cars + k;
    states.set([0, 0, 0, 4, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], 16 * i);
    built.set(
      [
        ...half,
        parked ? carDensity * 8 * half[0] * half[1] * half[2] : 1000,
        0,
        0,
        0,
        parked ? 0 : 1,
        ...at,
        0,
      ],
      12 * i,
    );
  });
  joints.forEach(({ a, b, numbers }, k) => {
    new Float32Array(bonds, 128 * k, 28).set(numbers);
    new Uint32Array(bonds, 128 * k + 112, 2).set([a, b]);
    links[buildingLinks * a + filled[a]++] = k + 1;
    links[buildingLinks * b + filled[b]++] = -(k + 1);
  });
  return {
    pieces,
    count,
    joints,
    states,
    built,
    bonds,
    links,
    most: Math.max(...filled),
    panes: pieces.findIndex(({ kind }) => kind === 2),
    // Concrete and brick that can fall, as the shader counts them.
    whole: pieces.reduce(
      (sum, piece) =>
        piece.kind === 2 || piece.storey < 0 ? sum : sum + Math.floor(1000 * pieceMass(piece)),
      0,
    ),
  };
}

/**
 * A house in three dimensions as a grid: its pieces run in passes of their own, and the grid's nodes publish how high
 * things stand. It comes to rest once, here; its clock stands still until the first charge.
 */
export async function createBuildingAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    set = await buildingKernelsOf(context).kernels,
    house = (packed ??= packBuilding()),
    count = house.count,
    own = house.pieces.length,
    joints = house.joints.length,
    owned: GPUBuffer[] = [];
  let current = node,
    disposed = false,
    time = 0,
    since = 0,
    owed = 0,
    steps = 0,
    moved = 0,
    /** Charges that wait for the next step: one goes off at a time. */
    pokes: Readonly<{ aim: readonly number[]; eye: readonly number[] }>[] = [],
    lit: number | undefined,
    /** A charge goes off in the steps just written. */
    bursts = false,
    rewinding = false,
    looked = -Infinity,
    looking = false,
    /** Balls thrown so far. */
    thrown = 0,
    /** Houses so far: what was read of an old one says nothing about the next. */
    houses = 0,
    standing = 1,
    heard: BuildingHeard | undefined,
    charges: readonly BuildingCharge[] = [],
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x08 copy target, 0x04 copy source.
  const buffer = (size: number, usage: number, data?: ArrayBuffer | ArrayBufferView<ArrayBuffer>) => {
      const made = gpu.createBuffer({ size, usage: usage | 0x08 });
      owned.push(made);
      if (data) {
        gpu.queue.writeBuffer(made, 0, data);
      }
      return made;
    },
    nodes = (): readonly [number, number] => {
      const { nx, ny } = gridLattice(current.grid, current.frame);
      return [nx, ny];
    },
    noTouch = new Uint32Array(4 * count * (near + 1)).map((_, k) => (k % 4 === 3 ? 0xffffffff : 0)),
    pieces = buffer(64 * count, 0x84, house.states),
    built = buffer(48 * count, 0x80, house.built),
    bonds = buffer(128 * joints, 0x84, house.bonds),
    pushes = buffer(48 * joints, 0x84),
    links = buffer(4 * buildingLinks * count, 0x80, house.links),
    touches = buffer(16 * count * (near + 1), 0x84, noTouch),
    bins = buffer(4 * 64 * 64 * 28, 0x80),
    spots = buffer(16 * own, 0x80),
    sums = buffer(80 * count, 0x84),
    pairs = buffer(4 * (64 * pairGroups + 1), 0x80),
    presses = buffer(48 * count * near, 0x80),
    tally = buffer(4 * (stands + 2), 0x84),
    charge = buffer(32, 0xc4),
    slots = buffer(slotStride * slotsPerSubmit, 0x40),
    spread = buffer(16, 0x40),
    state = [pieces, bonds, touches] as const,
    bound: Readonly<Record<number, GPUBuffer>> = {
      1: pieces,
      2: built,
      3: bonds,
      4: pushes,
      5: links,
      6: touches,
      7: bins,
      8: sums,
      9: tally,
      10: charge,
      11: spots,
      12: pairs,
      13: presses,
    },
    groups = Object.fromEntries(
      kernelNames.map((name) => [
        name,
        gpu.createBindGroup({
          layout: set.kernels[name].layout,
          entries: [
            { binding: 0, resource: { buffer: slots, size: 64 } },
            ...kernels[name].map((k) => ({ binding: k, resource: { buffer: bound[k] } })),
          ],
        }),
      ]),
    ) as Record<Kernel, GPUBindGroup>;
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const go = (pass: GPUComputePassEncoder, name: Kernel, slot: number, groupsOf64: number) => {
    pass.setPipeline(set.kernels[name].pipeline);
    pass.setBindGroup(0, groups[name], [slotStride * slot]);
    pass.dispatchWorkgroups(groupsOf64);
  };
  const perPiece = Math.ceil(count / 64),
    perJoint = Math.ceil(joints / 64);
  /** Runs `some` steps, at most `slotsPerSubmit`, and takes the clock along. */
  const run = (encoder: GPUCommandEncoder, some: number, drag: number, breaking: number) => {
    const words = new ArrayBuffer(slotStride * slotsPerSubmit),
      // The push of the last one is over by then.
      poke = breaking > 0 && (lit === undefined || time - lit > 0.15) ? pokes.shift() : undefined;
    for (let k = 0; k < Math.max(1, some); k++) {
      new Uint32Array(words, slotStride * k, 2).set([count, joints]);
      new Float32Array(words, slotStride * k + 8, 14).set([
        buildingStep,
        time + k * buildingStep,
        drag,
        breaking,
        chargeReach * current.grid.params.strength,
        0,
        ...(poke ? [...poke.aim, ...poke.eye] : []),
      ]);
      new Uint32Array(words, slotStride * k + 28, 1)[0] = own;
    }
    gpu.queue.writeBuffer(slots, 0, words);
    const pass = encoder.beginComputePass({
      timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
    });
    if (poke) {
      go(pass, 'aim', 0, 1);
      if (!poke.aim[3]) {
        go(pass, 'shelter', 0, perPiece);
        bursts = true;
      }
      lit = time;
    }
    for (let k = 0; k < some; k++) {
      if (steps % rebuild === 0) {
        go(pass, 'empty_', k, (64 * 64 * 28) / 256);
        go(pass, 'sort_', k, perPiece);
        go(pass, 'list_', k, perPiece);
        go(pass, 'pair_', k, perPiece);
      }
      go(pass, 'joints', k, perJoint);
      go(pass, 'press', k, pairGroups);
      go(pass, 'gather', k, perPiece);
      go(pass, 'move_', k, perPiece);
      steps++;
    }
    pass.end();
    time += some * buildingStep;
    moved += Number(some > 0);
  };
  let before: Promise<unknown> | undefined;
  /** Two batches wait at a time: the graphics chip never does, and other work gets in between. */
  const settle = async (seconds: number, drag: number, breaking: number) => {
    for (let left = Math.round(seconds / buildingStep); left > 0; left -= slotsPerSubmit) {
      const encoder = gpu.createCommandEncoder();
      run(encoder, Math.min(left, slotsPerSubmit), drag, breaking);
      context.submit(encoder);
      const done = gpu.queue.onSubmittedWorkDone();
      await before;
      before = done;
    }
  };
  /** The house as it came to rest, as nothing has happened to it. */
  const begin = () => {
    time = 0;
    since = 0;
    owed = 0;
    steps = 0;
    pokes = [];
    thrown = 0;
    lit = undefined;
    rewinding = true;
    looked = -Infinity;
    standing = 1;
    heard = undefined;
    charges = [];
    houses++;
  };
  let rest = rested.get(context);
  if (!rest) {
    // The frame first bears its own weight. Then what fills it is set in without stress, and settles too.
    await settle(2, 5, 0);
    for (let k = 0; k < 3; k++) {
      await settle(buildingStep, 5, -1);
      await settle(1, 5, 0);
    }
    await settle(3, 5, 0);
    const encoder = gpu.createCommandEncoder(),
      kept = state.map((item) => {
        const copy = gpu.createBuffer({ size: item.size, usage: 0x8c });
        encoder.copyBufferToBuffer(item, 0, copy, 0, item.size);
        return copy;
      });
    context.submit(encoder);
    context.onDispose(() => kept.forEach((item) => item.destroy()));
    rested.set(context, (rest = kept));
  }
  begin();

  /** Reads what broke, landed and stands, without holding up a frame for it. */
  const look = () => {
    const at = since,
      of = houses;
    looked = since;
    looking = true;
    readWords(context, tally, [{ word: 0, count: stands + 2 }])
      .then((read) => {
        if (of === houses && !disposed) {
          const words = new Uint32Array(read.buffer);
          standing = words[stands] / house.whole;
          heard = { at, totals: words.slice(0, stands) };
          if (
            lit !== undefined &&
            !pokes.length &&
            time - lit > calm.after &&
            words[stands + 1] < 1000 * calm.speed
          ) {
            lit = undefined;
          }
        }
      })
      .catch(() => {
        // The house goes on without its gauge.
      })
      .finally(() => (looking = false));
  };
  /** Reads where a charge burst: only the shader knows what its ray met. */
  const locate = () => {
    const at = since,
      of = houses;
    readWords(context, charge, [{ word: 0, count: 4 }])
      .then(([x, y, z, reach]) => {
        if (of === houses && !disposed) {
          charges = [...charges, { since: at, x, y, z, reach }];
        }
      })
      .catch(() => {
        // It goes off unheard.
      });
  };
  /** A charge or a ball for the place the ray meets, as the row's `tool` says. */
  const send = (aim: readonly [number, number, number], eye: readonly number[]) => {
    const { tool, strength } = current.grid.params;
    let ball = 0;
    if (tool === 1) {
      ball = 1 + (thrown++ % buildingBalls);
      const radius = ballRadius * strength ** 0.6;
      gpu.queue.writeBuffer(
        built,
        48 * (own + ball - 1),
        new Float32Array([radius, radius, radius, steel * (4 / 3) * Math.PI * radius ** 3]),
      );
    }
    pokes.push({ aim: [...aim, ball], eye });
  };
  const preparePokes: GridAdapter['preparePokes'] = (given, world) => {
    alive();
    return () => {
      const cos = Math.cos(world.rotation),
        sin = Math.sin(world.rotation),
        turned = (x: number, y: number) => [cos * x + sin * y, cos * y - sin * x] as const;
      for (const { x, y, eye = [0, 0, 1] } of given) {
        const metres = buildingView.width / world.size,
          [across, down] = turned((x - world.x) * metres, (y - world.y) * metres);
        send([across, down, 0], [...turned(eye[0], eye[1]), eye[2], 0]);
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: buildingStep,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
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
    get building() {
      return {
        pieces,
        built,
        bonds,
        pushes,
        links,
        sums,
        charge,
        rest: rest[0],
        count: own,
        joints,
        panes: house.panes,
        time,
        moved,
        standing,
        dusty: current.grid.params.dust > 0,
        heard,
        charges,
      };
    },
    fits: ({ grid }) => grid.solver === 'building',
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
    poke: (given, world) => preparePokes(given, world)(),
    trigger(event) {
      alive();
      if (event === 'charge') {
        send(current.grid.params.tool === 1 ? firstBall : first, [0, 1, 0, 0]);
      }
    },
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      let encoder = gpu.createCommandEncoder();
      if (rewinding) {
        rewinding = false;
        state.forEach((item, k) => encoder.copyBufferToBuffer(rest[k], 0, item, 0, item.size));
        [sums, tally, charge, pushes].forEach((item) => encoder.clearBuffer(item));
        moved++;
      }
      since += seconds;
      const runs = lit !== undefined || pokes.length > 0;
      owed = runs ? owed + (seconds * current.grid.params.pace) / buildingStep : 0;
      // A frame never owes more: a slow machine shows a slower house, not another one.
      const some = Math.min(slotsPerSubmit, Math.floor(owed));
      owed = Math.min(1, owed - some);
      if (!runs) {
        // Nothing moves, but the picture needs what the joints carry.
        run(encoder, 0, 0, 0);
        const pass = encoder.beginComputePass();
        go(pass, 'joints', 0, perJoint);
        pass.end();
      } else if (some > 0) {
        run(encoder, some, airDrag, 1);
      }
      if (output?.buffer !== outputs) {
        output = {
          buffer: outputs,
          group: gpu.createBindGroup({
            layout: set.outputLayout,
            entries: [
              { binding: 0, resource: { buffer: outputs } },
              { binding: 1, resource: { buffer: spread } },
            ],
          }),
        };
      }
      const [nx, ny] = nodes(),
        words = new ArrayBuffer(16),
        looks = !looking && since - looked >= lookSeconds;
      new Uint32Array(words).set([offset, nx, ny]);
      new Float32Array(words)[3] = buildingView.width / nx;
      gpu.queue.writeBuffer(spread, 0, words);
      encoder.clearBuffer(outputs, 4 * offset, 4 * nx * ny);
      if (looks) {
        encoder.clearBuffer(tally, 4 * stands, 8);
      }
      const pass = encoder.beginComputePass();
      pass.setBindGroup(1, output.group);
      go(pass, 'publish', 0, perPiece);
      if (looks) {
        go(pass, 'count_', 0, perPiece);
      }
      pass.end();
      context.submit(encoder);
      if (bursts) {
        bursts = false;
        locate();
      }
      if (looks) {
        look();
      }
      return some;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: pieces,
        previous: bonds,
        third: sums,
        meanSquare: pushes,
        medium: charge,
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
