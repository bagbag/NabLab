import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { glassView } from './glass-pane';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const glassSceneCatalogue = [
  {
    id: 'glass-tension',
    name: 'Glass under tension',
    group: 'Buildings',
    description:
      'Toughened glass is cooled so fast that its skin stays pressed and its core pulled. A blow must first undo that push, so it holds more than a plain pane, but once a crack reaches the core, the frozen-in pull tears all of it to crumbs. Between crossed filters stress shows as colours; the spots are where the cooling was uneven. What breaks follows from stress, strength and small flaws. Only how fast the glass tears open is set, from the 1.5 km/s of cracks in real glass. At first time runs 100,000 times slower than real.',
    tryThis: 'Click: a hammer blow. Try it on both panes, then hit harder.',
    play: {
      choices: [
        {
          label: 'Glass',
          role: '@grid.params.toughened',
          options: [
            { label: 'Toughened', value: 1 },
            { label: 'Plain', value: 0 },
          ],
        },
      ],
      sliders: [
        {
          label: 'Blow',
          role: '@grid.params.strength',
          range: [0.5, 2],
          scale: 'log',
          ends: ['soft', 'hard'],
        },
        { label: 'Time', role: '@grid.params.pace', range: [2, 50], scale: 'log', unit: 'µs/s' },
      ],
      again: 'New pane',
    } satisfies ScenePlay,
  },
] as const;
export type GlassSceneId = (typeof glassSceneCatalogue)[number]['id'];

/** The pane between crossed filters, and the Look that leaves the picture to it. */
export function glassSceneParts(id: GlassSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { width, height } = glassView;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Glass pane',
      appearance: 'glass-pane',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('glass'),
        size: 4 * width,
        extent: { width: 1, height: height / width },
      },
    },
    look: { layers: [], frame: { objects: 'skins', skinView: 'forces' } },
  };
}
