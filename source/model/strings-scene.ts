import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import { steelString } from './strings';

/**
 * Metres on the table, x to the right from the middle of the picture and y up. String and body are as long as a cello's;
 * the strings lie wider apart, and what they swing is drawn `wide` times as wide.
 */
export const stringsSite = {
  width: 1.2,
  height: 0.72,
  nut: -0.39,
  bridge: -0.39 + steelString.long,
  /** The lower string in the picture, then the upper one. */
  y: [-0.036, 0.036],
  wide: 11,
  /** Where the bow waits, and half its hair. */
  bow: { x: 0.215, y: -0.03 },
  hair: 0.31,
} as const;

/** Where on a string a place along the table is, as a share of its length from the nut. */
export const alongString = (x: number) => (x - stringsSite.nut) / steelString.long;

export const stringsSceneCatalogue = [
  {
    id: 'two-strings',
    name: 'Two strings',
    group: 'Wave grid',
    description:
      'Two cello strings over one bridge. What you hear is worked out from the swing you see. A string swings 98 times a second, so you see it as under a flashing lamp: every picture is a true moment, but many swings pass in between. Swings are drawn 11 times as wide. How the wooden body answers is set.',
    tryThis: 'Pull a string and let go. Then stroke the bow up and down.',
    play: {
      choices: [
        {
          label: 'Finger',
          role: '@grid.params.finger',
          options: [
            { label: 'Off', value: 0 },
            {
              label: 'Half',
              value: 1 / 2,
              tryThis: 'The finger only touches. Pull a string near the bridge: it sounds an octave higher.',
            },
            {
              label: 'Third',
              value: 1 / 3,
              tryThis: 'Pull a string near the bridge. Two places on it stand still.',
            },
            {
              label: 'Quarter',
              value: 1 / 4,
              tryThis: 'Pull a string near the bridge. Three places on it stand still.',
            },
          ],
        },
        {
          label: 'Time',
          role: '@grid.params.slower',
          options: [
            { label: 'Real', value: 1 },
            {
              label: '100× slower',
              value: 100,
              tryThis: 'Too slow to hear, and no lamp. Pull and let go: the kink runs along the string.',
            },
          ],
        },
      ],
      sliders: [
        {
          label: 'Upper string',
          role: '@grid.params.second',
          range: [92, 147],
          unit: 'Hz',
          mark: { at: 98, label: 'as the lower' },
        },
        {
          label: 'Bow',
          role: '@grid.params.press',
          range: [0.15, 4],
          scale: 'log',
          ends: ['light', 'pressed'],
          wordsOnly: true,
        },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type StringsSceneId = (typeof stringsSceneCatalogue)[number]['id'];

/** The Look leaves the picture to the strings. */
export function stringsSceneParts(id: StringsSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Strings',
      appearance: 'strings',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('strings'),
        size: 200,
        extent: { width: 1, height: stringsSite.height / stringsSite.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
