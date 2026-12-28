import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { flumeGate, flumeMetres } from './flume';
import { defaultGridDefinition, type GridDefinition } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import { startEvent, type ScenePlay, type SceneSlider } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

const gravity: SceneSlider = {
  label: 'Gravity',
  role: '@grid.params.gravity',
  range: [0.5, 10],
  scale: 'log',
  ends: ['moon', 'heavy'],
};
const splashiness: SceneSlider = {
  label: 'Splashiness',
  role: '@grid.params.splash',
  range: [0, 1],
  ends: ['syrup', 'wild'],
};
const foam: SceneSlider = {
  label: 'Foam',
  role: '@grid.params.foam',
  range: [0, 3],
  ends: ['clear', 'white'],
};

export const splashSceneCatalogue = [
  {
    id: 'splash-dam-break',
    fixed: ['dam-water'],
    name: 'Dam break',
    group: 'Water',
    description:
      'A flume with a gate: a wall of water collapses, strikes a test block and climbs the far end. The gauges read the level at both ends and the push on the block, for each metre of width.',
    tryThis:
      'Open the gate and read the push on the block. Then move the block to where the water strikes it hardest, or throw the float in.',
    play: {
      events: [{ buttons: [{ label: 'Open the gate', event: startEvent }] }],
      sliders: [
        {
          label: gravity.label,
          role: gravity.role,
          range: gravity.range,
          scale: 'log',
          times: flumeMetres,
          unit: ' m/s²',
        },
        splashiness,
        foam,
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'splash-pouring',
    fixed: ['glass'],
    name: 'Filling a glass',
    group: 'Water',
    description: 'A tap fills a glass until the water swells over the rim and runs off the table.',
    tryThis: 'Pull the tap aside and pour next to the glass.',
    play: {
      sliders: [
        {
          label: 'Tap flow',
          role: '@grid.params.flow',
          range: [0.05, 0.8],
          ends: ['trickle', 'gush'],
        },
        gravity,
        splashiness,
      ],
      switches: [{ label: 'Tap', of: 'tap' }],
    } satisfies ScenePlay,
  },
] as const;
export type SplashSceneId = (typeof splashSceneCatalogue)[number]['id'];

const shape = (
  id: string,
  name: string,
  frame: Readonly<{ x: number; y: number; size: number }>,
  producer: ShapeProducer,
  appearance?: ObjectAppearance,
): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  ...(appearance && { appearance }),
  frame: { rotation: 0, ...frame },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer,
});
const box = (
  id: string,
  name: string,
  [left, right, top, bottom]: readonly [number, number, number, number],
  appearance?: ObjectAppearance,
) =>
  shape(
    id,
    name,
    { x: (left + right) / 2, y: (top + bottom) / 2, size: (bottom - top) / 2 },
    { kind: 'shape', shape: 'box', aspect: (right - left) / (bottom - top) },
    appearance,
  );
const group = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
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

/** The tank and the kitchen are 16:9 and a unit high, centred on (0.5, 0.5); a unit stands for some 3 m (model/flume.ts). */
const half = 8 / 9;

export function splashScene(id: SplashSceneId): Readonly<{
  children: readonly FieldObjectDefinition[];
  grid: string;
  look: Look;
}> {
  const water = (
    appearance: ObjectAppearance,
    definition: Omit<Partial<GridDefinition>, 'params' | 'inputs'>,
    params: Readonly<Record<string, number>>,
    inputs: GridDefinition['inputs'],
  ): GridFieldObject => {
    const defaults = defaultGridDefinition('splash');
    return {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Water',
      appearance,
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 384,
        extent: { width: 2 * half, height: 1 },
        ...definition,
        params: { ...defaults.params, ...params },
        inputs,
      },
    };
  };
  const scene = (grid: GridFieldObject, media: readonly FieldObjectDefinition[]) => ({
    children: [grid, ...media],
    grid: grid.id,
    look: {
      layers: [{ kind: 'field', draw: 'water' }],
      frame: { objects: 'skins', readout: true },
    } satisfies Look,
  });
  switch (id) {
    case 'splash-dam-break': {
      const blocks = group('blocks', 'Blocks', [
        box('test-block', 'Test block', [0.72, 0.86, 0.86, 1], 'test-block'),
      ]);
      const ball: FieldObjectDefinition = {
        ...shape(
          'ball',
          'Float',
          { x: 1.12, y: 0.93, size: 0.07 },
          { kind: 'shape', shape: 'circle' },
          'float',
        ),
        // The water moves it. Drift is the motion a throw can start, in a domain far beyond the tank.
        motion: { mode: 'drift' },
        domain: { x: 0.5, y: 0.5, size: 8, rotation: 0 },
      };
      const dam = box('dam-water', 'Water at the start', [-1, flumeGate, 0.22, 2]);
      return scene(
        water(
          'water-tank',
          { edges: 'reflect' },
          { capacity: 0.5 },
          {
            walls: { object: blocks.id, mapping: { level: 0 } },
            initial: { object: dam.id, mapping: {} },
            ball: { object: ball.id, mapping: {} },
          },
        ),
        [blocks, ball, dam],
      );
    }
    case 'splash-pouring': {
      const glass = group('glass', 'Glass and table', [
        box('glass-left', 'Glass left', [0.37, 0.39, 0.5, 0.85], 'drinking-glass'),
        box('glass-right', 'Glass right', [0.61, 0.63, 0.5, 0.85], 'drinking-glass'),
        box('glass-foot', 'Glass foot', [0.37, 0.63, 0.83, 0.86], 'drinking-glass'),
        box('table', 'Table', [0.14, 0.86, 0.86, 0.9], 'table'),
      ]);
      const tap = box('tap', 'Tap', [0.4825, 0.5175, 0.26, 0.36], 'tap');
      return scene(
        water(
          'water-table',
          { edges: 'open' },
          { capacity: 0.5, flow: 0.27 },
          {
            walls: { object: glass.id, mapping: { level: 0 } },
            tap: { object: tap.id, mapping: {} },
          },
        ),
        [glass, tap],
      );
    }
  }
}
