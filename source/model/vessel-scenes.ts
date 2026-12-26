import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const vesselSceneCatalogue = [
  {
    id: 'grid-lbm-stirring-rod',
    name: 'Unmixing',
    group: 'Lattice Boltzmann grid',
    description:
      'A rod stirs six drops of dye into syrup. Turned back, it takes them apart again. Water does not find its way back.',
    tryThis:
      'Stir and undo, or drag the rod slowly round and back to 0, then try it in thinner syrup. The flow is flat, so the up-and-down swirls of a real bowl are missing.',
    play: {
      events: [{ buttons: [{ label: 'Stir and undo', event: 'turn' }] }],
      sliders: [
        { label: 'Turns', role: '@grid.params.turns', range: [0, 5], unit: 'turns' },
        {
          label: 'Thickness',
          role: '@grid.params.viscosity',
          range: [8.7e-5, 0.175],
          scale: 'log',
          // Against water's.
          times: 1 / 8.7e-5,
          ends: ['water', 'corn syrup'],
        },
      ],
      drops: 'New drops',
    } satisfies ScenePlay,
  },
] as const;
export type VesselSceneId = (typeof vesselSceneCatalogue)[number]['id'];

/** The bowl, and the Look that leaves the picture to it. */
export function vesselSceneParts(id: VesselSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const definition = defaultGridDefinition('vessel');
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Stirred bowl',
      appearance: 'stirred-bowl',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...definition,
        size: 128,
        extent: { width: 1, height: 1 },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
