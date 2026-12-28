import dropWgsl from '../fields/drop.wgsl?raw';
import { dropPose, dropStage, dropTimes, onDrop, type DropPose } from '../model/drop-scene';
import type { GridFieldObject } from '../model/field-document';
import {
  blowShares,
  createDrop,
  cutDrop,
  dropBlow,
  glassDrop,
  heatWays,
  quench,
  stiff,
} from '../model/glass-drop';
import { createGlassListener, glassListener, glassStrips } from '../model/glass-sound';
import { gridLattice } from '../model/grid-field';
import type { SceneSounding } from '../model/scene-hearing';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** How a drop fares. */
export type DropReading = Readonly<{
  state: 'hot' | 'cools' | 'lifts' | 'ready' | 'cracks' | 'flies';
  /** Whether it cooled slowly. */
  slowly: boolean;
  /** Microseconds since the last blow or cut, once there was one. */
  clock: number | undefined;
  /** The hammer's push now, in kN. */
  push: number;
  /** Share of all joints that has torn. */
  torn: number;
}>;
/** What draws a drop (runtime/field-drop.ts), and how it fares. Borrowed until the grid's next advance. */
export type DropPicture = Readonly<{
  places: GPUBuffer;
  cells: GPUBuffer;
  count: number;
  /** What is inside the resting drop, on a net round it: as `drop_stir` in fields/drop.wgsl writes it. */
  inside: GPUTextureView;
  across: GPUTextureView;
  pose: DropPose;
  /** Its warmth where it is the same all through, in °C; that of the net otherwise. */
  warmth: number | undefined;
  /** How far the hammer's face is over the head, and the blades of the cutter over the tail. */
  hammer: number;
  blades: number;
  /** Where the tail was cut or will be, and how far the piece beyond has dropped if nothing held it. */
  cut: number;
  dropped: number;
  /** How hard the water boils, 0 to 1. */
  boils: number;
  /** Microseconds that the crumbs have flown. */
  flown: number;
  since: number;
  reading: DropReading;
  sounds: readonly SceneSounding[];
}>;

/** From this share of torn joints on, another blow would only throw loose cells about. */
export const crackedThrough = 0.2;
/** From one cell to the next, in millimetres. */
export const dropCells = 0.5;
/** The net round the resting drop: its first corner, its steps and how many. */
export const dropNet = { low: [-5.7, -5.7, -5.7], step: 0.3, size: [156, 38, 38] } as const;
const slotsPerSubmit = 64,
  slotStride = 256,
  /** Beats of the cooling a scene second: twice as fast as real. */
  beatsPerSecond = 2 / quench.beat,
  beats = Math.round(quench.seconds / quench.beat),
  /** Scene seconds in which hammer and cutter come down. */
  comes = 0.25,
  /** Microseconds that go by after a blow or a cut. */
  runs = 70,
  /** Microseconds from the last joint until no crumb pushes another any more. */
  parts = 8,
  /** How the crumbs' time gets faster, in e-folds a scene second, up to so many µs, and when all of them lie. */
  hurries = 3.2,
  fastest = 4e4,
  lands = 2e6,
  cutAt = 34,
  lengths = glassDrop.head + glassDrop.end,
  constants = `${Object.entries({
    shrinks: quench.shrinks,
    soft: quench.soft,
    softer: quench.softer,
    water: quench.water,
    stiff,
    fastest: glassDrop.fastest,
    damp: glassDrop.damp,
    density: glassDrop.density,
    faces: glassDrop.faces,
    // A crumb of 0.2 mm in air: 3/4 of its drag number, by the air's density over the glass's, a width.
    air: (0.75 * 1 * 1.2) / glassDrop.density / 0.2,
    bench_at: dropStage.bench.middle,
    bench_x: dropStage.bench.wide,
    bench_z: dropStage.bench.deep,
    table: dropStage.table,
    net_step: dropNet.step,
    size: dropCells,
    head: glassDrop.head,
    length: lengths,
    strips: glassStrips,
  })
    .map(([name, value]) => `const ${name.toUpperCase()}: f32 = ${value.toExponential(8)};`)
    .join('\n')}\nconst NET_LOW = vec3f(${dropNet.low.join(', ')});\n`;

/** All that the kernels are made of. */
export const dropKernelWgsl = constants + dropWgsl;

async function buildDropKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, type: GPUBufferBindingType, rest: GPUBufferBindingLayout = {}) => ({
      binding,
      visibility: 4,
      buffer: { type, ...rest },
    }),
    layout = gpu.createBindGroupLayout({
      entries: [
        entry(0, 'uniform'),
        entry(1, 'uniform', { hasDynamicOffset: true, minBindingSize: 16 }),
        ...[2, 3, 4].map((k) => entry(k, 'read-only-storage')),
        ...[5, 6, 7].map((k) => entry(k, 'storage')),
      ],
    }),
    net = gpu.createBindGroupLayout({
      entries: [
        entry(0, 'read-only-storage'),
        ...[1, 2].map((binding) => ({
          binding,
          visibility: 4,
          storageTexture: {
            access: 'write-only' as const,
            format: 'rgba16float' as const,
            viewDimension: '3d' as const,
          },
        })),
      ],
    }),
    { gpu: module } = context.device.createShader(dropKernelWgsl),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout, net] }),
    [joints, cells, keep, fly, stir, torn] = await Promise.all(
      ['joints', 'cells', 'keep', 'fly', 'stir', 'torn'].map((name) =>
        gpu.createComputePipelineAsync({
          layout: pipelineLayout,
          compute: { module, entryPoint: `drop_${name}` },
        }),
      ),
    );
  return { layout, net, joints, cells, keep, fly, stir, torn };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildDropKernels> }
>();
/** The drop's pipelines, built once a context. */
export function dropKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildDropKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const placeWords = 8,
  jointWords = 16,
  /** Words of a cell and of a bond, as the shader lays them out. */
  cellWords = 20,
  bondWords = 8;
/** The cut drop, its joints and its net as the shader reads them. */
export function packDrop() {
  const cut = cutDrop(dropCells),
    { count, at, volume, joints: of } = cut,
    drop = createDrop(cut),
    { through, outward, stores } = heatWays(cut),
    shares = blowShares(cut),
    ways: number[][] = Array.from({ length: count }, () => []),
    places = new ArrayBuffer(4 * placeWords * (count + 1)),
    joints = new ArrayBuffer(4 * jointWords * of.length);
  of.forEach(({ a, b }, k) => {
    ways[a].push(k);
    ways[b].push(k);
    const word = 4 * jointWords * k;
    new Float32Array(joints, word).set([
      ...drop.way.subarray(3 * k, 3 * k + 3),
      drop.long[k],
      ...drop.middle.subarray(3 * k, 3 * k + 3),
      drop.area[k],
    ]);
    new Uint32Array(joints, word + 32).set([a, b]);
    new Float32Array(joints, word + 40).set([drop.bears[k], drop.weak[k], through[k]]);
  });
  let first = 0;
  for (let i = 0; i <= count; i++) {
    const word = 4 * placeWords * i;
    if (i < count) {
      new Float32Array(places, word).set([
        ...at.subarray(3 * i, 3 * i + 3),
        volume[i],
        outward[i],
        stores[i],
        shares[i],
      ]);
    }
    new Uint32Array(places, word + 28, 1)[0] = first;
    first += ways[i]?.length ?? 0;
  }
  const { low, step, size } = dropNet,
    owners = new Int32Array(size[0] * size[1] * size[2]).fill(-1),
    near = new Float32Array(owners.length).fill(Infinity),
    reach = 2.6 * dropCells;
  for (let i = 0; i < count; i++) {
    const from = [0, 1, 2].map((d) => Math.max(0, Math.ceil((at[3 * i + d] - reach - low[d]) / step - 0.5))),
      to = [0, 1, 2].map((d) =>
        Math.min(size[d] - 1, Math.floor((at[3 * i + d] + reach - low[d]) / step - 0.5)),
      );
    for (let z = from[2]; z <= to[2]; z++) {
      for (let y = from[1]; y <= to[1]; y++) {
        for (let x = from[0]; x <= to[0]; x++) {
          const node = x + size[0] * (y + size[1] * z),
            away = Math.hypot(
              low[0] + (x + 0.5) * step - at[3 * i],
              low[1] + (y + 0.5) * step - at[3 * i + 1],
              low[2] + (z + 0.5) * step - at[3 * i + 2],
            );
          if (away < near[node]) {
            near[node] = away;
            owners[node] = i;
          }
        }
      }
    }
  }
  return {
    cut,
    slice: drop.slice,
    count,
    joints: of.length,
    all: of.reduce((sum, { area }) => sum + area, 0),
    places,
    sides: Uint32Array.from(ways.flat()).buffer,
    links: joints,
    owners: owners.buffer,
  };
}
let packed: ReturnType<typeof packDrop> | undefined;

/**
 * Prince Rupert's drop as a grid: its cells cool, tear and fly in passes of their own. It hangs over the water until it is let
 * go, comes to the bench by itself, and then waits for hammer and cutter. Its clock stands still but for some time after those.
 */
export async function createDropAdapter(context: WebGpuContext, node: GridFieldObject): Promise<GridAdapter> {
  const { gpu } = context.device,
    set = await dropKernelsOf(context).kernels,
    pack = (packed ??= packDrop()),
    { slice, count } = pack,
    balancing = Math.ceil(quench.balances / slice),
    owned: { destroy(): void }[] = [],
    listen = createGlassListener(glassListener);
  let current = node,
    disposed = false,
    since = 0,
    /** Drops so far: what was read of an old one says nothing about the next. */
    drops = 0,
    /** Scene seconds since it was let go, and the share of its way to the bench. */
    fallen: number | undefined,
    lifted = 0,
    cooled = 0,
    balanced = 0,
    owed = 0,
    /** The drop's clock in µs, and until when it runs. */
    time = 0,
    until = 0,
    started: number | undefined,
    /** What comes next, once the drop is ready for it. */
    next: Readonly<{ tool: 'hammer' | 'snip'; x: number }> | undefined,
    /** The tool on its way, and for how many scene seconds. */
    tool: { of: 'hammer' | 'snip'; x: number; moved: number; done: boolean } | undefined,
    blow: Readonly<{ start: number; force: number }> | undefined,
    cut: number | undefined,
    sinceCut = 0,
    torn = 0,
    /** What the outputs hold already. */
    written: Readonly<{ torn: number; outputs: GPUBuffer; offset: number }> | undefined,
    allTorn: number | undefined,
    flight = 0,
    flown = 0,
    looked = -Infinity,
    looking = false,
    stale = true;
  const buffer = (size: number, usage: number, data?: ArrayBuffer) => {
      const made = gpu.createBuffer({ size, usage: usage | 0x08 });
      owned.push(made);
      if (data) {
        gpu.queue.writeBuffer(made, 0, data);
      }
      return made;
    },
    texture = () => {
      const [width, height, depthOrArrayLayers] = dropNet.size,
        // GPUTextureUsage: 0x08 storage, 0x04 texture binding.
        made = gpu.createTexture({
          size: { width, height, depthOrArrayLayers },
          dimension: '3d',
          format: 'rgba16float',
          usage: 0x0c,
        });
      owned.push(made);
      return made.createView();
    },
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x04 copy source.
    params = buffer(32, 0x40),
    slots = buffer(slotStride * slotsPerSubmit, 0x40),
    places = buffer(pack.places.byteLength, 0x80, pack.places),
    sides = buffer(pack.sides.byteLength, 0x80, pack.sides),
    links = buffer(pack.links.byteLength, 0x80, pack.links),
    cells = buffer(4 * cellWords * count, 0x84),
    /** The cells of the whole drop at rest. */
    rested = buffer(4 * cellWords * count, 0x04),
    bonds = buffer(4 * bondWords * pack.joints, 0x84),
    strips = buffer(4 * glassStrips, 0x84),
    owners = buffer(pack.owners.byteLength, 0x80, pack.owners),
    inside = texture(),
    across = texture(),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: [params, slots, places, sides, links, cells, bonds, strips].map((item, binding) => ({
        binding,
        resource: { buffer: item, ...(item === slots && { size: 16 }) },
      })),
    }),
    net = gpu.createBindGroup({
      layout: set.net,
      entries: [
        { binding: 0, resource: { buffer: owners } },
        { binding: 1, resource: inside },
        { binding: 2, resource: across },
      ],
    });
  const alive = () => {
      if (disposed) {
        throw Error(`Grid '${node.id}' is disposed`);
      }
    },
    nodes = (): readonly [number, number] => {
      const { nx, ny } = gridLattice(current.grid, current.frame);
      return [nx, ny];
    },
    slowly = () => current.grid.params.slowly > 0,
    ready = () => lifted >= 1 && balanced >= balancing,
    pushOf = (at: number) => {
      const share = blow ? (at - blow.start) / dropBlow.lasts : 1;
      return blow && share < 1 ? blow.force * Math.sin(Math.PI * share) : 0;
    };
  /** A new drop over the water, soft and glowing; or one that is as free of stress as if it had cooled for hours. */
  const begin = () => {
    drops++;
    fallen = started = next = tool = blow = cut = allTorn = undefined;
    lifted = cooled = balanced = owed = time = until = sinceCut = torn = flight = flown = 0;
    looked = -Infinity;
    stale = true;
    const warm = slowly() ? quench.water : quench.start;
    const still = Float32Array.from({ length: cellWords * count }, (_, k) =>
      k % cellWords === 3 ? warm : 0,
    );
    gpu.queue.writeBuffer(cells, 0, still);
    gpu.queue.writeBuffer(rested, 0, still);
    gpu.queue.writeBuffer(
      bonds,
      0,
      Float32Array.from({ length: bondWords * pack.joints }, (_, k) => (k % bondWords === 4 ? warm : 0)),
    );
    listen.begin();
  };
  /** Runs so many slices. */
  const run = (
    encoder: GPUCommandEncoder,
    steps: number,
    { keeps = 1, beat = 0, breaks = false, last = false },
  ) => {
    const words = new ArrayBuffer(32);
    new Float32Array(words).set([slice, keeps, beat, breaks ? 1 : 0]);
    new Uint32Array(words, 16).set([count, pack.joints]);
    gpu.queue.writeBuffer(params, 0, words);
    const each = new Float32Array((slotStride / 4) * steps);
    for (let k = 0; k < steps; k++) {
      const at = time + (k + 1) * slice;
      each.set([breaks ? 1000 * pushOf(at) : 0, at, last && k === 0 ? 1 : 0], (slotStride / 4) * k);
    }
    gpu.queue.writeBuffer(slots, 0, each);
    const pass = encoder.beginComputePass({
      timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
    });
    pass.setBindGroup(1, net);
    for (let k = 0; k < steps; k++) {
      pass.setBindGroup(0, group, [slotStride * k]);
      pass.setPipeline(set.joints);
      pass.dispatchWorkgroups(Math.ceil(pack.joints / 64));
      pass.setPipeline(set.cells);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
    }
    pass.end();
    stale = true;
  };
  const single = (
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    ...groups: [number, number?, number?]
  ) => {
    const pass = encoder.beginComputePass();
    pass.setBindGroup(0, group, [0]);
    pass.setBindGroup(1, net);
    pass.setPipeline(pipeline);
    pass.dispatchWorkgroups(...groups);
    pass.end();
  };
  /** Cuts through the tail. */
  const snip = (x: number) => {
    const { at, joints } = pack.cut;
    joints.forEach(({ a, b }, k) => {
      if ((at[3 * a] - x) * (at[3 * b] - x) <= 0) {
        gpu.queue.writeBuffer(bonds, 4 * (bondWords * k + 5), new Float32Array([1, time]));
      }
    });
    cut = x;
  };
  /** Moves hammer or cutter, and sets off what they do as they arrive. */
  const work = (seconds: number, encoder: GPUCommandEncoder) => {
    // Between two blows a real drop has long come to rest: a whole one lies again as it did, one that cracks must
    // first be done with it.
    const over = !blow || time >= blow.start + dropBlow.lasts,
      whole = cut === undefined && torn === 0;
    if (!tool && next && ready() && !flown && (time >= until || (over && whole))) {
      until = Math.min(until, time);
      if (whole) {
        encoder.copyBufferToBuffer(rested, 0, cells, 0, cells.size);
      }
      // A tail is cut once, and a drop that is cracked through takes no more blows.
      if (next.tool === 'hammer' ? torn < crackedThrough : cut === undefined) {
        tool = { of: next.tool, x: next.x, moved: 0, done: false };
      }
      next = undefined;
    }
    if (!tool) {
      return;
    }
    tool.moved += seconds;
    if (tool.moved >= comes && !tool.done) {
      tool.done = true;
      tool.moved = comes;
      started = time;
      until = time + runs;
      owed = 0;
      if (tool.of === 'hammer') {
        blow = { start: time, force: current.grid.params.blow };
        listen.blow(since, blow.force / 8, 0);
      } else {
        snip(tool.x);
      }
    }
    // The hammer stays as long as it pushes.
    if (tool.done && tool.of === 'hammer' && blow && time < blow.start + dropBlow.lasts) {
      tool.moved = comes;
    }
    if (tool.moved > 2.4 * comes) {
      tool = undefined;
    }
  };
  /** Reads how much has torn by now, without holding up a frame for it. */
  const look = () => {
    const at = since,
      clock = time,
      of = drops;
    looked = since;
    looking = true;
    readWords(context, strips, [{ word: 0, count: glassStrips }])
      .then((read) => {
        if (of === drops && !disposed) {
          const areas = Array.from(new Uint32Array(read.buffer), (area) => area / 1000);
          torn = areas.reduce((sum, area) => sum + area, 0) / pack.all;
          if (torn > 0.985) {
            allTorn ??= clock;
          }
          listen.tear(since, { at, torn: areas.map((area) => area / dropCells) });
        }
      })
      .catch(() => {
        // The drop goes on without a sound, and its crumbs stay where they are.
      })
      .finally(() => (looking = false));
  };
  const advanceBy = (seconds: number, encoder: GPUCommandEncoder) => {
    if (fallen === undefined) {
      return 0;
    }
    fallen += seconds;
    if (!slowly() && cooled < beats) {
      if (fallen < dropTimes.falls) {
        return 0;
      }
      owed += seconds * beatsPerSecond;
      const due = Math.min(Math.floor(owed), slotsPerSubmit, beats - cooled);
      owed = Math.min(1, owed - due);
      if (due) {
        run(encoder, due, { keeps: 1 - quench.slow, beat: quench.beat });
        cooled += due;
      }
      return due;
    }
    if (slowly() && fallen < dropTimes.slowly) {
      return 0;
    }
    if (!ready()) {
      lifted = Math.min(1, lifted + seconds / dropTimes.lifts);
      if (slowly()) {
        balanced = balancing;
        return 0;
      }
      // All of it before the bench: a drop that is not in balance would tear by itself.
      const due = Math.min(
        slotsPerSubmit,
        balancing - balanced,
        Math.ceil((balancing * seconds) / (0.9 * dropTimes.lifts)),
      );
      if (due > 0) {
        run(encoder, due, { keeps: 1 - quench.calms, last: balanced === 0 });
        balanced += due;
        if (balanced >= balancing) {
          single(encoder, set.keep, Math.ceil(count / 64));
          encoder.copyBufferToBuffer(cells, 0, rested, 0, cells.size);
        }
      }
      return Math.max(0, due);
    }
    work(seconds, encoder);
    if (tool && !tool.done && torn > 0) {
      run(encoder, slotsPerSubmit, { keeps: 1 - quench.calms });
      return slotsPerSubmit;
    }
    if (cut !== undefined) {
      sinceCut += seconds;
    }
    if (!slowly() && allTorn !== undefined && time >= allTorn + parts) {
      if (flown < lands) {
        flight += seconds;
        const go = Math.min(fastest, current.grid.params.pace * Math.exp(hurries * flight)) * seconds,
          words = new ArrayBuffer(32);
        new Float32Array(words).set([slice, 1, 0, 0]);
        new Uint32Array(words, 16).set([count, pack.joints]);
        new Float32Array(words, 24).set([go, -glassDrop.head]);
        gpu.queue.writeBuffer(params, 0, words);
        single(encoder, set.fly, Math.ceil(count / 64));
        flown += go;
        stale = true;
      }
      return 0;
    }
    if (time >= until && allTorn === undefined) {
      return 0;
    }
    owed += (seconds * current.grid.params.pace) / slice;
    const due = Math.min(slotsPerSubmit, Math.floor(owed));
    owed = Math.min(1, owed - due);
    if (due) {
      run(encoder, due, { breaks: true });
      time += due * slice;
    }
    return due;
  };
  begin();
  const act = (of: 'drop' | 'hammer' | 'snip', x = cutAt) => {
    fallen ??= 0;
    if (of !== 'drop') {
      next = { tool: of, x };
    }
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      const poke = pokes.at(-1);
      if (!poke) {
        return;
      }
      if (fallen === undefined) {
        act('drop');
        return;
      }
      if (!ready()) {
        return;
      }
      const c = Math.cos(world.rotation),
        s = Math.sin(world.rotation),
        dx = (poke.x - world.x) / world.size,
        dy = (poke.y - world.y) / world.size,
        { x, y } = onDrop(c * dx + s * dy, s * dx - c * dy),
        [from, to] = dropStage.snips;
      // On the head it is the hammer, on the tail the cutter, and beside the drop nothing.
      if (Math.abs(x) < 9 && y > -8 && y < 18) {
        act('hammer');
      } else if (x > from - 2 && x < to + 5 && Math.abs(y) < 5) {
        act('snip', Math.min(to, Math.max(from, x)));
      }
    };
  };
  const state = (): DropReading['state'] => {
    if (fallen === undefined) {
      return 'hot';
    }
    if (slowly() ? fallen < dropTimes.slowly : cooled < beats) {
      return 'cools';
    }
    return !ready() ? 'lifts' : flown ? 'flies' : time < until ? 'cracks' : 'ready';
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
    get drop(): DropPicture {
      const down = tool ? Math.abs(tool.moved - comes) / comes : 1,
        over = down * down,
        wet = fallen !== undefined && !slowly() && fallen > dropTimes.falls;
      return {
        places,
        cells,
        count,
        inside,
        across,
        pose: dropPose(fallen ?? 0, lifted, slowly()),
        warmth:
          fallen === undefined
            ? quench.start
            : slowly()
              ? quench.water + (quench.start - quench.water) * Math.exp((-3.5 * fallen) / dropTimes.slowly)
              : undefined,
        hammer: tool?.of === 'hammer' ? 40 * over : 40,
        blades: tool?.of === 'snip' ? 26 * over : 26,
        cut: cut ?? tool?.x ?? cutAt,
        dropped: slowly() && cut !== undefined ? Math.min(1, 6 * Math.max(0, sinceCut - 0.1) ** 2) : 0,
        boils: wet
          ? Math.min(1, 4 * (fallen! - dropTimes.falls)) * Math.max(0, 1 - cooled / beats) ** 0.7
          : 0,
        flown,
        since,
        reading: {
          state: state(),
          slowly: slowly(),
          clock: started === undefined ? undefined : time - started + flown,
          push: flown ? 0 : pushOf(time),
          torn,
        },
        sounds: listen.sounds,
      };
    },
    fits: (other) => other.grid.solver === 'drop',
    update(to) {
      alive();
      const before = current.grid.params.slowly;
      current = to;
      if (before !== to.grid.params.slowly) {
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
      act(event === 'hammer' || event === 'snip' ? event : 'drop');
    },
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      const encoder = gpu.createCommandEncoder(),
        steps = advanceBy(seconds, encoder),
        counts = steps > 0 && time > 0 && !looking && since - looked >= 0.05;
      if (counts) {
        encoder.clearBuffer(strips);
        single(encoder, set.torn, Math.ceil(pack.joints / 64));
      }
      if (stale) {
        const [x, y, z] = dropNet.size;
        single(encoder, set.stir, x / 4, Math.ceil(y / 4), Math.ceil(z / 4));
        stale = false;
      }
      context.submit(encoder);
      if (counts) {
        look();
      }
      if (written?.torn !== torn || written.outputs !== outputs || written.offset !== offset) {
        const [nx, ny] = nodes();
        written = { torn, outputs, offset };
        gpu.queue.writeBuffer(outputs, 4 * offset, new Float32Array(nx * ny).fill(100 * torn));
      }
      return steps;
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
