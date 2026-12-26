import type { Look } from '../looks';
import type { FieldObjectDefinition } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const creatureCatalogue = [
  {
    id: 'grid-lenia-gliders',
    name: 'Gliders',
    group: 'Reaction-diffusion grid',
    description:
      'Soft creatures of the Lenia rule glide across a dark pool, turn at stones and meet each other.',
    tryThis: 'Drag a stone into a glider’s path and watch it turn.',
    play: {
      drop: 'Add a creature',
      sliders: [
        {
          label: 'Creatures',
          role: '@grid.params.creatures',
          range: [2, 20],
          replay: true,
          ends: ['few', 'many'],
        },
        { label: 'Shyness', role: '@grid.params.wallTouch', range: [0.05, 0.2], ends: ['bold', 'shy'] },
        {
          label: 'Speed',
          role: '@grid.params.steps',
          range: [15, 120],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-lenia-colony',
    name: 'Dividing colony',
    group: 'Reaction-diffusion grid',
    description:
      'A few creatures collide and grow into a colony that keeps splitting and letting gliders go.',
    tryThis: 'Watch the creatures meet and multiply. Drag the stone through the colony.',
    play: {
      drop: 'Add a creature',
      sliders: [
        { label: 'Growth', role: '@grid.params.width', range: [0.015, 0.0195], ends: ['careful', 'wild'] },
        { label: 'Crowd', role: '@grid.params.crowdLimit', range: [0.05, 0.1], ends: ['sparse', 'packed'] },
        {
          label: 'Speed',
          role: '@grid.params.steps',
          range: [15, 120],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
      ],
    } satisfies ScenePlay,
  },
] as const;

export type CreatureSceneId = (typeof creatureCatalogue)[number]['id'];

/** World positions on a pool two wide and one high. */
type Stone = readonly [x: number, y: number, radius: number];
const pools: Readonly<
  Record<
    CreatureSceneId,
    Readonly<{
      params: Readonly<Record<string, number>>;
      stones: readonly Stone[];
      palette: string;
      tint: string;
    }>
  >
> = {
  'grid-lenia-gliders': {
    params: { creatures: 9, seed: 2684, crowding: 8, crowdLimit: 0.07 },
    stones: [
      [0.2, 0.36, 0.07],
      [0.88, 0.62, 0.09],
    ],
    palette: 'deep-sea',
    tint: '#8fe9ff',
  },
  'grid-lenia-colony': {
    params: { creatures: 4, seed: 3848, width: 0.0175, crowding: 8, crowdLimit: 0.05 },
    stones: [[0.95, 0.34, 0.06]],
    palette: 'magma',
    tint: '#ff9ac8',
  },
};

export function creatureScene(id: CreatureSceneId): Readonly<{
  objects: readonly FieldObjectDefinition[];
  grid: string;
  look: Look;
}> {
  const { params, stones, palette, tint } = pools[id],
    grid = `${id}-grid`,
    base = defaultGridDefinition('lenia');
  return {
    grid,
    objects: [
      {
        ...scalarObjectDefaults(grid),
        name: 'Pool',
        motion: { mode: 'still' },
        kind: 'grid',
        grid: {
          ...base,
          size: 512,
          extent: { width: 2, height: 1 },
          params: { ...base.params, ...params },
          inputs: { walls: { object: 'stones', mapping: { level: 0 } } },
        },
      },
      {
        ...scalarObjectDefaults('stones'),
        name: 'Stones',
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
        children: stones.map(([x, y, size], index) => ({
          ...scalarObjectDefaults(`stone-${index + 1}`),
          name: `Stone ${index + 1}`,
          frame: { x, y, size, rotation: 0 },
          motion: { mode: 'still' as const },
          kind: 'field' as const,
          gain: 1,
          offset: 0,
          producer: { kind: 'shape' as const, shape: 'circle' as const },
        })),
      },
    ],
    look: {
      layers: [{ kind: 'field', draw: 'palette' }],
      scales: [
        {
          quantity: { from: 'view' },
          palette,
          colorRange: 'fixed',
          fixedBounds: { min: 0, max: 1 },
        },
      ],
      effects: { bloom: { line: 0, field: 0.5, threshold: 0.35, spread: 28, tint } },
      frame: { objects: 'skins', readout: true },
    },
  };
}
