import flowWgsl from '../fields/petrol-flow.wgsl?raw';
import roomWgsl from '../fields/wankel-room.wgsl?raw';
import { directSpray } from '../model/engine-injector-parts';
import { gasDoors, gasRooms, type PetrolFlowAsks } from '../model/gas-asks';
import { hotBulbCrown, hotBulbKindles, hotBulbSpray, hotBulbWords } from '../model/hot-bulb-parts';
import { boostGas, boostNumbers, boostWords } from '../model/petrol-boost-parts';
import { petrolCrown, petrolJets, petrolSpray, petrolWords, type EngineShape } from '../model/petrol-parts';
import { petrolGrid, threads, layWalls, type GasWalls } from '../model/petrol-walls';
import { wankelPlug, wankelWords } from '../model/wankel-parts';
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
  wallsAt = roomsAt + gasRooms * roomWords,
  words_ = wallsAt + 8;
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
/** The shader for the gas of an engine with these walls. Most of what the exhaust's pipes change are numbers that it is
 * told, so that their sliders need no other. */
export function petrolFlowShader(shape: EngineShape, { coarse }: GasWalls) {
  const gases = gasesOf(shape),
    { drops } = petrolFlow,
    { size, cell, low, dense, cells, levels, crowds, planes } = petrolGrid(shape),
    spray = shape.kind === 'bulb' ? hotBulbSpray : shape.kind === 'direct' ? directSpray : petrolSpray,
    f = (value: number) => value.toFixed(5);
  return [
    petrolWords(shape),
    petrolJets,
    hotBulbWords,
    wankelWords,
    roomWgsl,
    `const SIZE = vec2u(${size.join('u, ')}u); const LOW = vec2f(${low.map(f).join(', ')}); const CELL = ${f(cell)};`,
    `const ROOMS = ${gasRooms}u; const CELLS = ${cells}u; const LEVEL = array<u32, 4>(${levels.map((_, k) => `${levels.slice(0, k).reduce((sum, one) => sum + one, 0)}u`).join(', ')});`,
    `const THREADS = ${threads}u; const HELD = ${coarse.length / 5}u;`,
    ...Object.entries(planes).map(([name, at]) => `const ${name.toUpperCase()} = ${at}u;`),
    `const CROWDS = ${crowds}u; const GASES = ${gases}u; const DROPS = ${drops}u; const DENSE = ${f(dense)};`,
    `const TRAIL = ${petrolFlow.trail}u; const MARK = ${petrolFlow.mark}; const MARK_LONG = ${petrolFlow.markLong};`,
    `const SPRAY = vec4f(${[...spray.at, ...spray.way].map(f).join(', ')});`,
    boostWords(shape),
    // Set: s in which swirls calm down; how they smear.
    `const CALMS = 1.6; const COOLS = 0.6; const MIXES = 0.35; const SMEARS = 0.25; const SWEEPS = 96u;`,
    // Where a fire starts, and how far round it.
    `const KINDLES = vec3f(${[...kindlesOf(shape), Math.max(3.5 * cell, 0.05)].map(f).join(', ')});`,
    // Set: how dots come, last and fade; how much petrol a drop gives to its cells.
    'const LEAST = 0.5; const COMES = 30.0; const FADES = 0.12; const DRIES = 40.0;',
    `fn hash(seed: u32) -> f32 {
  var x = seed * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32((x >> 22u) ^ x) / 4294967296.0;
}`,
    flowWgsl,
  ].join('\n');
}

/** The gas in the engine's cut, with all that stands beside a boosted one. */
export async function createPetrolFlow(shared: WebGpuContext, shape: EngineShape, first = layWalls(shape)) {
  const { gpu } = shared.device,
    gases = gasesOf(shape),
    { drops } = petrolFlow,
    { cell, dense, cells, crowds, planes } = petrolGrid(shape),
    code = petrolFlowShader(shape, first),
    lobe = shape.boost === 'none' ? 0 : boostGas(shape).lobe,
    reach = reachOf(shape),
    module = gpu.createShaderModule({
      label: 'petrol-flow',
      code,
    }),
    layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3, 4, 5, 6].map((binding) => ({
        binding,
        visibility: 4,
        buffer: { type: (['uniform', 'storage', 'storage', 'storage', 'storage', 'read-only-storage', 'uniform'] as const)[binding]! },
      })),
    }),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    /** One for each tile of a level that is worked on. */
    over = (level: number) => () => worked[level]!.length,
    once = () => 1,
    smooth = [0, 1, 2].map((level) => [`smooth_${level}_0`, `smooth_${level}_1`]),
    /** How many workgroups each has. */
    kernels: Readonly<Record<string, () => number>> = {
      move_metal: once,
      shape: over(0),
      ...Object.fromEntries([0, 1, 2].map((level) => [`halve_${level}`, over(level + 1)])),
      tally: over(0),
      settle: once,
      carry: over(0),
      owe: over(0),
      ...Object.fromEntries(smooth.flatMap((names, level) => names.map((name) => [name, over(level)]))),
      ...Object.fromEntries([0, 1, 2].map((level) => [`coarser_${level}`, over(level + 1)])),
      ...Object.fromEntries([0, 1, 2].map((level) => [`finer_${level}`, over(level)])),
      coarsest: once,
      begin: once,
      weigh: over(0),
      turn_way: once,
      head: over(0),
      try_way: over(0),
      how_far: once,
      go_way: over(0),
      drive: over(0),
      slide: over(0),
      linger: over(0),
      count: () => Math.ceil(crowds / 64),
      ride: () => (gases + drops) / 64,
      trace: () => (gases + drops) / 64,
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
    now = buffer(80 + 48 * gasRooms + (8 * cells) / 64),
    grid = buffer(4 * (planes.rows + (sumWords * cells) / 64)),
    /** Room for every tile of all levels: other walls of the same grid leave others free. */
    listed = buffer(4 * ((2 * cells) / 64 + first.coarse.length)),
    boosted = buffer(4 * 60, 0x40 | 0x08),
    tallies = buffer(8 * crowds),
    dots = buffer(petrolFlow.bytes * (gases + drops)),
    group = gpu.createBindGroup({
      layout,
      entries: [asked, now, grid, tallies, dots, listed, boosted].map((one, binding) => ({ binding, resource: { buffer: one } })),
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
    turn = 0,
    walls = first,
    /** Of each level the tiles that are worked on. After other walls came, those that lost their gas are, too, for one
     * picture, so that nothing stays of it. */
    worked = first.tiles,
    emptied = false,
    /** The end of `Asked`. */
    told: ArrayBuffer;
  const list = (tiles: GasWalls['tiles']) => {
      worked = tiles;
      emptied = false;
      const { entry, free, coarse } = walls,
        starts = tiles.map((_, k) => tiles.slice(0, k).reduce((sum, one) => sum + one.length, 0)),
        all = new Uint32Array([...tiles.flat(), ...coarse]),
        count = tiles[0]!.length,
        // How many of four tries find a free place, and how many dots there shall be.
        fill = (dense * free * cells * cell ** 2) / gases / (1 - (1 - (free * cells) / 64 / count) ** 4);
      told = new ArrayBuffer(4 * 8);
      new Uint32Array(told).set([...starts, count, all.length - coarse.length]);
      new Float32Array(told).set([entry, Math.min(1, fill)], 6);
      gpu.queue.writeBuffer(listed, 0, all);
    },
    /** Puts other walls round the gas, which goes on between them. */
    lay = (next: GasWalls, of: EngineShape) => {
      walls = next;
      gpu.queue.writeBuffer(grid, 4 * planes.still, next.values);
      gpu.queue.writeBuffer(boosted, 0, boostNumbers(of));
      list(next.tiles.map((one, k) => [...new Set([...one, ...worked[k]!])]));
    };
  lay(first, shape);
  return {
    code,
    lay,
    boosted,
    dots,
    gases,
    grid,
    /** How many tiles of the grid have gas. */
    get tiles() {
      return walls.tiles[0]!.length;
    },
    now,
    /** On to this picture. Gives back the dm/s up to which its gas is shown as fast as it is. */
    step(encoder: GPUCommandEncoder, asks: PetrolFlowAsks) {
      if (emptied && worked !== walls.tiles) {
        list(walls.tiles);
      }
      emptied = true;
      // Never slower than its walls: the fastest that one gets in a turn at this pace, so that nothing pulses with it.
      const anew = asks.anew || !last,
        was = anew ? asks : last!,
        /** The way of the crank, or of a blower's rotors, from the last picture, the short way round. */
        crankTo = asks.crank ?? asks.rotor ?? 0,
        crankWas = was.crank ?? was.rotor,
        turns = crankWas === undefined ? 0 : Math.atan2(Math.sin(crankTo - crankWas), Math.cos(crankTo - crankWas)), // prettier-ignore
        follows = !anew && !asks.smeared && crankWas !== undefined && (asks.crank ?? asks.rotor) !== undefined, // prettier-ignore
        lobes = asks.rotor === undefined ? 0 : lobe * Math.abs(turns),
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
      new Uint8Array(words.buffer).set(new Uint8Array(told), 4 * wallsAt);
      last = asks;
      gpu.queue.writeBuffer(asked, 0, words);
      // Each picture counts its steps from the start: how many there are changes, and the walls must end where they are.
      encoder.clearBuffer(now, 0, 4);
      const pass = encoder.beginComputePass(),
        run = (name: string) => {
          pass.setPipeline(pipelines[name]!);
          pass.dispatchWorkgroups(kernels[name]!());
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
      [asked, now, grid, tallies, dots, listed, boosted].forEach((one) => one.destroy());
    },
  };
}
export type PetrolFlow = Awaited<ReturnType<typeof createPetrolFlow>>;
