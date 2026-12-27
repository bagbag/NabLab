import wineWgsl from '../fields/wine.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import type { SceneSounding } from '../model/scene-hearing';
import type { Tone } from '../model/tone-sound';
import {
  bowlRadius,
  glassSwing,
  loudness,
  swingOn,
  wears,
  wineGlass,
  type GlassMotion,
} from '../model/wine-glass';
import { cutBowl, glassPieces, jointsOf, swingOfCells, weakest, wineCells } from '../model/wine-glass-break';
import { drawnLarger, onPicture, wineView } from '../model/wine-scene';
import { createWineListener, wineStrips, wineTones } from '../model/wine-sound';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** How a glass fares. Lengths are millimetres. */
export type WineReading = Readonly<{
  state: 'whole' | 'breaks' | 'broken';
  /** How far the rim swings out, and where it is now as the flashing lamp shows it. */
  swing: number;
  now: number;
  /** About how far it can swing. */
  limit: number;
  /** The glass's own tone, once a tap has told it. */
  tone: number | undefined;
  /** The loudspeaker's, while it is on. */
  speaker: Readonly<{ hertz: number; decibels: number }> | undefined;
  /** It would have broken, were there no water in it, and the loudspeaker stopped. */
  spared: boolean;
  /** Pieces that flew off, once they do. */
  pieces: number;
}>;
/** What draws a wine glass (runtime/field-wine.ts), and how it fares. Borrowed until the grid's next advance. */
export type WinePicture = Readonly<{
  places: GPUBuffer;
  sides: GPUBuffer;
  cells: GPUBuffer;
  bonds: GPUBuffer;
  swings: GPUBuffer;
  shape: GPUBuffer;
  joints: GPUBuffer;
  spots: GPUBuffer;
  /** How many sides the cells have in all. */
  count: number;
  /** Metres the rim is out in the swing, and how many times as far everything is drawn. */
  out: number;
  larger: number;
  /** Share of the bowl's height that is full. */
  filled: number;
  /** Whether the loudspeaker is on. */
  sings: boolean;
  reading: WineReading;
  sounds: readonly SceneSounding[];
  steady: readonly Tone[];
}>;

/** Seconds a step; at five times that the smallest cells fly apart. */
const wineStep = 8e-8;
const mostSteps = 64,
  /** Swings a second that the flashing lamp shows. */
  shownSwings = 1.1,
  /** Metres the rim goes out after a tap: a hard one, twice what was measured for one moderately hard. */
  tapped = 0.5e-3,
  /** Seconds of the glass to a scene second while it cracks, and seconds of cracking that are worked out in cells. */
  cracking = 0.25e-3,
  cracks = 0.9e-3,
  /** In flight time runs faster and faster until it is this much slower than real. */
  flying = 0.09,
  /** Seconds of flight after which all lies still. */
  flight = 2.6,
  /** Rounds in a frame in which the cracks find their course, and how much a corner keeps to its place: little enough that turns shorter than about a centimetre go. */
  rounds = 48,
  holds = 0.03,
  constants = `${Object.entries({
    ...wineCells,
    pi: Math.PI,
    wide: 0.04,
    strips: wineStrips,
    holds,
    end: cutBowl().line.end,
  })
    .map(([name, value]) => `const ${name.toUpperCase()}: f32 = ${value.toExponential(8)};`)
    .join('\n')}\n`;

async function buildWineKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    layout = gpu.createBindGroupLayout({
      entries: [
        'uniform',
        ...[1, 2, 3].map(() => 'read-only-storage'),
        ...[4, 5, 6, 7].map(() => 'storage'),
      ].map((type, binding) => ({ binding, visibility: 4, buffer: { type: type as GPUBufferBindingType } })),
    }),
    { gpu: module } = context.device.createShader(constants + wineWgsl),
    [joints, cells, torn] = await Promise.all(
      ['wine_joints', 'wine_cells', 'wine_torn'].map((entryPoint) =>
        gpu.createComputePipelineAsync({
          layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
          compute: { module, entryPoint },
        }),
      ),
    );
  // These two want buffers of their own, and all together would be more than some graphics chips take.
  const [course, spots] = await Promise.all(
    ['wine_course', 'wine_spots'].map((entryPoint) =>
      gpu.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } }),
    ),
  );
  return { layout, joints, cells, torn, course, spots };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildWineKernels> }
>();
/** The glass's pipelines, built once a context. */
export function wineKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildWineKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const placeWords = 12,
  sideWords = 4,
  cornerWords = 12,
  spotWords = 8,
  wallSteps = 512,
  jointWords = 20,
  /** Words of a cell and of a bond, as the shader lays them out. */
  cellWords = 16,
  bondWords = 12;
let packed: ReturnType<typeof makeBowl> | undefined;
const packBowl = () => (packed ??= makeBowl());
/** What never changes: the cells where they were cut and their sides. */
function makeBowl() {
  const bowl = cutBowl(),
    places = new ArrayBuffer(4 * placeWords * (bowl.count + 1)),
    sides = new ArrayBuffer(4 * sideWords * bowl.sides.length);
  for (let i = 0; i <= bowl.count; i++) {
    if (i < bowl.count) {
      new Float32Array(places, 4 * placeWords * i).set([
        ...bowl.places.subarray(3 * i, 3 * i + 3),
        bowl.areas[i],
        ...bowl.normals.subarray(3 * i, 3 * i + 3),
        bowl.masses[i],
      ]);
    }
    new Uint32Array(places, 4 * (placeWords * i + 8), 2).set([bowl.first[i], bowl.fixed[i] ?? 0]);
  }
  bowl.sides.forEach(({ corner, joint, cell }, s) =>
    new Int32Array(sides, 4 * sideWords * s, 3).set([corner, joint, cell]),
  );
  const corners = new ArrayBuffer(4 * cornerWords * bowl.corners.length),
    spots = new Float32Array(spotWords * bowl.corners.length),
    meets = {
      count: bowl.corners.length,
      places: new Float64Array(3 * bowl.corners.length),
      normals: new Float64Array(3 * bowl.corners.length),
      fixed: new Uint8Array(bowl.corners.length),
    };
  bowl.corners.forEach(({ angle, q, edge, links }, i) => {
    const at = 4 * cornerWords * i,
      { r, z, rise, lean } = bowl.line.at(q),
      [c, s] = [Math.cos(angle), Math.sin(angle)];
    new Float32Array(corners, at, 2).set([angle, q]);
    new Uint32Array(corners, at + 8, 1)[0] = edge ? (edge === 'rim' ? 1 : 2) : 0;
    new Int32Array(corners, at + 16, 3).set([0, 1, 2].map((k) => links[k]?.to ?? -1));
    new Int32Array(corners, at + 32, 3).set([0, 1, 2].map((k) => links[k]?.joint ?? -1));
    const place = [r * c, r * s, z],
      out = [rise * c, rise * s, -lean];
    meets.places.set(place, 3 * i);
    meets.normals.set(out, 3 * i);
    spots.set([...place, 0, ...out], spotWords * i);
  });
  const line = new Float32Array(
    Array.from({ length: wallSteps }, (_, k) => {
      const { r, z, rise, lean } = bowl.line.at((k / (wallSteps - 1)) * bowl.line.end);
      return [r, z, rise, -lean];
    }).flat(),
  );
  return { joints: jointsOf(bowl), places, sides, corners, meets, spots: spots.buffer, line: line.buffer };
}

/**
 * A wine glass before a loudspeaker as a grid. Whole, only the size of its swing is worked out, in the scene's own time. As it
 * breaks its cells run in passes of their own, slowly, and what is left flies on as stiff pieces. The grid's nodes hold how far
 * the wall is out, seen from above.
 */
export async function createWineAdapter(context: WebGpuContext, node: GridFieldObject): Promise<GridAdapter> {
  const { gpu } = context.device,
    set = await wineKernelsOf(context).kernels,
    bowl = cutBowl(),
    pack = packBowl(),
    joints = pack.joints.length,
    owned: GPUBuffer[] = [],
    listen = createWineListener();
  let current = node,
    disposed = false,
    since = 0,
    steps = 0,
    /** Glasses so far: what was read of an old one says nothing about the next. */
    glasses = 0,
    swing = glassSwing(2, current.grid.params.water / 100),
    motion: GlassMotion = { re: 0, im: 0 },
    /** Share of its strength that the swings have used up. */
    worn = 0,
    sings = false,
    known = false,
    /** The last thing that set it swinging was a tap, whose sound has its ringing in it. */
    rung = false,
    shown = 0,
    /** Set once it breaks: seconds of its own time, steps owed, and which joint gives way when. */
    crash: { time: number; owed: number; first: number; started: boolean; reach: number } | undefined,
    reading = false,
    pieces: ReturnType<typeof glassPieces> | undefined,
    flown = 0,
    moving: Parameters<typeof glassPieces>[2] | undefined,
    looked = -Infinity,
    looking = false;
  const buffer = (size: number, usage: number, data?: ArrayBuffer) => {
      const made = gpu.createBuffer({ size, usage: usage | 0x08 });
      owned.push(made);
      if (data) {
        gpu.queue.writeBuffer(made, 0, data);
      }
      return made;
    },
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x04 copy source.
    params = buffer(16, 0x40),
    places = buffer(pack.places.byteLength, 0x80, pack.places),
    sides = buffer(pack.sides.byteLength, 0x80, pack.sides),
    links = buffer(4 * jointWords * joints, 0x80),
    cells = buffer(4 * cellWords * bowl.count, 0x84),
    bonds = buffer(4 * bondWords * joints, 0x84),
    cracked = buffer(4 * bowl.corners.length, 0x80),
    torn = buffer(4 * wineStrips, 0x84),
    swings = buffer(32 * bowl.corners.length, 0x80),
    shape = buffer(32 * swing.shape.length, 0x80),
    shifts = buffer(8 * bowl.corners.length, 0x80),
    spots = buffer(pack.spots.byteLength, 0x84, pack.spots),
    corners = buffer(pack.corners.byteLength, 0x80, pack.corners),
    line = buffer(pack.line.byteLength, 0x80, pack.line),
    bind = (pipeline: GPUComputePipeline, items: Readonly<Record<number, GPUBuffer>>) =>
      gpu.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: Object.entries(items).map(([binding, item]) => ({
          binding: Number(binding),
          resource: { buffer: item },
        })),
      }),
    course = bind(set.course, { 5: bonds, 8: corners, 9: shifts }),
    spotting = bind(set.spots, { 8: corners, 9: shifts, 10: spots, 11: line }),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: [params, places, sides, links, cells, bonds, cracked, torn].map((item, binding) => ({
        binding,
        resource: { buffer: item },
      })),
    });
  {
    const words = new ArrayBuffer(16);
    new Float32Array(words)[0] = wineStep;
    new Uint32Array(words).set([bowl.count, joints], 1);
    gpu.queue.writeBuffer(params, 0, words);
  }
  const alive = () => {
      if (disposed) {
        throw Error(`Grid '${node.id}' is disposed`);
      }
    },
    nodes = (): readonly [number, number] => {
      const { nx, ny } = gridLattice(current.grid, current.frame);
      return [nx, ny];
    },
    far = () => Math.hypot(motion.re, motion.im),
    strength = () => 1e6 * current.grid.params.bears,
    own = () => swing.hertz + wineGlass.rises * far() ** 2,
    speaker = () => {
      const { pitch, fine, follow, loud } = current.grid.params;
      return sings ? { hertz: follow ? own() : pitch + fine, decibels: loud } : undefined;
    };
  let ways = swingOfCells(bowl, swing);
  /** What the picture needs of the swing. */
  const shapeUp = () => {
    ways = swingOfCells(bowl, swing);
    // Drawn from the corners, each by its own place: the mean of the cells round it would let them show.
    const { moves, turns } = swingOfCells(pack.meets, swing),
      each = new Float32Array(8 * pack.meets.count);
    for (let i = 0; i < pack.meets.count; i++) {
      each.set(moves.subarray(3 * i, 3 * i + 3), 8 * i);
      each.set(turns.subarray(3 * i, 3 * i + 3), 8 * i + 4);
    }
    gpu.queue.writeBuffer(swings, 0, each);
    gpu.queue.writeBuffer(
      shape,
      0,
      new Float32Array(swing.shape.flatMap(({ z, r, out, up, round }) => [z, r, out, up, round, 0, 0, 0])),
    );
  };
  const writeCells = (from: Parameters<typeof glassPieces>[2]) => {
    const words = new Float32Array(cellWords * bowl.count);
    for (let i = 0; i < bowl.count; i++) {
      const at = cellWords * i;
      words.set(from.off.subarray(3 * i, 3 * i + 3), at);
      words.set(from.speed.subarray(3 * i, 3 * i + 3), at + 4);
      words.set(from.turned.subarray(4 * i, 4 * i + 4), at + 8);
      words.set(from.spin.subarray(3 * i, 3 * i + 3), at + 12);
    }
    gpu.queue.writeBuffer(cells, 0, words);
  };
  const still = () => ({
    off: new Float32Array(3 * bowl.count),
    speed: new Float32Array(3 * bowl.count),
    turned: Float32Array.from({ length: 4 * bowl.count }, (_, k) => (k % 4 === 3 ? 1 : 0)),
    spin: new Float32Array(3 * bowl.count),
  });
  /** A new glass, and a silent loudspeaker. */
  const begin = () => {
    glasses++;
    motion = { re: 0, im: 0 };
    worn = shown = flown = 0;
    sings = known = reading = false;
    crash = pieces = moving = undefined;
    looked = -Infinity;
    writeCells(still());
    gpu.queue.writeBuffer(bonds, 0, new Float32Array(bondWords * joints));
    gpu.queue.writeBuffer(cracked, 0, new Uint32Array(bowl.corners.length));
    gpu.queue.writeBuffer(shifts, 0, new Float32Array(2 * bowl.corners.length));
    gpu.queue.writeBuffer(spots, 0, pack.spots);
    listen.begin();
  };
  /** The joints, and the pascals that each bears. */
  const writeJoints = (bears: (joint: number) => number) => {
    const words = new ArrayBuffer(4 * jointWords * joints);
    pack.joints.forEach((joint, k) => {
      const at = 4 * jointWords * k;
      new Float32Array(words, at).set([
        ...joint.fromA,
        joint.long,
        ...joint.fromB,
        joint.side,
        ...joint.across,
        joint.wall,
        ...joint.along,
        bears(k),
      ]);
      new Uint32Array(words, at + 64, 4).set([joint.a, joint.b, ...joint.corners]);
    });
    gpu.queue.writeBuffer(links, 0, words);
  };
  /** As it swings through its round shape it has all its energy in its speed: from there its cells take over. */
  const goToPieces = (way: number) => {
    const { first, bears } = weakest(pack.joints, ways, glasses),
      reach = far(),
      pace = 2 * Math.PI * swing.hertz * reach * way;
    writeJoints((k) => reach * bears(k));
    writeCells({
      ...still(),
      speed: Float32Array.from(ways.moves, (v) => v * pace),
      spin: Float32Array.from(ways.turns, (v) => v * pace),
    });
    crash = { time: 0, owed: 0, first, started: false, reach };
    motion = { re: 0, im: 0 };
    sings = false;
  };
  /** Rings and is driven for some seconds, and says whether that was too much. */
  const swingFor = (seconds: number) => {
    const slice = 0.005,
      { fine, pitch, follow, loud } = current.grid.params;
    for (let left = Math.min(seconds, 0.25); left > 0; left -= slice) {
      const dt = Math.min(slice, left);
      motion = swingOn(
        motion,
        swing,
        !sings || follow ? own() : pitch + fine,
        sings ? loudness(loud) : 0,
        dt,
      );
      // A swing that is as good as over is over.
      if (!sings && far() < 1e-9) {
        motion = { re: 0, im: 0 };
      }
      worn += wears(swing, far(), dt, strength());
    }
    const before = Math.cos(shown);
    shown = (shown + 2 * Math.PI * shownSwings * seconds) % (2 * Math.PI);
    const now = Math.cos(shown);
    if (current.grid.params.water) {
      // Its splash is not worked out, so that it does not break: the loudspeaker stops.
      sings &&= worn < 1;
    } else if (worn >= 1 && before * now <= 0) {
      goToPieces(Math.sign(now - before));
    }
  };
  /** Reads where all cells are and makes pieces of them. */
  const gather = () => {
    const of = glasses;
    reading = true;
    Promise.all([
      readWords(context, cells, [{ word: 0, count: cellWords * bowl.count }]),
      readWords(context, bonds, [{ word: 0, count: bondWords * joints }]),
    ])
      .then(([cell, bond]) => {
        if (of !== glasses || disposed) {
          return;
        }
        const next = still();
        for (let i = 0; i < bowl.count; i++) {
          const at = cellWords * i;
          next.off.set(cell.subarray(at, at + 3), 3 * i);
          next.speed.set(cell.subarray(at + 4, at + 7), 3 * i);
          next.turned.set(cell.subarray(at + 8, at + 12), 4 * i);
          next.spin.set(cell.subarray(at + 12, at + 15), 3 * i);
        }
        moving = next;
        pieces = glassPieces(bowl, (k) => bond[bondWords * k + 3] < 1, next);
      })
      .catch(() => {
        // The cracked glass stays as it is until the next one.
      });
  };
  /** Hears how much has torn by now, without holding up a frame for it. */
  const hear = () => {
    const at = since,
      of = glasses;
    looked = since;
    looking = true;
    readWords(context, torn, [{ word: 0, count: wineStrips }])
      .then((read) => {
        if (of === glasses && !disposed) {
          listen.tear(since, {
            at,
            torn: Array.from(new Uint32Array(read.buffer), (length) => length / 1000),
          });
        }
      })
      .catch(() => {
        // The glass goes on without a sound.
      })
      .finally(() => (looking = false));
  };
  /** The cracks find their course among the cells. */
  const settle = (encoder: GPUCommandEncoder) => {
    const pass = encoder.beginComputePass(),
      groups = Math.ceil(bowl.corners.length / 64);
    pass.setPipeline(set.course);
    pass.setBindGroup(0, course);
    for (let k = 0; k < rounds; k++) {
      pass.dispatchWorkgroups(groups);
    }
    pass.setPipeline(set.spots);
    pass.setBindGroup(0, spotting);
    pass.dispatchWorkgroups(groups);
    pass.end();
  };
  const crack = (seconds: number, now: NonNullable<typeof crash>) => {
    const turnsBack = 0.25 / swing.hertz,
      end = turnsBack + cracks;
    if (now.time >= end) {
      if (!reading) {
        gather();
      }
      return 0;
    }
    now.owed += (seconds * cracking) / wineStep;
    // The first joint gives way just as the rim turns back.
    const until = now.started ? end : turnsBack,
      due = Math.min(mostSteps, Math.floor(now.owed), Math.ceil((until - now.time) / wineStep));
    now.owed = Math.min(1, now.owed - due);
    if (!due) {
      return 0;
    }
    const encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass({
        timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
      });
    pass.setBindGroup(0, group);
    for (let k = 0; k < due; k++) {
      pass.setPipeline(set.joints);
      pass.dispatchWorkgroups(Math.ceil(joints / 64));
      pass.setPipeline(set.cells);
      pass.dispatchWorkgroups(Math.ceil(bowl.count / 64));
    }
    pass.end();
    settle(encoder);
    const look = now.started && !looking && since - looked >= 0.05;
    if (look) {
      encoder.clearBuffer(torn);
      const count = encoder.beginComputePass();
      count.setBindGroup(0, group);
      count.setPipeline(set.torn);
      count.dispatchWorkgroups(Math.ceil(joints / 64));
      count.end();
    }
    context.submit(encoder);
    now.time += due * wineStep;
    if (!now.started && now.time >= turnsBack) {
      now.started = true;
      gpu.queue.writeBuffer(
        bonds,
        4 * bondWords * now.first,
        Float32Array.from({ length: bondWords }, (_, k) => (k === 3 ? 1 : 0)),
      );
      for (const corner of pack.joints[now.first].corners) {
        gpu.queue.writeBuffer(cracked, 4 * corner, new Uint32Array([1]));
      }
    }
    if (look) {
      hear();
    }
    return due;
  };
  const fly = (seconds: number, left: NonNullable<typeof pieces>) => {
    if (flown >= flight) {
      return;
    }
    // From the pace of the cracks up to the one of the fall, and at the end as fast as it is.
    const pace = Math.min(1, Math.max(cracking + 1.2 * flown, flown > 0.3 ? flown - 0.2 : 0)),
      slow = flown > 0.3 ? pace : Math.min(flying, pace);
    let hits: ReturnType<typeof left.fall> = [];
    for (let due = Math.min(0.05, seconds) * slow; due > 0; due -= 5e-4) {
      const dt = Math.min(5e-4, due);
      flown += dt;
      hits = [...hits, ...left.fall(dt)];
    }
    left.place();
    writeCells(moving!);
    listen.lands(since, hits);
  };
  const publish = () => {
    const [nx, ny] = nodes(),
      values = new Float32Array(nx * ny),
      out = crash ? 0 : 1000 * far() * Math.cos(shown),
      metre = nx / (wineView.width / 1000);
    if (!out) {
      return values;
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5 - nx / 2) / metre,
          y = (ny / 2 - j - 0.5) / metre,
          r = Math.hypot(x, y);
        // Its widest place hides what lies under it.
        if (r > bowlRadius(1) - 0.002 && r < bowlRadius(1) + 0.001) {
          values[j * nx + i] = (out * (x * x - y * y)) / (r * r);
        }
      }
    }
    return values;
  };
  shapeUp();
  writeJoints(() => Infinity);
  begin();
  const tap = () => {
    if (crash) {
      return;
    }
    known = true;
    if (far() < tapped) {
      motion = { re: tapped, im: 0 };
    }
    rung = !sings;
    shown = sings ? shown : 0;
    listen.tap(
      since,
      [2, 3, 4, 5].map((lobes) => {
        const { hertz, q } = lobes === 2 ? swing : glassSwing(lobes, current.grid.params.water / 100);
        return { hertz, fades: q / (Math.PI * hertz) };
      }),
    );
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      // A click on the bowl taps it; one beside it does nothing.
      const poke = pokes.at(-1);
      if (poke) {
        const bowlAt = onPicture(0, 0, 125),
          x = ((poke.x - world.x) / world.size) * wineView.width - bowlAt.x,
          y = -((poke.y - world.y) / world.size) * wineView.width - bowlAt.y;
        if (Math.abs(x) < 42 && Math.abs(y) < 62) {
          tap();
        }
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: wineStep,
    get time() {
      return steps * wineStep;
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
    get wine(): WinePicture {
      const after = crash ? crash.time - 0.25 / swing.hertz + flown : 0;
      return {
        places,
        sides,
        cells,
        bonds,
        swings,
        shape,
        joints: links,
        spots,
        count: bowl.sides.length,
        out: crash ? 0 : far() * Math.cos(shown),
        // Shards fly as far as they fly.
        larger: 1 + (drawnLarger - 1) * Math.exp(-Math.max(0, after) / 2.5e-4),
        filled: current.grid.params.water / 100,
        sings,
        reading: {
          state: !crash ? 'whole' : pieces ? 'broken' : 'breaks',
          swing: 1000 * (crash ? crash.reach : far()),
          now: 1000 * far() * Math.cos(shown),
          limit: (1000 * strength()) / swing.pull,
          tone: known && !crash ? own() : undefined,
          speaker: speaker(),
          spared: worn >= 1 && !crash,
          pieces: pieces?.pieces.length ?? 0,
        },
        sounds: listen.sounds,
        steady: wineTones(speaker(), { hertz: own(), metres: rung ? 0 : far() }),
      };
    },
    fits: (next) => next.grid.solver === 'wine',
    update(next) {
      alive();
      const before = current.grid.params,
        now = next.grid.params;
      current = next;
      if (before.water !== now.water) {
        swing = glassSwing(2, now.water / 100);
        shapeUp();
        known = false;
        worn = 0;
      }
      if (before.bears !== now.bears || (before.water !== now.water && crash)) {
        begin();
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
    trigger(event) {
      alive();
      if (event === 'tap') {
        tap();
      } else if (!crash) {
        sings = event === 'on';
        rung = false;
        worn = 0;
      }
    },
    restart() {
      alive();
      since = 0;
      steps = 0;
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      let taken = 0;
      if (pieces) {
        fly(seconds, pieces);
      } else if (crash) {
        taken = crack(seconds, crash);
      } else {
        swingFor(seconds);
      }
      steps += taken;
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: cells,
        previous: bonds,
        third: cells,
        meanSquare: cells,
        medium: cells,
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
