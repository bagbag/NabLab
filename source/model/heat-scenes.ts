import { chipScene, chipSceneCatalogue } from './chip-scene';
import { cloakScene, cloakSceneCatalogue } from './cloak-scene';
import type { HeatScene } from './heat-shapes';
import { houseScene, houseSceneId, type HouseSceneId } from './house-scene';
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

/** The house stands beside the room in the catalogue, but is made the same way. */
export type HeatSceneId = (typeof heatSceneCatalogue)[number]['id'] | HouseSceneId;

export const heatScenes: Readonly<Record<HeatSceneId, () => HeatScene>> = {
  'grid-heat-copper-pan': panScene,
  'grid-heat-double-glazing': windowScene,
  'grid-heat-sink-fins': chipScene,
  'grid-heat-thermal-cloak': cloakScene,
  'grid-fluid-schlieren': schlierenScene,
  [houseSceneId]: houseScene,
};
