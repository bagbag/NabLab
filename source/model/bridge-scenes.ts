import type { Look } from '../looks';
import { bridgeSite, weakBridge } from './bridge';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const bridgeSceneCatalogue = [
  {
    id: 'bridge-trucks',
    name: 'Bridge and trucks',
    group: 'Buildings',
    description:
      'Steel beams over a river, bolted together so that they turn freely at their ends. Orange is pushed, blue is pulled. The steel tears at its real strength but is six times as stretchy, so you see it bend, and long pushed beams buckle at a sixth of the real load.',
    tryThis: 'Drag from point to point for a beam, click one to remove it. Then Drive.',
    play: {
      events: [{ buttons: [{ label: 'Drive', event: 'drive' }] }],
      sliders: [
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
      ],
      clear: 'Only the road',
    } satisfies ScenePlay,
  },
] as const;
export type BridgeSceneId = (typeof bridgeSceneCatalogue)[number]['id'];

/** The valley, and the Look that leaves the picture to it. */
export function bridgeSceneParts(id: BridgeSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { width, height } = bridgeSite.view;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Bridge',
      appearance: 'bridge',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('bridge'),
        beams: weakBridge,
        size: 4 * width,
        extent: { width: 1, height: height / width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
