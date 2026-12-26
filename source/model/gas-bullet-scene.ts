import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition, gasGamma } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ObjectAppearance } from './scene-presentation';

export const bulletSceneId = 'grid-gas-bullet';

/** The speed of sound in the scene, in world units a second: at Mach 2 the air crosses a 16:9 window in about 4 seconds. */
const sound = 0.2;
/** The highest speed of the card's slider, in speeds of sound. */
export const bulletTopMach = 3;

const union = (
  id: string,
  name: string,
  frame: Readonly<{ x: number; y: number }>,
  children: readonly FieldObjectDefinition[],
  options: Readonly<{ appearance?: ObjectAppearance; enabled?: boolean }> = {},
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { ...frame, size: 1, rotation: 0 },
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
  ...options,
});
/** A shape at x from the middle of its group. */
const shape = (
  id: string,
  name: string,
  frame: Readonly<{ x: number; size: number; rotation?: number }>,
  producer: ShapeProducer,
): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { x: 0.5 + frame.x, y: 0.5, size: frame.size, rotation: frame.rotation ?? 0 },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer,
});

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
        size: 480,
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
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
