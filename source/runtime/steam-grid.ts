import shapesWgsl from '../fields/steam-shapes.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { locoSizes } from '../model/loco-sizes';
import { malletHill, malletStep } from '../model/mallet';
import { malletBoiler, waterCells } from '../model/mallet-boiler';
import { coalThrow, createSteamRun, metalWords, puffs, samples, steamStrips } from '../model/steam-run';
import { steamNames, type SteamState } from '../model/steam-scene';
import { steamFrame } from '../model/steam-view';
import type { GridAdapter } from './grid-webgpu';
import { createMalletChip } from './mallet-chip';
import type { WebGpuContext } from './webgpu-context';

/** What draws the locomotive (runtime/field-steam.ts). Borrowed until the grid's next advance. */
export type SteamPicture = Readonly<{
  /** `Machine`: all live numbers. */
  machine: GPUBuffer;
  /**
   * Steam along its way, `SAMPLES` places for each of `STRIP_…`: bar, °C, the part that is no mist; then for the whole strip
   * its kg in the first sample, and for pipes the m/s in the second.
   */
  seen: GPUBuffer;
  /** °C of the near cylinders' metal: both bores from the end away from the wheels, then both faces of each piston. */
  film: GPUBuffer;
  /** The chimney's last puffs: kg a second, °C, kg of fresh coal, m of the line where the train was. */
  puffs: GPUBuffer;
  /** Scene seconds, for what is only drawn. */
  since: number;
  /** Engine's s, and m of the line where the train is: those of `machine` and `seen`. */
  moment: Readonly<{ time: number; place: number }>;
  /** Another number whenever the machine is not as it was. */
  changes: number;
}>;
/** What instruments, tasks and sounds go by: renewed some twenty times a second, so nothing that moves may follow it. */
export type SteamLook = SteamState &
  Readonly<{ /** s that `reading` is behind what the chip was given. */ late: number }>;

const number = (value: number) => `${Math.fround(value).toExponential(8)}f`,
  list = (values: readonly number[]) => `vec4f(${values.map(number).join(', ')})`,
  { ways, firebox } = locoSizes,
  /** The share of its length at which a place on or beside a pipe is. */
  along = (name: 'dry' | 'live' | 'receiver' | 'exhaust') => {
    const way = ways[name],
      long = way.slice(1).map((to, k) => Math.hypot(...to.map((value, n) => value - way[k][n]))),
      whole = long.reduce((sum, one) => sum + one, 0);
    let from = 0;
    return `fn along_${name}(q: vec3f) -> f32 {
  var best = vec2f(1e9, 0.0);
${long
  .map((one, k) => {
    const line = `  best = nearer(best, q, LOCO_WAYS_${name.toUpperCase()}_${k}, LOCO_WAYS_${name.toUpperCase()}_${k + 1}, ${number(from / whole)}, ${number(one / whole)});`;
    from += one;
    return line;
  })
  .join('\n')}
  return best.y;
}`;
  };
/** m along a pipe's way. */
const longOf = (way: readonly (readonly number[])[]) =>
  way.slice(1).reduce((sum, to, k) => sum + Math.hypot(...to.map((value, n) => value - way[k][n])), 0);
/** What the picture's shaders are given in front of themselves. */
export const steamPictureConstants = [
  ...Object.entries({
    SAMPLES: samples,
    PUFFS: puffs.count,
    WATER_CELLS: waterCells,
    ...Object.fromEntries(steamStrips.map((name, k) => [`STRIP_${name.toUpperCase()}`, k])),
  }).map(([name, value]) => `const ${name} = ${value}i;`),
  ...Object.entries({
    PUFF_TIME: puffs.every,
    DRY_LONG: longOf(ways.dry),
    LIVE_LONG: longOf(ways.live),
    RECEIVER_LONG: longOf(ways.receiver),
    EXHAUST_LONG: longOf(ways.exhaust),
    HILL_LONG: malletHill.length,
    STEEPEST: malletHill.steepest,
    EVENS: malletHill.evens,
    // Of the boiler, for the whole grate.
    TUBES: malletBoiler.tubes,
    DRAWS: malletBoiler.draws,
    CHIMNEY: malletBoiler.chimney,
    CHOKES_AIR: malletBoiler.chokes * firebox.area,
    SHOVEL: coalThrow,
    /** Set: m that the bed is drawn higher for each kilogram. */
    BED_RISES: 0.00027,
  }).map(([name, value]) => `const ${name} = ${number(value)};`),
  `const HILL_UP = ${list(malletHill.up)};`,
  `const HILL_DOWN = ${list(malletHill.down)};`,
  `struct Machine {
  ${steamNames.map((name) => `${name}: f32`).join(', ')},
  waves: array<f32, WATER_CELLS>,
}`,
  shapesWgsl,
].join('\n');
/** The same for the sawn pipes: where along its way a place on one is. */
export const steamWaysWgsl = `fn nearer(best: vec2f, q: vec3f, a: vec3f, b: vec3f, from_: f32, long: f32) -> vec2f {
  let way = b - a;
  let t = clamp(dot(q - a, way) / dot(way, way), 0.0, 1.0);
  let far = length(q - a - way * t);
  return select(best, vec2f(far, from_ + long * t), far < best.x);
}
${(['dry', 'live', 'receiver', 'exhaust'] as const).map(along).join('\n')}`;

/** A slice of the grid: one step of the engine. */
const slice = malletStep,
  /** Slices a picture takes at most; beyond, the scene falls behind. */
  mostSlices = 285,
  /** s that the chip may be behind before the scene waits for it: more than the pictures that a browser has under way at once. */
  mostLate = 0.4;

/** The locomotive as a grid. The chip runs steam, wheels and train (runtime/mallet-chip.ts); model/steam-run.ts makes of its answers what picture and instruments show. */
export async function createSteamAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    chip = await createMalletChip(gpu),
    create = (params: GridFieldObject['grid']['params']) =>
      createSteamRun(params, (setup) => chip.start(setup)),
    // GPUBufferUsage: 0x80 storage, 0x08 copy target, 0x04 copy source.
    [machine, seen, film, ring] = [
      steamNames.length + waterCells,
      4 * samples * steamStrips.length,
      2 * metalWords,
      4 * puffs.count,
    ].map((words) => gpu.createBuffer({ size: 4 * words, usage: 0x8c })),
    values = new Float32Array(steamFrame.wide * steamFrame.high);
  let current = node,
    disposed = false,
    run = create(node.grid.params),
    time = 0,
    since = 0,
    owed = 0,
    /** ms at which the engine was last run. */
    ran = performance.now(),
    /** Rises with every change of the machine. */
    changes = 0,
    /** The chip has not been told yet. */
    fresh = true;
  const alive = () => {
      if (disposed) {
        throw Error(`Grid '${node.id}' is disposed`);
      }
    },
    show = () => {
      gpu.queue.writeBuffer(machine, 0, run.machine);
      gpu.queue.writeBuffer(seen, 0, run.seen);
      gpu.queue.writeBuffer(film, 0, run.metal);
      gpu.queue.writeBuffer(ring, 0, run.ring);
      run.nodes(values);
      fresh = false;
      changes++;
    };
  const preparePokes: GridAdapter['preparePokes'] = (pokes) => {
    alive();
    return () => {
      if (pokes.length) {
        run.go();
      }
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
      return {
        machine,
        seen,
        film,
        puffs: ring,
        since,
        moment: run.moment,
        changes,
      };
    },
    get steamLook() {
      return { ...run.state, late: Math.max(0, time - run.state.reading.time) };
    },
    fits: ({ grid }) => grid.solver === 'steam',
    update(next) {
      alive();
      // Opening the steam by hand sets it off too.
      const { ownThrottle, throttle } = next.grid.params;
      if (ownThrottle && throttle > current.grid.params.throttle) {
        run.go();
      }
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
      if (event === 'coal') {
        run.coal();
      }
      if (event === 'go' || event === 'coal') {
        run.go();
      }
    },
    restart() {
      alive();
      time = since = owed = 0;
      run = create(current.grid.params);
      fresh = true;
    },
    advance(seconds, outputs, offset) {
      alive();
      owed = run.state.goes ? owed + seconds / slice : 0;
      const slices = run.engine.late < mostLate ? Math.min(mostSlices, Math.floor(owed)) : 0;
      owed = Math.min(1, owed - slices);
      // Smoke and fire keep to the engine's time, also where it falls behind.
      since += run.state.goes ? slices * slice : seconds;
      if (slices) {
        const now = performance.now();
        // Bounded, for the first picture after a rest.
        run.run(current.grid.params, slices * slice, Math.max(0.005, Math.min(0.034, (now - ran) / 1000)));
        ran = now;
        time += slices * slice;
      }
      if (slices || fresh) {
        show();
      }
      gpu.queue.writeBuffer(outputs, 4 * offset, values);
      return slices;
    },
    body: () => undefined,
    inspect() {
      throw Error('The locomotive keeps no state on the chip');
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        context.deferCleanup(() => chip.dispose());
        context.deferCleanup(() => [machine, seen, film, ring].forEach((item) => item.destroy()));
      }
    },
  };
}
