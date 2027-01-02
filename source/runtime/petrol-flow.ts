import flowWgsl from '../fields/petrol-flow.wgsl?raw';
import roomWgsl from '../fields/wankel-room.wgsl?raw';
import { directSpray } from '../model/engine-injector-parts';
import { gasDoors, gasRooms, type PetrolFlowAsks } from '../model/gas-asks';
import {
  hotBulbCrown,
  hotBulbGrid,
  hotBulbKindles,
  hotBulbSpray,
  hotBulbWalls,
  hotBulbWords,
} from '../model/hot-bulb-parts';
import { boostGas, unboosted } from '../model/petrol-boost-parts';
import {
  headGrids,
  petrolCrown,
  petrolJets,
  petrolSpray,
  petrolWalls,
  petrolWords,
  exhaustSeen,
  type EngineShape,
} from '../model/petrol-parts';
import { wankelGrid, wankelPlug, wankelWalls, wankelWords } from '../model/wankel-parts';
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
const head_ = 36,
  roomWords = 8,
  roomsAt = head_ + gasDoors,
  words_ = roomsAt + gasRooms * roomWords;
/** Numbers that each tile sums up at the grid's `rows` (`SUMS` in the shader). */
export const sumWords = 4 * (2 * gasRooms + 3);
/** How many dots of gas there can be: a boosted engine shows far more of it. */
export const gasesOf = ({ boost }: EngineShape) => (boost === 'none' ? 1 : 2) * petrolFlow.gases;
/** Where an engine's fire starts, in head units; of the diesel only where its nozzle is. */
export const kindlesOf = ({ kind, roof }: EngineShape) =>
  kind === 'bulb' ? hotBulbKindles : kind === 'wankel' ? wankelPlug : ([0, roof - 0.03] as const);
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
export function petrolGrid(shape: EngineShape) {
  const { gear, kind, boost } = shape,
    head = headGrids[gear === 'pushrods' ? 'pushrods' : 'overhead'],
    bulbous = kind === 'bulb',
    /** A grid of the engine's own parts, where it has one. */
    own = boost !== 'none' ? boostGas(shape).grid : bulbous ? hotBulbGrid : kind === 'wankel' ? wankelGrid : undefined,
    size = own?.size ?? head.size,
    cells = size[0] * size[1],
    levels = [0, 1, 2, 3].map((k) => cells / 4 ** k),
    all = levels.reduce((sum, one) => sum + one),
    /** Planes of numbers, one after the other: the first five with their coarser levels; `seen` has a cell's four together,
     * as the picture reads them. */
    planes = Object.fromEntries(
      (
        [
          ['push', all], ['owes', all], ['open_x', all], ['open_y', all], ['room', all], ['sum', cells], ['way', cells], ['does', cells], ['speed', 2 * cells], ['carried', 2 * cells],
          ['still', 3 * cells], ['walls', cells], ['trails', 2 * cells], ['petrol', 2 * cells], ['burnt', 2 * cells], ['fire', 2 * cells], ['seen', 4 * cells], ['moved', kind === 'wankel' ? 4 * cells : boost === 'belt' ? 2 * cells : 0], ['rows', 0],
        ] as const
      ).map(([name], k, list) => [name, list.slice(0, k).reduce((sum, [, long]) => sum + long, 0)]),
    ) as Record<'push' | 'owes' | 'open_x' | 'open_y' | 'room' | 'sum' | 'way' | 'does' | 'speed' | 'carried' | 'still' | 'walls' | 'trails' | 'petrol' | 'burnt' | 'fire' | 'seen' | 'moved' | 'rows', number>; // prettier-ignore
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
function layWalls(shape: EngineShape, { size, cell, low, cells }: Grid) {
  const walls =
      shape.boost !== 'none' ? boostGas(shape).walls : shape.kind === 'bulb' ? (x: number, y: number) => hotBulbWalls(x, y, shape.chosen.width) : shape.kind === 'wankel' ? (x: number, y: number) => wankelWalls(x, y, false, shape.chosen.width) : (x: number, y: number) => petrolWalls(shape, x, y), // prettier-ignore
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
    entry +=
      k % size[0] || shape.boost !== 'none' || (shape.kind === 'wankel' && y + cell / 2 > 0) ? 0 : values[k]!;
    free += values[2 * cells + k]!;
  }
  return { values, entry: entry * cell, free: free / cells };
}

/** Of each level the tiles of eight by eight cells that have gas in them or beside them: x and y in tiles, 16 bits each. */
function layTiles({ values }: ReturnType<typeof layWalls>, { size, cells, levels }: Grid) {
  let [wide, high] = [...size] as [number, number],
    coarse: number[] = [],
    free = Uint8Array.from(
      { length: cells },
      (_, k) => +(values[k]! + values[cells + k]! + values[2 * cells + k]! > 0),
    );
  const tiles = levels.map((_, level) => {
    if (level === levels.length - 1) {
      coarse = layCoarsest(free, wide);
    }
    const across = Math.ceil(wide / 8),
      down = Math.ceil(high / 8),
      has = new Uint8Array(across * down),
      half = new Uint8Array((wide >> 1) * (high >> 1));
    free.forEach((one, k) => {
      if (one) {
        const [x, y] = [k % wide, Math.floor(k / wide)];
        // The faces beside it take its speed, and what lies between two cells reads both.
        for (const [dx, dy] of [
          [-2, -2],
          [2, -2],
          [-2, 2],
          [2, 2],
        ] as const) {
          const [i, j] = [Math.floor((x + dx) / 8), Math.floor((y + dy) / 8)];
          if (i >= 0 && j >= 0 && i < across && j < down) {
            has[j * across + i] = 1;
          }
        }
        half[(y >> 1) * (wide >> 1) + (x >> 1)] = 1;
      }
    });
    [free, wide, high] = [half, wide >> 1, high >> 1];
    return [...has.keys()].filter((k) => has[k]).map((k) => (k % across) + 65536 * Math.floor(k / across));
  });
  return { tiles, coarse };
}

/** Threads that share the coarsest level's cells. */
const threads = 240;
/** Of the coarsest level's cells with gas, those of one colour of the chessboard and then the other: where each is, and where
 * in this list its neighbours left, below, right and above are; the list's length for none. */
function layCoarsest(free: Uint8Array, wide: number) {
  const all = [...free.keys()].filter((k) => free[k]),
    colours = [0, 1].map((n) => all.filter((k) => ((k % wide) + Math.floor(k / wide)) % 2 === n)),
    half = threads * Math.ceil(Math.max(...colours.map((one) => one.length)) / threads),
    at = new Map(colours.flatMap((one, n) => one.map((k, m) => [k, n * half + m] as const))),
    list = Array.from({ length: 10 * half }, () => 0xffffffff);
  at.forEach((slot, k) => {
    const x = k % wide,
      near = [x > 0 ? k - 1 : -1, k - wide, x + 1 < wide ? k + 1 : -1, k + wide];
    [k, ...near.map((one) => at.get(one) ?? 2 * half)].forEach((v, n) => (list[5 * slot + n] = v));
  });
  return list;
}

/** Each engine's are worked out once for each exhaust that one sees of it. */
const laid = new Map<string, ReturnType<typeof layWalls> & ReturnType<typeof layTiles>>();
function wallsOf(shape: EngineShape, grid: Grid) {
  const key = `${shape.name} ${shape.kind} ${shape.boost} ${exhaustSeen(shape.chosen, shape.boost)}`,
    was = laid.get(key),
    walls = was ?? layWalls(shape, grid),
    all = was ?? { ...walls, ...layTiles(walls, grid) };
  laid.set(key, all);
  return all;
}

/** The gas in the engine's cut, with all that stands beside a boosted one. */
export async function createPetrolFlow(shared: WebGpuContext, shape: EngineShape) {
  const { gpu } = shared.device,
    gases = gasesOf(shape),
    { drops } = petrolFlow,
    grid_ = petrolGrid(shape),
    { size, cell, low, dense, cells, levels, crowds, planes } = grid_,
    { values, entry, free, tiles, coarse } = wallsOf(shape, grid_),
    boost = shape.boost === 'none' ? undefined : boostGas(shape),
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
        `const ROOMS = ${gasRooms}u; const CELLS = ${cells}u; const LEVEL = array<u32, 4>(${levels.map((_, k) => `${levels.slice(0, k).reduce((sum, one) => sum + one, 0)}u`).join(', ')});`,
        `const TILES = ${tiles[0]!.length}u; const TILE_AT = array<u32, 4>(${tiles.map((_, k) => `${tiles.slice(0, k).flat().length}u`).join(', ')});`,
        `const THREADS = ${threads}u; const HELD = ${coarse.length / 5}u; const COARSE_AT = ${tiles.flat().length}u;`,
        ...Object.entries(planes).map(([name, at]) => `const ${name.toUpperCase()} = ${at}u;`),
        `const CROWDS = ${crowds}u; const GASES = ${gases}u; const DROPS = ${drops}u; const DENSE = ${f(dense)};`,
        `const TRAIL = ${petrolFlow.trail}u; const MARK = ${petrolFlow.mark}; const MARK_LONG = ${petrolFlow.markLong};`,
        `const ENTRY = ${f(entry)}; const SPRAY = vec4f(${[...spray.at, ...spray.way].map(f).join(', ')});`,
        // How many of four tries find a free place, and how many dots there shall be.
        `const FILL = ${f(Math.min(1, (dense * free * cells * cell ** 2) / gases / (1 - (1 - (free * cells) / 64 / tiles[0]!.length) ** 4)))};`,
        boost ? boost.words : unboosted,
        // Set: s in which swirls calm down; how they smear.
        `const CALMS = 1.6; const COOLS = 0.6; const MIXES = 0.35; const SMEARS = 0.25; const SWEEPS = 96u; const GIVES = 1e-6;`,
        // Where a fire starts, and how far round it.
        `const KINDLES = vec3f(${[...kindlesOf(shape), Math.max(3.5 * cell, 0.05)].map(f).join(', ')});`,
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
      entries: [0, 1, 2, 3, 4, 5].map((binding) => ({
        binding,
        visibility: 4,
        buffer: { type: (['uniform', 'storage', 'storage', 'storage', 'storage', 'read-only-storage'] as const)[binding]! },
      })),
    }),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    over = (level: number) => tiles[level]!.length,
    smooth = [0, 1, 2].map((level) => [`smooth_${level}_0`, `smooth_${level}_1`]),
    /** How many workgroups each has. */
    kernels: Readonly<Record<string, number>> = {
      move_metal: 1,
      shape: over(0),
      ...Object.fromEntries([0, 1, 2].map((level) => [`halve_${level}`, over(level + 1)])),
      tally: over(0),
      settle: 1,
      carry: over(0),
      owe: over(0),
      ...Object.fromEntries(smooth.flatMap((names, level) => names.map((name) => [name, over(level)]))),
      ...Object.fromEntries([0, 1, 2].map((level) => [`coarser_${level}`, over(level + 1)])),
      ...Object.fromEntries([0, 1, 2].map((level) => [`finer_${level}`, over(level)])),
      coarsest: 1,
      begin: 1,
      weigh: over(0),
      turn_way: 1,
      head: over(0),
      try_way: over(0),
      how_far: 1,
      go_way: over(0),
      drive: over(0),
      slide: over(0),
      linger: over(0),
      count: Math.ceil(crowds / 64),
      ride: (gases + drops) / 64,
      trace: (gases + drops) / 64,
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
    // (The shader's `Now`, with a vector's room for what lies between its lists.)
    now = buffer(80 + 48 * gasRooms + 16 * Math.ceil(tiles[0]!.length / 2)),
    grid = buffer(4 * (planes.rows + sumWords * tiles[0]!.length)),
    list = new Uint32Array([...tiles.flat(), ...coarse]),
    listed = buffer(list.byteLength),
    tallies = buffer(8 * crowds),
    dots = buffer(petrolFlow.bytes * (gases + drops)),
    group = gpu.createBindGroup({
      layout,
      entries: [asked, now, grid, tallies, dots, listed].map((one, binding) => ({ binding, resource: { buffer: one } })),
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
  gpu.queue.writeBuffer(listed, 0, list);
  return {
    dots,
    gases,
    grid,
    /** How many tiles of the grid have gas. */
    tiles: tiles[0]!.length,
    now,
    /** On to this picture. Gives back the dm/s up to which its gas is shown as fast as it is. */
    step(encoder: GPUCommandEncoder, asks: PetrolFlowAsks) {
      // Never slower than its walls: the fastest that one gets in a turn at this pace, so that nothing pulses with it.
      const anew = asks.anew || !last,
        was = anew ? asks : last!,
        /** The way of the crank, or of a blower's rotors, from the last picture, the short way round. */
        crankTo = asks.crank ?? asks.rotor ?? 0,
        crankWas = was.crank ?? was.rotor,
        turns = crankWas === undefined ? 0 : Math.atan2(Math.sin(crankTo - crankWas), Math.cos(crankTo - crankWas)), // prettier-ignore
        follows = !anew && !asks.smeared && crankWas !== undefined && (asks.crank ?? asks.rotor) !== undefined, // prettier-ignore
        lobes = asks.rotor === undefined ? 0 : boost!.lobe * Math.abs(turns),
        calm = Math.max(petrolFlow.calm, asks.pace * reach, lobes / asks.seconds),
        rotor = shape.kind === 'wankel',
        /** The Wankel's crown is its shaft's angle, which begins again after 6 pi: the way back to the last is the short
         * one. Its apexes go half a dm for each radian. */
        from = rotor
          ? asks.crown -
            Math.atan2(Math.sin((asks.crown - was.crown) / 3), Math.cos((asks.crown - was.crown) / 3)) * 3
          : was.crown,
        fast = Math.max((rotor ? 0.5 : 1) * Math.abs(asks.crown - from), (shape.kind === 'bulb' ? 0.15 : 4) * Math.abs(asks.liftIn - was.liftIn), 4 * Math.abs(asks.liftOut - was.liftOut), 0.5 * lobes), // prettier-ignore
        /** The most that a fire gains, as a share of its room. */
        burns = Math.max(...asks.rooms.map(({ fire }, k) => fire - was.rooms[k]!.fire)),
        // Set: the share of its room that a fire may gain in a step, and the cells that a wall may cross. The Wankel's rotor, dear to ask, takes its apexes up to four; one
        // that jumps too far to be followed gets two, whatever it jumped.
        steps = anew
          ? 1
          : asks.smeared
            ? 2
            : Math.min(
                6,
                Math.max(
                  1,
                  Math.ceil(asks.seconds * 100),
                  Math.ceil(12 * burns),
                  Math.ceil(fast / cell / (rotor ? 4 : 1.5)),
                ),
              ),
        words = new Float32Array(words_);
      words.set([
        asks.seconds, steps, 0, +anew, from, asks.crown, was.liftIn, asks.liftIn, was.liftOut, asks.liftOut,
        Math.sin(asks.plate), Math.cos(asks.plate), asks.comes, asks.onward, asks.sprays, petrolFlow.exposure,
        asks.bang, asks.idles, asks.pumps, asks.choke, asks.soot, asks.life ?? 0, asks.throws ?? 0, calm,
        asks.jet.reach, asks.jet.speed, asks.jet.widens, asks.jet.drives,
        crankTo - turns, crankTo, follows ? turns / Math.max(asks.seconds, 1e-4) : 0, +follows,
        // Set: s in which the gas's picture comes up in the eye, and that long over the strokes where it sees their mean.
        asks.smeared ? 0.4 : 0.03, +(asks.smeared ?? false), 0, 0,
        ...asks.doors,
      ]); // prettier-ignore
      asks.rooms.forEach((room, k) => {
        words.set([room.gives, room.swells, room.fire, room.thin, room.burnt, room.outside, room.dense, room.heat], roomsAt + k * roomWords); // prettier-ignore
      });
      new Uint32Array(words.buffer)[2] = turn++;
      last = asks;
      gpu.queue.writeBuffer(asked, 0, words);
      // Each picture counts its steps from the start: how many there are changes, and the walls must end where they are.
      encoder.clearBuffer(now, 0, 4);
      const pass = encoder.beginComputePass(),
        run = (name: string) => {
          pass.setPipeline(pipelines[name]!);
          pass.dispatchWorkgroups(kernels[name]!);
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
      [asked, now, grid, tallies, dots, listed].forEach((one) => one.destroy());
    },
  };
}
export type PetrolFlow = Awaited<ReturnType<typeof createPetrolFlow>>;
