import { patchLook, type Look } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from './field-document';
import {
  defaultScalarPolicy,
  viewQuantities,
  type MainWorkspace,
  type ViewQuantities,
} from './field-workspace';
import { defaultGridDefinition } from './grid-field';
import { quakeEarth, quakeGround, townSurface } from './quake-ground';
import { scalarObjectDefaults } from './scalar-document';
import { startEvent, type ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

export const quakeSceneCatalogue = [
  {
    id: 'grid-elastic-earthquake',
    name: 'Earthquake town',
    group: 'Earthquakes',
    description:
      'A cut through 20 km of ground; the town on it is drawn 80 times larger. The blue P wave comes first, then the orange S wave shakes everything sideways. Soft ground shakes harder and longer than rock, so the same house breaks there first.',
    tryThis: 'Start the quake, or drag the star. The time between P and S grows with the distance.',
    play: {
      events: [{ buttons: [{ label: 'Earthquake', event: startEvent }] }],
      sliders: [
        {
          label: 'Quake',
          role: '@grid.params.sourceStrength',
          range: [0.2, 2],
          ends: ['gentle', 'violent'],
          replay: true,
        },
        {
          label: 'Soft ground',
          role: '@grid.params.softDepth',
          range: [0, 0.12],
          ends: ['thin', 'deep'],
          replay: true,
        },
        {
          label: 'Drawn motion',
          role: '@grid.params.exaggeration',
          range: [1, 6],
          ends: ['true size', 'exaggerated'],
        },
      ],
      switches: [
        { label: 'Seismogram', role: '@grid.params.record' },
        { label: 'Camera shake', role: '@grid.params.shake', shakes: true },
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-elastic-earth',
    name: 'Inside the Earth',
    group: 'Earthquakes',
    description:
      'Waves of one earthquake cross the whole planet. The liquid core stops the orange S waves and bends the blue P waves, so parts of the surface feel it less.',
    tryThis: 'Start the quake, or drag the star round the globe.',
    play: {
      events: [{ buttons: [{ label: 'Earthquake', event: startEvent }] }],
      sliders: [
        {
          label: 'Quake',
          role: '@grid.params.sourceStrength',
          range: [0.2, 2],
          ends: ['gentle', 'violent'],
          replay: true,
        },
        { label: 'Next quake after', role: '@grid.params.repeat', range: [8, 30], unit: 's' },
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-elastic-conversion',
    fixed: ['stiff'],
    name: 'Mode conversion at a layer',
    group: 'Earthquakes',
    description: 'Part of a P wave turns into S waves where it meets a stiffer layer.',
    tryThis: 'Click Jolt and watch a second kind of wave start at the layer.',
    play: {
      events: [{ buttons: [{ label: 'Jolt', event: startEvent }] }],
      sliders: [
        {
          label: 'Layer rock',
          role: '@input:pSpeed.mapping.value',
          range: [0.55, 1.5],
          scale: 'log',
          ends: ['soft', 'hard'],
          replay: true,
        },
        {
          label: 'Place',
          role: '@grid.params.sourceX',
          range: [0.05, 0.95],
          ends: ['left', 'right'],
          replay: true,
        },
        {
          label: 'Shake',
          role: '@grid.params.dropWidth',
          range: [0.008, 0.05],
          ends: ['sharp', 'dull'],
          replay: true,
        },
      ],
      switches: [{ label: 'Layer', of: 'stiff', replay: true }],
    } satisfies ScenePlay,
  },
] as const;

export type QuakeSceneId = (typeof quakeSceneCatalogue)[number]['id'];

export type QuakeScene = Readonly<{
  children: readonly FieldObjectDefinition[];
  quantities: ViewQuantities;
  look: Look;
  camera?: MainWorkspace['camera'];
}>;

function thing(
  id: string,
  name: string,
  appearance: ObjectAppearance,
  at: Readonly<{ x: number; y: number }>,
  size: number,
  aspect?: number,
): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    appearance,
    frame: { ...at, size, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer:
      aspect === undefined ? { kind: 'shape', shape: 'circle' } : { kind: 'shape', shape: 'box', aspect },
  };
}

function rockGrid(
  id: QuakeSceneId,
  name: string,
  grid: Partial<GridFieldObject['grid']>,
  params: Readonly<Record<string, number>>,
): GridFieldObject {
  const defaults = defaultGridDefinition('elastic');
  return {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaults, ...grid, params: { ...defaults.params, ...params } },
  };
}

const originSize = 0.02;
const quakeInput = { quake: { object: 'quake', mapping: { centre: originSize } } };

/** The skin draws the ground, so the Look has no field of its own. The subject, the shaking, is what probes read. */
const skinned = (id: QuakeSceneId): Pick<QuakeScene, 'quantities' | 'look'> => ({
  quantities: viewQuantities(
    { object: `${id}-grid`, output: 'velocity', derive: [{ op: 'magnitude' }] },
    defaultScalarPolicy(),
  ),
  look: { layers: [], frame: { objects: 'skins' } },
});

export function quakeScene(id: QuakeSceneId, fieldLook: Look): QuakeScene {
  switch (id) {
    case 'grid-elastic-earthquake': {
      // A cut 9:16 as high as wide, which fills a wide screen: a rock hill, a river and a plain of sand and clay.
      const extent = { width: 1, height: 0.5625 };
      const top = 0.5 - extent.height / 2;
      const onGround = (x: number, up: number) => ({ x, y: top + townSurface(x) - up });
      return {
        ...skinned(id),
        children: [
          rockGrid(
            id,
            'Ground',
            { size: 768, extent, timeStep: 0.75, inputs: quakeInput },
            {
              ground: quakeGround.town,
              pSpeed: 0.25,
              sSpeed: 0.1443,
              dropWidth: 0.006,
              bandWidth: 0.75,
              sourceKind: 0.9,
              faultDip: 30,
              softDepth: 0.075,
              repeat: 0,
              exaggeration: 1,
              rupture: 1,
              shake: 1,
            },
          ),
          thing('quake', 'Earthquake', 'quake-origin', { x: 0.6, y: top + 0.485 }, originSize),
          thing('house', 'House', 'quake-house', onGround(0.235, 0.022), 0.024, 1),
          thing('tower', 'Tall building', 'quake-tower', onGround(0.765, 0.071), 0.075, 0.3),
          thing('seismograph', 'Seismograph', 'quake-seismograph', onGround(0.7, 0.006), 0.011, 1),
        ],
        // A little larger than the window, as the waves end at the edges of the cut.
        camera: { x: 0.5, y: 0.5, zoom: 1.12 / extent.height },
      };
    }
    case 'grid-elastic-earth': {
      const angle = (-52 * Math.PI) / 180;
      const far = 0.965 * quakeEarth.radius;
      return {
        ...skinned(id),
        children: [
          rockGrid(
            id,
            'Earth',
            { size: 800, extent: { width: 1, height: 1 }, timeStep: 0.75, inputs: quakeInput },
            {
              ground: quakeGround.earth,
              pSpeed: 0.18,
              sSpeed: 0.0953,
              dropWidth: 0.013,
              bandWidth: 0.5,
              sourceKind: 0.75,
              faultDip: 45,
              repeat: 14,
              exaggeration: 0.05,
            },
          ),
          thing(
            'quake',
            'Earthquake',
            'quake-origin',
            { x: 0.5 + far * Math.sin(angle), y: 0.5 - far * Math.cos(angle) },
            originSize,
          ),
        ],
        camera: { x: 0.5, y: 0.5, zoom: 1 },
      };
    }
    case 'grid-elastic-conversion': {
      // A P wave from an explosion meets a stiffer half-space: the curl shows only the S waves it converts to.
      const stiff: FieldObjectDefinition = {
        ...scalarObjectDefaults('stiff'),
        name: 'Stiff layer',
        frame: { x: 0.5, y: 0.75, size: 0.25, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'shape', shape: 'box', aspect: 2.8 },
      };
      const bounds = { min: -2.5, max: 2.5 };
      const inside = (value: number) => ({ object: stiff.id, mapping: { level: 0, value } });
      return {
        children: [
          rockGrid(
            id,
            'Elastic grid',
            {
              size: 320,
              extent: { width: 1, height: 0.6 },
              inputs: { pSpeed: inside(0.9), sSpeed: inside(0.52), density: inside(1.4) },
            },
            { sourceKind: 0, sourceX: 0.2, sourceY: 0.3, dropWidth: 0.015 },
          ),
          stiff,
        ],
        quantities: viewQuantities(
          { object: `${id}-grid`, kind: 'scalar', output: 'named', name: 'curl' },
          { ...defaultScalarPolicy(), bounds },
        ),
        look: patchLook(fieldLook, { scale: { colorRange: 'fixed', fixedBounds: bounds } }),
      };
    }
  }
}
