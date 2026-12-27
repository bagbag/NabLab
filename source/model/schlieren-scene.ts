import { airScale } from './air';
import type { FieldObjectDefinition } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { box, combine, cover, disc, object, sum, type HeatScene } from './heat-shapes';
import type { ScenePlay } from './scene-play';

export const schlierenSceneCatalogue = {
  id: 'grid-fluid-schlieren',
  name: 'Seeing warm air',
  group: 'Air and smoke',
  fixed: [],
  description:
    'A schlieren table: a lamp shines on a big mirror, and warm air in front of it bends the light a little. A knife edge in the returning light cuts off what is bent one way, so the invisible air shows as light and shadow. The bending is shown stronger than it is, and so are the hand’s warmth and the glass’s cold; a real flame is hotter than the 320 °C here. The air moves 4 times slower than real, so that it can be followed.',
  tryThis: 'Turn the knife, then drag the candle. With nothing in the light the air is invisible.',
  play: {
    choices: [
      {
        label: 'In front of the mirror',
        replay: true,
        options: [
          { label: 'Candle', of: 'candle' },
          { label: 'Hand', of: 'hand' },
          { label: 'Hair dryer', of: 'dryer' },
          { label: 'Cold glass', of: 'glass' },
        ],
      },
      {
        label: 'In the light',
        role: '@look.schlieren.filter',
        options: [
          { label: 'Nothing', value: 0 },
          { label: 'Knife', value: 1 },
          { label: 'Colours', value: 2 },
        ],
      },
    ],
    sliders: [
      { label: 'Turned by', role: '@look.schlieren.angle', range: [0, 180], unit: '°' },
      { label: 'Light cut off', role: '@look.schlieren.cut', range: [0.1, 0.9], unit: '%', times: 100 },
    ],
  } satisfies ScenePlay,
} as const;

/** In world units from the middle of the mirror. */
export const schlierenLayout = {
  mirror: 0.42,
  /** The table's top, where the air ends. */
  table: 0.48,
  /** The air goes on outside the mirror, so what rises has room to turn round out of sight. */
  air: { left: -0.65, right: 0.65, top: -0.65 },
  things: {
    /** The flame's middle. */
    candle: { x: 0, y: 0.17, size: 0.013 },
    /** The middle of the palm. */
    hand: { x: 0, y: 0.17, size: 0.06 },
    /** The middle of the nozzle's mouth, blowing to the right and up. */
    dryer: { x: -0.24, y: 0.16, size: 0.035 },
    glass: { x: 0, y: 0.12, size: 0.09 },
  },
} as const;

/** The mirror is 40 cm across. A real plume crosses it in half a second, so a scene second shows a quarter of one. */
const bench = airScale(0.4 / (2 * schlierenLayout.mirror), 1 / 4);

/** The air is the solver's; its value is the warmth above the room as a share of the room's absolute temperature. */
export function schlierenScene(): HeatScene {
  const { things, table, air } = schlierenLayout;
  const { candle, hand, dryer, glass } = things;
  const at = ({ x, y }: { x: number; y: number }) => [0.5 + x, 0.5 + y] as const;
  const off = <T extends object>(node: T) => ({ ...node, enabled: false });
  // A soft edge, or the light shows the nodes' steps. Vents and leaks act wherever they are above 0, so theirs stay hard.
  const soft = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind === 'field' && node.producer.kind === 'shape'
      ? { ...node, producer: { ...node.producer, softness: 0.003 } }
      : node;
  const warm = sum('warm-things', 'Warm things', [
    cover('candle', 'Candle', [soft(disc('candle-flame', 'Flame', ...at(candle), candle.size))]),
    off(cover('hand', 'Hand', [soft(disc('hand-palm', 'Palm', ...at(hand), hand.size))], 0.14)),
  ]);
  const blown = combine(
    'blown-air',
    'Blown air',
    [off(cover('dryer', 'Hair dryer', [disc('dryer-mouth', 'Nozzle', ...at(dryer), dryer.size)]))],
    { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
  );
  const { x, y, size } = glass;
  const cold = sum('cold-things', 'Cold things', [
    off(
      cover('glass', 'Cold glass', [
        box('glass-body', 'Glass', [x - 0.6 * size, y - size, x + 0.6 * size, y + size]),
      ]),
    ),
  ]);
  const defaults = defaultGridDefinition('fluid');
  const [width, height] = [air.right - air.left, table - air.top];
  return {
    media: [warm, blown, cold],
    grid: {
      ...object('grid-fluid-schlieren-grid', 'Air', 0.5, 0.5 + (table + air.top) / 2, 1),
      kind: 'grid',
      appearance: 'schlieren-table',
      grid: {
        ...defaults,
        size: 480,
        extent: { width, height },
        // Short steps: a candle dragged fast still leaves an unbroken trail.
        timeStep: 1.5,
        edges: 'open-air',
        // A value of 1 is as warm again as the room's 293 K.
        params: {
          ...defaults.params,
          stirSpeed: bench.speed(2),
          dropWidth: 0.04,
          buoyancy: bench.lift(293, 293),
          dyeFade: bench.rate(1.5),
          eddyBreakup: 0.3,
        },
        inputs: {
          dyeSource: { object: warm.id, mapping: { scale: 1 } },
          // A hair dryer on its lowest, gentler than most.
          vents: { object: blown.id, mapping: { speed: bench.speed(2), direction: -25, supply: 0.25 } },
          leaks: { object: cold.id, mapping: { rate: 30, outside: -0.12 } },
        },
      },
    },
    look: {
      layers: [{ kind: 'field', draw: 'schlieren' }],
      frame: { objects: 'skins' },
    },
    camera: { x: 0.42, y: 0.5, zoom: 0.94 },
    bounds: { min: -0.2, max: 1 },
  };
}
