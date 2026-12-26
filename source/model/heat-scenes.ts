import { chipScene, chipSceneCatalogue } from './chip-scene';
import { cloakScene, cloakSceneCatalogue } from './cloak-scene';
import type { HeatScene } from './heat-shapes';
import { panScene, panSceneCatalogue } from './pan-scene';
import { schlierenScene, schlierenSceneCatalogue } from './schlieren-scene';
import { windowScene, windowSceneCatalogue } from './window-scene';

export const heatSceneCatalogue = [
  panSceneCatalogue,
  windowSceneCatalogue,
  chipSceneCatalogue,
  cloakSceneCatalogue,
  schlierenSceneCatalogue,
] as const;

export type HeatSceneId = (typeof heatSceneCatalogue)[number]['id'];

export const heatScenes: Readonly<Record<HeatSceneId, () => HeatScene>> = {
  'grid-heat-copper-pan': panScene,
  'grid-heat-double-glazing': windowScene,
  'grid-heat-sink-fins': chipScene,
  'grid-heat-thermal-cloak': cloakScene,
  'grid-fluid-schlieren': schlierenScene,
};
