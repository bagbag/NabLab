import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import type { FieldEditOperation } from './field-edits';
import { defaultGridDefinition } from './grid-field';
import { mostShowers, rainKm, rainScreen } from './rain';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export type RainSceneId = 'weather-radar' | 'weather-snow';

/** A shower at a place among the others, by its size in km. */
export function shower(
  id: string,
  { x, y }: Readonly<{ x: number; y: number }>,
  wide = 6,
  share = 1,
): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(id),
    name: 'Shower',
    frame: { x, y, size: wide / rainKm, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: share,
    offset: 0,
    producer: { kind: 'shape', shape: 'circle' },
  };
}
const at = (right: number, down: number) => ({ x: 0.5 + right / rainKm, y: 0.5 + down / rainKm });

/** A new shower at a place in the group; the oldest goes once there are as many as the radar takes. */
export function addShower(
  group: FieldGroupDefinition,
  place: Readonly<{ x: number; y: number }>,
  id: string,
): readonly FieldEditOperation[] {
  return [
    ...group.children
      .slice(0, Math.max(0, group.children.length + 1 - mostShowers))
      .map(({ id: target }): FieldEditOperation => ({ kind: 'remove-object', target })),
    { kind: 'insert-object', parent: group.id, object: shower(id, place) },
  ];
}

/**
 * An invented land with a weather radar in its middle: a little rain in the distance, or steady rain all over it that is
 * still snow where the raised beam meets it.
 */
export function rainScene(id: RainSceneId): Readonly<{
  grid: GridFieldObject;
  others: readonly FieldObjectDefinition[];
  look: Look;
  camera: Readonly<{ x: number; y: number; zoom: number }>;
}> {
  const snow = id === 'weather-snow',
    { params, ...grid } = defaultGridDefinition('rain'),
    showers: FieldGroupDefinition = {
      ...scalarObjectDefaults('showers'),
      name: 'Showers',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      // The air carries all showers alike, so one that hides another goes on hiding it. It turns back after 60 km.
      motion: { mode: 'drift' },
      initialVelocity: { x: 0.2 / rainKm, y: 0.05 / rainKm },
      domain: { x: 0.5, y: 0.5, size: 3, rotation: 0 },
      kind: 'group',
      aggregate: {
        kind: 'scalar',
        method: 'union',
        units: 'world',
        gain: 1,
        offset: 0,
        blend: { width: 0, profile: 'circular' },
      },
      memberMotion: { mode: 'still' },
      children: snow
        ? [shower('steady-rain', at(0, 0), 64)]
        : [shower('shower-north', at(-16, -40), 9, 0.3), shower('shower-south', at(24, 40), 7, 0.5)],
    };
  return {
    others: [showers],
    grid: {
      ...scalarObjectDefaults('weather-radar-grid'),
      name: 'Land',
      appearance: 'weather',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...grid,
        params: { ...params, ...(snow && { amount: 4, tilt: 3, side: 1 }) },
        size: 256,
        extent: { width: 1, height: 1 },
        inputs: { showers: { object: showers.id, mapping: {} } },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
    camera: { x: 0.5 + rainScreen / 2, y: 0.5, zoom: 0.8 },
  };
}

const turnBeam = { buttons: [{ label: 'Turn the beam', event: 'turn' }] } as const,
  waveChoice = {
    label: 'Wave',
    role: '@grid.params.wave',
    options: [
      { label: '3 cm', value: 0 },
      { label: '5 cm', value: 1 },
    ],
  } as const,
  showRain = { role: '@grid.params.show', value: 0 } as const,
  showWind = { role: '@grid.params.show', value: 1 } as const,
  mapChoice = {
    label: 'Show',
    role: '@grid.params.show',
    options: [
      { label: 'Rain', value: 0 },
      {
        label: 'Wind',
        value: 1,
        tryThis: 'Turn the beam: green comes, red goes. Raise the wind until colours flip, then try 5 cm.',
      },
    ],
  } as const,
  windSlider = {
    label: 'Wind',
    role: '@grid.params.wind',
    range: [0, 25],
    unit: ' m/s',
    when: showWind,
  } as const;
export const rainSceneCatalogue = [
  {
    id: 'weather-radar',
    name: 'Weather radar',
    group: 'Wave experiments',
    description:
      'A radar measures rain from far away: every drop throws a little of its pulse back. On the left is the land with what really falls, on the right what the radar makes of the echoes, and it knows nothing else. The echo is the sum of the waves of tens of thousands of drops, each with its true distance, and each stands for very many. So the mistakes of real rain maps come about by themselves: heavy rain weakens the beam and hides what lies behind it, hills shine as if it rained there and block the view, and drops twice as wide echo 64 times as strongly, so that a few large ones look like a downpour. Longer waves pass through rain more easily, but hail shines brighter in them. Single drops opens a window on 31 cm of the beam, with as many drops as really hang there, in a wave made slow: only the few large ones send rings back that one can see, and since all of them move, their waves now help and now cancel each other. That is why a radar listens to many pulses before it draws a point. Show: Wind reads how fast the rain comes or goes: from one pulse to the next a drop has moved a little, and its wave comes back turned by as much. More than half a turn looks like less the other way round, so above 8 m/s waves of 3 cm mistake a wind that goes for one that comes; 5 cm waves hold until 12. Across the wind nothing comes or goes, and hills stand still. The land is 120 km wide. The pulses are shown some 6000 times slower than they are, and the clouds drift ten times faster.',
    tryThis: 'Click on the land to make it rain, then turn the beam. Drag one shower behind another.',
    play: {
      events: [turnBeam],
      switches: [{ label: 'Single drops', role: '@grid.params.close' }],
      sliders: [
        {
          label: 'Rain',
          role: '@grid.params.amount',
          range: [2, 100],
          scale: 'log',
          unit: ' mm/h',
        },
        {
          label: 'Drops',
          role: '@grid.params.wide',
          range: [0.6, 2],
          ends: ['small', 'large'],
          when: showRain,
        },
        { label: 'Hail', role: '@grid.params.hail', range: [0, 1], ends: ['none', 'much'], when: showRain },
        windSlider,
      ],
      choices: [mapChoice, waveChoice],
    } satisfies ScenePlay,
  },
  {
    id: 'weather-snow',
    name: 'Snow above the rain',
    group: 'Wave experiments',
    description:
      'Steady rain falls on all of the land, yet the radar draws a bright ring around itself. Most rain starts as snow. Here it is 0 °C 1.7 km up, and just below that the flakes melt: they are wet, so they throw waves back like water, but still as wide as flakes, and they fall slowly, so many hang in the air. That makes them shine up to ten times as strongly as the rain they turn into a few hundred metres lower. The raised beam climbs through that layer at one distance all around, inside the ring it meets rain and outside of it dry snow. A radar can take the ring for heavy rain. Each flake melts by the heat that the warmer air brings it, and the ring is only the sum of their echoes. The side view shows the same beam and layer, with heights stretched. As it rains everywhere here, Show: Wind draws the wind all around: green where the rain comes, red where it goes, and grey across it.',
    tryThis: 'Turn the beam, then tilt it: the higher it looks, the smaller the ring.',
    play: {
      events: [turnBeam],
      switches: [{ label: 'Side view', role: '@grid.params.side' }],
      sliders: [
        { label: 'Tilt', role: '@grid.params.tilt', range: [0.5, 6], unit: '°' },
        { label: 'Rain', role: '@grid.params.amount', range: [1, 20], scale: 'log', unit: ' mm/h' },
        windSlider,
      ],
      choices: [mapChoice, waveChoice],
    } satisfies ScenePlay,
  },
] as const;
