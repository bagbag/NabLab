import type { Look } from '../looks';
import { bridgeSite, weakBridge } from './bridge';
import { bridgeListener } from './bridge-sound';
import type { FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { microphoneAt, pictureHome, type HeardPicture } from './microphone';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

/** The picture for its microphone: under the river's surface it stands before it, as far down as the scene opens with. */
export const bridgeHeard: HeardPicture = {
  ...bridgeSite.view,
  line: bridgeSite.water,
  strip: 2.5,
  start: bridgeListener,
};

export const bridgeSceneCatalogue = [
  {
    id: 'bridge-trucks',
    name: 'Bridge and trucks',
    group: 'Buildings',
    description:
      'Steel beams over a river, free to turn at their bolted ends. Orange is pushed, blue is pulled, and a long pushed beam can bow out and buckle long before its steel would be crushed.',
    tryThis: 'Draw beams, then Drive. Steel stretches 6 times more than real.',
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
export function bridgeSceneParts(id: BridgeSceneId): Readonly<{
  grid: GridFieldObject;
  look: Look;
  others: readonly FieldObjectDefinition[];
}> {
  const { width, height } = bridgeSite.view,
    frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    start = pictureHome(frame, bridgeHeard);
  return {
    others: [microphoneAt(start.x, start.y)],
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Bridge',
      appearance: 'bridge',
      frame,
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
