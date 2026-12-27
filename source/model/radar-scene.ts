import type { CompositionFrame } from '../composition';
import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition, type GridDefinition } from './grid-field';
import { antennaBack, antennaUp, farthestAim, plateHalf } from './radar';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const radarSceneId = 'grid-radar';

/** World units of a wave as the scene opens, so that sixty stand above each other in the picture. */
const wave = 1 / 60;
const extent = { width: 64 * wave, height: 1 } as const;
/** The world's y of the row of emitters. */
const row = 1 - antennaUp * wave;
const degree = Math.PI / 180;

/** World units to the right of the air that the radar's screen takes. */
export const radarScreen = 0.62;

/** The beam that looks from a radar's row towards a place in the world, in whole degrees. */
export function radarAim(
  { x, y, size }: CompositionFrame,
  { extent: { height }, params }: GridDefinition,
  to: Readonly<{ x: number; y: number }>,
): number {
  const up = y + (height / 2 - antennaUp * params.wavelength) * size - to.y,
    most = farthestAim / degree;
  return Math.round(Math.max(-most, Math.min(most, Math.atan2(to.x - x, up) / degree)));
}

/** Waves to the right of the antenna's middle and ahead of it. */
type Place = readonly [right: number, ahead: number];
const at = ([right, ahead]: Place, size: number, turn = 0): CompositionFrame => ({
  x: 0.5 + right * wave,
  y: row - ahead * wave,
  size,
  rotation: turn,
});

/** How thick a plate is, in waves. */
const thick = 0.3;
const shape = (
  id: string,
  name: string,
  frame: CompositionFrame,
  producer: ShapeProducer,
): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame,
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer,
});
/** A plate `long` waves long whose near side is at a place. */
const plate = (id: string, name: string, [right, ahead]: Place, long: number) =>
  shape(id, name, at([right, ahead + thick / 2], (thick / 2) * wave), {
    kind: 'shape',
    shape: 'box',
    aspect: long / thick,
  });
const metal = (
  id: string,
  name: string,
  frame: CompositionFrame,
  children: readonly FieldObjectDefinition[],
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame,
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
  children,
});
/** Two plates at a right angle, `leg` waves long inside. Its frame is at the corner, which opens towards the antenna. */
function corner(place: Place, leg: number): FieldGroupDefinition {
  const side = (id: string, sign: 1 | -1) =>
    shape(
      id,
      sign > 0 ? 'Right side' : 'Left side',
      {
        // Along the plate, past the corner by its thickness, and out of the open angle by half of it.
        x: 0.5 + (sign * Math.SQRT1_2 * wave * leg) / 2,
        y: 0.5 + Math.SQRT1_2 * wave * (leg / 2 - thick),
        size: (thick / 2) * wave,
        rotation: (sign * Math.PI) / 4,
      },
      { kind: 'shape', shape: 'box', aspect: (leg + thick) / thick },
    );
  return metal('corner', 'Corner reflector', at(place, 1, Math.atan2(...place)), [
    side('corner-left', -1),
    side('corner-right', 1),
  ]);
}

/** A radar at the lower edge that looks up, and something for it to see. */
export function radarScene(): Readonly<{
  grid: GridFieldObject;
  others: readonly FieldObjectDefinition[];
  look: Look;
  /** The air and the screen beside it. */
  camera: Readonly<{ x: number; y: number; zoom: number }>;
}> {
  const things = metal('metal', 'Metal', { x: 0.5, y: 0.5, size: 1, rotation: 0 }, [
    plate('antenna', 'Antenna', [0, -antennaBack - thick], 2 * plateHalf),
    // Shorter, and at 20 degrees its first side lobes still answer with more than a tenth.
    plate('plate', 'Plate', [0, 40], 7),
    shape('ball', 'Ball', at([-17, 25], 3 * wave), { kind: 'shape', shape: 'circle' }),
    corner([18, 32], 4),
  ]);
  return {
    others: [things],
    grid: {
      ...scalarObjectDefaults(`${radarSceneId}-grid`),
      name: 'Air',
      appearance: 'radar-range',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('radar'),
        size: 480,
        extent,
        edges: 'open',
        inputs: { walls: { object: things.id, mapping: { level: 0 } } },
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
    whole: ['corner'],
    name: 'Radar',
    group: 'Wave grid',
    description:
      'A row of small emitters sends a short pulse of waves in a beam. Then it falls silent and listens. Blue waves run away from the antenna, orange ones come back to it. The screen is drawn only from what the row hears: how long an echo takes gives the distance, the beam gives the direction, how strong the echo is the brightness. It knows nothing of the things in the picture. A sweep sends one beam after the other from left to right, and the waves then run faster than you can follow. All sizes are in waves: with 3 cm waves, as many radars use them, 40 waves are 1.2 metres. A real radar looks a million waves far, and its waves are far too fast to watch.',
    tryThis: 'Send a pulse. Then turn the plate and send another.',
    play: {
      sliders: [
        {
          label: 'Beam',
          role: '@grid.params.aim',
          range: [-60, 60],
          unit: '°',
          when: { role: '@grid.params.sweep', value: 0 },
        },
        { label: 'Turn the plate', role: 'rotation', of: 'plate', range: [-45, 45], unit: '°' },
      ],
      switches: [{ label: 'Sweep', role: '@grid.params.sweep' }],
      events: [
        {
          when: { role: '@grid.params.sweep', value: 0 },
          buttons: [{ label: 'Send a pulse', event: 'pulse' }],
        },
      ],
    } satisfies ScenePlay,
  },
] as const;
