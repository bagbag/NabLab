import type { Look } from '../looks';
import { dieselBench, dieselStandIn } from './diesel-cylinder';
import { dieselTasks } from './diesel-tasks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { petrolDriveTasks, type PetrolDriveSettings } from './petrol-drive';
import type { PetrolHands } from './petrol-engine';
import { petrolBench, petrolSettings, type PetrolSettings } from './petrol-run';
import { petrolTasks } from './petrol-tasks';
import { scalarObjectDefaults } from './scalar-document';

export const petrolSceneCatalogue = [
  {
    id: 'petrol-engine',
    name: 'Combustion engine',
    group: 'Machines',
    description:
      'A four-stroke single-cylinder engine on a test bench, petrol or diesel, computed cycle by cycle: flame or fuel spray, knocking or smoke, crank and brake, or the drive of a light vehicle. It runs at true speed for sound and readings; the picture is slowed like under a stroboscope.',
    tryThis:
      'Start, open the throttle, turn compression up and octane down, then set the ignition too early and listen.',
  },
] as const;
export type PetrolSceneId = (typeof petrolSceneCatalogue)[number]['id'];

/** The desk numbers the tasks of the bench and of the drive in one row: those of the drive follow. */
export const petrolBenchTasks = petrolTasks.length - 1;

/** The desk's settings from the grid's. */
export function petrolSettingsOf(params: Readonly<Record<string, number>>): PetrolSettings {
  const settings: PetrolSettings = {
    ...petrolSettings,
    throttle: params.throttle!,
    spark: params.spark!,
    sparkOwn: params.spark_own === 1,
    mixture: params.mixture!,
    mixtureOwn: params.mixture_own === 1,
    idleOwn: params.idle_own === 1,
    compression: params.compression!,
    octane: params.octane!,
    hold: params.brake === 1,
    speed: params.speed!,
    load: params.load!,
    task: params.brake !== 2 && params.task! <= petrolBenchTasks ? params.task! : 0,
  };
  if (params.engine !== 1) {
    return params.carburettor === 1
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
    throttle: params.fuel! / dieselBench.most,
    // The diesel has its own tasks, on the bench only.
    task: params.brake !== 2 && params.task! <= dieselTasks.length - 1 ? params.task! : 0,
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
/** The vehicle, where the brake is set to drive. */
export function petrolDriveSettingsOf(
  params: Readonly<Record<string, number>>,
): PetrolDriveSettings | undefined {
  return params.brake === 2
    ? {
        mass: params.mass!,
        flywheel: params.flywheel!,
        gear: params.gear!,
        gearOwn: params.gear_own === 1,
        clutch: params.clutch!,
        clutchOwn: params.clutch_own === 1,
        brake: params.road_brake!,
        hill: params.hill!,
        road: params.road!,
        task: params.engine === 1 ? 0 : Math.max(0, params.task! - petrolBenchTasks),
        diesel: params.engine === 1,
      }
    : undefined;
}

/** Going over to the drive: the accelerator alone then moves the vehicle, whatever was last set by hand. */
const sets = {
  brake: 2,
  throttle: 0,
  spark_own: 0,
  mixture_own: 0,
  idle_own: 0,
  gear: 1,
  gear_own: 0,
  clutch: 0,
  clutch_own: 0,
  road_brake: 0,
};
/** What choosing a task puts on the desk; `drive` is task 0 of the drive. A task of the bench leaves the drive. */
export function petrolChosen(task: number | 'drive', driving: boolean): Readonly<Record<string, number>> {
  if (task === 'drive') {
    return { ...sets, task: 0 };
  }
  if (task > petrolBenchTasks) {
    const begins: Partial<PetrolDriveSettings> = petrolDriveTasks[task - petrolBenchTasks]!.begins,
      { gear, gearOwn, clutch, clutchOwn, brake } = begins;
    return {
      ...sets,
      task,
      ...(gear !== undefined && { gear }),
      ...(gearOwn !== undefined && { gear_own: +gearOwn }),
      ...(clutch !== undefined && { clutch }),
      ...(clutchOwn !== undefined && { clutch_own: +clutchOwn }),
      ...(brake !== undefined && { road_brake: brake }),
    };
  }
  return { ...(driving && { brake: 0, throttle: 0 }), task, ...petrolTasks[task]!.begins };
}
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
/** What going over to the other engine puts on the desk: it stands, with its own flywheel and no task. */
export const engineChosen = (diesel: boolean): Readonly<Record<string, number>> => ({
  engine: +diesel,
  task: 0,
  stand: 0,
  flywheel: diesel ? dieselBench.inertia : petrolBench.inertia,
  ...(diesel && { speed: 2000 }),
});
/** What the engine stands with while it does not run. */
export const petrolHandsOf = (params: Readonly<Record<string, number>>): PetrolHands =>
  params.engine === 1
    ? { ...dieselStandIn, speed: params.speed! }
    : {
        spark: params.spark!,
        throttle: params.throttle!,
        compression: params.compression!,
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
