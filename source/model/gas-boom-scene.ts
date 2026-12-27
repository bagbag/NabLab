import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { gasShape, gasUnion } from './gas-parts';
import { defaultGridDefinition, gasGamma } from './grid-field';
import { microphoneAt } from './microphone';
import { scalarObjectDefaults } from './scalar-document';

export const boomSceneId = 'grid-gas-sonic-boom';

/** The speed of sound, in world units a second. */
export const boomSound = 0.2;
/** The card's speeds, in speeds of sound. */
export const boomMach = [0.6, 2] as const;
/** The jet is 0.17 long and stands for one of 17 m, so a second of the scene is this share of one in life. */
export const boomSlowdown = 340 / (100 * boomSound);

/** The world's y of the ground; world heights over it at which the microphone starts, and up to which it can be dragged. */
export const boomGround = 0.84,
  boomListens = { height: 0.008, highest: 0.34 } as const;

/** Where it starts; it runs past with the town, so only its height is its own. */
export const boomMicrophone = { x: 0.5, y: boomGround - boomListens.height } as const;

/** A jet held in the wind that meets it in flight, low over the ground of a town that runs past below. */
export function boomScene(): Readonly<{
  grid: GridFieldObject;
  solids: FieldGroupDefinition;
  microphone: FieldObjectDefinition;
  look: Look;
}> {
  const defaults = defaultGridDefinition('gas-dynamics'),
    ground = boomGround,
    pressure = boomSound ** 2 / gasGamma,
    // fields/field-boom.wgsl draws them.
    solids = gasUnion('solids', 'Jet and ground', { x: 0.5, y: 0.5 }, [
      gasShape(
        'ground',
        'Ground',
        { x: 0.5, y: ground + 0.15, size: 0.15 },
        { kind: 'shape', shape: 'box', aspect: 20 },
        { appearance: 'boom-field' },
      ),
      gasShape(
        'jet',
        'Jet',
        { x: 0.2, y: 0.36, size: 0.01 },
        { kind: 'shape', shape: 'lens', aspect: 8.5 },
        { appearance: 'boom-jet' },
      ),
    ]);
  return {
    solids,
    microphone: microphoneAt(boomMicrophone.x, boomMicrophone.y),
    grid: {
      ...scalarObjectDefaults(`${boomSceneId}-grid`),
      name: 'Air',
      appearance: 'boom-field',
      frame: { x: 0.5, y: 0.4, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 480,
        // Its top is far above the picture, so what is left of a shock there comes back behind it.
        extent: { width: 2.2, height: 1.6 },
        timeStep: 0.8,
        edges: 'open',
        params: {
          ...defaults.params,
          density: 1,
          pressure,
          margin: 1.3,
          humidity: 0.5,
          inflowSpeed: 1.6 * boomSound,
          topSpeed: boomMach[1] * boomSound,
          inflowDensity: 1,
          inflowPressure: pressure,
        },
        inputs: { walls: { object: solids.id, mapping: { level: 0 } } },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
