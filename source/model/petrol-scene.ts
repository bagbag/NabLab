import type { Look } from '../looks';
import { dieselBench, dieselStandIn } from './diesel-cylinder';
import { dieselTasks } from './diesel-tasks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import type { PetrolHands } from './petrol-engine';
import { petrolSettings, type PetrolSettings } from './petrol-run';
import { petrolTasks } from './petrol-tasks';
import { scalarObjectDefaults } from './scalar-document';

export const petrolSceneCatalogue = [
  {
    id: 'petrol-engine',
    name: 'Combustion engine',
    group: 'Machines',
    description:
      'A four-stroke single-cylinder engine on a test bench, petrol or diesel, computed cycle by cycle: flame or fuel spray, knocking or smoke, crank, flywheel and brake. It runs at true speed for sound and readings; the picture is slowed like under a stroboscope.',
    tryThis:
      'Start, open the throttle, turn compression up and octane down, then set the ignition too early and listen.',
  },
] as const;
export type PetrolSceneId = (typeof petrolSceneCatalogue)[number]['id'];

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
    flywheel: params.flywheel!,
    pipes: { tail: params.tailpipe!, muffling: params.muffling! },
    task: params.task! < petrolTasks.length ? params.task! : 0,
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
/** What going over to the other engine puts on the desk: it stands, with its own flywheel and no task. */
export const engineChosen = (diesel: boolean): Readonly<Record<string, number>> => ({
  engine: +diesel,
  task: 0,
  stand: 0,
  flywheel: diesel ? dieselBench.inertia : petrolSettings.flywheel,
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
