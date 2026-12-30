import { leverOf, type Rod } from './engine-crank';
import { locoSizes } from './loco-sizes';
import type { createMalletBoiler } from './mallet-boiler';
import type { MalletHands, MalletSight } from './mallet-crew';
import { gripLimit } from './rail-grip';
import { looks } from './steam-state';

/**
 * A compound Mallet of 1949 with a coal train on a hill: its numbers, its line, and what gauges, crew and picture read off it.
 * Its steam, wheels and train run on the chip (runtime/mallet-chip.ts). Weights are the real ones; `set` is estimated.
 */
export const mallet = {
  /** kg: engine and tender, of that on each unit's wheels, and a wagon full of coal. */
  engine: 197300,
  tender: 94400,
  driven: [84800, 81500],
  wagon: 63500,
  wagons: 4,
  most: 10,
  /** Set, for each unit: kg m² of what turns, kg that go to and fro on each side, N of rings and glands, N m of bearings. */
  inertia: 3300,
  slides: [750, 950],
  rings: [1500, 2300],
  bearings: 1800,
  sticks: 1.5,
  /** N/kg to roll, and for each m/s more (W. J. Davis, 1926), N for each (m/s)² of wind. */
  rolls: 0.02,
  rollsFaster: 0.0005,
  air: 12,
  /** Set: N/kg that the blocks hold with as it comes to a stand, on driven wheels and on tender and full wagons. */
  blocks: [1.2, 0.6],
  /** Set: s in which the air fills the brake cylinders of engine and train, more for each wagon, and how many times that it takes to leave. */
  fills: { engine: 0.8, train: 1.5, wagon: 0.15, leaves: 0.5 },
  /** How steeply the grip grows with the creep, as railGrip.steep by Hertz and Kalker for these wheels and loads. */
  steep: 111,
} as const;
const wheel = locoSizes.wheels.driver;

/** m of the train's front: up and down from, steepest from and to, to. The level on top takes ten wagons. */
const up = [150, 185, 485, 530] as const,
  down = [680, 715, 1015, 1060] as const,
  sum = (x: number, [a, b, c, d]: readonly number[]) => {
    const rise = Math.max(0, Math.min(x, b) - a),
      fall = Math.max(0, Math.min(x, d) - c);
    return rise ** 2 / (2 * (b - a)) + Math.max(0, Math.min(x, c) - b) + fall - fall ** 2 / (2 * (d - c));
  },
  bump = (x: number, [a, b, c, d]: readonly number[]) =>
    Math.max(0, Math.min(1, (x - a) / (b - a), (d - x) / (d - c)));
export const malletHill = {
  length: 1220,
  start: 40,
  steepest: 0.047,
  up,
  down,
  evens: sum(1220, up) / sum(1220, down),
} as const;
const along = (x: number) => ((x % malletHill.length) + malletHill.length) % malletHill.length;
export const malletSlope = (x: number) =>
    malletHill.steepest * (bump(along(x), up) - malletHill.evens * bump(along(x), down)),
  malletHeight = (x: number) =>
    malletHill.steepest * (sum(along(x), up) - malletHill.evens * sum(along(x), down)),
  /** m from the front to the middle of engine, tender and each wagon, and to the last one's end. */
  malletVehicles = (wagons: number) => [
    locoSizes.long / 2,
    locoSizes.long + 5.9,
    ...Array.from(
      { length: wagons },
      (_, k) => locoSizes.long - locoSizes.tenderEnd + (k + 0.5) * locoSizes.wagon,
    ),
  ],
  malletTrain = (wagons: number) => locoSizes.long - locoSizes.tenderEnd + wagons * locoSizes.wagon,
  /** Where the front is once all of the train has left the climb. */
  malletTop = (wagons: number) => up[3] + malletTrain(wagons);

/** Marks round a turn at which each unit's pressures are written down, and how many moments of the exhaust are kept, each `beatStep` steps. */
export const malletMarks = 72,
  malletBeats = 512,
  beatStep = 24,
  /** s of a step of gas, valves, metal and train, the gas alone in parts of it where it must; and the wheels' steps in it. */
  malletStep = 3.52e-4 / 3,
  malletTurns = 2;
/** Cast iron grips the less the faster the wheel goes by: the share at so many m/s of what it does at a stand (Karwatzki). */
export const blockGrip = (speed: number) => (3.6 * Math.abs(speed) + 100) / (18 * Math.abs(speed) + 100);

export type MalletSetup = Readonly<{
  bar: number;
  fire: number;
  bed: number;
  wagons: number;
  /** m of the line where the front stands. */
  place: number;
  angles: readonly [number, number];
}>;
export const usualMalletSetup = {
  bar: 15.3,
  fire: 1150,
  bed: 230,
  wagons: mallet.wagons as number,
  place: malletHill.start as number,
  angles: [0.6, 1.3],
} as const;

/** What `read` and the crew need of an engine. */
type MalletParts = Readonly<{
  hands: MalletHands;
  steamed: Readonly<{
    line: Readonly<{
      flows: readonly { mass: number }[];
      pipes: readonly { first: number; now: number }[];
      mass: ArrayLike<number>;
      room: ArrayLike<number>;
      pressure: ArrayLike<number>;
    }>;
    cylinders: readonly { rooms: readonly number[]; chest: number; water: () => number }[];
    pipes: Readonly<Record<'receiver' | 'live' | 'exhaust', number>>;
    state: { simple: boolean };
    forces: readonly number[];
    valveAt: (unit: number, angle: number, lever: number) => number;
  }>;
  boiler: ReturnType<typeof createMalletBoiler>;
  cranks: readonly (Rod & { angle: number; speed: number })[];
  train: {
    wagons: number;
    speed: number;
    place: number;
    gone: number;
    levers: number[];
    wet: number;
    bare: number;
  };
  sums: { time: number };
  means: { pull: number[]; power: number[]; steam: number; coal: number; cutOff: number[][] };
}>;
export function malletReads({ hands, steamed, boiler, cranks, train, sums, means }: MalletParts) {
  const its = mallet,
    { line, cylinders, pipes, state, valveAt } = steamed;
  const mass = () => its.engine + its.tender + train.wagons * its.wagon,
    slip = (u: number) => cranks[u].speed * wheel - train.speed,
    /** By weight, of all that stands under the train. */
    slope = () => {
      let all =
        its.engine * malletSlope(train.place - locoSizes.long / 2) +
        its.tender * malletSlope(train.place - locoSizes.long - 5.9);
      for (let k = 0; k < train.wagons; k++) {
        all +=
          its.wagon *
          malletSlope(train.place - locoSizes.long + locoSizes.tenderEnd - (k + 0.5) * locoSizes.wagon);
      }
      return all / mass();
    },
    wetIn = () => {
      let kg = 0;
      for (let k = 0; k < 4; k++) {
        kg += cylinders[k].water();
      }
      return kg;
    },
    /** N at the rail that the steam pushes a unit's wheels with now. */
    push = (u: number) =>
      (steamed.forces[2 * u] * leverOf(cranks[u], cranks[u].angle) +
        steamed.forces[2 * u + 1] * leverOf(cranks[u], cranks[u].angle + Math.PI / 2)) /
      wheel,
    see = (): MalletSight => ({
      time: sums.time,
      speed: train.speed,
      slips: [slip(0), slip(1)],
      slope: slope(),
      ahead: malletSlope(train.place + 25),
      gone: train.gone,
      bar: boiler.state.bar,
      level: boiler.level(),
      coal: boiler.state.bed + boiler.state.fresh,
      burns: boiler.state.burns,
      wet: wetIn(),
      pushes: push(0) + push(1),
      asks: mass() * (9.81 * slope() + its.rolls),
      holds:
        blockGrip(train.speed) *
        (its.blocks[0] * (its.driven[0] + its.driven[1]) +
          its.blocks[1] * (mass() - its.driven[0] - its.driven[1])),
    });
  /** kg through each opening at the last `read`. */
  const through = line.flows.map(() => 0),
    seen = {
      time: 0,
      /** kg/s forwards through every opening since the last `read`: `opens` says which is which. */
      rates: new Float32Array(line.flows.length),
      /** Both ends of each cylinder, rear near, rear far, front near, front far; the end away from the wheels first: bar, °C, part that is no mist, kg. */
      ends: {
        bar: new Float32Array(8),
        celsius: new Float32Array(8),
        dry: new Float32Array(8),
        kilograms: new Float32Array(8),
      },
      /** Of the four chests, then receiver, the superheater's header (where the steam comes out of it) and the exhaust pipe. */
      rooms: { bar: new Float32Array(7), celsius: new Float32Array(7), dry: new Float32Array(7) },
    },
    chests = [...cylinders.map(({ chest }) => chest), pipes.receiver, pipes.live, pipes.exhaust];
  function look(
    to: { bar: Float32Array; celsius: Float32Array; dry: Float32Array },
    k: number,
    pipe: number,
  ) {
    const { first, now } = line.pipes[pipe];
    let kilograms = 0,
      room = 0,
      push = 0;
    for (let i = first; i < first + now; i++) {
      kilograms += line.mass[i];
      room += line.room[i];
      push += line.pressure[i] * line.room[i];
    }
    const { celsius, dry } = looks(kilograms / room, push / room);
    to.bar[k] = push / room / 1e5;
    to.celsius[k] = celsius;
    to.dry[k] = dry;
    return kilograms;
  }
  /** All that picture, gauges, sound, smoke and fire need to know once for each picture; the same object each time. */
  function read() {
    const passed = sums.time - seen.time;
    if (passed) {
      line.flows.forEach(({ mass: kilograms }, k) => {
        seen.rates[k] = (kilograms - through[k]) / passed;
        through[k] = kilograms;
      });
    }
    seen.time = sums.time;
    for (let k = 0; k < 8; k++) {
      seen.ends.kilograms[k] = look(seen.ends, k, cylinders[k >> 1].rooms[k & 1]);
    }
    chests.forEach((pipe, k) => look(seen.rooms, k, pipe));
    return Object.assign(seen, {
      /** Radians of each unit's near crank and a second, its lever, m that its near valve is ahead of its middle. */
      angles: cranks.map(({ angle }) => angle),
      turning: cranks.map(({ speed }) => speed),
      levers: [...train.levers],
      valves: [0, 1].map((u) => valveAt(u, cranks[u].angle, train.levers[u])),
      slips: [slip(0), slip(1)],
      pulls: [...means.pull],
      limits: [0, 1].map((u) =>
        gripLimit(
          9.81 * its.driven[u],
          train.speed,
          u ? hands.sandFront : hands.sandRear,
          its.steep,
          train.bare,
        ),
      ),
      powers: [...means.power],
      cutOffs: means.cutOff,
      wagons: train.wagons,
      speed: train.speed,
      place: train.place,
      gone: train.gone,
      slope: slope(),
      height: malletHeight(train.place),
      simple: state.simple,
      steam: means.steam,
      coal: means.coal,
      wet: train.wet,
      level: boiler.level(),
      water: boiler.mean(),
    });
  }
  return { mass, slip, slope, push, see, read };
}
