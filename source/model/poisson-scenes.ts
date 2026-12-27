import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import type { GridInput } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import { ribbons } from './scene-play';

type AggregateMethod = Extract<NonNullable<FieldGroupDefinition['aggregate']>, { kind: 'scalar' }>['method'];

export const poissonSceneCatalogue = [
  {
    id: 'grid-poisson-lightning-rod',
    name: 'Lightning rod',
    description:
      'A positive charge cloud above a grounded tapered rod concentrates the electric field near its tip.',
    group: 'Steady fields',
    tryThis: 'Drag the cloud over the rod and watch the field crowd at its tip.',
    play: {
      sliders: [
        {
          label: 'Cloud',
          role: 'size',
          of: 'charge-cloud',
          range: [0.03, 0.16],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Rod', role: 'size', of: 'rod-tip', range: [0.4, 1.6], ends: ['small', 'big'] },
        ribbons(),
      ],
    },
  },
  {
    id: 'grid-poisson-faraday-cage',
    name: 'Faraday cage',
    description: 'A grounded conducting ring shields its interior from a nearby held electrode.',
    group: 'Steady fields',
    tryThis: 'Turn the cage off and watch the field rush in.',
    play: {
      sliders: [
        { label: 'Cage size', role: 'size', of: 'cage-ring', range: [0.4, 1.6], ends: ['small', 'big'] },
        { label: 'Voltage', role: '@input:conductor.mapping.held', range: [-1, 1], ends: ['minus', 'plus'] },
        ribbons(),
      ],
      switches: [{ label: 'Cage', of: 'cage-ring' }],
    },
  },
  {
    id: 'grid-poisson-cut-plate',
    name: 'Cut metal plate',
    description:
      'Current through a conducting plate turns around a narrow cut that reaches in from its edge.',
    group: 'Steady fields',
    tryThis: 'Drag the cut plate and watch the current crowd round the end of the cut.',
  },
  {
    id: 'grid-poisson-seepage',
    name: 'Seepage under a dam',
    description:
      'A low-conductivity sheet pile redirects flux beneath its tip between high and low water heads.',
    group: 'Steady fields',
    tryThis: 'Drag the wall in the ground: the water that seeps under the dam has to go round it.',
  },
] as const;

export type PoissonSceneId = (typeof poissonSceneCatalogue)[number]['id'];

type MediumBinding = Readonly<{ source: FieldObjectDefinition; input: GridInput }>;
export type PoissonSceneMedia = Readonly<{
  bounds: Readonly<{ min: number; max: number }>;
  view: 'field' | 'flux';
  inputs: Readonly<Partial<Record<'conductivity' | 'charge' | 'conductor' | 'ground', MediumBinding>>>;
}>;

export const group = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  method: AggregateMethod,
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'group',
  children,
  aggregate: {
    kind: 'scalar',
    method,
    units: 'world',
    gain: 1,
    offset: 0,
    blend: { width: 0, profile: 'circular' },
  },
  memberMotion: { mode: 'still' },
});

export const shape = (
  id: string,
  name: string,
  frame: Readonly<{ x: number; y: number; size: number; rotation: number }>,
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

export const circle = (id: string, name: string, x: number, y: number, radius: number) =>
  shape(id, name, { x, y, size: radius, rotation: 0 }, { kind: 'shape', shape: 'circle' });

export const box = (id: string, name: string, x: number, y: number, halfHeight: number, halfWidth: number) =>
  shape(
    id,
    name,
    { x, y, size: halfHeight, rotation: 0 },
    { kind: 'shape', shape: 'box', aspect: halfWidth / halfHeight },
  );

const medium = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  mapping: Readonly<Record<string, number>>,
  method: AggregateMethod = 'union',
): MediumBinding => ({ source: group(id, name, children, method), input: { object: id, mapping } });

const livePlate = (id: string, x: number) => box(`${id}-live`, 'Held plate at 1', x, 0.5, 0.3, 0.025);
const groundedPlate = (id: string, x: number) => box(`${id}-ground`, 'Grounded plate', x, 0.5, 0.3, 0.025);

function lightningRod(): PoissonSceneMedia {
  const spike = group(
    'rod-tip',
    'Tapered rod',
    [
      box('rod-base', 'Rod base', 0.3, 0.85, 0.055, 0.03),
      box('rod-mid', 'Rod', 0.3, 0.795, 0.035, 0.021),
      box('rod-upper', 'Rod', 0.3, 0.76, 0.027, 0.014),
      box('rod-tip-point', 'Rod tip', 0.3, 0.73, 0.025, 0.006),
    ],
    'union',
  );
  return {
    bounds: { min: 0, max: 1 },
    view: 'field',
    inputs: {
      charge: medium(
        'cloud',
        'Positive charge cloud',
        [circle('charge-cloud', 'Charge cloud', 0.52, 0.26, 0.08)],
        {
          scale: 80,
        },
      ),
      ground: medium(
        'grounded-metal',
        'Grounded metal',
        [box('ground-plane', 'Ground plane', 0.5, 0.92, 0.012, 0.5), spike],
        { level: 0 },
      ),
    },
  };
}

function faradayCage(): PoissonSceneMedia {
  const ring = group(
    'cage-ring',
    'Grounded cage',
    [circle('cage-outer', 'Outer ring', 0.5, 0.5, 0.17), circle('cage-inner', 'Inside', 0.5, 0.5, 0.135)],
    'cut',
  );
  return {
    bounds: { min: 0, max: 1 },
    view: 'field',
    inputs: {
      conductor: medium('live-plate', 'Held plate', [livePlate('left-electrode', 0.12)], {
        level: 0,
        held: 1,
      }),
      ground: medium('grounded-cage', 'Ground and cage', [groundedPlate('right-electrode', 0.88), ring], {
        level: 0,
      }),
    },
  };
}

function cutPlate(): PoissonSceneMedia {
  const conductiveSheet = group(
    'sheet-metal',
    'Conductive plate with a crack',
    [box('sheet', 'Plate', 0.5, 0.5, 0.14, 0.34), box('crack', 'Crack', 0.5, 0.405, 0.095, 0.008)],
    'cut',
  );
  return {
    bounds: { min: 0, max: 1 },
    view: 'flux',
    inputs: {
      conductivity: medium('plate-conductivity', 'Conductive plate', [conductiveSheet], {
        gain: 500,
        min: 1,
        max: 100,
      }),
      conductor: medium(
        'live-electrode',
        'Live electrode',
        [box('left-contact', 'Held plate', 0.18, 0.5, 0.09, 0.02)],
        {
          level: 0,
          held: 1,
        },
      ),
      ground: medium(
        'ground-electrode',
        'Grounded electrode',
        [box('right-contact', 'Grounded plate', 0.82, 0.5, 0.09, 0.02)],
        {
          level: 0,
        },
      ),
    },
  };
}

function seepage(): PoissonSceneMedia {
  return {
    bounds: { min: 0, max: 1 },
    view: 'flux',
    inputs: {
      conductivity: medium(
        'sheet-pile',
        'Sheet pile',
        [box('pile', 'Low-conductivity sheet pile', 0.5, 0.32, 0.32, 0.014)],
        {
          gain: -1000,
          min: 0,
          max: 1,
        },
      ),
      conductor: medium(
        'upstream-head',
        'Upstream head',
        [box('head-high', 'Upstream water', 0.08, 0.5, 0.3, 0.025)],
        {
          level: 0,
          held: 1,
        },
      ),
      ground: medium(
        'downstream-head',
        'Downstream head',
        [box('head-low', 'Downstream water', 0.92, 0.5, 0.3, 0.025)],
        {
          level: 0,
        },
      ),
    },
  };
}

const sceneBuilders: Readonly<Record<PoissonSceneId, () => PoissonSceneMedia>> = {
  'grid-poisson-lightning-rod': lightningRod,
  'grid-poisson-faraday-cage': faradayCage,
  'grid-poisson-cut-plate': cutPlate,
  'grid-poisson-seepage': seepage,
};

export function poissonSceneMedia(id: PoissonSceneId): PoissonSceneMedia {
  return sceneBuilders[id]();
}
