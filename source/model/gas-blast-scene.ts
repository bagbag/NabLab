import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { gasShape as solid, gasUnion as union } from './gas-parts';
import { defaultGridDefinition } from './grid-field';
import { microphoneAt } from './microphone';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';

export const blastSceneId = 'grid-gas-blast-wave';

const box = (aspect: number): ShapeProducer => ({ kind: 'shape', shape: 'box', aspect });

/** The world's y of the ground, which leaves room for the bars under it. */
export const blastGround = 0.785;
const ground = blastGround,
  house = { x: 1.13, half: 0.09, tall: 0.056 };
/** Where the microphone starts: before the house, half up the wall that faces the first charge. */
export const blastMicrophone = { x: house.x - house.half, y: ground - house.tall } as const;
/** A 16:9 window shows -0.37 to 1.37 across; the air runs on past it so no edge shows. */
const air = { left: -0.55, right: 1.55, top: -0.12, bottom: ground + 0.02 };

/** An explosion in the open, with a wall and a house to shelter behind. */
export function blastScene(): Readonly<{
  grid: GridFieldObject;
  solids: FieldGroupDefinition;
  microphone: FieldObjectDefinition;
  look: Look;
}> {
  const defaults = defaultGridDefinition('gas-dynamics'),
    extent = { width: air.right - air.left, height: air.bottom - air.top },
    middle = { x: (air.left + air.right) / 2, y: (air.top + air.bottom) / 2 },
    solids = union('solids', 'Ground and buildings', { x: 0.5, y: 0.5 }, [
      solid('ground', 'Ground', { x: 0.5, y: ground + 0.1, size: 0.1 }, box(20), {
        appearance: 'blast-field',
      }),
      solid('shelter-wall', 'Wall', { x: 0.9, y: ground - 0.075, size: 0.075 }, box(0.2), {
        appearance: 'blast-wall',
      }),
      union(
        'house',
        'House',
        { x: house.x, y: ground - house.tall },
        [
          solid('house-walls', 'Walls', { x: 0.5, y: 0.5, size: house.tall }, box(house.half / house.tall)),
          solid(
            'house-roof',
            'Roof',
            { x: 0.5, y: 0.5 - house.tall, size: house.half * Math.SQRT1_2, rotation: Math.PI / 4 },
            box(1),
          ),
        ],
        { appearance: 'blast-house' },
      ),
    ]);
  return {
    solids,
    microphone: microphoneAt(blastMicrophone.x, blastMicrophone.y),
    grid: {
      ...scalarObjectDefaults(`${blastSceneId}-grid`),
      name: 'Air',
      appearance: 'blast-field',
      frame: { ...middle, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 560,
        extent,
        timeStep: 0.8,
        edges: 'open',
        params: {
          ...defaults.params,
          // Sound crosses a 16:9 window in 6 seconds.
          density: 1,
          pressure: 0.056,
          burstPressure: 20 * 0.056,
          burstDensity: 2,
          burstRadius: 0.055,
          cooling: 1.3,
          humidity: 0.8,
          burstX: 0.27 - middle.x,
          burstY: ground - 0.2 - middle.y,
        },
        inputs: { walls: { object: solids.id, mapping: { level: 0 } } },
      },
    },
    look: {
      layers: [],
      frame: { objects: 'skins' },
    },
  };
}
