import type { Look } from '../looks';
import { dieselStandIn } from './diesel-cylinder';
import { dieselTasks } from './diesel-tasks';
import { hotBulb, liftOffs, machines, turboStart, wankel, type Machine, type MachineName, type TurboBuilt } from './engine-machine'; // prettier-ignore
import { topOf, type PullName } from './engine-pull';
import { silencers, type ExhaustShape } from './exhaust-line';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import type { PetrolHands } from './petrol-engine';
import { petrolSettings, type PetrolSettings } from './petrol-run';
import { petrolTasks } from './petrol-tasks';
import { scalarObjectDefaults } from './scalar-document';
import { camshafts, compressionMost, fitted } from './valve-train';

export const petrolSceneCatalogue = [
  {
    id: 'petrol-engine',
    name: 'Combustion engine',
    group: 'Machines',
    description:
      'An engine on a test bench, computed cycle by cycle: a four-stroke on petrol or diesel, a two-stroke with a hot bulb or a Wankel. Flame or spray, knock or smoke, flywheel and a dynamo on a load bank. Sound and readings at true speed; the picture is slowed as under a stroboscope.',
    tryThis:
      'Start, open the throttle, turn compression up and octane down, then set the ignition too early and listen.',
  },
] as const;
export type PetrolSceneId = (typeof petrolSceneCatalogue)[number]['id'];

/** Which engine stands on the bench, and how its fuel comes in, as the grid numbers them. `injector` sprays into the
 * intake, `direct` into the cylinder. */
export const machineOf = (params: Readonly<Record<string, number>>): MachineName =>
  params.machine === 1 || params.machine === 2 ? 'big' : 'small';
/** Whether the Wankel stands there, in the small engine's place: its own engine, and the small one's bench, flywheel,
 * dynamo and load bank. */
export const wankelOn = (params: Readonly<Record<string, number>>) => params.machine === 3;
/** Whether the two-stroke with the hot bulb stands there, in the big engine's place: its own engine, and the big one's
 * room, flywheel, dynamo and load bank. */
export const hotBulbOn = (params: Readonly<Record<string, number>>) => params.machine === 2;
/** What the desk reads of the two-stroke: its own speeds, dose and gauges, and else the big engine's. */
const twoStroke: Machine = {
  ...machines.big,
  bore: hotBulb.bore,
  crank: hotBulb.crank,
  speeds: {
    ...machines.big.speeds,
    idle: hotBulb.speeds.idle,
    full: hotBulb.speeds.full,
    limit: { petrol: hotBulb.speeds.limit, diesel: hotBulb.speeds.limit },
    governs: { petrol: hotBulb.speeds.governs, diesel: hotBulb.speeds.governs },
  },
  dose: hotBulb.dose,
  desk: {
    ...machines.big.desk,
    gauges: { ...machines.big.desk.gauges, speed: { petrol: 800, diesel: 800 }, torque: 700, power: 40 },
    flywheel: [15, 120],
    held: { petrol: [300, 630], diesel: [300, 630] },
  },
};
/** The same of the Wankel: its own speeds, and else the small engine's. `bore` is the housing's width, which the desk
 * does not show. */
const rotor: Machine = {
  ...machines.small,
  boost: wankel.boost,
  // Dials for its 72 N m and 37 kW.
  desk: { ...machines.small.desk, gauges: { ...machines.small.desk.gauges, torque: 100, power: 50 } },
  speeds: {
    ...machines.small.speeds,
    idle: wankel.speeds.idle,
    full: wankel.speeds.full,
    limit: { petrol: wankel.speeds.limit, diesel: wankel.speeds.limit },
  },
};
/** With its turbo at the most boost it gives over 100 N m and nearly 60 kW. */
const boostedRotor: Machine = {
  ...rotor,
  desk: { ...rotor.desk, gauges: { ...rotor.desk.gauges, torque: 150, power: 75 } },
};
/** The sizes and speeds of the engine that stands on the bench, as the desk shows them. */
export const benchOf = (params: Readonly<Record<string, number>>): Machine =>
  hotBulbOn(params)
    ? twoStroke
    : wankelOn(params)
      ? params.boost === 1
        ? boostedRotor
        : rotor
      : machines[machineOf(params)];
export const feeds = ['injector', 'direct', 'carburettor', 'diesel'] as const;
export const feedOf = (params: Readonly<Record<string, number>>) => feeds[params.feed ?? 0]!;
export const boosts = ['none', 'turbo', 'belt'] as const;
/** What can boost this engine on this fuel. A carburettor cannot be boosted: its jets sit at the throttle, which would
 * have to move before the compressor. Nor can the two-stroke: its crankcase is its pump. */
export function boostsOf(params: Readonly<Record<string, number>>) {
  const { limits } = benchOf(params).boost,
    feed = feedOf(params);
  return hotBulbOn(params) || feed === 'carburettor'
    ? (['none'] as const)
    : boosts.filter((kind) => kind === 'none' || limits[feed === 'diesel' ? 'diesel' : 'petrol'][kind]);
}
/** What does boost it. */
export const boostOf = (params: Readonly<Record<string, number>>) =>
  boostsOf(params).find((kind) => kind === boosts[params.boost ?? 0]) ?? 'none';
/** bar of gauge that the desk's boost limit begins at. */
export const leastBoost = 0.2;
/** The most and the beginning of the limit, of this engine on this fuel with this boost (without any: a turbo's). */
export function boostLimitsOf(params: Readonly<Record<string, number>>) {
  const own = benchOf(params).boost.limits[feedOf(params) === 'diesel' ? 'diesel' : 'petrol'];
  return (params.boost === 2 && own.belt) || own.turbo!;
}
/** The limit in bar, inside what the engine takes: another engine's or a link's may lie outside. */
export function boostLimitOf(params: Readonly<Record<string, number>>) {
  const [most, begins] = boostLimitsOf(params);
  return Math.min(most, Math.max(leastBoost, params.boost_limit ?? begins));
}

/** Which engine a dyno pull pulls, and the rpm at which it ends. */
export function pullOf(params: Readonly<Record<string, number>>): Readonly<{ name: PullName; top: number }> {
  const diesel = feedOf(params) === 'diesel',
    { limit, governs } = benchOf(params).speeds,
    fuel = diesel ? 'diesel' : 'petrol';
  return {
    name: hotBulbOn(params) ? 'bulb' : wankelOn(params) ? 'wankel' : machineOf(params) === 'big' ? 'big' : diesel ? 'diesel' : 'small', // prettier-ignore
    top: topOf(limit[fuel], governs[fuel]),
  };
}
/** The turbo as the desk has it built. A diesel has no throttle that shuts, and so no lift-off valve. */
export const turboOf = (params: Readonly<Record<string, number>>): TurboBuilt =>
  boostOf(params) !== 'turbo'
    ? turboStart
    : {
        wheels: params.turbo_wheels!,
        nozzle: params.turbo_housing!,
        liftOff: feedOf(params) === 'diesel' ? 'none' : liftOffs[params.lift_off!]!,
        airbox: params.airbox === 1,
        gatePipe: params.gate_pipe === 1,
      };
/** Ready-made ones to begin from: what each puts on the desk. */
export const turboKinds = {
  quick: { turbo_wheels: 0.8, turbo_housing: 0.8 },
  'as built': { turbo_wheels: 1, turbo_housing: 1 },
  huge: { turbo_wheels: 1.5, turbo_housing: 1.2 },
} as const;

/** The camshaft in it: the ported engines have none, and a diesel keeps its own, since its crown comes within 2 mm of its
 * valves at the top. */
export const camshaftOf = (params: Readonly<Record<string, number>>) =>
  hotBulbOn(params) || wankelOn(params) || feedOf(params) === 'diesel'
    ? 'mild'
    : camshafts[params.camshaft ?? 0]!;
/** Weak valve springs: of the small four-strokes alone, the big one never gets near their limit. */
export const weakSpringsOf = (params: Readonly<Record<string, number>>) =>
  params.springs === 1 && machineOf(params) === 'small' && !hotBulbOn(params) && !wankelOn(params);
/** The petrol engine's compression, no higher than lets its valves clear the crown. */
export const mostCompression = (params: Readonly<Record<string, number>>) =>
  Math.floor(10 * Math.min(13, compressionMost(fitted(machineOf(params), camshaftOf(params))))) / 10;
const compressionOf = (params: Readonly<Record<string, number>>) =>
  Math.min(params.compression!, mostCompression(params));
/** Whether rev limiter or governor is switched off. The hot bulb's governor is its fuel pump, which stays; no part of the
 * Wankel that speed would harm is worked out, so it keeps its limiter. */
export const unlimitedOf = (params: Readonly<Record<string, number>>) =>
  params.unlimited === 1 && !hotBulbOn(params) && !wankelOn(params);
/** Whether launch control can be had: it feeds a turbine with petrol that burns late and cuts sparks, where a governor would
 * shut the throttle. */
export const launches = (params: Readonly<Record<string, number>>) =>
  boostOf(params) === 'turbo' && feedOf(params) !== 'diesel' && !benchOf(params).speeds.governs.petrol;
/** Whether it holds the engine. */
export const launchOn = (params: Readonly<Record<string, number>>) => params.brake === 2 && launches(params);
/** Whether anti-lag can be had. Not on the Wankel: on so much air it does not come down from 4600 rpm, and with less its
 * turbo gains nothing. */
export const antiLags = (params: Readonly<Record<string, number>>) => launches(params) && !wankelOn(params);
export const exhaustOf = (params: Readonly<Record<string, number>>): ExhaustShape => ({
  silencer: silencers[params.silencer!]!,
  size: params.silencer_size!,
  header: params.header!,
  width: params.pipe_width!,
  tail: params.tailpipe!,
});
/** The tasks whose numbers are set for the engine on the bench. */
export function petrolTasksOf(params: Readonly<Record<string, number>>) {
  const engine = hotBulbOn(params) ? 'bulb' : wankelOn(params) ? 'wankel' : machineOf(params);
  return petrolTasks.filter(({ machine }) => !machine || machine === engine);
}
/** The desk's settings from the grid's. */
export function petrolSettingsOf(params: Readonly<Record<string, number>>): PetrolSettings {
  const settings: PetrolSettings = {
    ...petrolSettings,
    machine: machineOf(params),
    camshaft: camshaftOf(params),
    weakSprings: weakSpringsOf(params),
    unlimited: unlimitedOf(params),
    throttle: params.throttle!,
    spark: params.spark!,
    sparkOwn: params.spark_own === 1,
    mixture: params.mixture!,
    mixtureOwn: params.mixture_own === 1,
    idleOwn: params.idle_own === 1,
    pops: params.pops === 1,
    antiLag: params.anti_lag === 1 && antiLags(params),
    launch: launchOn(params) ? params.launch_speed! : undefined,
    compression: compressionOf(params),
    octane: params.octane!,
    hold: params.brake === 1,
    speed: params.speed!,
    load: params.load!,
    flywheel: params.flywheel!,
    pipes: exhaustOf(params),
    task: petrolTasksOf(params).some(({ task }) => task === params.task) ? params.task! : 0,
    boost: boostOf(params),
    boostLimit: boostLimitOf(params),
    turbo: turboOf(params),
  };
  if (hotBulbOn(params)) {
    return {
      ...settings,
      bulb: { lamp: params.lamp === 1, backwards: params.backwards === 1 },
    };
  }
  if (wankelOn(params)) {
    return { ...settings, rotary: true };
  }
  if (feedOf(params) === 'direct') {
    return { ...settings, direct: { start: params.petrol_start!, pressure: params.petrol_pressure! } };
  }
  if (feedOf(params) !== 'diesel') {
    return feedOf(params) === 'carburettor'
      ? {
          ...settings,
          // Its mixture is nobody's to set, and its idle is the screw's.
          mixtureOwn: false,
          idleOwn: true,
          carburettor: {
            choke: params.choke!,
            tap: params.tap === 1,
            pump: params.pump === 1,
            screw: params.screw!,
          },
        }
      : settings;
  }
  return {
    ...settings,
    throttle: params.fuel! / machines[settings.machine].dose.most,
    // The diesel has its own tasks.
    task: params.task! < dieselTasks.length ? params.task! : 0,
    diesel: {
      start: params.injection_start!,
      startOwn: params.start_own === 1,
      injection: params.injection!,
      compression: params.diesel_compression!,
      glow: params.glow === 1,
      cold: params.cold === 1,
    },
  };
}
/** What choosing a task of the petrol engine puts on the desk. */
export const petrolChosen = (task: number): Readonly<Record<string, number>> => ({
  task,
  ...petrolTasks[task]!.begins,
});
/** What choosing a task of the diesel puts on the desk. */
export function dieselChosen(task: number): Readonly<Record<string, number>> {
  const { injection, compression, start, ...begins }: Partial<Record<string, number>> =
    dieselTasks[task]!.begins;
  return {
    ...begins,
    ...(injection !== undefined && { injection }),
    ...(compression !== undefined && { diesel_compression: compression }),
    ...(start !== undefined && { injection_start: start }),
    task,
  } as Readonly<Record<string, number>>;
}
/** What going over to the two-stroke puts on the desk: a cold one, the blowlamp out. */
export const hotBulbChosen = (): Readonly<Record<string, number>> => ({
  machine: 2,
  feed: 0,
  boost: 0,
  task: 0,
  stand: 1,
  flywheel: hotBulb.flywheel,
  speed: hotBulb.speeds.full,
  load: 0,
  throttle: 0,
  idle_own: 0,
  brake: 0,
  lamp: 0,
  backwards: 0,
  // Its own is a bare pot, and wool it never has.
  silencer: 2,
});
/** What going over to the Wankel puts on the desk. */
export const wankelChosen = (): Readonly<Record<string, number>> => ({
  machine: 3,
  feed: 0,
  boost: 0,
  boost_limit: wankel.boost.limits.petrol.turbo![1],
  task: 0,
  stand: 1,
  flywheel: wankel.flywheel,
  speed: wankel.speeds.full,
  // N m at full speed: what it can hold at the top of its range.
  load: 50,
  throttle: 0,
  idle_own: 0,
  spark_own: 0,
  mixture_own: 0,
  brake: 0,
});
/** What going over to another engine or fuel system puts on the desk: a stopped engine with what it comes with. */
export function engineChosen(
  now: Readonly<Record<string, number>>,
  next: Readonly<{ machine?: MachineName; feed?: (typeof feeds)[number] }>,
): Readonly<Record<string, number>> {
  const name = next.machine ?? machineOf(now),
    feed = next.feed ?? feedOf(now),
    { begins, speeds, flywheel, dose } = machines[name],
    { load, ...rest } = begins,
    diesel = feed === 'diesel',
    machine = +(name === 'big'),
    // Another engine, or petrol for diesel: the limit begins anew.
    other = wankelOn(now) || name !== machineOf(now) || diesel !== (feedOf(now) === 'diesel');
  return {
    machine,
    feed: feeds.indexOf(feed),
    task: 0,
    // A newly chosen engine is seen whole.
    stand: next.machine ? 1 : feed === 'carburettor' ? 2 : 0,
    flywheel: flywheel[diesel ? 'diesel' : 'petrol'],
    speed: diesel && name === 'small' ? 2000 : speeds.full,
    fuel: dose.starting,
    // A carburettor has no idle control: the generator is switched off, so that the screw can hold the idle.
    load: feed === 'carburettor' ? 0 : load,
    ...(name !== machineOf(now) && rest),
    ...(other && { boost_limit: boostLimitsOf({ ...now, machine, feed: feeds.indexOf(feed) })[1] }),
  };
}
/** What the engine stands with while it does not run. */
export const petrolHandsOf = (params: Readonly<Record<string, number>>): PetrolHands =>
  feedOf(params) === 'diesel'
    ? { ...dieselStandIn, speed: params.speed! }
    : {
        spark: params.spark!,
        throttle: params.throttle!,
        compression: compressionOf(params),
        octane: params.octane!,
        mixture: params.mixture!,
        speed: params.speed!,
      };

/** The engine, and the Look that leaves the picture to it. */
export function petrolSceneParts(id: PetrolSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Combustion engine',
      appearance: 'petrol-engine',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...defaultGridDefinition('petrol'), size: 64, extent: { width: 1.6, height: 0.9 } },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
