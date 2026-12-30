import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import type { PetrolHands } from './petrol-engine';
import { petrolSettings, type PetrolSettings } from './petrol-run';
import { scalarObjectDefaults } from './scalar-document';

export const petrolSceneCatalogue = [
  {
    id: 'petrol-engine',
    name: 'Petrol engine',
    group: 'Machines',
    description:
      'A four-stroke single-cylinder engine on a test bench, computed cycle by cycle: flame, knocking, crank and brake. It runs at true speed for sound and readings; the picture is slowed like under a stroboscope.',
    tryThis: 'Start the engine, open the throttle, then set the ignition far too early and listen.',
  },
] as const;
export type PetrolSceneId = (typeof petrolSceneCatalogue)[number]['id'];

/** The desk's settings from the grid's. */
export function petrolSettingsOf(params: Readonly<Record<string, number>>): PetrolSettings {
  return {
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
    task: params.task!,
  };
}
/** What the engine stands with while it does not run. */
export const petrolHandsOf = (params: Readonly<Record<string, number>>): PetrolHands => ({
  spark: params.spark!,
  throttle: params.throttle!,
  compression: params.compression!,
  octane: params.octane!,
  mixture: params.mixture!,
  speed: params.speed!,
});

/** The engine, and the Look that leaves the picture to it. */
export function petrolSceneParts(id: PetrolSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Petrol engine',
      appearance: 'petrol-engine',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...defaultGridDefinition('petrol'), size: 64, extent: { width: 1.6, height: 0.9 } },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
