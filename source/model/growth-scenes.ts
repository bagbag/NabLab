import type { Look } from '../looks';
import type { FieldObjectDefinition } from './field-document';
import type { FieldSelection } from './field-output';
import type { GridDefinition, GridInput } from './grid-field';
import { microphoneAt } from './microphone';
import { box, circle, group, shape } from './poisson-scenes';
import type { ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

export const growthSceneCatalogue = [
  {
    id: 'grid-growth-lightning',
    fixed: ['storm-ground'],
    name: 'Lightning strike',
    group: 'Growth',
    description: 'A bolt feels its way down from a storm cloud and strikes whatever reaches up to it.',
    tryThis:
      'Let it strike, then drag the rod, the house or the tree under the cloud, or move the cloud, and strike again. Drag the microphone away, or into the house.',
    play: {
      events: [{ buttons: [{ label: 'Strike', event: 'strike' }] }],
      sliders: [
        {
          label: 'Straightness',
          role: '@grid.params.exponent',
          range: [0.5, 8],
          ends: ['many branches', 'one streak'],
        },
        {
          label: 'Growth speed',
          role: '@grid.params.speed',
          range: [20, 240],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
        { label: 'Flash', role: '@grid.params.flash', range: [0, 1], ends: ['dim', 'bright'] },
        {
          label: 'Pause',
          role: '@grid.params.pause',
          range: [1, 10],
          unit: 's',
          when: { role: '@grid.params.storm', value: 1 },
        },
      ],
      switches: [{ label: 'Storm', role: '@grid.params.storm' }],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-growth-crystal',
    fixed: ['crystal-rim'],
    name: 'Frost crystal',
    group: 'Growth',
    description:
      'Frost grows from a seed, and its tips catch what drifts past before the gaps behind them can fill.',
    tryThis: 'Drag the seed while it grows. Lower Straightness for moss, raise it for bare needles.',
    play: {
      sliders: [
        { label: 'Straightness', role: '@grid.params.exponent', range: [0, 4], ends: ['moss', 'needles'] },
        {
          label: 'Growth speed',
          role: '@grid.params.speed',
          range: [5, 120],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
        { label: 'Pause', role: '@grid.params.pause', range: [1, 20], unit: 's' },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type GrowthSceneId = (typeof growthSceneCatalogue)[number]['id'];

type GrowthMedium = Readonly<{ source: FieldObjectDefinition; input: GridInput }>;
type GrowthScene = Readonly<{
  grid: Partial<GridDefinition> & Pick<GridDefinition, 'extent' | 'params'>;
  inputs: Readonly<Record<'conductor' | 'ground', GrowthMedium>>;
  others?: readonly FieldObjectDefinition[];
  output: FieldSelection;
  look: Look;
  camera: Readonly<{ x: number; y: number; zoom: number }>;
}>;

const growthLook = (palette: string, bloom: NonNullable<NonNullable<Look['effects']>['bloom']>): Look => ({
  layers: [{ kind: 'field', draw: 'palette' }],
  scales: [{ quantity: { from: 'view' }, palette, colorRange: 'fixed', fixedBounds: { min: 0, max: 1 } }],
  effects: { bloom },
  frame: { objects: 'skins' },
});

const bound = (source: FieldObjectDefinition): GrowthMedium => ({
  source,
  input: { object: source.id, mapping: { level: 0 } },
});

/** Several shapes a drag takes as one. */
const thing = (
  id: string,
  name: string,
  appearance: ObjectAppearance,
  children: readonly FieldObjectDefinition[],
) => ({ ...group(id, name, children, 'union'), appearance });

/** The ground of Lightning strike, and the lowest place of its microphone, on the grass before what stands there. */
export const stormGround = 0.93,
  stormFloor = stormGround + 0.015;
const stormHouse = 0.1;
/** Where it starts: before the door. */
export const stormMicrophone = { x: stormHouse, y: stormFloor } as const;

function lightning(): GrowthScene {
  const floor = stormGround;
  const house = { x: stormHouse, half: 0.075, wall: 0.045 };
  const tree = 0.98;
  // It covers the sky, as charge would crowd at an end, and hangs lowest in the middle, where bolts start.
  const cloud = Array.from({ length: 17 }, (_, k) => {
    const x = 0.5 + 0.16 * (k - 8);
    const belly = Math.exp(-(((x - 0.5) / 0.14) ** 2));
    return [x, 0.035 - 0.035 * Math.abs(x - 0.5) + 0.085 * belly, 0.095 - 0.02 * belly] as const;
  });
  return {
    grid: {
      size: 288,
      extent: { width: 2.2, height: 1 },
      params: { exponent: 2.5, speed: 200, leaders: 0, flash: 1, pause: 2, storm: 0 },
    },
    inputs: {
      conductor: bound(
        thing(
          'storm-cloud',
          'Storm cloud',
          'storm-cloud',
          cloud.map(([x, y, radius], k) => circle(`cloud-${k + 1}`, `Cloud ${k + 1}`, x, y, radius)),
        ),
      ),
      ground: bound(
        group(
          'storm-landscape',
          'Landscape',
          [
            box('storm-ground', 'Ground', 0.5, floor + 0.05, 0.05, 2),
            {
              ...box('storm-rod', 'Lightning rod', 0.5, floor - 0.11, 0.115, 0.005),
              appearance: 'lightning-rod' as const,
            },
            thing('storm-house', 'House', 'house', [
              box('house-walls', 'Walls', house.x, floor - house.wall, house.wall, house.half),
              shape(
                'house-roof',
                'Roof',
                { x: house.x, y: floor - 2 * house.wall, size: 0.055, rotation: Math.PI / 4 },
                { kind: 'shape', shape: 'box', aspect: 1 },
              ),
            ]),
            thing('storm-tree', 'Tree', 'tree', [
              box('tree-trunk', 'Trunk', tree, floor - 0.04, 0.045, 0.009),
              circle('tree-crown-a', 'Crown', tree - 0.028, floor - 0.1, 0.034),
              circle('tree-crown-b', 'Crown', tree + 0.03, floor - 0.098, 0.032),
              circle('tree-crown-c', 'Crown', tree, floor - 0.135, 0.036),
            ]),
          ],
          'union',
        ),
      ),
    },
    others: [microphoneAt(stormMicrophone.x, stormMicrophone.y)],
    output: { output: 'value' },
    look: growthLook('storm', { line: 0, field: 0.9, threshold: 0.35, spread: 26, tint: '#b8b4ff' }),
    camera: { x: 0.5, y: 0.52, zoom: 0.98 },
  };
}

function crystal(): GrowthScene {
  return {
    grid: {
      size: 288,
      extent: { width: 2, height: 1 },
      params: { exponent: 1, speed: 20, leaders: 1, flash: 0, pause: 6, storm: 1 },
    },
    inputs: {
      conductor: bound(
        group(
          'crystal-seeds',
          'Seeds',
          [{ ...circle('crystal-seed', 'Seed', 0.5, 0.5, 0.008), appearance: 'ice-seed' as const }],
          'union',
        ),
      ),
      ground: bound(
        group(
          'crystal-rim',
          'Rim',
          [
            circle('crystal-rim-outer', 'Outer edge', 0.5, 0.5, 0.5),
            circle('crystal-rim-inner', 'Inside', 0.5, 0.5, 0.485),
          ],
          'cut',
        ),
      ),
    },
    output: { kind: 'scalar', output: 'named', name: 'age' },
    look: growthLook('frost', { line: 0, field: 0.25, threshold: 0.45, spread: 18, tint: '#a8e6ff' }),
    camera: { x: 0.5, y: 0.5, zoom: 0.98 },
  };
}

export const growthScene = (id: GrowthSceneId): GrowthScene =>
  id === 'grid-growth-lightning' ? lightning() : crystal();
