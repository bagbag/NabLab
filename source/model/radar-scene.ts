import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { antennaBack, antennaUp, plateHalf } from './radar';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const radarSceneId = 'grid-radar';

/** World units of a wave as the scene opens, so that sixty stand above each other in the picture. */
const wave = 1 / 60;
const extent = { width: 64 * wave, height: 1 } as const;
/** The world's y of the row of emitters. */
const row = 1 - antennaUp * wave;

/** World units to the right of the air that the radar's screen takes. */
export const radarScreen = 0.62;

/** A bar of metal, `long` by `thick` waves, with its middle `right` and `ahead` waves from the antenna. */
const bar = (
  id: string,
  name: string,
  [right, ahead]: readonly [number, number],
  long: number,
  thick: number,
): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { x: 0.5 + right * wave, y: row - ahead * wave, size: (thick / 2) * wave, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'shape', shape: 'box', aspect: long / thick },
});

/** A radar at the lower edge that looks up, and something for it to see. */
export function radarScene(): Readonly<{
  grid: GridFieldObject;
  others: readonly FieldObjectDefinition[];
  look: Look;
  /** The air and the screen beside it. */
  camera: Readonly<{ x: number; y: number; zoom: number }>;
}> {
  const defaults = defaultGridDefinition('radar'),
    thick = 0.3,
    metal: FieldGroupDefinition = {
      ...scalarObjectDefaults('metal'),
      name: 'Metal',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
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
      children: [
        bar('antenna', 'Antenna', [0, -antennaBack - thick / 2], 2 * plateHalf, thick),
        // Shorter, and at 20 degrees its first side lobes still answer with more than a tenth.
        bar('plate', 'Plate', [0, 40 + thick / 2], 7, thick),
      ],
    };
  return {
    others: [metal],
    grid: {
      ...scalarObjectDefaults(`${radarSceneId}-grid`),
      name: 'Air',
      appearance: 'radar-range',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 480,
        extent,
        edges: 'open',
        inputs: { walls: { object: metal.id, mapping: { level: 0 } } },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
    camera: { x: 0.5 + radarScreen / 2, y: 0.5, zoom: 0.8 },
  };
}

export const radarSceneCatalogue = [
  {
    id: radarSceneId,
    fixed: ['antenna'],
    name: 'Radar',
    group: 'Wave grid',
    description:
      'A row of small emitters sends a short pulse of waves in a beam. Then it falls silent and listens. Blue waves run away from the antenna, orange ones come back to it. The screen is drawn only from what the row hears: how long an echo takes gives the distance, how strong it is the height of the peak. It knows nothing of the things in the picture. All sizes are in waves: with 3 cm waves, as many radars use them, 40 waves are 1.2 metres. A real radar looks a million waves far, and its waves are far too fast to watch.',
    tryThis: 'Send a pulse. Then turn the plate and send another.',
    play: {
      sliders: [
        { label: 'Turn the plate', role: 'rotation', of: 'plate', range: [-45, 45], unit: '°' },
        {
          label: 'Beam',
          role: '@grid.params.aim',
          range: [-60, 60],
          ends: ['left', 'right'],
        },
      ],
      events: [{ buttons: [{ label: 'Send a pulse', event: 'pulse' }] }],
    } satisfies ScenePlay,
  },
] as const;
