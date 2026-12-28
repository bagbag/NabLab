import type { Look } from '../looks';
import type { FieldObjectDefinition } from './field-document';
import type { FieldSelection } from './field-output';
import type { GridDefinition, GridInput } from './grid-field';
import { microphoneAt } from './microphone';
import { box, circle, group } from './poisson-scenes';
import type { ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

export const growthSceneCatalogue = [
  {
    id: 'grid-growth-lightning',
    fixed: ['storm-ground'],
    name: 'Lightning strike',
    group: 'Growth',
    description:
      'A bolt feels its way down from a storm cloud over a plain and strikes whatever reaches up to it.',
    tryThis:
      'Click Strike. Then drag the low part of the cloud over the village and count how many of ten bolts take the church, not the mast.',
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
    tryThis: 'Drag the seed as it grows. This is branching growth, not real ice.',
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
  appearance: 'growth-scene' | 'storm-plain';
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
/** Metres that a world unit of it stands for: its cloud hangs low, at 370 m. */
export const stormMetres = 500;
/** Where it starts: out in the fields, so that one waits for the thunder. */
export const stormMicrophone = { x: 1.15, y: stormFloor } as const;
/**
 * The edge of its cloud, as `plain_cloud` in fields/field-lightning.wgsl draws it without the lumps: its underside with the low
 * part, then back above every view.
 */
export const stormCloudEdge = [
  ...Array.from({ length: 151 }, (_, k) => {
    const off = (k - 75) / 50;
    return { x: 0.5 + off, y: stormGround - (396 - 60 * Math.exp(-((off / 0.25) ** 2))) / stormMetres };
  }),
  { x: 2, y: -1 },
  { x: -1, y: -1 },
];
/** Half the heights of the lowest parts of what stands there, from which fields/field-lightning.wgsl draws them. */
export const stormFeet = { mast: 0.12, church: 0.011, tree: 0.014 } as const;

function lightning(): GrowthScene {
  const floor = stormGround;
  // A mast of 120 m, a church of 75 m and a tree of 32 m.
  const nave = 0.222;
  const tower = nave - 0.052;
  const mast = 0.62;
  const tree = 1.03;
  // It covers the sky wherever it is dragged, as charge would crowd at an end, and hangs lowest in the middle, where bolts start.
  const cloud = Array.from({ length: 27 }, (_, k) => {
    const x = 0.5 + 0.16 * (k - 13);
    const belly = Math.exp(-(((x - 0.5) / 0.14) ** 2));
    return [x, 0.035 - 0.035 * Math.abs(x - 0.5) + 0.14 * belly, 0.095 - 0.02 * belly] as const;
  });
  return {
    appearance: 'storm-plain',
    grid: {
      size: 288,
      extent: { width: 2.2, height: 1 },
      params: { exponent: 3, speed: 200, leaders: 0, flash: 1, pause: 2, storm: 0 },
    },
    inputs: {
      conductor: bound(
        // In a union of its own, as a drag takes only such a body whole.
        group(
          'storm-sky',
          'Sky',
          [
            thing(
              'storm-cloud',
              'Storm cloud',
              'storm-cloud',
              cloud.map(([x, y, radius], k) => circle(`cloud-${k + 1}`, `Cloud ${k + 1}`, x, y, radius)),
            ),
          ],
          'union',
        ),
      ),
      ground: bound(
        group(
          'storm-landscape',
          'Landscape',
          [
            box('storm-ground', 'Ground', 0.5, floor + 0.05, 0.05, 2),
            {
              ...box('storm-mast', 'Radio mast', mast, floor - stormFeet.mast, stormFeet.mast, 0.004),
              appearance: 'radio-mast' as const,
            },
            thing('storm-church', 'Church', 'church', [
              box('church-walls', 'Walls', nave, floor - stormFeet.church, stormFeet.church, 0.044),
              box('church-roof', 'Roof', nave, floor - 0.032, 0.012, 0.038),
              box('church-tower', 'Tower', tower, floor - 0.04, 0.04, 0.009),
              box('church-spire', 'Spire', tower, floor - 0.112, 0.038, 0.004),
            ]),
            thing('storm-tree', 'Tree', 'tree', [
              box('tree-trunk', 'Trunk', tree, floor - stormFeet.tree, stormFeet.tree, 0.003),
              circle('tree-crown-a', 'Crown', tree - 0.008, floor - 0.036, 0.017),
              circle('tree-crown-b', 'Crown', tree + 0.008, floor - 0.038, 0.017),
              circle('tree-crown-c', 'Crown', tree, floor - 0.047, 0.017),
            ]),
          ],
          'union',
        ),
      ),
    },
    others: [microphoneAt(stormMicrophone.x, stormMicrophone.y)],
    output: { output: 'value' },
    // The picture is the shader's own; switched on, the Field takes its place in the storm's colours.
    look: {
      ...growthLook('storm', { line: 0, field: 0.5, threshold: 0.75, spread: 26, tint: '#b8b4ff' }),
      layers: [],
    },
    camera: { x: 0.5, y: 0.545, zoom: 1.2 },
  };
}

function crystal(): GrowthScene {
  return {
    appearance: 'growth-scene',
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
