import { mediumGroup, sceneRecipe, strip, type FieldScene } from './field-scenes';
import { defaultScalarPolicy, viewQuantities } from './field-workspace';
import { defaultGridDefinition, type GridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

/** Registered in field-scenes.ts, which must load first (it spreads these while this module holds its helpers). */
export const crystalScenePresets = [
  {
    id: 'grid-crystal-freeze',
    name: 'Freeze and melt',
    group: 'Crystals',
    tryThis:
      'Raise the temperature to melt the crystals. Lower it again and watch small grains join into big ones.',
    play: {
      sliders: [
        {
          label: 'Temperature',
          role: '@grid.params.temperature',
          range: [0, 1.5],
          ends: ['frozen', 'boiling'],
        },
        { label: 'Atoms', role: '@grid.params.count', range: [500, 4500], ends: ['few', 'many'] },
        { label: 'Speed', role: '@grid.params.pace', range: [1, 40], scale: 'log', ends: ['slow', 'fast'] },
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-crystal-hot-plate',
    name: 'Crystal on a hot plate',
    group: 'Crystals',
    tryThis:
      'Watch the hot side melt and boil away. Drag the hot plate across the crystal and see it freeze again behind.',
    play: {
      sliders: [
        {
          label: 'Temperature',
          role: '@grid.params.temperature',
          range: [0, 1.5],
          ends: ['frozen', 'boiling'],
        },
        { label: 'Plate heat', role: '@input:heat.mapping.value', range: [0, 2], ends: ['cold', 'hot'] },
        { label: 'Atoms', role: '@grid.params.count', range: [500, 4500], ends: ['few', 'many'] },
        { label: 'Speed', role: '@grid.params.pace', range: [1, 40], scale: 'log', ends: ['slow', 'fast'] },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type CrystalSceneId = (typeof crystalScenePresets)[number]['id'];

/** A wide box of Lennard-Jones atoms (docs/field-experiments.md#crystal), one plain view on `output`. */
function crystalScene(
  id: CrystalSceneId,
  seed: number,
  params: Record<string, number>,
  output: 'grains' | 'temperature',
  heat?: Readonly<{ plate: ReturnType<typeof mediumGroup>; value: number }>,
): FieldScene {
  const base = defaultGridDefinition('crystal'),
    grid: GridDefinition = {
      ...base,
      size: 64,
      extent: { width: 1.6, height: 0.9 },
      params: { ...base.params, ...params },
      inputs: heat ? { heat: { object: heat.plate.id, mapping: { level: 0, value: heat.value } } } : {},
    },
    objectId = `${id}-grid`,
    hottest = grid.params.temperature + (heat?.value ?? 1);
  return sceneRecipe(
    id,
    seed,
    [
      {
        ...scalarObjectDefaults(objectId),
        name: 'Atoms',
        appearance: 'gas-box',
        motion: { mode: 'still' },
        kind: 'grid',
        grid,
      },
      ...(heat ? [heat.plate] : []),
    ],
    null,
    output === 'grains'
      ? viewQuantities({ object: objectId, output: 'amplitude' })
      : viewQuantities(
          { object: objectId, output: 'value' },
          { ...defaultScalarPolicy(), bounds: { min: 0, max: hottest } },
        ),
    [],
    output === 'grains'
      ? {
          layers: [
            {
              kind: 'field',
              quantity: { from: 'subject-object', output: 'amplitude', derive: [{ op: 'phase' }] },
              draw: 'cyclic',
            },
          ],
          frame: { readout: true },
        }
      : {
          layers: [{ kind: 'field', draw: 'palette' }],
          // Fixed: a fitted range would hide that the whole box got hotter. Fast atoms run above the plate's 1.2.
          scales: [
            {
              quantity: { from: 'view' },
              palette: 'plasma',
              colorRange: 'fixed',
              fixedBounds: { min: 0, max: 1.6 },
            },
          ],
          frame: { readout: true },
        },
  );
}

export function createCrystalScene(id: CrystalSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'grid-crystal-freeze':
      // Spread out below the freezing point, so grains form and join within seconds of opening.
      return crystalScene(id, seed, { temperature: 0.3 }, 'grains');
    case 'grid-crystal-hot-plate':
      // One cold crystal whose left end lies on a plate far above the melting point.
      return crystalScene(id, seed, { temperature: 0.2, start: 1 }, 'temperature', {
        plate: mediumGroup('hot-plate', 'Hot plate', [
          { ...strip('hot-plate-strip', 'Hot plate', -0.3, 0.15, 0.05, 0.95), appearance: 'hot-plate' },
        ]),
        value: 1,
      });
  }
}
