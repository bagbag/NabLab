import type { Look } from '../looks';
import type { FieldGroupDefinition, GridFieldObject } from './field-document';
import { gasShape, gasUnion as union } from './gas-parts';
import { defaultGridDefinition, gasGamma } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';

export const bulletSceneId = 'grid-gas-bullet';

/** The speed of sound in the scene, in world units a second: at Mach 2 the air crosses a 16:9 window in about 4 seconds. */
const sound = 0.2;
/** The highest speed of the card's slider, in speeds of sound. */
export const bulletTopMach = 3;

/** A shape at x from the middle of its group. */
const shape = (
  id: string,
  name: string,
  { x, ...frame }: Readonly<{ x: number; size: number; rotation?: number }>,
  producer: ShapeProducer,
) => gasShape(id, name, { x: 0.5 + x, y: 0.5, ...frame }, producer);

const schlieren = { from: 'subject-object', output: 'named', name: 'schlieren', kind: 'scalar' } as const;

/** A bullet, a wedge or a ball held in the wind that meets it in flight, from standstill through the speed of sound. */
export function bulletScene(): Readonly<{ grid: GridFieldObject; bodies: FieldGroupDefinition; look: Look }> {
  const defaults = defaultGridDefinition('gas-dynamics'),
    middle = { x: 0.5, y: 0.5 },
    // fields/field-bullet.wgsl draws these shapes.
    bodies = union('bodies', 'Bodies', { x: 0.42, y: 0.47 }, [
      union(
        'bullet',
        'Bullet',
        middle,
        [
          shape('bullet-nose', 'Nose', { x: -0.02, size: 0.04 }, { kind: 'shape', shape: 'lens', aspect: 3 }),
          shape(
            'bullet-shell',
            'Shell',
            { x: 0.05, size: 0.04 },
            { kind: 'shape', shape: 'box', aspect: 1.75 },
          ),
        ],
        { appearance: 'flight-bullet' },
      ),
      union(
        'wedge',
        'Wedge',
        middle,
        [
          shape(
            'wedge-body',
            'Body',
            { x: 0, size: 0.1, rotation: -Math.PI / 2 },
            { kind: 'shape', shape: 'triangle', aspect: 0.36 },
          ),
        ],
        { appearance: 'flight-wedge', enabled: false },
      ),
      union(
        'ball',
        'Ball',
        middle,
        [shape('ball-body', 'Body', { x: 0, size: 0.05 }, { kind: 'shape', shape: 'circle' })],
        { appearance: 'flight-ball', enabled: false },
      ),
    ]);
  return {
    bodies,
    grid: {
      ...scalarObjectDefaults(`${bulletSceneId}-grid`),
      name: 'Air',
      appearance: 'flight',
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 680,
        extent: { width: 2.2, height: 1.2 },
        timeStep: 0.8,
        edges: 'open',
        params: {
          ...defaults.params,
          density: 1,
          pressure: sound ** 2 / gasGamma,
          margin: 1.3,
          inflowSpeed: 1.8 * sound,
          topSpeed: bulletTopMach * sound,
          inflowDensity: 1,
          inflowPressure: sound ** 2 / gasGamma,
        },
        inputs: { walls: { object: bodies.id, mapping: { level: 0 } } },
      },
    },
    look: {
      layers: [{ kind: 'field', draw: 'palette', quantity: schlieren }],
      scales: [
        {
          quantity: schlieren,
          palette: 'viridis',
          colorRange: 'fixed',
          fixedBounds: { min: 0.001, max: 0.3 },
          mapping: 'log',
          reversed: true,
        },
      ],
      frame: { objects: 'skins' },
    },
  };
}
