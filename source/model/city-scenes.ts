import type { Look } from '../looks';
import { cityView, streetWidth } from './city-block';
import type { FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { microphoneHome } from './microphone';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const citySceneCatalogue = [
  {
    id: 'city-collapse',
    name: 'Falling city',
    group: 'Buildings',
    description:
      'Streets of invented buildings from the side, made of small pieces that bend, crack and fall by the forces between them. Stone arches lean on each other, and silos pour out their grain. A charge bursts in air that is computed too: its blast bounces off walls and the street, bends round corners and blows windows out. In damp air a big one leaves a cloud for a moment, where the air has thinned and cooled. The biggest shaking is far stronger than any real earthquake.',
    tryThis: 'Click for a charge, swipe to cut. Drag the microphone indoors.',
    play: {
      choices: [
        {
          label: 'Street',
          list: true,
          role: '@grid.params.street',
          options: [
            { label: 'City', value: 0 },
            { label: 'Steel city', value: 1 },
            { label: 'Old town', value: 2 },
            { label: 'Factory', value: 3 },
            { label: 'Skyline', value: 4 },
            { label: 'Castle', value: 5 },
          ],
        },
        {
          label: 'Wreck it with',
          role: '@grid.params.tool',
          options: [
            { label: 'Charge', value: 0, sets: { '@grid.params.pace': 0.4 } },
            {
              label: 'Ball',
              value: 1,
              sets: { '@grid.params.pace': 0.7 },
              tryThis: 'Pull the ball back and let go. Click: a charge.',
            },
            {
              label: 'Stone',
              value: 2,
              sets: { '@grid.params.pace': 0.4 },
              tryThis: 'Pull the stone back, aim and let go. Click: a charge.',
            },
            {
              label: 'Shake',
              value: 3,
              sets: { '@grid.params.pace': 0.7 },
              tryThis: 'Watch which building falls first. Bigger shakes harder.',
            },
          ],
        },
      ],
      sliders: [
        {
          label: 'Size',
          role: '@grid.params.strength',
          range: [0.25, 4],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
        { label: 'Humidity', role: '@grid.params.humidity', range: [0, 0.98], times: 100, unit: '%' },
      ],
      events: [
        {
          label: 'Set off',
          when: { role: '@grid.params.tool', value: 0 },
          buttons: [
            { label: 'Foot', event: 'foot' },
            { label: 'One cut', event: 'cut' },
            { label: 'Air', event: 'air' },
          ],
        },
        {
          label: 'Set off',
          when: { role: '@grid.params.tool', value: 3 },
          buttons: [{ label: 'Earthquake', event: 'earthquake' }],
        },
      ],
      again: 'Replay',
    } satisfies ScenePlay,
  },
  {
    id: 'city-big',
    name: 'Big city',
    group: 'Buildings',
    description:
      'Sixteen invented buildings in one street, each built its own way: a chimney and silos, a cooling tower, thin flats, offices, old houses, a castle, and two high-rises over them all. All of it is computed, with the air between, but a house that nothing moves sleeps until a wave, a body or a neighbour reaches it.',
    tryThis: 'Click at the foot of the tallest tower. Scroll to look closer.',
    play: {
      choices: [
        {
          label: 'Wreck it with',
          role: '@grid.params.tool',
          options: [
            { label: 'Charge', value: 0, sets: { '@grid.params.pace': 0.5 } },
            {
              label: 'Ball',
              value: 1,
              sets: { '@grid.params.pace': 0.7 },
              tryThis: 'Pull the ball back and let go. Click: a charge.',
            },
            {
              label: 'Stone',
              value: 2,
              sets: { '@grid.params.pace': 0.5 },
              tryThis: 'Pull the stone back, aim and let go. Click: a charge.',
            },
          ],
        },
      ],
      sliders: [
        {
          label: 'Size',
          role: '@grid.params.strength',
          range: [0.25, 4],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
        { label: 'Humidity', role: '@grid.params.humidity', range: [0, 0.98], times: 100, unit: '%' },
      ],
      again: 'Replay',
    } satisfies ScenePlay,
  },
  {
    id: 'city-ground',
    name: 'Ground that gives way',
    group: 'Buildings',
    description:
      'Four invented houses, each on a foundation of its own in ten metres of soil on rock. The soil is grains that rub and stick a little, and nothing holds the houses but the ground under them.',
    tryThis: 'Swipe: dig. Click in the ground: a charge.',
    play: {
      choices: [
        {
          label: 'Ground',
          role: '@grid.params.ground',
          options: [
            { label: 'Loose', value: 1 },
            { label: 'Firm', value: 2 },
          ],
        },
      ],
      sliders: [
        {
          label: 'Size',
          role: '@grid.params.strength',
          range: [0.25, 4],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
        { label: 'Humidity', role: '@grid.params.humidity', range: [0, 0.98], times: 100, unit: '%' },
      ],
      again: 'Replay',
    } satisfies ScenePlay,
  },
  {
    id: 'city-quake',
    name: 'Earthquake under the street',
    group: 'Buildings',
    description:
      'A fault breaks through the rock along a line and leaves a step in it. Its waves run up through ten metres of soil into five invented houses: blue squeezes the rock, orange shears it. Rock, soil and houses are all computed. The waves are some twenty times slower than real ones, so that you can see which house they reach first, and time is slowed as well.',
    tryThis: 'Click in the ground: an earthquake starts there.',
    play: {
      sliders: [
        {
          label: 'Strength',
          role: '@grid.params.strength',
          range: [0.25, 4],
          scale: 'log',
          ends: ['weak', 'strong'],
        },
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
      ],
      events: [{ label: 'Set off', buttons: [{ label: 'Earthquake', event: 'earthquake' }] }],
      again: 'Replay',
    } satisfies ScenePlay,
  },
] as const;
export type CitySceneId = (typeof citySceneCatalogue)[number]['id'];

/** What a scene changes of the city's own settings. */
const settings: Readonly<Record<CitySceneId, Readonly<Record<string, number>>>> = {
  'city-collapse': {},
  'city-big': { street: 6, strength: 3, pace: 0.5 },
  'city-ground': { ground: 2, strength: 2.7 },
  'city-quake': { ground: 3, tool: 3, street: 1, strength: 2.6, pace: 0.6 },
};

/** The street, and the Look that leaves the picture to it. */
export function citySceneParts(id: CitySceneId): Readonly<{
  others: readonly FieldObjectDefinition[];
  grid: GridFieldObject;
  look: Look;
}> {
  const city = defaultGridDefinition('city'),
    params = { ...city.params, ...settings[id] },
    width = streetWidth(params);
  return {
    others:
      id === 'city-collapse'
        ? [
            {
              ...scalarObjectDefaults('microphone'),
              name: 'Microphone',
              frame: {
                x: 0.5,
                y: 0.5 + (cityView.height / 2 - cityView.ground + microphoneHome) / cityView.width,
                size: 0.022,
                rotation: 0,
              },
              motion: { mode: 'still' },
              kind: 'field',
              gain: 1,
              offset: 0,
              producer: { kind: 'shape', shape: 'circle' },
              appearance: 'microphone',
            },
          ]
        : [],
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'City block',
      appearance: 'city-block',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...city,
        params,
        size: 2 * cityView.width,
        // A metre is as long in every scene.
        extent: { width: width / cityView.width, height: cityView.height / cityView.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
