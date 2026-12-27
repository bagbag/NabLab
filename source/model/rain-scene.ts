import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import type { FieldEditOperation } from './field-edits';
import { defaultGridDefinition } from './grid-field';
import { mostShowers, rainKm, rainScreen, rainSlant, windward } from './rain';
import { stormPace } from './rain-storm';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export type RainSceneId = 'weather-radar' | 'weather-snow' | 'weather-storm';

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
 * still snow where the raised beam meets it, or a storm that heads for a town, over the same land seen slanted.
 */
export function rainScene(id: RainSceneId): Readonly<{
  grid: GridFieldObject;
  others: readonly FieldObjectDefinition[];
  look: Look;
  camera: Readonly<{ x: number; y: number; zoom: number }>;
}> {
  const snow = id === 'weather-snow',
    storm = id === 'weather-storm',
    wind = 12,
    // With the storm, which goes by the same wind.
    pace = (stormPace * wind) / rainKm,
    { params, ...grid } = defaultGridDefinition('rain'),
    showers: FieldGroupDefinition = {
      ...scalarObjectDefaults('showers'),
      name: 'Showers',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      // The air carries all showers alike, so one that hides another goes on hiding it. It turns back after 60 km.
      motion: { mode: 'drift' },
      initialVelocity: storm
        ? { x: -pace * windward[1], y: rainSlant * pace * windward[0] }
        : { x: 0.2 / rainKm, y: 0.05 / rainKm },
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
        : storm
          ? []
          : [shower('shower-north', at(-16, -40), 9, 0.3), shower('shower-south', at(24, 40), 7, 0.5)],
    };
  return {
    others: [showers],
    grid: {
      ...scalarObjectDefaults('weather-radar-grid'),
      name: 'Land',
      appearance: storm ? 'storm-land' : 'weather',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...grid,
        params: {
          ...params,
          ...(snow && { amount: 4, tilt: 3, side: 1 }),
          ...(storm && { amount: 60, hail: 1, wind, turn: 4 }),
        },
        size: 256,
        extent: { width: 1, height: storm ? rainSlant : 1 },
        inputs: { showers: { object: showers.id, mapping: {} } },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
    camera: storm ? { x: 0.5, y: 0.5, zoom: 1.25 } : { x: 0.5 + rainScreen / 2, y: 0.5, zoom: 0.8 },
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
      'A radar maps rain from nothing but the echoes of its drops, added up wave by wave. So the mistakes of real rain maps happen by themselves: heavy rain hides what lies behind, and a drop twice as wide echoes 64 times as strongly.',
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
      'Rain falls everywhere, yet the radar draws a bright ring around itself. That is where snow melts: wet flakes throw waves back like water while still as big as flakes, up to ten times as strongly as the rain below.',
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
  {
    id: 'weather-storm',
    name: 'Storm over the town',
    group: 'Wave experiments',
    description:
      'A storm nears a town. The map adds up echoes of single drops, so it errs as real radar does: a dry ridge shines, and heavy rain hides what lies behind it. 5 cm waves get through better and shine brighter in hail. A warned town takes cover in 10 s and stays for 50. All invented.',
    tryThis:
      'Is there hail behind the rain? Look with 5 cm too, then warn the town of hail, but not of mere rain.',
    play: {
      events: [turnBeam, { buttons: [{ label: 'Warn the town', event: 'warn' }] }],
      sliders: [],
      choices: [
        {
          ...mapChoice,
          options: [
            mapChoice.options[0],
            { ...mapChoice.options[1], tryThis: 'Green comes, red goes. What stands still is no storm.' },
          ],
        },
        waveChoice,
      ],
    } satisfies ScenePlay,
  },
] as const;
