import flowWgsl from '../fields/petrol-flow.wgsl?raw';
import roomWgsl from '../fields/wankel-room.wgsl?raw';
import { directSpray } from '../model/engine-injector-parts';
import type { PetrolFlowAsks } from '../model/gas-asks';
import { hotBulbCrown, hotBulbGrid, hotBulbSpray, hotBulbWalls, hotBulbWords } from '../model/hot-bulb-parts';
import type { GasStore } from '../model/petrol-boost-parts';
import {
  headGrids,
  petrolCrown,
  petrolJets,
  petrolSpray,
  petrolWalls,
  petrolWords,
  type EngineShape,
} from '../model/petrol-parts';
import { wankelGrid, wankelWalls, wankelWords } from '../model/wankel-parts';
import type { WebGpuContext } from './webgpu-context';

/** The dots of the gas in the cut (fields/petrol-flow.wgsl). */
export const petrolFlow = {
  /** How many dots there can be, of gas and of petrol as drops. */
  gases: 9216,
  drops: 1024,
  /** Bytes of one `Dot`. */
  bytes: 144,
  /** Places of a trail, and s from one to the next; head units to the next at most. */
  trail: 12,
  mark: 0.011,
  markLong: 0.03,
  /** dm/s up to which gas is shown as fast as it is, or up to its walls' speed where that is more; faster only a little
   * more for each doubling (set). */
  calm: 3,
  /** Rounds of the push's solver in a step. */
  rounds: 4,
  /** s that the eye adds up. */
  exposure: 1 / 15,
} as const;
/** Numbers of `Asked` before its rooms, and of one of those; the rooms. The shader's `Asked` and `Room`. */
const head_ = 32,
  roomWords = 8,
  words_ = head_ + 6 * roomWords;
/** dm/s that gas is shown to go at, where `calm` is as fast as it is shown as it is. The shader's `shown`. */
export const seenSpeed = (fast: number, calm: number) =>
  fast <= calm ? fast : calm * (1 + Math.log(fast / calm));
/** dm that the wall gets at most for a radian of the crank. */
function reachOf(shape: EngineShape) {
  // The Wankel's apexes go half a dm for each radian of its shaft.
  if (shape.kind === 'wankel') {
    return 0.5;
  }
  const crown = shape.kind === 'bulb' ? hotBulbCrown : (angle: number) => petrolCrown(shape, angle),
    steps = 360,
    by = (2 * Math.PI) / steps;
  return Math.max(
    ...Array.from({ length: steps }, (_, k) => Math.abs(crown((k + 1) * by) - crown(k * by)) / by),
  );
}
/**
 * The grid of the gas in an engine's head, in head units (model/petrol-parts.ts): how many cells, where its corner is and
 * how wide a cell is, and dots to a square head unit of air as in the room. A long stroke needs room far below the head,
 * in coarser cells.
 */
export function petrolGrid({ gear, kind }: EngineShape, store?: GasStore) {
  const head = headGrids[gear === 'pushrods' ? 'pushrods' : 'overhead'],
    bulbous = kind === 'bulb',
    /** A grid of the engine's own parts, where it has one. */
    own = store?.grid ?? (bulbous ? hotBulbGrid : kind === 'wankel' ? wankelGrid : undefined),
    size = own?.size ?? head.size,
    cells = size[0] * size[1],
    levels = [0, 1, 2, 3].map((k) => cells / 4 ** k),
    all = levels.reduce((sum, one) => sum + one),
    /** Planes of numbers, one after the other: the first five with their coarser levels. */
    planes = Object.fromEntries(
      (
        [
          ['push', all], ['owes', all], ['open_x', all], ['open_y', all], ['room', all], ['sum', cells], ['way', cells], ['does', cells], ['speed', 2 * cells], ['carried', 2 * cells],
          ['still', 3 * cells], ['walls', cells], ['trails', 2 * cells], ['petrol', 2 * cells], ['burnt', 2 * cells], ['thick', cells], ['rows', 28 * size[1]], ['moved', kind === 'wankel' ? 4 * cells : 0], ['end', 0],
        ] as const
      ).map(([name], k, list) => [name, list.slice(0, k).reduce((sum, [, long]) => sum + long, 0)]),
    ) as Record<'push' | 'owes' | 'open_x' | 'open_y' | 'room' | 'sum' | 'way' | 'does' | 'speed' | 'carried' | 'still' | 'walls' | 'trails' | 'petrol' | 'burnt' | 'thick' | 'rows' | 'moved' | 'end', number>; // prettier-ignore
  return {
    size,
    low: own?.low ?? head.low,
    cell: own?.cell ?? head.cell,
    dense: own?.dense ?? head.dense,
    cells,
    levels,
    crowds: cells / 16,
    planes,
  };
}
type Grid = ReturnType<typeof petrolGrid>;

/** Of the walls: the open part of each cell's left and lower face, of the cell, and dm to them at its middle. */
function layWalls(shape: EngineShape, { size, cell, low, cells }: Grid, store?: GasStore) {
  const walls =
      store ? store.walls : shape.kind === 'bulb' ? hotBulbWalls : shape.kind === 'wankel' ? wankelWalls : (x: number, y: number) => petrolWalls(shape, x, y), // prettier-ignore
    values = new Float32Array(4 * cells),
    parts = [0, 1, 2, 3].map((n) => (n + 0.5) * 0.25 * cell);
  let entry = 0,
    free = 0;
  for (let k = 0; k < cells; k++) {
    const x = low[0] + cell * (k % size[0]),
      y = low[1] + cell * Math.floor(k / size[0]),
      middle = walls(x + cell / 2, y + cell / 2),
      // Only a cell near a wall needs a closer look.
      whole = Math.abs(middle) > 2.5 * cell ? +(middle < 0) : undefined,
      open = (at: (t: number, n: number) => readonly [number, number]) =>
        whole ?? parts.filter((t, n) => walls(...at(t, n)) < 0).length / 4;
    values[k] = open((t) => [x, y + t]);
    values[cells + k] = k < size[0] ? 0 : open((t) => [x + t, y]);
    values[2 * cells + k] = open((t, n) => [x + t, y + parts[(2 * n + 1) & 3]!]);
    values[3 * cells + k] = middle;
    // The Wankel's exhaust ends at the left edge too, above the middle: nothing comes in there.
    entry += k % size[0] || (shape.kind === 'wankel' && y + cell / 2 > 0) ? 0 : values[k]!;
    free += values[2 * cells + k]!;
  }
  return { values, entry: entry * cell, free: free / cells };
}

/** They never change, so each engine's are worked out once. */
const laid = new Map<string, ReturnType<typeof layWalls>>();
function wallsOf(shape: EngineShape, grid: Grid, store?: GasStore) {
  const key = `${shape.name} ${shape.kind} ${shape.boosted} ${!!store}`,
    walls = laid.get(key) ?? layWalls(shape, grid, store);
  laid.set(key, walls);
  return walls;
}

/** The gas in the engine's cut; with `store`, instead that in the tank of what boosts it. */
export async function createPetrolFlow(shared: WebGpuContext, shape: EngineShape, store?: GasStore) {
  const { gpu } = shared.device,
    gases = store ? 3072 : petrolFlow.gases,
    drops = store ? 64 : petrolFlow.drops,
    grid_ = petrolGrid(shape, store),
    { size, cell, low, dense, cells, levels, crowds, planes } = grid_,
    { values, entry, free } = wallsOf(shape, grid_, store),
    reach = reachOf(shape),
    spray =
      shape.kind === 'bulb' ? hotBulbSpray : shape.kind === 'direct' ? directSpray : petrolSpray,
    f = (value: number) => value.toFixed(5),
    module = gpu.createShaderModule({
      label: 'petrol-flow',
      code: [
        petrolWords(shape),
        petrolJets,
        hotBulbWords,
        wankelWords,
        roomWgsl,
        `const SIZE = vec2u(${size.join('u, ')}u); const LOW = vec2f(${low.map(f).join(', ')}); const CELL = ${f(cell)};`,
        `const CELLS = ${cells}u; const LEVEL = array<u32, 4>(${levels.map((_, k) => `${levels.slice(0, k).reduce((sum, one) => sum + one, 0)}u`).join(', ')});`,
        ...Object.entries(planes).map(([name, at]) => `const ${name.toUpperCase()} = ${at}u;`),
        `const CROWDS = ${crowds}u; const GASES = ${gases}u; const DROPS = ${drops}u; const DENSE = ${f(dense)};`,
        `const TRAIL = ${petrolFlow.trail}u; const MARK = ${petrolFlow.mark}; const MARK_LONG = ${petrolFlow.markLong};`,
        `const ENTRY = ${f(entry)}; const SPRAY = vec4f(${[...spray.at, ...spray.way].map(f).join(', ')});`,
        // How many of four tries find a free place, and how many dots there shall be.
        `const FILL = ${f(Math.min(1, (dense * free * cells * cell ** 2) / gases / (1 - (1 - free) ** 4)))};`,
        `const STORE = ${!!store}; const STORE_FROM = ${f(store?.from ?? 0)}; const STORE_TO = ${f(store?.to ?? 0)};`,
        // Set: s in which swirls calm down; how they smear.
        `const CALMS = 1.6; const MIXES = 0.35; const SMEARS = 0.25; const SWEEPS = 96u; const GIVES = 1e-4;`,
        // (A trace of give in each cell, or a sealed pocket that swells would have no answer.)
        // Set: how dots come, last and fade; how much petrol a drop gives to its cells.
        'const LEAST = 0.5; const COMES = 30.0; const FADES = 0.12; const DRIES = 40.0;',
        `fn hash(seed: u32) -> f32 {
  var x = seed * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32((x >> 22u) ^ x) / 4294967296.0;
}`,
        flowWgsl,
      ].join('\n'),
    }),
    layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3, 4].map((binding) => ({
        binding,
        visibility: 4,
        buffer: { type: binding ? 'storage' : 'uniform' },
      })),
    }),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    over = (level: number, half = 1) =>
      [size[0] / 8 / 2 ** level / half, size[1] / 8 / 2 ** level].map(Math.ceil),
    smooth = [0, 1, 2].map((level) => [`smooth_${level}_0`, `smooth_${level}_1`]),
    kernels: Readonly<Record<string, readonly number[]>> = {
      move_metal: [1],
      shape: over(0),
      halve_0: over(1),
      halve_1: over(2),
      halve_2: over(3),
      tally: [1],
      settle: [1],
      carry: over(0),
      owe: over(0),
      ...Object.fromEntries(smooth.flatMap((names, level) => names.map((name) => [name, over(level, 2)]))),
      ...Object.fromEntries([0, 1, 2].map((level) => [`coarser_${level}`, over(level + 1)])),
      ...Object.fromEntries([0, 1, 2].map((level) => [`finer_${level}`, over(level)])),
      coarsest: [1],
      begin: [1],
      weigh: [1, size[1]],
      turn_way: [1],
      head: over(0),
      try_way: [1, size[1]],
      how_far: [1],
      go_way: over(0),
      drive: over(0),
      slide: over(0),
      linger: over(0),
      count: [Math.ceil(crowds / 64)],
      ride: [(gases + drops) / 64],
      trace: [(gases + drops) / 64],
    },
    pipelines = Object.fromEntries(
      await Promise.all(
        Object.keys(kernels).map(
          async (name) =>
            [name, await gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint: name } })] as const,
        ),
      ),
    ), // prettier-ignore
    buffer = (bytes: number, usage = 0x80 | 0x04 | 0x08) => gpu.createBuffer({ size: bytes, usage }),
    asked = buffer(4 * words_, 0x40 | 0x08),
    now = buffer(176 + 8 * size[1]),
    grid = buffer(4 * planes.end),
    tallies = buffer(8 * crowds),
    dots = buffer(petrolFlow.bytes * (gases + drops)),
    group = gpu.createBindGroup({
      layout,
      entries: [asked, now, grid, tallies, dots].map((one, binding) => ({ binding, resource: { buffer: one } })),
    }),
    /** One round over all levels: down to the coarsest and up again, and on along what that proposes. */
    round = [
      ...[0, 1, 2].flatMap((level) => [...smooth[level]!, `coarser_${level}`]),
      'coarsest',
      ...[2, 1, 0].flatMap((level) => [`finer_${level}`, ...smooth[level]!.toReversed()]),
      'weigh', 'turn_way', 'head', 'try_way', 'how_far', 'go_way',
    ],
    step = [
      'move_metal', 'shape', 'halve_0', 'halve_1', 'halve_2', 'carry', 'tally', 'settle', 'owe', 'begin', ...Array.from({ length: petrolFlow.rounds }, () => round).flat(), 'drive', 'slide', 'count', 'ride',
    ]; // prettier-ignore
  let last: PetrolFlowAsks | undefined,
    turn = 0;
  gpu.queue.writeBuffer(grid, 4 * planes.still, values);
  return {
    dots,
    gases,
    grid,
    now,
    /** On to this picture. Gives back the dm/s up to which its gas is shown as fast as it is. */
    step(encoder: GPUCommandEncoder, asks: PetrolFlowAsks) {
      // Never slower than its walls: the fastest that one gets in a turn at this pace, so that nothing pulses with it.
      const calm = Math.max(petrolFlow.calm, asks.pace * reach),
        anew = asks.anew || !last,
        was = anew ? asks : last!,
        rotor = shape.kind === 'wankel',
        /** The Wankel's crown is its shaft's angle, which begins again after 6 pi: the way back to the last is the short
         * one. Its apexes go half a dm for each radian. */
        from = rotor
          ? asks.crown -
            Math.atan2(Math.sin((asks.crown - was.crown) / 3), Math.cos((asks.crown - was.crown) / 3)) * 3
          : was.crown,
        fast = Math.max((rotor ? 0.5 : 1) * Math.abs(asks.crown - from), (shape.kind === 'bulb' ? 0.15 : 4) * Math.abs(asks.liftIn - was.liftIn), 4 * Math.abs(asks.liftOut - was.liftOut)), // prettier-ignore
        // Set: the cells that a wall may cross in a step. The Wankel's rotor, dear to ask, takes its apexes up to four; one
        // that jumps too far to be followed gets two, whatever it jumped.
        steps = anew
          ? 1
          : asks.smeared
            ? 2
            : Math.min(
                6,
                Math.max(1, Math.ceil(asks.seconds * 100), Math.ceil(fast / cell / (rotor ? 4 : 1.5))),
              ),
        /** The crank's way from the last picture, the short way round. */
        crankTo = asks.crank ?? 0,
        turns = Math.atan2(Math.sin(crankTo - (was.crank ?? 0)), Math.cos(crankTo - (was.crank ?? 0))),
        words = new Float32Array(words_);
      words.set([
        asks.seconds, steps, 0, +anew, from, asks.crown, was.liftIn, asks.liftIn, was.liftOut, asks.liftOut,
        Math.sin(asks.plate), Math.cos(asks.plate), asks.comes, asks.onward, asks.sprays, petrolFlow.exposure,
        asks.bang, asks.idles, asks.pumps, asks.choke, asks.soot, asks.life ?? 0, asks.throws ?? 0, calm,
        asks.jet.reach, asks.jet.speed, asks.jet.widens, asks.jet.drives,
        crankTo - turns, crankTo, anew || asks.smeared ? 0 : turns / Math.max(asks.seconds, 1e-4), +(shape.kind === 'bulb' && !anew && !asks.smeared),
      ]); // prettier-ignore
      asks.rooms.forEach((room, k) => {
        words.set([room.gives, room.swells, ...room.fire, room.burnt, room.outside, room.dense, room.heat], head_ + k * roomWords); // prettier-ignore
      });
      new Uint32Array(words.buffer)[2] = turn++;
      last = asks;
      gpu.queue.writeBuffer(asked, 0, words);
      // Each picture counts its steps from the start: how many there are changes, and the walls must end where they are.
      encoder.clearBuffer(now, 0, 4);
      const pass = encoder.beginComputePass(),
        run = (name: string) => {
          const [wide, high = 1] = kernels[name]!;
          pass.setPipeline(pipelines[name]!);
          pass.dispatchWorkgroups(wide!, high);
        };
      pass.setBindGroup(0, group);
      for (let k = 0; k < steps; k++) {
        step.forEach(run);
      }
      run('linger');
      run('trace');
      pass.end();
      return calm;
    },
    dispose() {
      [asked, now, grid, tallies, dots].forEach((one) => one.destroy());
    },
  };
}
export type PetrolFlow = Awaited<ReturnType<typeof createPetrolFlow>>;
