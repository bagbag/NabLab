import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const panSceneCatalogue = {
  id: 'grid-heat-copper-pan',
  name: 'Two pans on the stove',
  group: 'Reaction-diffusion grid',
  fixed: ['pans'],
  description:
    'The same flame under a steel pan and a copper one, seen by a thermal camera about 14 times faster than in a kitchen. Copper carries heat 27 times better, so its egg cooks evenly.',
  tryThis: 'Move a burner, then lay fresh food.',
  play: {
    sliders: [{ label: 'Burners', role: '@input:held.mapping.scale', range: [40, 200], unit: '°C' }],
    switches: [
      { label: 'Steel’s flame', of: 'burner-steel' },
      { label: 'Copper’s flame', of: 'burner-copper' },
    ],
    food: 'Fresh food',
  } satisfies ScenePlay,
} as const;

/** Everything on the stove in world units from the middle of the grid; temperatures are in °C. */
export const panLayout = {
  pans: [
    { metal: 'steel', x: -0.34, y: 0 },
    { metal: 'copper', x: 0.34, y: 0 },
  ],
  radius: 0.3,
  /** The flame's ring under a pan. */
  burner: { inner: 0.085, outer: 0.125 },
  /** The white of the egg in the middle: `cells` × `cells` readings over a square of twice `reach`. */
  egg: { reach: 0.105, cells: 14 },
  /** Where the pats of butter lie, further out from one to the next. */
  butter: [
    [0.112, 0.121],
    [-0.163, 0.112],
    [-0.13, -0.172],
    [0.12, -0.2],
    [0.248, 0.02],
  ],
  room: 20,
} as const;

/** Copper 400 and stainless steel 15 W/(m·K), relative to copper. */
const conductivity = { copper: 1, steel: 15 / 400 } as const;
const centre = 0.5;
/** Edges far thinner than a node, or a burner would hold its rim a little too cool. */
const softness = 1 / (64 * 256);

const object = (id: string, name: string, x: number, y: number, size: number) => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { x, y, size, rotation: 0 },
  motion: { mode: 'still' as const },
});
const disc = (id: string, name: string, x: number, y: number, size: number): FieldObjectDefinition => ({
  ...object(id, name, x, y, size),
  kind: 'field',
  producer: { kind: 'shape', shape: 'circle', softness },
  gain: 1,
  offset: 0,
});
const combine = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  aggregate: NonNullable<FieldGroupDefinition['aggregate']>,
): FieldGroupDefinition => ({
  ...object(id, name, centre, centre, 1),
  kind: 'group',
  aggregate,
  memberMotion: { mode: 'still' },
  children,
});
/** Adds up shapes that each count as 1 inside and 0 outside. */
const cover = (id: string, name: string, shapes: readonly FieldObjectDefinition[], gain = 1) =>
  combine(id, name, shapes, {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain,
    offset: 0,
    childOutputs: Object.fromEntries(
      shapes.map((shape) => [shape.id, { output: 'value', derive: [{ op: 'shape-influence' }] }]),
    ),
  });

/**
 * Two pans from above on one heat grid in °C. The burners hold the metal over them at their temperature, the rest of a
 * pan loses heat to the room, and nothing conducts outside the pans.
 */
export function panScene(): Readonly<{ grid: GridFieldObject; media: FieldGroupDefinition[]; look: Look }> {
  const at = panLayout.pans.map(({ metal, x, y }) => ({ metal, x: centre + x, y: centre + y }));
  const burners = cover(
    'burners',
    'Burners',
    at.map(({ metal, x, y }) =>
      combine(
        `burner-${metal}`,
        `Burner under the ${metal} pan`,
        [
          disc(`burner-${metal}-outer`, 'Outer edge', x, y, panLayout.burner.outer),
          disc(`burner-${metal}-inner`, 'Inner edge', x, y, panLayout.burner.inner),
        ],
        {
          kind: 'scalar',
          method: 'cut',
          units: 'world',
          gain: 1,
          offset: 0,
          softness,
          blend: { width: 0, profile: 'cubic' },
        },
      ),
    ),
  );
  // One minus the conductivity; the offset comes before the gain.
  const pans = combine(
    'pans',
    'Pans',
    at.map(({ metal, x, y }) =>
      cover(
        `pan-${metal}`,
        `The ${metal} pan`,
        [disc(`pan-${metal}-disc`, metal === 'steel' ? 'Steel' : 'Copper', x, y, panLayout.radius)],
        conductivity[metal],
      ),
    ),
    { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: -1, offset: -1 },
  );
  const room = combine(
    'room-air',
    'Room air',
    [
      {
        // Wider than the grid.
        ...object('room-air-everywhere', 'Room air', centre, centre, 1.5),
        kind: 'field',
        producer: { kind: 'painted', samples: 2, values: [1, 1, 1, 1] },
        gain: 1,
        offset: 0,
      },
    ],
    { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
  );
  const defaults = defaultGridDefinition('heat');
  // 14 times a real pan 28 cm across and 2.5 mm thick, in air that takes 20 W/(m²·K).
  const loss = 0.033;
  return {
    media: [burners, pans, room],
    grid: {
      ...object('grid-heat-copper-pan-grid', 'Pans', centre, centre, 1),
      kind: 'grid',
      appearance: 'stove',
      grid: {
        ...defaults,
        size: 256,
        extent: { width: 1.375, height: 0.6875 },
        params: { ...defaults.params, diffusivity: 0.0075 },
        inputs: {
          held: { object: burners.id, mapping: { level: 0.99, scale: 180 } },
          conductivity: { object: pans.id, mapping: { gain: -1, min: 0, max: 1 } },
          cooling: { object: room.id, mapping: { gain: loss, max: loss, ambient: panLayout.room } },
          initial: { object: room.id, mapping: { scale: panLayout.room } },
        },
      },
    },
    look: {
      layers: [{ kind: 'field', draw: 'palette' }],
      scales: [
        {
          quantity: { from: 'view' },
          palette: 'thermal-camera',
          colorRange: 'fixed',
          fixedBounds: { min: panLayout.room, max: 200 },
        },
      ],
      frame: { objects: 'skins', readout: true },
    },
  };
}
