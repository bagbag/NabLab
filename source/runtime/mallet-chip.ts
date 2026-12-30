import malletWgsl from '../fields/mallet.wgsl?raw';
import cylinderWgsl from '../fields/steam-cylinder.wgsl?raw';
import { pistonAt } from '../model/engine-crank';
import { wallsOf, type SteamReservoir } from '../model/line-engine';
import { locoSizes } from '../model/loco-sizes';
import { layLocoSteam, locoSteam, locoUnits } from '../model/loco-steam';
import {
  beatStep,
  blockGrip,
  mallet,
  malletBeats,
  malletHill,
  malletMarks,
  malletReads,
  malletSlope,
  malletStep,
  malletTurns,
  usualMalletSetup,
  type MalletSetup,
} from '../model/mallet';
import { createMalletBoiler } from '../model/mallet-boiler';
import { createMalletCrew, type MalletHands } from '../model/mallet-crew';
import { railGrip } from '../model/rail-grip';
import { iron, lagging, steamFlow, wets } from '../model/steam-facts';
import { cpSteam, drySteam, innerOf, looks, saturated, stiffOf } from '../model/steam-state';
import {
  chipCounts,
  chipSizes,
  cylinderWords,
  lineFill,
  lineTable,
  steamLineWgsl,
  steamStateWgsl,
} from './steam-line-chip';

/**
 * The Mallet with its steam on the graphics chip (fields/mallet.wgsl): gas, valves, metal, cranks, grip and train, each picture
 * one dispatch of one workgroup. The chip answers a picture late. What needs no more than that stays here and runs with the
 * answer: boiler, fire and water, crew, means, and all sums, in 64 bits.
 */
/** s of one dispatch at most: two pictures of a slow screen. */
const longest = 0.034,
  floor = drySteam.floor,
  holdsOf = ({ density, pressure }: SteamReservoir) => [
    density,
    pressure,
    innerOf(density, pressure) + pressure / density - floor,
    stiffOf(density, pressure),
  ];

/** Shader, table and first state for a setup, and where in the state what stands. */
export function malletTable(setup: MalletSetup) {
  const way = layLocoSteam(setup.angles),
    { parts, live, air, laid, opens, pipes: runs, linings, warmths, valves, areas, fill } = way,
    table = lineTable(parts.pipes, parts.openings, [live, air]),
    { slices, laid: rooms } = table,
    { reduces } = locoSteam,
    hoops = laid[0].its.slices,
    each = hoops + 6,
    plates = 4 * each,
    count = rooms.length,
    logs = Math.ceil(longest / malletStep / beatStep) + 1,
    wide = Math.max(256, 32 * Math.ceil(slices / 32)),
    exhaust = rooms[runs.exhaust],
    /** Which pipes have a wall of their own, with °C at the start. */
    walls = [
      ...linings.map(({ room, celsius, thin = false }) => ({ pipe: room.at, room, celsius, thin })),
      ...laid.flatMap(({ its, chest, under }, k) => {
        const [, chestWarm, underWarm] = warmths[k >> 1];
        return [
          { pipe: chest, room: its.chest, celsius: chestWarm, thin: false },
          { pipe: under, room: its.under, celsius: underWarm, thin: false },
        ];
      }),
    ],
    lined = new Float32Array(4 * count),
    cylinders = new Float32Array(20 * laid.length),
    code = [
      table.constants,
      chipCounts({
        CYLINDERS: laid.length,
        HOOPS: hoops,
        WIDE_GROUP: wide,
        REGULATOR: opens.regulator,
        REDUCER: opens.reducer,
        JOINS: opens.joins[0],
        PARTS: opens.parts[0],
        NOZZLE: opens.nozzle,
        RECEIVER: runs.receiver,
        EXHAUST_LAST: exhaust.first + exhaust.count - 1,
        TURNS: malletTurns,
        LOGS: logs,
        MARKS: malletMarks,
        GEAR_TURNS: valves.turns,
        GEAR_LEVERS: valves.levers,
      }),
      `const BEAT_STEPS = ${beatStep}u;`,
      chipSizes({
        PI: Math.PI,
        ROUND: 2 * Math.PI,
        SLOW: malletStep,
        STEP: malletStep / malletTurns,
        AIR: holdsOf(air),
        CP_STEAM: cpSteam,
        WETS: wets,
        LAGGING: lagging,
        CONDUCTS: iron.conducts,
        HOLDS: iron.holds,
        CONDUCTS_STEAM: steamFlow.conducts,
        TOUGH: steamFlow.tough,
        COCK: locoSizes.steam.cock,
        REDUCES_AREA: reduces.area,
        REDUCES_FADES: reduces.fades,
        REDUCES_TURNS: reduces.turns,
        REDUCES_FALLS: reduces.falls,
        JOIN_AREA: areas.joins,
        PART_AREA: areas.parts,
        WHEEL: locoSizes.wheels.driver,
        DRIVEN: mallet.driven,
        INERTIA: mallet.inertia,
        SLIDES: mallet.slides,
        RINGS: mallet.rings,
        BEARINGS: mallet.bearings,
        STICKS: mallet.sticks,
        BLOCKS: mallet.blocks[0],
        WIND: mallet.air,
        HILL_LONG: malletHill.length,
        GRIP_STEEP: mallet.steep,
        GRIP_SLOW: railGrip.slow,
        GRIP_FIRM: railGrip.bare.firm,
        GRIP_SLIDES: railGrip.bare.slides,
        GRIP_BY: railGrip.bare.by,
        GRIP_SANDED: railGrip.sand.most,
        GRIP_FALLS: [railGrip.bare.falls, railGrip.sand.falls],
      }),
      steamStateWgsl,
      steamLineWgsl,
      cylinderWgsl,
      malletWgsl,
    ].join('\n');
  walls.forEach(({ pipe, room, thin }) =>
    lined.set([room.across, wallsOf(room) / room.slices, +thin, 0], 4 * pipe),
  );
  laid.forEach((one, k) => cylinders.set(cylinderWords(one), 20 * k));
  const lists = [table.pipes, lined, cylinders, table.holes, table.areas, table.owner, ...valves.table],
    words = new Uint8Array(lists.reduce((sum, { length }) => sum + 4 * length, 0));
  let at = 0;
  for (const list of lists) {
    const from = list instanceof Float64Array ? Float32Array.from(list) : list;
    words.set(new Uint8Array(from.buffer, from.byteOffset, from.byteLength), at);
    at += from.byteLength;
  }
  // The state's words, as `State` lays them out.
  let end = 0;
  const lay = (size: number) => (end += size) - size,
    places = {
      held: lay(4 * slices),
      gas: lay(4 * slices),
      lining: lay(4 * slices),
      heats: lay(4 * slices),
      metal: lay(8 * plates),
      films: lay(4 * plates),
      stands: lay(4 * count),
      passed: lay(4 * parts.openings.length),
      wheels: lay(16),
      train: lay(4),
      other: lay(4),
      log: lay(4 * logs),
      marks: lay(4 * malletMarks),
    },
    state = new Float32Array(4 * Math.ceil(end / 4)),
    filled = lineFill(table, fill, innerOf(fill.density, fill.pressure) - floor);
  state.set(filled.held, places.held);
  state.set(filled.gas, places.gas);
  state.set(filled.stands, places.stands);
  for (const { pipe, celsius } of walls) {
    const { first, count: own } = rooms[pipe];
    state.fill(celsius, places.lining + 4 * first, places.lining + 4 * (first + own));
  }
  for (let k = 0; k < 4; k++) {
    state.fill(warmths[k >> 1][0], places.metal + 8 * each * k, places.metal + 8 * each * (k + 1));
  }
  for (let u = 0; u < 2; u++) {
    state.set([setup.angles[u], 0, 1, 0, 0, 0, -1, 0], places.wheels + 8 * u);
  }
  state.set([0, setup.place, 0, 0], places.train);
  state[places.other] = 1;
  return {
    way,
    metres: rooms.map((_, k) => lined[4 * k + 1]),
    table: words,
    line: table,
    code,
    state,
    places,
    slices,
    hoops,
    each,
    wide,
    logs,
  };
}

/** `later` sends a picture's steps off: the chip works on them beside a drawing that was sent before, and in turn with one that comes after. */
export async function createMalletChip(
  gpu: GPUDevice,
  later: (send: () => void) => void = (send) => void setTimeout(send),
) {
  const pipeline = await gpu.createComputePipelineAsync({
    layout: 'auto',
    compute: {
      module: gpu.createShaderModule({ code: malletTable(usualMalletSetup).code }),
      entryPoint: 'mallet',
    },
  });
  let engine: ChipMallet | undefined;
  return {
    /** An engine as `setup` has it, in place of the last one. */
    start(setup: MalletSetup = usualMalletSetup) {
      engine?.dispose();
      return (engine = startMallet(gpu, pipeline, setup, later));
    },
    dispose: () => engine?.dispose(),
  };
}
function startMallet(
  gpu: GPUDevice,
  pipeline: GPUComputePipeline,
  setup: MalletSetup,
  later: (send: () => void) => void,
) {
  const its = mallet,
    chip = malletTable(setup),
    { way, places } = chip,
    { laid, opens, pipes, valveAt } = way,
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x08 copy target, 0x04 copy source, 0x01 to be read here.
    table = gpu.createBuffer({ size: chip.table.byteLength, usage: 0x88 }),
    state = gpu.createBuffer({ size: chip.state.byteLength, usage: 0x8c }),
    uniform = gpu.createBuffer({ size: 96, usage: 0x48 }),
    group = gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [uniform, table, state].map((buffer, binding) => ({ binding, resource: { buffer } })),
    }),
    spare: GPUBuffer[] = [],
    /** The state as the chip last told it. */
    last = Float32Array.from(chip.state),
    part = (from: number, size: number) => last.subarray(from, from + size);
  gpu.queue.writeBuffer(table, 0, chip.table);
  gpu.queue.writeBuffer(state, 0, chip.state);

  const hands: MalletHands = {
      throttle: 0,
      lever: 1,
      front: 0,
      brake: 0,
      sandRear: 0,
      sandFront: 0,
      drains: 0,
      damper: 1,
      blower: 0,
      injector: 0,
      whistle: 0,
      stoker: 0,
      boost: 0,
      superheat: 1,
    },
    mine = new Set<keyof MalletHands>(),
    crew = createMalletCrew(),
    boiler = createMalletBoiler(setup),
    /** All that the picture and the gauges take of the steam. */
    column = () => new Float32Array(chip.slices),
    line = {
      pipes: chip.line.laid.map(({ first, area, slice, now, long }) => ({
        first,
        area,
        slice,
        now,
        long,
        push: 0,
        work: 0,
      })),
      flows: way.parts.openings.map(() => ({ mass: 0, heat: 0, push: 0 })),
      mass: column(),
      density: column(),
      speed: column(),
      pressure: column(),
      room: column(),
      /** kg and J in all pipes. */
      total() {
        const sum = { mass: 0, heat: 0 };
        for (const { first, now } of line.pipes) {
          for (let i = first; i < first + now; i++) {
            sum.mass += last[places.held + 4 * i];
            sum.heat += last[places.held + 4 * i + 2] + floor * last[places.held + 4 * i];
          }
        }
        return sum;
      },
    },
    cylinders = laid.map(({ rooms, chest, under, opens: own, faces, its: sizes }, k) => {
      const wall = (n: number, metres: number) => ({
          metres,
          celsius: part(places.metal + 8 * (chip.each * k + n), 8),
          get film() {
            return last[places.films + 4 * (chip.each * k + n)];
          },
        }),
        rings = Array.from({ length: chip.hoops }, (_, n) =>
          wall(n, (Math.PI * sizes.bore * sizes.stroke) / chip.hoops),
        ),
        covers = [0, 1].map((side) => [0, 1].map((n) => wall(chip.hoops + 2 * side + n, faces[side]))),
        ports = [0, 1].map((side) => wall(chip.hoops + 4 + side, sizes.portWalls)),
        ends = [...covers.flat(), ...ports];
      return {
        rooms,
        chest,
        under,
        opens: own,
        rings,
        covers,
        ports,
        walls: [...rings, ...ends],
        /** Since the start: J that the steam gave to the metal, kg and J of water through the cocks. */
        sums: { metal: 0, water: 0, waterHeat: 0 },
        water: () => ends.reduce((sum, { film, metres }) => sum + film * metres, 0),
        work: () => line.pipes[rooms[0]].work + line.pipes[rooms[1]].work,
      };
    }),
    /** Of all pipes' walls: J since the start from outside, by pipe, and from the steam; kg of water on them. */
    linings = { got: line.pipes.map(() => 0), lost: 0, water: 0 },
    steamed = {
      line,
      cylinders,
      opens,
      pipes,
      linings,
      state: { simple: true },
      forces: [0, 0, 0, 0],
      valveAt,
    },
    cranks = [0, 1].map((u) => ({
      angle: setup.angles[u],
      speed: 0,
      radius: locoSizes.stroke / 2,
      rod: locoSizes.mainRod,
    })),
    train = {
      goes: false,
      wagons: setup.wagons,
      speed: 0,
      gains: 0,
      place: setup.place,
      gone: 0,
      levers: [1, 1],
      /** How far the air has filled the brake cylinders of the engine and of the train, 0 to 1. */
      brakes: [0, 0],
      pulls: [0, 0],
      wet: 0,
      /** The most that a newton on the bare rail grips with: dry or in rain. */
      bare: railGrip.bare.dry as number,
    },
    sums = { time: 0, pulled: 0, rubbed: 0, gasSteps: 0 },
    means = {
      pull: [0, 0],
      power: [0, 0],
      steam: 0,
      coal: 0,
      cutOff: [
        [0, 0],
        [0, 0],
      ],
      opened: [
        [false, false],
        [false, false],
      ],
    },
    marks = [0, 1].map((u) => part(places.marks + 2 * malletMarks * u, 2 * malletMarks)),
    beats = { count: 0, of: new Float32Array(3 * malletBeats) },
    { mass, slip, slope, push, see, read } = malletReads({
      hands,
      steamed,
      boiler,
      cranks,
      train,
      sums,
      means,
    });
  let steps = 0,
    /** s since the crew last looked. */
    waited = 0,
    /** How far the cocks are open. */
    cocks = 0,
    failed: unknown,
    disposed = false,
    answers = Promise.resolve();

  function mirror() {
    for (let i = 0; i < chip.slices; i++) {
      line.mass[i] = last[places.held + 4 * i];
      line.density[i] = last[places.gas + 4 * i];
      line.speed[i] = last[places.gas + 4 * i + 1];
      line.pressure[i] = last[places.gas + 4 * i + 2];
      line.room[i] = last[places.gas + 4 * i + 3];
    }
    linings.water = 0;
    line.pipes.forEach((pipe, k) => {
      [pipe.now, pipe.long, pipe.push] = part(places.stands + 4 * k, 3);
      for (let i = pipe.first; i < pipe.first + chip.line.laid[k].count; i++) {
        linings.water += last[places.held + 4 * i + 3] * chip.metres[k];
      }
    });
    steamed.state.simple = last[places.other] > 0;
    train.speed = last[places.train];
    train.place = last[places.train + 1];
    cylinders.forEach(({ rooms }, k) => {
      const [far, near] = rooms.map((pipe) => line.pipes[pipe]);
      steamed.forces[k] =
        far.push * far.area - near.push * near.area - way.air.pressure * (far.area - near.area);
    });
    cranks.forEach((crank, u) => {
      const [angle, turning, lever, turned] = part(places.wheels + 8 * u, 4),
        next = crank.angle + turned;
      // The chip keeps it within one turn.
      crank.angle = angle + 2 * Math.PI * Math.round((next - angle) / (2 * Math.PI));
      crank.speed = turning;
      train.levers[u] = lever;
    });
  }
  /** What a picture of so many steps, after `began`, has done. */
  function settle(count: number, began: number) {
    const seconds = count * malletStep,
      was = {
        speed: train.speed,
        angles: cranks.map(({ angle }) => angle),
        work: cylinders.map((one) => one.work()),
        loops: linings.got[pipes.loops],
        water: cylinders.reduce((sum, one) => sum + one.sums.water, 0),
      },
      went = (k: number) => part(places.passed + 4 * k, 3);
    mirror();
    line.flows.forEach((flow, k) => {
      const [kilograms, joule, push] = went(k);
      flow.mass += kilograms;
      flow.heat += joule + floor * kilograms;
      flow.push += push;
    });
    line.pipes.forEach((pipe, k) => {
      pipe.work += last[places.stands + 4 * k + 3];
      for (let i = pipe.first; i < pipe.first + chip.line.laid[k].count; i++) {
        linings.got[k] += last[places.heats + 4 * i];
        linings.lost += last[places.heats + 4 * i + 1];
      }
    });
    cylinders.forEach(({ sums: own }, k) => {
      for (let n = 0; n < chip.each; n++) {
        const at = places.films + 4 * (chip.each * k + n);
        own.metal += last[at + 1];
        own.water += last[at + 2];
        own.waterHeat += last[at + 3];
      }
    });
    const [kilograms, joule] = went(opens.regulator),
      [, , moved, pulled] = part(places.train, 4),
      part2 = 1 - Math.exp(-seconds / 2),
      water = cylinders.reduce((sum, one) => sum + one.sums.water, 0);
    train.gains = (train.speed - was.speed) / seconds;
    train.gone += moved;
    train.wet += ((water - was.water) / seconds - train.wet) * (1 - Math.exp(-seconds / 0.3));
    sums.time += seconds;
    sums.pulled += pulled;
    sums.gasSteps += last[places.other + 2];
    // The surface of the water wants short steps.
    const pieces = Math.ceil(seconds / 0.0101);
    for (let n = 0; n < pieces; n++) {
      boiler.run(
        seconds / pieces,
        hands,
        {
          mass: kilograms / pieces,
          heat: (joule + floor * kilograms) / pieces,
          loops: (linings.got[pipes.loops] - was.loops) / pieces,
        },
        went(opens.nozzle)[2] / seconds,
        malletSlope(train.place - locoSizes.long / 2) + train.gains / 9.81,
      );
    }
    means.steam += (kilograms / seconds - means.steam) * part2;
    means.coal += (boiler.state.burns - means.coal) * part2;
    for (let u = 0; u < 2; u++) {
      const [impulse, rubbed] = part(places.wheels + 8 * u + 4, 2),
        work = cylinders[2 * u].work() + cylinders[2 * u + 1].work() - was.work[2 * u] - was.work[2 * u + 1],
        { lap } = locoSizes[locoUnits[u]].valve;
      sums.rubbed += rubbed;
      train.pulls[u] = impulse / seconds;
      means.pull[u] += (train.pulls[u] - means.pull[u]) * part2;
      means.power[u] += (work / seconds - means.power[u]) * part2;
      for (let n = 1; n <= count; n++) {
        const angle = was.angles[u] + ((cranks[u].angle - was.angles[u]) * n) / count,
          valve = valveAt(u, angle, train.levers[u]);
        for (let side = 0; side < 2; side++) {
          const opened = (side ? -valve : valve) > lap;
          if (!opened && means.opened[u][side]) {
            const goes = pistonAt(cranks[u], angle) / locoSizes.stroke;
            means.cutOff[u][side] = side ? 1 - goes : goes;
          }
          means.opened[u][side] = opened;
        }
      }
    }
    for (let n = 0; n < Math.floor((began + count) / beatStep) - Math.floor(began / beatStep); n++) {
      const [through, density, pressure] = part(places.log + 4 * n, 3),
        seen = looks(density, pressure);
      beats.of.set(
        [through / beatStep / malletStep, seen.celsius, seen.dry],
        3 * (beats.count++ % malletBeats),
      );
    }
    if (!Number.isFinite(cranks[0].speed + cranks[1].speed + boiler.state.bar + train.speed)) {
      throw Error('The steam ran away');
    }
  }
  /** Hands, boiler and slope as they are now, for so many steps. */
  function asked(count: number) {
    const words = new Float32Array(24),
      { bar, mist, flue, brushes } = boiler.state,
      full = saturated(bar * 1e5),
      whole = mass(),
      ahead = train.place,
      { engine, train: behind, wagon, leaves } = its.fills,
      grips = blockGrip(train.speed);
    [engine, behind + wagon * train.wagons].forEach((fills, k) => {
      const short = hands.brake - train.brakes[k];
      // Whoever sets off with the brake on has had it on.
      train.brakes[k] +=
        train.gone || train.speed || sums.time
          ? short * (1 - Math.exp((-count * malletStep) / (short < 0 ? leaves * fills : fills)))
          : short;
    });
    train.place = ahead + 1;
    const next = slope();
    train.place = ahead;
    const here = slope();
    words.set([
      ...holdsOf({ density: full.density * (1 + mist), pressure: bar * 1e5 }),
      ...[0, 1].map((u) => Math.max(-1, Math.min(1, hands.lever + u * hands.front))),
      hands.sandRear,
      hands.sandFront,
      hands.throttle ** 2 * locoSizes.steam.regulator,
      cocks,
      train.brakes[0] * grips,
      hands.boost,
      flue,
      hands.superheat * brushes,
      locoSteam.reduces.part * (bar - 1.013),
      ahead,
      here,
      next - here,
      whole,
      whole * its.rolls + train.brakes[1] * grips * (whole - its.driven[0] - its.driven[1]) * its.blocks[1],
      whole * its.rollsFaster,
    ]);
    new Uint32Array(words.buffer).set([count, steps], 21);
    words[23] = train.bare;
    return words;
  }
  function send(words: Float32Array<ArrayBuffer>) {
    const to = spare.pop() ?? gpu.createBuffer({ size: chip.state.byteLength, usage: 0x09 }),
      encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass({ label: 'mallet' });
    gpu.queue.writeBuffer(uniform, 0, words);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(state, 0, to, 0, chip.state.byteLength);
    gpu.queue.submit([encoder.finish()]);
    return to;
  }
  async function dispatch(count: number) {
    const words = asked(count),
      began = steps;
    steps += count;
    await new Promise<void>(later);
    if (disposed) {
      return;
    }
    const to = send(words);
    await to.mapAsync(1);
    if (disposed) {
      to.destroy();
      return;
    }
    last.set(new Float32Array(to.getMappedRange()));
    to.unmap();
    spare.push(to);
    settle(count, began);
  }
  /** Sends off so many seconds; `read` knows of them once the chip has answered, a picture later. */
  function run(seconds: number) {
    if (failed) {
      throw failed;
    }
    let left = Math.round(seconds / malletStep);
    const most = Math.floor(longest / malletStep);
    waited += left * malletStep;
    if (train.goes && left) {
      const sight = see(),
        does = crew.drive(waited, sight);
      crew.fire(does, sight);
      for (const key in does) {
        if (!mine.has(key as keyof MalletHands)) {
          hands[key as keyof MalletHands] = does[key as keyof MalletHands]!;
        }
      }
      // The cocks turn open in a moment and shut slowly.
      cocks = Math.max(cocks - waited / 1.5, Math.min(cocks + waited / 0.3, hands.drains));
      waited = 0;
    }
    for (; left > 0; left -= most) {
      const answer = dispatch(Math.min(left, most)).catch((error: unknown) => {
        // Whoever only draws does not wait for it: the next `run` tells what went wrong.
        if (!disposed) {
          failed ??= error;
        }
      });
      answers = Promise.all([answers, answer]).then(() => undefined);
    }
  }
  /** Puts wheels and train where a scene or a test wants them: radians a second, m/s, m of the line. */
  function put(next: {
    turning?: readonly number[];
    levers?: readonly number[];
    speed?: number;
    place?: number;
  }) {
    const write = (at: number, value: number) =>
      gpu.queue.writeBuffer(state, 4 * at, new Float32Array([value]));
    for (let u = 0; u < 2; u++) {
      if (next.turning) {
        write(places.wheels + 8 * u + 1, (cranks[u].speed = next.turning[u]));
      }
      if (next.levers) {
        write(places.wheels + 8 * u + 2, (train.levers[u] = next.levers[u]));
      }
    }
    if (next.speed !== undefined) {
      write(places.train, (train.speed = next.speed));
    }
    if (next.place !== undefined) {
      write(places.train + 1, (train.place = next.place));
    }
  }
  mirror();
  return {
    setup,
    hands,
    mine,
    crew,
    steamed,
    /** What each of `steamed.line.flows` goes from and to. */
    openings: way.parts.openings,
    cranks,
    boiler,
    train,
    sums,
    means,
    marks,
    beats,
    slip,
    slope,
    push,
    mass,
    see,
    run,
    opens,
    read,
    put,
    /** Once the chip has answered everything so far. */
    async settled() {
      await answers;
      if (failed) {
        throw failed;
      }
    },
    /** s that the chip was given and has not answered yet. */
    get late() {
      return steps * malletStep - sums.time;
    },
    dispose() {
      disposed = true;
      [table, state, uniform, ...spare].forEach((buffer) => buffer.destroy());
    },
  };
}
export type ChipMallet = ReturnType<typeof startMallet>;
