/**
 * The bench: the crank with its flywheel, the generator that loads it and the starter, for the petrol engine of
 * `model/petrol-engine.ts` or the diesel of `model/diesel-engine.ts` (`model/diesel-cylinder.ts`). Here too what belongs to
 * the petrol engine alone: what the bench's controller does where one leaves it to it and the damage that knocking does.
 * All in true time. Seconds, turns a minute, N m.
 */
import { createCarburettor, rests } from './carburettor';
import { createDieselCylinder, type DieselCycle } from './diesel-cylinder';
import type { Boost, BoostKind } from './engine-boost';
import { createAbout, createChance } from './engine-chance';
import { pistonAt } from './engine-crank';
import { createEngineEar } from './engine-ear';
import {
  hotBulb,
  machines,
  sizesOf,
  turboStart,
  wankel,
  type MachineName,
  type TurboBuilt,
} from './engine-machine';
import { createPull, topOf, type Pull } from './engine-pull';
import { burnable, createExhaustFire } from './exhaust-fire';
import { exhaustStart, type ExhaustShape } from './exhaust-line';
import type { GasLine, GasLineSaved } from './gas-line';
import { createHotBulbCylinder } from './hot-bulb-cylinder';
import { hotBulbDrawn } from './hot-bulb-parts';
import { drawnExhaust, engineShapes } from './petrol-parts';
import { wankelDrawn } from './wankel-parts';
import { createPetrolEngine, frictionWork, petrol, petrolStart, type PetrolHands, type PetrolMixes } from './petrol-engine'; // prettier-ignore
import { createDirectInjection, createPortInjection, type DirectSaved } from './injection';
import { createPetrolTask, type PetrolTaskState } from './petrol-tasks';
import { fitted, type Camshaft, type ValvesSaved, type ValveTrain } from './valve-train';
import { evaporates } from './wall-film';
import { createWankelCylinder } from './wankel-cylinder';

/** Pa off the boost limit, and why most of it. */
type Easing = Readonly<{ by: number; why: 'knock' | 'heat' }>;
type BoostShort = 'knock' | 'heat' | ReturnType<Boost['short']>;

/** What the desk asks for. `own`: one has it in one's own hand; else the controller sets it. */
export type PetrolSettings = Readonly<{
  machine: MachineName;
  /** Of the four-stroke petrol engines. Chosen at the start of a run. */
  camshaft: Camshaft;
  /** The small four-stroke's valve springs are weak. Chosen at the start of a run. */
  weakSprings: boolean;
  /** Neither rev limiter nor governor holds it back. */
  unlimited: boolean;
  throttle: number;
  spark: number;
  sparkOwn: boolean;
  mixture: number;
  mixtureOwn: boolean;
  idleOwn: boolean;
  compression: number;
  octane: number;
  /** The generator takes what it must to let the engine turn no faster than `speed`; else its torque grows with the
   * speed, and that and the engine's decide the speed. */
  hold: boolean;
  speed: number;
  /** On the overrun an injector goes on and the spark comes late, so that the exhaust pops; else the petrol is cut. */
  pops?: boolean | undefined;
  /** Launch control: the rev limiter stands at so many rpm and cuts sparks instead of petrol, and the generator takes
   * nothing. */
  launch?: number | undefined;
  /** On the overrun the plate stays a little open and the spark comes so late that the exhaust keeps a turbine turning. */
  antiLag?: boolean | undefined;
  /** N m that the free generator takes at 3000 turns a minute. */
  load: number;
  /** kg m² of the crank and its flywheel. */
  flywheel: number;
  pipes: ExhaustShape;
  /** 0 none, else the task (`model/petrol-tasks.ts`, `model/diesel-tasks.ts`). */
  task: number;
  /** Set where a carburettor mixes the petrol engine's fuel: `mixture` then says nothing. Without it an injector
   * gives what `mixture` asks. Chosen at the start of a run. */
  carburettor?: CarburettorSettings | undefined;
  /** Set where the petrol is injected straight into the cylinder: degrees before the top where the injection begins,
   * and bar in the rail. Without it, `carburettor` and `diesel`, a port injector sprays into the intake. */
  direct?: Readonly<{ start: number; pressure: number }> | undefined;
  /** Set for the diesel. Its main lever is `throttle`: the share of the most fuel a stroke. */
  diesel?: DieselSettings | undefined;
  /** A compressor before the throttle, driven by the exhaust or by the crank (`model/engine-boost.ts`). Chosen at the
   * start of a run. */
  boost: 'none' | BoostKind;
  /** Bar beyond the air's pressure at which the wastegate, or the belt compressor's bypass, opens. */
  boostLimit: number;
  /** The turbo as one has built it, where one is fitted. */
  turbo: TurboBuilt;
  /** Set for the two-stroke hot-bulb engine (`model/engine-machine.ts`): `machine`, the fuel systems, boost, spark,
   * mixture and compression then say nothing. Its lever is `throttle`: the share of the most fuel a stroke. */
  bulb?: BulbSettings | undefined;
  /** Set for the Wankel (`model/engine-machine.ts`): `machine`, the fuel systems and compression then say nothing;
   * `mixture` is what comes in. */
  rotary?: true | undefined;
}>;
export type BulbSettings = Readonly<{
  /** The blowlamp burns under the bulb. */
  lamp: boolean;
  /** The hand swings the flywheel to run it backwards. */
  backwards: boolean;
}>;
export type CarburettorSettings = Readonly<{
  /** 0 open to 1 shut. */
  choke: number;
  /** The petrol tap is open; the pump works. */
  tap: boolean;
  pump: boolean;
  /** The idle screw: the throttle does not close further than this. */
  screw: number;
}>;
/** What the desk asks of the diesel beside what both engines have. */
export type DieselSettings = Readonly<{
  /** Start of injection, degrees before the top, and whether one sets it oneself. */
  start: number;
  startOwn: boolean;
  /** Bar in the rail. */
  injection: number;
  compression: number;
  glow: boolean;
  /** Engine and air start at 20 °C below zero. */
  cold: boolean;
}>;
export const petrolSettings: PetrolSettings = {
  machine: 'small',
  camshaft: 'mild',
  weakSprings: false,
  unlimited: false,
  flywheel: machines.small.flywheel.petrol,
  pipes: exhaustStart,
  throttle: 0,
  spark: petrolStart.spark,
  sparkOwn: false,
  mixture: 1,
  mixtureOwn: false,
  idleOwn: false,
  compression: petrolStart.compression,
  octane: petrolStart.octane,
  hold: false,
  speed: 3000,
  load: 25,
  task: 0,
  boost: 'none',
  boostLimit: 0.8,
  turbo: turboStart,
};
/** `pull`: a dyno pull (`model/engine-pull.ts`), of a standing engine after its start; `release` ends it. */
export type PetrolOrder = 'crank' | 'stop' | 'repair' | 'pull' | 'release';

/** Set: how far the idle control opens the throttle at most, N m of drag of a wholly damaged piston by the small engine's
 * size, and how quickly the holding generator answers, 1/s. */
export const petrolBench = {
  idles: 0.35,
  /** Seconds in which a governor's flyweights follow the speed. */
  feels: 0.15,
  /** How far it stands open while the starter turns: through a shut one the cylinder gets too little to burn. */
  starts: 0.15,
  /** The idle control's dashpot (set): below `catches` times the learnt idle opening the plate closes over `cycles`
   * cycles. Shut at once, the petrol on the wall dries off into hardly any air and cycle after cycle misses. */
  dashpot: { catches: 1.75, cycles: 8 },
  /** An injector's petrol is cut on the overrun: with the lever shut (`lever`, its share), from `from` times the idle
   * speed on until the speed is down to `to` times it. Set, after the usual 1500 and 1200 to 1600 and 1000 rpm of a car
   * that idles at 800. */
  overrun: { lever: 0.01, from: 1.6, to: 1.3 },
  /** Where one wants it to pop instead (all set): for the first `lasts` s of an overrun the injector goes on, the plate
   * holds the charge of an idle and the spark fires every other cycle only, `late` degrees after the top: what it
   * lights leaves burning hot, and the next charge goes into that pipe as it came. Then the petrol is cut. The big engine's charge does not light as late, and it turns slowly. */
  pops: { small: { late: 30, lasts: 4 }, big: { late: 15, lasts: 8 } },
  /** With anti-lag it pops for as long as the overrun lasts, the lever standing for this much (set): what keeps the turbine
   * turning is the air that burns. */
  antiLag: 0.4,
  /** Launch control: degrees after the top where the spark comes from `within` rpm below the held speed on, with the lever
   * beyond `lever`. Tuners take 0 to 20, and from 500 rpm and 90 % on. */
  launch: { late: 20, within: 500, lever: 0.9 },
  /** Seconds in which the throttle's plate follows the hand by its cable. */
  follows: 0.04,
  damageDrag: 10,
  holds: 2,
  /** Set lower, it comes down by this share of the full speed a second and softly at the end, by `lands` times what is left
   * (both set): at once, it would brake the engine far below that and stall it. */
  falls: { by: 0.5, lands: 2 },
  /** Degrees that the controller holds the spark back at most for knocking; and of a boosted engine that still knocks
   * then (set): Pa it takes off the boost limit for each cycle that does, at most this much below the air's; after this
   * many seconds without knocking it gives Pa a second back. */
  retards: 30,
  eases: { by: 3e3, after: 2, back: 7e3, most: 1e4 },
  /** And for the turbine's sake: K of the gas before it that it stands (up to about 1050 °C in cars, US patent
   * 11,214,852; an older one, 7,261,095, says 1000), and Pa that the limit loses each second for each K beyond, and gets
   * back for each below (set). */
  turbine: { stands: 1323, eases: 140 },
  /** How far from the mean a cycle's eddies, its mixture at the plug and the share of burnt gas there are about. That
   * burnt gas lies unevenly and slows the first flame is measured (Johansson, SAE 962084), how much it differs is set. */
  differs: { stirs: 0.15, mixture: 0.02, stale: 0.1 },
  /** Seconds of running that warm a carburettor's pipe through. */
  warms: 40,
} as const;
/** kg/m³ of the air outside, at 1.013 bar and 22 °C: what a cylinder's filling is compared with. */
export const outside = 101300 / (287 * 295);
/** The crank's angle a step, and the steps between two samples of a four-stroke's kept cycle. */
const by = Math.PI / 360,
  every = 4;
/** Radians a second below which a two-stroke's crank is not followed: there it turns back or stands (set). */
const slowest = 1;
/** The mean share of burnt gas in a pipe's first `count` slices. */
function shareOf({ share }: { share: ArrayLike<number> }, count = share.length) {
  const long = Math.min(count, share.length);
  let sum = 0;
  for (let k = 0; k < long; k++) {
    sum += share[k]!;
  }
  return sum / long;
}
export const petrolSamples = (4 * Math.PI) / (by * every);
/** The gas in the pipes at such an angle: kg/s in at the intake's mouth, past the throttle, and on through the exhaust
 * where its drawing ends; kg/m³ behind the throttle and behind the exhaust valve, and K there. */
// prettier-ignore
export const pipeChannels = ['mouth', 'throttle', 'onward', 'dense in', 'dense out', 'heat out',
  // The share of burnt gas in the rooms round the cylinder, by mass: before the throttle (of a two-stroke its
  // crankcase), behind it, and in as much of the exhaust as is drawn.
  'share 0', 'share 1', 'share 2',
  // Of a boosted engine: kg/s through its compressor into the tank and out of the header through a turbine, and kg/m³
  // in the tank, at the header's end and behind the turbine.
  'charge', 'turbine', 'dense charge', 'dense spent', 'dense rear',
  // And kg/s into its tank, less than the first by what a lift-off valve lets out, and on behind the turbine, less than
  // the second by what a wastegate's own pipe takes.
  'stored', 'rear'] as const;
/** What is kept of every sample of a cycle, in this order. */
export const petrolChannels = [
  'pressure', 'volume', 'intake', 'exhaust', 'heat', 'burntHeat', 'radius', 'burning', 'burnt', 'fine', 'fresh', 'spark',
  // rpm of the crank at this angle: a single cylinder turns unevenly.
  'speed',
  // m that a four-stroke's valves are open.
  'lift in', 'lift out',
  ...pipeChannels,
] as const; // prettier-ignore
export type PetrolChannel = (typeof petrolChannels)[number];
/** What is kept of a carburettor beside that, for each of the same angles: kg/s of air in the throat, Pa below the air's
 * there, kg/s through the main jet, the idle jet and the pump, and kg of petrol on the pipe's wall. */
export const carburettorChannels = ['air', 'suction', 'main', 'idle', 'pump', 'film'] as const;
export type CarburettorChannel = (typeof carburettorChannels)[number];

/** What is kept of an injector beside `petrolChannels`, for each of the same angles: kg/s out of its nozzle, and of a
 * direct one s that a flying drop lasts, m that the spray flies in that time and kg that have left the nozzle. */
export const injectorChannels = ['flow', 'life', 'reach', 'sprayed'] as const;
export type InjectorChannel = (typeof injectorChannels)[number];

/** All that the cylinder held where a cycle began, from which it can be worked out again (`model/petrol-waves.ts`). */
export type PetrolSnapshot = Readonly<{
  machine: MachineName;
  camshaft: Camshaft;
  weakSprings: boolean;
  valves: ValvesSaved;
  hands: PetrolHands;
  gas: Readonly<{ mass: number; stale: number; energy: number; pressure: number; volume: number }>;
  line: GasLineSaved;
  inlet: Readonly<{ density: number; fuel: number }>;
  varies: Readonly<{ stirs: number; mixture: number; stale: number }>;
  /** Of a direct injector, and what it goes by. */
  direct?:
    | Readonly<{
        saved: DirectSaved;
        meter: Readonly<{ per: number }>;
        /** Of the pipe's gas that has come in since the intake opened, by which a second pulse is measured. */
        drew: Readonly<{ mass: number; fuel: number; net: number }>;
      }>
    | undefined;
}>;
/** One whole cycle that the engine has run. `samples`: `petrolChannels` for each of `petrolSamples` angles, from 0 at the
 * top where it fires to the cycle's end: 4 pi, of a two-stroke 2 pi. */
export type PetrolCycle = Readonly<{
  /** Counts up. */
  number: number;
  hands: PetrolHands;
  samples: Float32Array<ArrayBuffer>;
  exhaustHeat: number;
  /** Degrees before the top where the spark jumped, or where the diesel's injection began; none where neither did. */
  spark: number | undefined;
  /** `injectorChannels` at each sample, where petrol is injected. */
  injector?: Float32Array<ArrayBuffer>;
  /** `carburettorChannels` at each sample, where one mixes; `hands.mixture` is then what this cycle drew in. */
  carburettor?: Float32Array<ArrayBuffer>;
  /** Of a diesel's cycle; `hands` then are stand-ins for the drawing, with the true speed. */
  diesel?: DieselCycle;
  /** Of the two-stroke: `bulbChannels` (`model/hot-bulb-cylinder.ts`) at each sample. */
  bulb?: Float32Array<ArrayBuffer>;
  /** Of the Wankel: `wankelChannels` (`model/wankel-cylinder.ts`) at each sample. `samples` are its first chamber's over
   * its cycle of 6 pi; the second and third were as those 2 pi and 4 pi on. */
  rotary?: Float32Array<ArrayBuffer>;
  /** The share of the mixture that ignited by itself, where on the circle of 4 pi it began, the pressure's swing in Pa. */
  knock: Readonly<{ share: number; angle: number; swing: number; from: PetrolSnapshot }> | undefined;
  /** What had left unburnt lit in the hot pipe: where on the circle of 4 pi, and kg of fuel. */
  bang: Readonly<{ angle: number; fuel: number }> | undefined;
}>;

/** What the bench reads, over the last whole cycles. */
export type PetrolReading = Readonly<{
  torque: number;
  /** kW at the shaft. */
  power: number;
  /** Power at the shaft by the heat of the fuel. */
  efficiency: number;
  /** g/s of fuel, and g for each kWh at the shaft; none while it gives no power. */
  fuel: number;
  consumption: number | undefined;
  /** Share of the fuel, by its heat, that leaves the engine unburnt, 0 to 1. */
  unburnt: number;
  /** Air in the cylinder as the intake shuts, by what its stroke holds of the air outside (volumetric efficiency). */
  filling: number;
  /** Bar of the pressure's swing and share of the mixture that ignited by itself, of the worst of the last second. */
  knock: number;
  knockShare: number;
  /** K of the gas that leaves the header, where a turbine begins; of the two-stroke, its port. */
  exhaustHeat: number;
  peak: number;
  /** Share of the last cycles that burnt less than half: petrol that was lit, or the diesel's fuel that never lit. */
  misfires: number;
  /** Of the diesel only: mg of soot in a m³ of exhaust, air by what the fuel needs (Infinity without fuel) and the
   * steepest rise of the pressure in bar a degree. */
  diesel?: Readonly<{ soot: number; lambda: number; rise: number }> | undefined;
  /** Of the Wankel only: the gas that got past its apexes, by the gas that came in. */
  leak?: number | undefined;
}>;
export type PetrolState = 'off' | 'cranking' | 'running';
export type PetrolMoment = Readonly<{
  /** Seconds since the start of the run. */
  time: number;
  state: PetrolState;
  /** What ended the last run. */
  ended: 'stalled' | 'no start' | undefined;
  /** As it is at this angle of the crank, and the mean of the last whole cycle: a single cylinder's own unevenness would
   * dance on a gauge. */
  rpm: number;
  evenRpm: number;
  /** On the circle of its cycle: 4 pi, of a two-stroke 2 pi. A two-stroke's counts in the direction it turns. */
  angle: number;
  /** Of the two-stroke: K of its bulb, whether the lamp burns, and whether it turns, or last turned, backwards. */
  bulb?: Readonly<{ heat: number; lamp: boolean; backwards: boolean }> | undefined;
  /** Set for the Wankel. */
  rotary?: true | undefined;
  reading: PetrolReading;
  /** As they are, whoever set them. */
  spark: number;
  mixture: number;
  throttle: number;
  /** The spark is held back for the engine's sake: degrees of it for knocking, and at the rev limiter. */
  retard: number;
  limited: boolean;
  /** 0 to 1. */
  damage: number;
  /** Of a four-stroke: a valve flew off its cam in the last cycle, and m that each hangs open for good since the piston
   * met it. */
  valves?: Readonly<{ floats: boolean; bent: Readonly<{ intake: number; exhaust: number }> }> | undefined;
  /** While the engine is cold: the share of the petrol that is still liquid as the spark comes. */
  liquid?: number;
  /** N m of a task's load on the shaft, beside the desk's. */
  load: number;
  task: PetrolTaskState;
  /** Where a carburettor mixes, as it is now: m of petrol in the bowl, kg on the pipe's wall, how warm the pipe is (0 to
   * 1) and what one has set of it. */
  carburettor?:
    | Readonly<{
        level: number;
        film: number;
        warmth: number;
        choke: number;
        tap: boolean;
        screw: number;
        /** kg/s that the accelerator pump squirts. */
        pumped: number;
      }>
    | undefined;
  /** Set where the petrol is injected straight into the cylinder. */
  direct?: true | undefined;
  /** Of a boosted engine: bar in the tank beyond the air's pressure, rpm of the compressor's shaft, the mean N m
   * that the belt took from the crank through the last cycle (0 for a turbo), bar that the controller has taken off
   * the boost limit because the spark alone did not stop the knocking or the turbine got too hot, the bar of the
   * last seconds, why the tank is short of its limit while the engine runs, and the s from the lever's middle until the
   * tank was nearly at it, once it is. For the picture: which it is, kg/s
   * through it and how far the wastegate or bypass and the lift-off valve stand open, 0 to 1. */
  boost?:
    | Readonly<{
        bar: number;
        rpm: number;
        takes: number;
        eased: number;
        held: number;
        short: BoostShort;
        lag: number | undefined;
        kind: BoostKind;
        flow: number;
        gate: number;
        lifts: number;
      }>
    | undefined;
  /** The present moment: one row of each of what a kept cycle has; none while the crank stands. */
  now?: Readonly<{ samples: Float32Array; bulb?: Float32Array; rotary?: Float32Array }> | undefined;
  /** N m that a holding generator took through the last cycle. */
  takes: number;
  /** The dyno pull under way or the last one that came to its end. */
  pull?: Pull | undefined;
  /** Of the diesel: mg a stroke and degrees of injection start as they are, whoever set them, K of the glow plug's tip
   * and °C of the engine. `spark`, `mixture`, `retard` and `damage` then say nothing. */
  diesel:
    | Readonly<{
        fuel: number;
        start: number;
        injection: number;
        compression: number;
        glow: number;
        engine: number;
        /** mg that the air allows a boosted diesel whose lever asks for more. */
        allows?: number;
      }>
    | undefined;
}>;

/** What a task of either engine is to the bench. */
export type BenchTask = Readonly<{
  /** N m that the task puts on the shaft now. */
  load: number;
  state: PetrolTaskState;
  /** A whole cycle of this many seconds. */
  cycle(seconds: number, now: BenchCycle): void;
  tick(seconds: number, state: PetrolState, rpm: number, settings: PetrolSettings): void;
  /** A dyno pull has come to its end: the most kW that it gave, and the piston's harm. */
  pulled?(kilowatts: number, damage: number): void;
  /** The engine was stopped, or stopped by itself. */
  stopped(why: PetrolMoment['ended']): void;
}>;
export type BenchCycle = Readonly<{
  rpm: number;
  torque: number;
  power: number;
  fuel: number;
  /** Petrol: share of the mixture that ignited by itself. Diesel: mg of soot in a m³. */
  share: number;
  soot: number;
  settings: PetrolSettings;
}>;
/** What a cylinder knows of its bench. */
export type Bench = Readonly<{
  settings(): PetrolSettings;
  state(): PetrolState;
  rpm(): number;
  limited(): boolean;
  /** How far the governor lets throttle or fuel open now, 0 to 1. */
  governed(): number;
  /** Angles of a kept cycle, and the numbers that `samples` keeps of each. */
  samples: number;
  width: number;
}>;
/** An engine on the bench: what differs between the petrol engine and the diesel. */
export type Cylinder = Readonly<{
  starter: Readonly<{ torque: number; to: number; gives: number }>;
  /** Of a boosted petrol engine: Pa that its controller takes off the boost limit, and what for. */
  eases?(): Easing;
  /** Of a boosted diesel: how many times the most fuel a stroke it may get for the air it draws. */
  richer?(): number;
  /** Turns a minute at which it is cut back, and over how many below that a governor takes fuel or throttle back;
   * 0: there is none. */
  limit: number;
  governs: number;
  /** Radians of the crank in which all comes round once. */
  cycle: number;
  /** Where the generator takes its full load; below `stalls` a running engine stalls, below `stands` it comes to rest. */
  speeds: Readonly<{ full: number; stalls: number; stands: number }>;
  /** A crank that nothing holds to one direction: the angle counts the other way from now on. */
  turnBack?(): void;
  /** Whether it runs, or is to be turned, backwards. */
  wanted?(): boolean;
  task(number: number): BenchTask;
  /** The crank's angle, -pi to 3 pi. */
  angle(): number;
  /** The engine on by this angle at this speed. */
  step(by: number, speed: number): void;
  /** N m on the crank: the gas, less what rubs and drags. */
  torque(speed: number): number;
  /** kg/s out through the exhaust valve. */
  exhaust(): number;
  /** The gas in its pipes. */
  line: GasLine;
  /** Of a four-stroke. */
  valves?: ValveTrain;
  /** The share of it that is fuel that did not burn and may light in the pipe. */
  unburnt(): number;
  /** K in the cylinder. */
  heat(): number;
  /** Pa in the cylinder now, and how far it swings there by knocking. */
  pressure(): number;
  rings(): number;
  /** Of a two-stroke: the share of burnt gas in its crankcase. */
  below?(): number;
  /** `petrolChannels` of this moment into `samples`, and what it keeps of its own at this sample. */
  sample(samples: Float32Array, at: number): void;
  /** Takes what one has set, standing. */
  adopt(): void;
  /** Takes what one has set, and a new cycle begins. */
  begin(): void;
  /** The crank has come round after this many seconds: reads it, and gives the cycle's own part. `exhaustHeat`: K of what
   * left the header in it, where a probe stands and a turbine begins, if anything did; `out`: K of what left the
   * cylinder and kg of it unburnt; `belt`: mean N m that a belt compressor took. */
  turn(long: number, exhaustHeat: number | undefined, out: Readonly<{ heat: number; fuel: number }>, belt: number): { cycle: Omit<PetrolCycle, 'number' | 'samples'>; now: Omit<BenchCycle, 'settings'> } | undefined; // prettier-ignore
  /** Whether the fire has caught, so that a fast enough crank runs by itself. */
  caught(): boolean;
  /** It has begun to run by itself. */
  runs(): void;
  /** Stopped, by hand or by itself: the controller lets go. */
  stops(): void;
  /** What it keeps beside `petrolChannels` of the sample `at`. */
  row?(at: number): Readonly<{ bulb?: Float32Array; rotary?: Float32Array }>;
  /** Nothing is read any more. */
  still(): void;
  /** Seconds that the engine stands: a carburettor's bowl fills all the same. */
  stands?(seconds: number): void;
  repair(): void;
  reading(): PetrolReading;
  moment(
    turning: boolean,
  ): Pick<
    PetrolMoment,
    | 'spark'
    | 'mixture'
    | 'throttle'
    | 'retard'
    | 'damage'
    | 'diesel'
    | 'carburettor'
    | 'direct'
    | 'bulb'
    | 'rotary'
  >;
}>;
/** The lever all the way up: a boosted diesel's goes as far beyond its most fuel as the boost may bring more air. */
export const wholeLever = ({ diesel, boost, boostLimit }: PetrolSettings) =>
  diesel && boost !== 'none' ? 1 + boostLimit : 1;
/** N m that a belt compressor takes from the crank now. */
const belted = (line: GasLine) => line.boost?.belt.torque ?? 0;

const { PI } = Math,
  cycle = 4 * PI,
  clamp = (value: number, from: number, to: number) => Math.max(from, Math.min(to, value)),
  round = (angle: number) => ((angle % cycle) + cycle) % cycle,
  still: PetrolReading = {
    torque: 0,
    power: 0,
    efficiency: 0,
    fuel: 0,
    consumption: undefined,
    unburnt: 0,
    filling: 0,
    knock: 0,
    knockShare: 0,
    exhaustHeat: 293,
    peak: 1,
    misfires: 0,
  };

/** What the controller of a boosted petrol engine takes off the boost limit: where the spark is fully held back and it
 * still knocks, or where that late fire leaves the gas hotter than the turbine stands, it opens the wastegate further;
 * by hand neither happens. */
export function createEasing() {
  let relief = 0,
    /** Pa for the turbine's sake. */
    cools = 0,
    /** s since the last cycle that knocked. */
    quiet = 0;
  return {
    by: (): Easing => ({ by: Math.max(relief, cools), why: cools > relief ? 'heat' : 'knock' }),
    /** After a cycle of `long` s that knocked or did not; `spent`: the spark was held back all it can be; `heat`: K
     * before the turbine, where there is one to spare. */
    turn(long: number, knocks: boolean, spent: boolean, { sparkOwn, boostLimit }: PetrolSettings, heat = 0) {
      const { eases, turbine } = petrolBench,
        most = boostLimit * 1e5 + eases.most;
      cools = sparkOwn ? 0 : clamp(cools + turbine.eases * (heat - turbine.stands) * long, 0, most);
      quiet = knocks ? 0 : quiet + long;
      if (sparkOwn) {
        relief = 0;
      } else if (quiet > eases.after) {
        relief = Math.max(0, relief - eases.back * long);
      } else if (spent && knocks) {
        relief = Math.min(most, relief + eases.by);
      }
    },
    stops: () => (relief = cools = 0),
  };
}

/** Whether launch control has the spark come late, so that the charge still burns as the exhaust opens. */
export const lateAtLaunch = ({ launch, throttle }: PetrolSettings, rpm: number) =>
  !!launch && throttle > petrolBench.launch.lever && rpm > launch - petrolBench.launch.within;

function createPetrolCylinder(bench: Bench, first: PetrolSettings): Cylinder {
  const machine = fitted(first.machine, first.camshaft, first.weakSprings),
    { speeds } = machine,
    { area, swept } = sizesOf(machine),
    /** How much larger it is than what the settings here were made for. */
    size = swept / sizesOf(machines.small).swept,
    carb = first.carburettor && createCarburettor(machine.carburettor),
    set = () => bench.settings().carburettor ?? first.carburettor!,
    kept = new Float32Array(carb ? bench.samples * carburettorChannels.length : 0),
    sprayed = new Float32Array(carb ? 0 : bench.samples * injectorChannels.length),
    spray = () => bench.settings().direct ?? first.direct!,
    /** What an injector is to give: nothing while its petrol is cut, at the limiter and with the key off. */
    meant = () => (shut ? 0 : wanted),
    direct = first.direct && createDirectInjection(machine, () => ({ ...spray(), asked: meant(), warmth })),
    port = !carb && !direct ? createPortInjection(machine, () => ({ asked: meant(), warmth })) : undefined,
    mixes: PetrolMixes | undefined = carb
      ? {
          passes: (gate) => carb.passes(gate, set().choke),
          step: (seconds, came, behind, holds, gone, back) =>
            carb.step(
              seconds,
              came,
              behind,
              holds,
              gone,
              { ...set(), throttle: engine.hands.throttle, warmth },
              back,
            ),
          wasted: () => 1 - evaporates(warmth),
        }
      : port && {
          step: (seconds, _came, _behind, holds, gone, back) => port.step(seconds, holds, gone, back),
          wasted: port.wasted,
        };
  const engine = createPetrolEngine(
    { throttle: first.throttle, compression: first.compression },
    {},
    mixes,
    machine,
    direct,
    first.boost === 'none' ? undefined : first.boost,
  );
  /** Of the pipe, 0 cold to 1 warm; and the mixture that the cylinder last drew in, as it was when the intake shut. The
   * engine's own goes on to the next charge. */
  let warmth = 0,
    drawn = engine.hands.mixture,
    /** The mixture that the injectors shall give. */
    wanted = drawn,
    /** An injector's petrol is cut. */
    shut = false,
    /** On the overrun the engine is to pop instead. */
    pops = false,
    /** While popping: this cycle's spark is left out, so that its charge leaves as it came. */
    skips = false,
    /** s that the engine has been on the overrun. */
    coasts = 0,
    /** Fast enough for that on the overrun, by the last cycle's speed: within one, a single cylinder's speed swings. */
    fast = false,
    /** Whether the last whole cycle burnt. */
    lit = false,
    /** Whether spark or petrol was held back at some time in this cycle: what it then left unburnt is no misfire. */
    cut = false,
    damage = 0,
    reading = still,
    /** The controller: ignition as the burning asks for it beside its map, what knocking takes off it, and its idle opening. */
    advance = 14,
    /** Whether this cycle was lit late because the crank barely turns: that says nothing about `advance`. */
    slow = false,
    /** Whether launch control lights it late: that says as little. */
    late = false,
    retard = 0,
    idles = 0.05,
    opening = 0,
    /** Where the plate is closing from, under the idle control. */
    closing = 0,
    /** Of the last cycle, as if it idled at 900: how far it was below that. */
    before = 0,
    /** Pa, the widest swing of the pressure in the cycle under way. */
    rings = 0,
    from: PetrolSnapshot | undefined,
    knocked: { at: number; swing: number; share: number }[] = [],
    time = 0;
  const easing = createEasing(),
    chance = createChance(),
    fire = createExhaustFire(size, machine.exhaust.opens, chance, () => engine.line.after),
    about = createAbout(chance),
    /** A row of its own, so that where the burnt gas lies leaves each cycle's eddies and mixture as they are. */
    lies = createAbout();
  const rpm = bench.rpm,
    /** What this cycle burns. */
    burns = () => (direct ? engine.hands.mixture : drawn),
    shuts = machine.intake.shuts - cycle;
  const snapshot = (): PetrolSnapshot => ({
    machine: first.machine,
    camshaft: first.camshaft,
    weakSprings: first.weakSprings,
    valves: engine.valves.save(),
    hands: { ...engine.hands },
    gas: { ...engine.gas },
    line: engine.line.save(),
    inlet: { ...engine.inlet },
    varies: { ...engine.varies },
    ...(direct && {
      direct: { saved: direct.save(), meter: { ...engine.meter }, drew: { ...engine.drew } },
    }),
  });

  /** The controller's map of the ignition over the charge, which it reads as the pressure in the intake pipe while that
   * comes in, so that a throttle that moves finds it right at once (set). A thin charge burns slowly: degrees earlier. */
  function mapped() {
    const { behind, air } = engine.line;
    return 18 * Math.max(0, 1 - behind.side(1).pressure / air.pressure);
  }

  /** Where the throttle's plate is to go. */
  function asked() {
    const settings = bench.settings();
    const opens = carb
      ? Math.max(settings.throttle, rests(set()))
      : !settings.idleOwn && bench.state() !== 'off'
        ? Math.max(
            settings.throttle,
            bench.state() === 'cranking' ? petrolBench.starts : opening,
            // As much air for each stroke as an idle takes.
            !pops ? 0 : settings.antiLag ? petrolBench.antiLag : Math.min(1, (idles * rpm()) / speeds.idle), // prettier-ignore
          )
        : settings.throttle;
    return Math.min(opens, bench.governed());
  }
  /** `asked`, on by this angle of the crank: under the idle control the plate follows the hand down to a little above the
   * idle opening, and closes the rest slowly. */
  function closes(angle: number) {
    const { throttle, idleOwn } = bench.settings(),
      eases = !carb && !idleOwn && bench.state() === 'running';
    closing = eases
      ? throttle +
        Math.max(0, Math.min(closing, petrolBench.dashpot.catches * idles) - throttle) *
          Math.exp(-angle / (cycle * petrolBench.dashpot.cycles))
      : throttle;
    return Math.max(asked(), Math.min(bench.governed(), closing));
  }
  /** What the engine gets for the next cycle; the plate moves on its own. */
  function hands(): PetrolHands {
    const settings = bench.settings(),
      state = bench.state(),
      cranking = state === 'cranking',
      throttle = asked();
    // Barely turning, a charge has time to knock: the controller lights late until the engine is away.
    slow = cranking || rpm() < speeds.slow;
    late = lateAtLaunch(settings, rpm());
    wanted = settings.mixtureOwn
      ? settings.mixture
      : cranking || (pops && settings.antiLag)
        ? 1.2
        : throttle > 0.8
          ? 1.1
          : 1;
    return {
      throttle,
      compression: settings.compression,
      octane: settings.octane,
      spark: settings.sparkOwn
        ? settings.spark
        : pops
          ? -petrolBench.pops[first.machine].late
          : late
            ? -petrolBench.launch.late
            : clamp((slow ? (state === 'running' ? 2 : -8) : advance + mapped()) - retard, -10, 50),
      // What burns is what the fuel system brings.
      mixture: engine.hands.mixture,
      speed: Math.max(speeds.stands, rpm()),
    };
  }
  const forget = () => {
    reading = { ...still, exhaustHeat: reading.exhaustHeat };
    knocked = [];
  };

  return {
    starter: machine.starter.petrol,
    limit: speeds.limit.petrol,
    governs: speeds.governs.petrol,
    cycle,
    speeds,
    task: createPetrolTask,
    angle: () => engine.angle,
    step(angle, speed) {
      // At the limiter an injector stops its petrol and the spark goes on, which burns what still dries off the wall;
      // a carburettor cannot, there the spark is cut, as it is where one wants the petrol to burn in the exhaust.
      const off = bench.state() === 'off',
        { launch, antiLag, pops: popping, throttle } = bench.settings(),
        sparks = !!carb || !!launch,
        overruns = fast && throttle < petrolBench.overrun.lever;
      pops =
        !carb &&
        overruns &&
        !off &&
        !bench.limited() &&
        (!!antiLag || (!!popping && coasts < petrolBench.pops[first.machine].lasts));
      shut =
        !carb &&
        (off ||
          (!sparks && bench.limited()) ||
          (overruns && !pops) ||
          (pops && !!antiLag && !!port && engine.hands.mixture > wanted));
      engine.ignition.cut = off || (sparks && bench.limited()) || (pops && skips);
      cut ||= off || bench.limited() || (!carb && overruns);
      engine.hands.speed = Math.max(speeds.stands, speed);
      const was = engine.angle,
        seconds = angle / ((speed * PI) / 30);
      coasts = overruns ? coasts + seconds : 0;
      engine.hands.throttle +=
        (closes(angle) - engine.hands.throttle) * (1 - Math.exp(-seconds / petrolBench.follows));
      engine.step(angle);
      fire.step(seconds, engine.angle);
      if (was < shuts && engine.angle >= shuts) {
        drawn = engine.hands.mixture;
      }
      if (bench.state() === 'running') {
        warmth = Math.min(1, warmth + seconds / petrolBench.warms);
      }
      time += seconds;
      rings = Math.max(rings, engine.rest.rings);
    },
    torque: (speed) =>
      engine.torque() -
      frictionWork(speed, machine) / cycle -
      damage * size * petrolBench.damageDrag -
      belted(engine.line),
    exhaust: () => engine.flows.exhaust,
    line: engine.line,
    valves: engine.valves,
    // What a cut injector leaves in the pipe is too thin to light.
    unburnt: () => (1 - engine.staleNow()) * burnable(burns()),
    heat: () => engine.heat(),
    pressure: () => engine.gas.pressure,
    rings: () => engine.rest.rings,
    sample(samples, at) {
      const { flame, gas, flows, rest, hands: used } = engine,
        burning = flame.lit && !flame.out && !flame.dead,
        share = flame.lit ? Math.min(1, flame.burnt / gas.mass) : 0,
        spark = round(engine.angle + (used.spark * PI) / 180),
        heat = engine.heat();
      samples.set(
        [
          gas.pressure,
          swept / (used.compression - 1) + area * pistonAt(machine.crank, engine.angle),
          flows.intake,
          flows.exhaust,
          flame.lit ? (flame.burnt > 0 ? share * flame.heat + (1 - share) * rest.heat : rest.heat) : heat,
          flame.lit ? flame.heat : heat,
          flame.lit ? flame.radius : 0,
          +burning,
          share,
          flame.lit ? flame.eddy : 0,
          clamp(1 - engine.staleNow(), 0, 1),
          +(!engine.ignition.cut && (spark < 0.14 || spark > cycle - 0.04)),
        ],
        at * petrolChannels.length,
      );
      if (carb) {
        const { air, drawn: suction, main, idle, pumped, film } = carb.state;
        kept.set([air, suction, main, idle, pumped, film], at * carburettorChannels.length);
      } else {
        sprayed.set(
          direct
            ? [direct.state.flow, direct.state.life, direct.state.reach, direct.state.sprayed]
            : [port!.state.flow, 0, 0, 0],
          at * injectorChannels.length,
        );
      }
    },
    adopt() {
      engine.adopt(hands());
      engine.line.reshape(bench.settings().pipes, bench.settings().turbo);
      engine.line.rest();
    },
    stands(seconds) {
      if (mixes) {
        drawn = engine.hands.mixture = mixes.step(
          seconds,
          0,
          petrol.air.pressure,
          engine.line.behind.holds(),
          0,
        );
      }
    },
    begin() {
      engine.adopt({ ...hands(), throttle: engine.hands.throttle });
      engine.line.reshape(bench.settings().pipes, bench.settings().turbo);
      // Set: no two cycles are alike in their eddies and in how the petrol has mixed.
      engine.varies.stirs = about(petrolBench.differs.stirs);
      engine.varies.mixture = about(petrolBench.differs.mixture);
      engine.varies.stale = lies(petrolBench.differs.stale);
      engine.begin();
      from = snapshot();
      rings = 0;
    },
    turn(long, exhaust, out, belt) {
      const settings = bench.settings(),
        speed = long > 0 ? (cycle / long) * (30 / PI) : rpm(),
        result = engine.result(Math.max(speeds.stands, speed)),
        fired = result.released > 1,
        /** Its flame went through at least half of the charge. */
        whole = result.released >= 0.5 * result.trapped * engine.gives(burns()),
        drag = damage * size * petrolBench.damageDrag,
        torque = (result.work - frictionWork(speed, machine)) / cycle - drag - belt,
        power = (torque * speed * PI) / 30 / 1000,
        burnt = fired ? result.paid / petrol.fuel.heat : engine.fed(),
        fuel = (1000 * burnt) / long,
        share = result.knock?.share ?? 0,
        swing = rings;
      if (share > 0) {
        knocked.push({ at: time, swing, share });
      }
      knocked = knocked.filter(({ at }) => time - at < 1);
      const banged = fire.turn(out);
      const exhaustHeat = exhaust ?? reading.exhaustHeat,
        mix = reading === still ? 1 : 1 - Math.exp(-long / 0.25),
        eased = (was: number, now: number) => was + mix * (now - was),
        next = {
          torque: eased(reading.torque, torque),
          power: eased(reading.power, power),
          fuel: eased(reading.fuel, fuel),
          exhaustHeat: eased(reading.exhaustHeat, exhaustHeat),
          // Where nothing lit it, all of it leaves.
          unburnt: eased(reading.unburnt, fired ? result.unburnt : +(burnt > 0)),
          filling: eased(reading.filling, engine.meter.air / (swept * outside)),
          peak: eased(reading.peak, result.peak.bar),
          misfires: eased(reading.misfires, +(result.paid > 0 && !cut && !whole)),
          knock: Math.max(0, ...knocked.map((one) => one.swing)) / 1e5,
          knockShare: Math.max(0, ...knocked.map((one) => one.share)),
        },
        heats = next.fuel * petrol.fuel.heat * 1e-6;
      reading = {
        ...next,
        efficiency: heats > 0 ? Math.max(0, next.power / heats) : 0,
        consumption: next.power > 0.2 ? (next.fuel * 3600) / next.power : undefined,
      };
      const done = {
        hands: { ...engine.hands, speed, mixture: burns() },
        ...(carb ? { carburettor: kept.slice() } : { injector: sprayed.slice() }),
        exhaustHeat,
        spark: fired ? engine.hands.spark : undefined,
        knock:
          result.knock && from
            ? {
                share,
                swing,
                angle: round((result.knock.angle * PI) / 180),
                // It was taken while the intake was still open: the waves are worked out with what was drawn in by its end.
                from: { ...from, hands: { ...from.hands, mixture: burns() } },
              }
            : undefined,
        bang: banged,
      };
      // Set: heavy knocking scuffs the crown, a share of the mixture beyond a tenth over some thousand cycles.
      damage = Math.min(1, damage + 0.0006 * Math.max(0, share - 0.08));

      // The controller: it lets half of the mixture burn a little after the top, and takes the spark back when it knocks.
      easing.turn(
        long,
        share > 0.02,
        retard >= petrolBench.retards,
        settings,
        engine.line.boost?.kind === 'turbo' ? next.exhaustHeat : 0,
      );
      if (share > 0.02) {
        retard = Math.min(petrolBench.retards, retard + 2);
      } else {
        retard = Math.max(0, retard - 0.1);
      }
      const running = bench.state() === 'running';
      fast = running && speed > speeds.idle * (fast ? petrolBench.overrun.to : petrolBench.overrun.from);
      if (
        fired &&
        !cut &&
        !slow &&
        !late &&
        !retard &&
        running &&
        !settings.sparkOwn &&
        Number.isFinite(result.burns.half)
      ) {
        advance = clamp(advance + clamp(0.3 * (result.burns.half - 9), -1.5, 1.5), 0, 50);
      }
      if (running) {
        // As if it idled at 900, whatever its own idle is.
        const short = 900 * (1 - speed / speeds.idle),
          most = petrolBench.idles,
          /** rpm a second that it gets slower. */
          fell = (short - before) / long;
        before = short;
        // It learns only near idle and while it is what feeds the engine: else it would come down to nothing meanwhile.
        // And not downwards while the dashpot still holds the plate open: the speed then says nothing about the opening.
        if (
          !cut &&
          (Math.abs(short) < 300 || fell < 60) &&
          (short > 0 || closing <= 1.05 * opening) &&
          opening > settings.throttle
        ) {
          // Slowly near idle, or it hunts with a heavy flywheel; fast where it runs far above, as after a start.
          idles = clamp(idles + (short < -300 ? 3e-4 : 6e-5) * clamp(short, -200, 300) * long, 0, most);
        }
        // It never closes further than it has learnt that idling takes, or the flame would go out on the way down.
        opening = clamp(idles + 6e-4 * short, idles, most);
      }
      lit = fired && whole;
      cut = false;
      skips = !skips;
      return { cycle: done, now: { rpm: speed, torque, power, fuel, share, soot: 0 } };
    },
    // A mixture that the carburettor has not yet brought to burn must not count as started when the starter swings it up.
    caught: () => lit,
    runs: () => (idles = Math.max(idles, 0.8 * petrolBench.starts)),
    eases: easing.by,
    stops() {
      opening = 0;
      easing.stops();
      lit = false;
    },
    still: forget,
    repair() {
      damage = 0;
      engine.valves.repair();
    },
    reading: () => reading,
    moment(turning) {
      const used = turning ? engine.hands : hands();
      return {
        spark: used.spark,
        mixture: carb ? drawn : turning ? burns() : wanted,
        throttle: used.throttle,
        ...(carb && {
          carburettor: {
            level: carb.state.level,
            film: carb.state.film,
            warmth,
            choke: set().choke,
            tap: set().tap,
            screw: set().screw,
            pumped: carb.state.pumped,
          },
        }),
        ...(direct && { direct: true as const }),
        retard: bench.settings().sparkOwn ? 0 : retard,
        damage,
        liquid: warmth < 1 ? engine.liquid() : 0,
        diesel: undefined,
      };
    },
  };
}

export type PetrolRun = ReturnType<typeof createPetrolRun>;
export function createPetrolRun(first: PetrolSettings = petrolSettings) {
  /** What the desk asks, and what the engine gets: the same but in a pull. */
  let asked = first,
    settings = first,
    state: PetrolState = 'off',
    ended: PetrolMoment['ended'],
    time = 0,
    owed = 0,
    /** Radians a second. */
    turns = 0,
    /** Seconds that the starter has turned it without its getting faster, and the most rpm it came to. */
    cranked = 0,
    fastest = 0,
    limited = false,
    /** 1, or -1 where a two-stroke turns backwards. */
    way = 1,
    /** N m that the holding brake has found to take, and rpm that it holds now. */
    takes = 0,
    holding = 0,
    /** N m s that it has taken in the cycle under way, and N m that it took through the last one. */
    taken = 0,
    took = 0,
    /** rpm as the governor's flyweights feel it, which do not follow each stroke. */
    felt = 0,
    /** Of the cycle under way: seconds, whether it began at its beginning, and of what left the cylinder and what left
     * the header its mass and mass times heat. */
    long = 0,
    whole = false,
    left = { mass: 0, heat: 0, fuel: 0 },
    spent = { mass: 0, heat: 0 },
    steps = 0,
    /** The last sample that was taken. */
    sampled: number | undefined,
    number = 0,
    samples = new Float32Array(petrolSamples * petrolChannels.length),
    done: PetrolCycle | undefined,
    /** Mean N m that a belt compressor took through the last cycle. */
    belt = 0,
    /** A valve flew off its cam in the last cycle. */
    floats = false;
  const machine = first.bulb ? hotBulb : first.rotary ? wankel : machines[first.machine],
    /** Slices of the exhaust pipe that the cut shows (the metres of each engine's parts). */
    drawn = Math.round(
      (first.bulb ? hotBulbDrawn : first.rotary ? wankelDrawn : drawnExhaust(engineShapes[first.machine].petrol)) / machine.pipes.slice.exhaust, // prettier-ignore
    ),
    rpm = () => (turns * 30) / PI,
    /** rpm at which the engine is cut back; all that holds it back goes by this. */
    limit = () => settings.launch ?? (settings.unlimited ? Infinity : cylinder.limit),
    /** It lets go a little under the limit, so that the strokes' own unevenness does not reach that. */
    governed = () => {
      const band = cylinder.governs;
      return band ? clamp((0.98 * limit() - felt) / band, 0, 1) : 1;
    };
  const bench: Bench = {
      settings: () => settings,
      state: () => state,
      rpm,
      limited: () => limited,
      governed,
      samples: petrolSamples,
      width: petrolChannels.length,
    },
    cylinder: Cylinder = first.bulb
      ? createHotBulbCylinder(bench)
      : first.rotary
        ? createWankelCylinder(bench, first.boost)
        : first.diesel
          ? createDieselCylinder(
              bench,
              fitted(first.machine, 'mild', first.weakSprings),
              first.boost === 'none' ? undefined : first.boost,
            )
          : createPetrolCylinder(bench, first),
    { speeds } = cylinder,
    boost = cylinder.line.boost,
    // The Wankel's sound repeats with each turn of its shaft, not with each of its chambers' cycles.
    ear = createEngineEar(first.rotary ? 2 * PI : cylinder.cycle),
    /** The steps between two samples of a kept cycle: a cycle has as many, however long it is. */
    apart = cylinder.cycle / (by * petrolSamples),
    round = (angle: number) => ((angle % cylinder.cycle) + cylinder.cycle) % cylinder.cycle,
    /** A four-stroke turns one way only. */
    wanted = () => (cylinder.wanted?.() ? -1 : 1);
  cylinder.line.ear.hears = ear.hears;
  let task = cylinder.task(first.task);

  /** The crank has come round: what the cycle gave, and what the next one is given. */
  /** rpm over the last whole cycle that it ran by itself. */
  let even = 0;
  function turn() {
    if (!whole) {
      return;
    }
    even = state === 'running' ? (cylinder.cycle / long) * (30 / PI) : 0;
    belt = boost ? boost.belt.work / cylinder.cycle : 0;
    const turned = cylinder.turn(
      long,
      spent.mass > 0 ? spent.heat / spent.mass : undefined,
      { heat: left.mass > 0 ? left.heat / left.mass : 0, fuel: left.fuel },
      belt,
    );
    if (turned) {
      done = {
        ...turned.cycle,
        number: ++number,
        samples: samples.slice(),
      };
      task.cycle(long, { ...turned.now, settings });
    }
  }

  /** A new cycle begins here. */
  function begin() {
    cylinder.begin();
    if (cylinder.valves) {
      floats = cylinder.valves.seen.floats;
      cylinder.valves.seen.floats = false;
    }
    if (boost) {
      boost.belt.work = 0;
    }
    long = 0;
    left = { mass: 0, heat: 0, fuel: 0 };
    spent = { mass: 0, heat: 0 };
    whole = true;
  }

  function off(why?: PetrolMoment['ended']) {
    state = 'off';
    ended = why;
    turns = 0;
    cylinder.stops();
    cylinder.still();
    done = undefined;
    release();
    task.stopped(why);
  }

  /** The dyno pull: whether it waits for the engine to start, the one under way, and the last one that is done. */
  let waits = false,
    pull: ReturnType<typeof createPull> | undefined,
    pulled: Pull | undefined,
    pullsDone = 0,
    /** J that the brake and a task's load have taken in the cycle under way, and rad/s as it began. */
    worked = 0,
    began = 0;
  /** What the engine gets: the desk's, and in a pull the lever that it has in its own hand, and the brake. */
  const steers = () => {
    settings = pull
      ? { ...asked, throttle: pull.opens ? wholeLever(asked) : 0, hold: true, launch: undefined }
      : asked;
  };
  const release = () => {
    waits = false;
    pull = undefined;
    steers();
  };
  function pulls(seconds: number) {
    if (waits && state === 'running') {
      waits = false;
      const name = first.bulb ? 'bulb' : first.rotary ? 'wankel' : first.machine === 'big' ? 'big' : first.diesel ? 'diesel' : 'small'; // prettier-ignore
      pull = createPull(name, topOf(cylinder.limit, cylinder.governs), settings.unlimited);
      steers();
    }
    if (pull?.step(seconds, felt, limited)) {
      steers();
    }
    if (pull?.state === 'done') {
      const { curve } = pull;
      pulled = { number: ++pullsDone, state: 'done', speed: holding, lever: settings.throttle, curve };
      if (curve) {
        task.pulled?.(curve.most.power.value, cylinder.moment(true).damage);
      }
      release();
    }
  }

  /** N m that the brake takes. A holding one only ever takes: it lets go of an engine that is slower than it is set to. */
  function brakes(speed: number, seconds: number) {
    if (!settings.hold || state !== 'running') {
      takes = 0;
      holding = felt;
      return settings.hold || settings.launch ? 0 : (settings.load * speed) / speeds.full;
    }
    const { holds, falls } = petrolBench,
      to = pull?.speed ?? settings.speed;
    holding = Math.max(
      to,
      holding - Math.min(falls.by * speeds.full, falls.lands * (holding - to)) * seconds,
    );
    const over = ((felt - holding) * PI) / 30;
    takes = Math.max(0, takes + settings.flywheel * holds * holds * over * seconds);
    return Math.max(0, takes + 2 * settings.flywheel * holds * over);
  }

  /** bar that the tank has held over the last seconds, and why it is short of its limit. */
  let held = 0;
  const short = (): BoostShort => {
    const eases = cylinder.eases?.();
    return state !== 'running' || !boost ? undefined : eases && eases.by > 2e3 ? eases.why : boost.short();
  };

  /** A two-stroke whose way has run out: where the gas pushes back harder than friction holds, it goes the other way,
   * else it stands. */
  function thrown() {
    cylinder.turnBack!();
    if (cylinder.torque(0) > 0) {
      way = -way;
      whole = false;
      turns = slowest;
      // Its early fire has thrown the wheel back the way it is wished: the hand lets go, and the pump goes on by itself.
      if (state === 'cranking' && way === wanted() && cylinder.caught()) {
        state = 'running';
        cylinder.runs();
      }
      return;
    }
    cylinder.turnBack!();
    turns = 0;
    if (state === 'running') {
      off('stalled');
    }
  }

  /** One step of the crank; the seconds it took. */
  function step() {
    const seconds = by / turns,
      was = cylinder.angle(),
      speed = rpm();
    felt += (speed - felt) * (1 - Math.exp(-seconds / petrolBench.feels));
    limited = speed > limit() || (limited && speed > 0.99 * limit());
    pulls(seconds);
    if (boost) {
      boost.set.limit = settings.boostLimit * 1e5 - (cylinder.eases?.().by ?? 0);
      boost.set.lever = settings.throttle;
      held += ((boost.state.pressure - cylinder.line.air.pressure) / 1e5 - held) * Math.min(1, seconds / 3);
    }
    cylinder.step(by, speed);
    long += seconds;
    time += seconds;
    const out = cylinder.exhaust();
    if (out > 0) {
      left.mass += out * seconds;
      left.heat += out * seconds * cylinder.heat();
      left.fuel += out * seconds * cylinder.unburnt();
    }
    const leaves = cylinder.line.after.at(cylinder.line.header - 1);
    if (leaves.flow > 0) {
      spent.mass += leaves.flow * seconds;
      spent.heat += leaves.flow * seconds * leaves.heat;
    }
    ear.turned(
      by,
      cylinder.angle(),
      cylinder.pressure(),
      cylinder.rings(),
      boost && {
        kind: boost.kind,
        shaft:
          boost.kind === 'turbo'
            ? boost.state.speed
            : boost.set.crank * machines[first.machine].boost.belt.ratio,
        flow: boost.state.flow,
        rise: boost.state.pressure - cylinder.line.air.pressure,
      },
      cylinder.valves?.seen.blow,
    );
    if (++steps % apart === 0) {
      const at = Math.round(round(cylinder.angle()) / (by * apart)) % petrolSamples,
        { flows, after, behind } = cylinder.line;
      cylinder.sample(samples, at);
      sampled = at;
      samples.set(
        [
          flows.mouth,
          flows.throttle,
          after.momentum[drawn]! * after.areas[drawn]!,
          behind.density.at(-1)!,
          after.density[0]!,
          after.side(-1).heat,
          cylinder.below?.() ?? shareOf(cylinder.line.before),
          shareOf(behind),
          shareOf(after, drawn),
          boost ? boost.state.flow - boost.belt.returns : 0,
          boost ? after.flows.last : 0,
          boost ? boost.holds() / boost.volume : 0,
          boost ? after.density.at(-1)! : 0,
          boost ? cylinder.line.tail.density[0]! : 0,
          boost ? boost.state.flow - boost.belt.returns - boost.vent.flow : 0,
          boost ? cylinder.line.tail.flows.first : 0,
        ],
        (at + 1) * petrolChannels.length - pipeChannels.length,
      );
      samples.set(
        [rpm(), cylinder.valves?.intake.lift ?? 0, cylinder.valves?.exhaust.lift ?? 0],
        at * petrolChannels.length + petrolChannels.indexOf('speed'),
      );
    }
    const { torque, to } = cylinder.starter,
      // A two-stroke's swing pushes along with the wheel, whichever way it is going just now.
      starts = state === 'cranking' ? torque * Math.max(0, 1 - speed / to) : 0;
    const taking = state === 'cranking' ? 0 : brakes(speed, seconds);
    taken += taking * seconds;
    worked += (taking + task.load) * by;
    const sum = cylinder.torque(speed) + starts - (state === 'cranking' ? 0 : taking + task.load);
    const square = turns * turns + (2 * sum * by) / settings.flywheel;
    turns = Math.sqrt(Math.max(0, square));
    const came = cylinder.angle() < was;
    if (cylinder.turnBack && square < slowest ** 2) {
      thrown();
    }
    if (came) {
      // It takes by fits and starts within a turn: what counts for the load bank is the mean.
      took = taken / long;
      taken = 0;
      if (whole) {
        const gained = (settings.flywheel * (turns * turns - began * began)) / 2;
        pull?.cycle((cylinder.cycle / long) * (30 / PI), (worked + gained) / cylinder.cycle);
      }
      worked = 0;
      began = turns;
      turn();
      begin();
    }
    if (state === 'cranking') {
      cranked += seconds;
      // A heavy flywheel takes its time.
      if (rpm() > 1.02 * fastest) {
        fastest = rpm();
        cranked = 0;
      }
      // A two-stroke counts as started once it runs by its own fire, whichever way that throws it.
      const away = cylinder.turnBack ? speeds.full / 4 : 1.1 * cylinder.starter.to;
      if (rpm() > away && cylinder.caught()) {
        state = 'running';
        cylinder.runs();
      } else if (cranked > cylinder.starter.gives) {
        off('no start');
      }
    } else if (state === 'running' && rpm() < speeds.stalls) {
      off('stalled');
    } else if (state === 'off' && rpm() < speeds.stands) {
      // It comes to rest.
      turns = 0;
      cylinder.still();
    }
    return seconds;
  }

  return {
    set(next: PetrolSettings) {
      if (next.task !== settings.task) {
        task = cylinder.task(next.task);
      }
      // A hand on what the pull has in its own ends it.
      if ((['throttle', 'load', 'speed', 'hold'] as const).some((key) => next[key] !== asked[key])) {
        release();
      }
      asked = next;
      steers();
    },
    order(order: PetrolOrder) {
      if (order === 'release') {
        release();
        return;
      }
      if (order === 'pull') {
        release();
        waits = true;
      }
      if ((order === 'crank' || order === 'pull') && state === 'off') {
        if (!turns) {
          cylinder.adopt();
          if (cylinder.turnBack) {
            // The hand first takes the wheel back against the compression, away from where it is to go.
            if (way !== -wanted()) {
              cylinder.turnBack();
              way = -way;
            }
          }
        }
        state = 'cranking';
        ended = undefined;
        cranked = fastest = 0;
        turns = Math.max(turns, 1);
        whole = false;
      } else if (order === 'stop' && state !== 'off') {
        state = 'off';
        release();
        cylinder.stops();
        task.stopped(undefined);
      } else if (order === 'repair') {
        cylinder.repair();
      }
    },
    /** Runs on by this much true time. */
    advance(seconds: number) {
      // What a slow machine cannot work out within reason is dropped: the engine then runs behind, and never halts.
      owed = Math.min(owed + seconds, 0.5);
      if (ear.full) {
        ear.take(cylinder.line.outlet);
      }
      while (owed > 0) {
        if (turns > 0) {
          owed -= step();
          continue;
        }
        // A starter that cannot turn the crank over gives up in time.
        const stands = state === 'cranking' ? Math.min(owed, 0.002) : owed;
        time += stands;
        owed -= stands;
        if (state === 'cranking') {
          cranked += stands;
          turns = Math.max(turns, 1);
          if (cranked > cylinder.starter.gives) {
            off('no start');
          }
        }
        if (state === 'off') {
          cylinder.adopt();
        }
        cylinder.stands?.(stands);
      }
      task.tick(seconds, state, rpm(), settings);
    },
    /** The last whole cycle, if a new one is there since it was asked. */
    take(): PetrolCycle | undefined {
      const taken = done;
      done = undefined;
      return taken;
    },
    /** What it gave its sound since that was asked. */
    heard: () => ear.take(cylinder.line.outlet),
    get moment(): PetrolMoment {
      return {
        time,
        state,
        ended,
        rpm: rpm(),
        evenRpm: (state === 'running' && even) || rpm(),
        angle: round(cylinder.angle()),
        reading: cylinder.reading(),
        ...cylinder.moment(turns > 0),
        ...(first.bulb && { bulb: { ...cylinder.moment(turns > 0).bulb!, backwards: way < 0 } }),
        ...(boost && {
          boost: {
            bar: (boost.state.pressure - cylinder.line.air.pressure) / 1e5,
            rpm:
              boost.kind === 'turbo'
                ? (boost.state.speed * 30) / PI
                : rpm() * machines[first.machine].boost.belt.ratio,
            takes: turns > 0 ? belt : 0,
            eased: (cylinder.eases?.().by ?? 0) / 1e5,
            held,
            kind: boost.kind,
            flow: boost.state.flow,
            gate: boost.state.opens,
            lifts: boost.state.lifts,
            short: short(),
            lag: boost.spool.lag,
          },
        }),
        limited: limited || (governed() < 1 && governed() * (cylinder.richer?.() ?? 1) < settings.throttle),
        ...(turns > 0 &&
          sampled !== undefined && {
            now: {
              samples: samples.slice(sampled * petrolChannels.length, (sampled + 1) * petrolChannels.length),
              ...cylinder.row?.(sampled),
            },
          }),
        ...(cylinder.valves && {
          valves: {
            floats: floats && turns > 0,
            bent: { intake: cylinder.valves.intake.bent, exhaust: cylinder.valves.exhaust.bent },
          },
        }),
        takes: settings.hold && state === 'running' ? took : 0,
        pull: waits
          ? { number: pullsDone + 1, state: 'starts', speed: 0, lever: 0, curve: undefined }
          : pull
            ? {
                number: pullsDone + 1,
                state: pull.state,
                speed: holding,
                lever: settings.throttle,
                curve: pull.curve,
              }
            : pulled,
        load: task.load,
        task: task.state,
      };
    },
  };
}
