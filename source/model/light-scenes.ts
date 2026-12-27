import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import { defaultGridDefinition, type GridDefinition } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ScenePlay, SceneSlider } from './scene-play';

const group = 'Light';
/** 1 is about 15 times what the real glass or water does (model/grid-field.ts). */
const colourSpread: SceneSlider = {
  label: 'Colour spread',
  role: '@input:glass.mapping.dispersion',
  range: [0, 1],
  times: 15,
  unit: '× real',
};
const bending: SceneSlider = {
  label: 'Bending',
  role: '@input:glass.mapping.index',
  range: [1, 1.8],
  ends: ['like air', 'strong'],
};
const wavelength: SceneSlider = {
  label: 'Waves',
  role: '@grid.params.wavelength',
  range: [0.02, 0.08],
  scale: 'log',
  ends: ['short', 'long'],
};
export const lightSceneCatalogue = [
  {
    id: 'light-prism',
    name: 'White light through a prism',
    group,
    description:
      'White light as a wave of twelve colours. This glass spreads them about 15 times more than real glass, so that the rainbow fits the picture.',
    tryThis: 'Turn the prism to swing the rainbow. Drag it out of the beam to let the light pass.',
    play: {
      sliders: [
        colourSpread,
        bending,
        { label: 'Turn of the prism', role: 'rotation', of: 'prism', range: [-40, 40], unit: '°' },
        wavelength,
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'light-lens',
    name: 'Colour fringes of a lens',
    group,
    description:
      'A simple lens bends blue more than red. This glass spreads colours about 15 times more than real glass, so that you can see it.',
    tryThis:
      'Look for blue gathering closer to the lens than red. Lower the spread of colours to bring them together.',
    play: { sliders: [colourSpread, bending, wavelength] } satisfies ScenePlay,
  },
  {
    id: 'light-raindrop',
    name: 'Rainbow in a raindrop',
    group,
    description:
      'Some light reflects once inside the drop and comes back in colours: the rainbow. This drop spreads them about 15 times more than real water.',
    tryThis: 'Look above the drop for the colours that come back. Drag the drop up and down to swing them.',
    play: {
      sliders: [
        colourSpread,
        bending,
        { label: 'Drop', role: 'size', of: 'drop', range: [0.12, 0.32], ends: ['small', 'big'] },
        wavelength,
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'light-slits',
    name: 'Two slits in white light',
    group,
    description: 'Light of every colour passes two slits and meets itself behind them.',
    tryThis: 'Look for the white middle stripe. Watch the others split into colours.',
    play: {
      sliders: [
        { label: 'Colours', role: '@grid.params.spread', range: [0, 400], ends: ['green only', 'white'] },
        wavelength,
        { label: 'Lamp', role: '@grid.params.brightness', range: [0.5, 5], ends: ['dim', 'bright'] },
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'light-rays',
    name: 'Light as rays',
    group,
    description: 'Rays only say which way light goes. Waves also bend round edges and make fringes.',
    tryThis:
      'Slide from rays to wave to see the thin beam spread and grow fringes. Turn the mirror to send the rainbow elsewhere.',
    play: {
      sliders: [
        { label: 'Light as', role: '@grid.params.rays', range: [0, 1], ends: ['wave', 'rays'] },
        colourSpread,
        { label: 'Turn of the mirror', role: 'rotation', of: 'mirror', range: [20, 100], unit: '°' },
        wavelength,
      ],
    } satisfies ScenePlay,
  },
] as const;
export type LightSceneId = (typeof lightSceneCatalogue)[number]['id'];

const degrees = Math.PI / 180;

function piece(
  id: string,
  name: string,
  [x, y, size, turn]: readonly [x: number, y: number, size: number, degrees: number],
  shape: ShapeProducer['shape'],
  aspect = 1,
): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { x, y, size, rotation: turn * degrees },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: shape === 'circle' ? { kind: 'shape', shape } : { kind: 'shape', shape, aspect },
  };
}

/** Several shapes bound as one: glass touching glass is one piece. */
const union = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  motion: { mode: 'still' },
  kind: 'group',
  memberMotion: { mode: 'still' },
  children,
  aggregate: {
    kind: 'scalar',
    method: 'union',
    units: 'world',
    gain: 1,
    offset: 0,
    blend: { width: 0, profile: 'circular' },
  },
});

function lightGrid(
  id: LightSceneId,
  params: Partial<
    Record<'color' | 'spread' | 'brightness' | 'focus' | 'wavelength' | 'rays' | 'runOn', number>
  >,
  inputs: GridDefinition['inputs'],
): FieldObjectDefinition {
  const defaults = defaultGridDefinition('light');
  return {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Light',
    motion: { mode: 'still' },
    kind: 'grid',
    // Covers a 16:9 view with 17 cells to a wave of yellow light.
    grid: {
      ...defaults,
      size: 640,
      extent: { width: 1.8, height: 1.02 },
      params: { ...defaults.params, ...(params as Record<string, number>) },
      inputs: { lamp: { object: 'lamp', mapping: {} }, ...inputs },
    },
  };
}
const glass = (object: string, index: number, dispersion: number) => ({
  glass: { object, mapping: { index, dispersion } },
});

export const lightScenes: Readonly<Record<LightSceneId, readonly FieldObjectDefinition[]>> = {
  'light-prism': [
    lightGrid('light-prism', { focus: 0.75, brightness: 2.5, runOn: 1 }, glass('prism', 1.55, 1)),
    piece('prism', 'Prism', [0.28, 0.4, 0.25, 0], 'triangle', 0.85),
    piece('lamp', 'Lamp', [-0.23, 0.525, 0.16, -17], 'box', 0.16),
  ],
  'light-lens': [
    lightGrid('light-lens', { brightness: 0.6 }, glass('lens', 1.5, 1)),
    piece('lens', 'Lens', [0.12, 0.5, 0.36, 0], 'lens', 0.24),
    piece('lamp', 'Lamp', [-0.28, 0.5, 0.42, 0], 'box', 0.06),
  ],
  'light-raindrop': [
    lightGrid('light-raindrop', { brightness: 12 }, glass('drop', 1.333, 1)),
    piece('drop', 'Raindrop', [0.95, 0.6, 0.24, 0], 'circle'),
    piece('lamp', 'Sunlight', [-0.28, 0.8, 0.11, 0], 'box', 0.2),
  ],
  'light-rays': [
    lightGrid(
      'light-rays',
      { rays: 1 },
      {
        ...glass('prism', 1.55, 1),
        mirrors: { object: 'mirror', mapping: {} },
      },
    ),
    piece('prism', 'Prism', [0.25, 0.42, 0.25, 0], 'triangle', 0.85),
    piece('mirror', 'Mirror', [1, 0.6, 0.24, 60], 'box', 0.05),
    piece('lamp', 'Lamp', [-0.25, 0.54, 0.05, -17], 'box', 0.24),
  ],
  'light-slits': [
    lightGrid('light-slits', { brightness: 1.5 }, { mirrors: { object: 'wall', mapping: {} } }),
    union('wall', 'Wall with two slits', [
      piece('wall-top', 'Upper wall', [0.15, 0.131, 0.24, 0], 'box', 0.03),
      piece('wall-middle', 'Post', [0.15, 0.5, 0.071, 0], 'box', 0.1),
      piece('wall-bottom', 'Lower wall', [0.15, 0.869, 0.24, 0], 'box', 0.03),
    ]),
    piece('lamp', 'Lamp', [-0.06, 0.5, 0.3, 0], 'box', 0.08),
  ],
};

/** The light on a dark table with a glow round what is bright; the palette colours the wave when that is shown. */
export const lightLook: Look = {
  layers: [{ kind: 'field', draw: 'palette' }],
  scales: [{ quantity: { from: 'view' }, palette: 'berlin' }],
  effects: { bloom: { field: 0.3, threshold: 0.6, spread: 24 } },
  frame: { objects: 'skins', readout: true },
};
