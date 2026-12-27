import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const wineSceneCatalogue = [
  {
    id: 'wine-glass',
    name: 'Shatter a wine glass',
    group: 'Buildings',
    description:
      'At the glass’s own pitch each wave of sound pushes in step, and the rim swings further until it shatters. A few hertz beside it, nothing happens, however loud. The swing is drawn 8 times too far, as under a flashing lamp.',
    tryThis: 'Tap the glass to hear its tone, then play it loudly.',
    play: {
      events: [
        { buttons: [{ label: 'Tap the glass', event: 'tap' }] },
        {
          buttons: [
            { label: 'Speaker on', event: 'on' },
            { label: 'Off', event: 'off' },
          ],
        },
      ],
      choices: [
        {
          label: 'Glass',
          role: '@grid.params.bears',
          options: [
            { label: 'Weak', value: 120 },
            { label: 'Strong', value: 240 },
          ],
        },
      ],
      sliders: [
        {
          label: 'Pitch',
          role: '@grid.params.pitch',
          when: { role: '@grid.params.follow', value: 0 },
          range: [300, 760],
          unit: 'Hz',
        },
        {
          label: 'Fine pitch',
          role: '@grid.params.fine',
          when: { role: '@grid.params.follow', value: 0 },
          range: [-4, 4],
          unit: 'Hz',
        },
        { label: 'Loudness', role: '@grid.params.loud', range: [100, 145], unit: 'dB' },
        { label: 'Water', role: '@grid.params.water', range: [0, 100], unit: '%' },
      ],
      switches: [{ label: 'Speaker follows the glass', role: '@grid.params.follow' }],
      again: 'New glass',
    } satisfies ScenePlay,
  },
] as const;
export type WineSceneId = (typeof wineSceneCatalogue)[number]['id'];

/** How many times as far as it goes the rim is drawn. */
export const drawnLarger = 8;
/** What the picture shows, in millimetres, and where the eye is: turned to the left round the glass and a little above. */
export const wineView = {
  width: 320,
  height: 200,
  away: 760,
  turn: 0.52,
  tilt: 0.2,
  middle: [32, 0, 86],
} as const;
/** The ways of the picture: to the right, up, and into it. */
export const wineAxes = (() => {
  const { turn, tilt } = wineView,
    [c, s, cu, su] = [Math.cos(turn), Math.sin(turn), Math.cos(tilt), Math.sin(tilt)];
  return {
    right: [c, -s, 0],
    up: [s * su, c * su, cu],
    ahead: [s * cu, c * cu, -su],
  } as const;
})();
const along = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, d) => sum + v * b[d], 0);
/** Where a spot over the table, in millimetres from the foot of the glass, is in the picture: right and up of its middle. */
export function onPicture(...spot: readonly [number, number, number]) {
  const from = spot.map((v, d) => v - wineView.middle[d]),
    near = wineView.away / (wineView.away + along(from, wineAxes.ahead));
  return { x: near * along(from, wineAxes.right), y: near * along(from, wineAxes.up) };
}

/** A glass, a loudspeaker and a table; the Look leaves the picture to them. */
export function wineSceneParts(id: WineSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Wine glass',
      appearance: 'wine-glass',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('wine'),
        size: 160,
        extent: { width: 1, height: wineView.height / wineView.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
