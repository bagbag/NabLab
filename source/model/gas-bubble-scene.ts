import type { Look } from '../looks';
import type { FieldGroupDefinition, GridFieldObject } from './field-document';
import { gasShape, gasUnion } from './gas-parts';
import { tubeBang, tubeListener } from './gas-tube-scene';
import { defaultGridDefinition, gasGamma } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { SceneSounding } from './scene-hearing';

export const bubbleSceneId = 'grid-gas-shock-bubble';

/** The densities of the card's bubbles against the air's: helium's and that of sulphur hexafluoride. */
export const bubbleDensity = [0.14, 5] as const;

/** A window in a shock tube: a shock runs over bubbles of hot, light or cold, heavy air. */
export function bubbleScene(): Readonly<{
  grid: GridFieldObject;
  walls: FieldGroupDefinition;
  rings: FieldGroupDefinition;
  look: Look;
}> {
  const defaults = defaultGridDefinition('gas-dynamics'),
    sound = 0.2,
    pressure = sound ** 2 / gasGamma,
    middle = { x: 0.5, y: 0.5 },
    wall = (id: string, name: string, y: number) =>
      gasShape(id, name, { x: 0.5, y, size: 0.1 }, { kind: 'shape', shape: 'box', aspect: 30 }),
    ring = (k: number, x: number, y: number, size: number) =>
      gasShape(`ring-${k}`, `Ring ${k}`, { x, y, size }, { kind: 'shape', shape: 'circle' }),
    walls = gasUnion('walls', 'Tube', middle, [
      wall('ceiling', 'Ceiling', -0.04),
      wall('floor', 'Floor', 1.02),
    ]),
    rings = gasUnion('rings', 'Bubble rings', middle, [
      ring(1, 0.4, 0.27, 0.085),
      ring(2, 0.36, 0.66, 0.11),
      ring(3, 0.72, 0.45, 0.13),
    ]);
  return {
    walls,
    rings,
    grid: {
      ...scalarObjectDefaults(`${bubbleSceneId}-grid`),
      name: 'Air',
      appearance: 'shock-tube-window',
      frame: { x: 0.4, y: 0.49, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 580,
        extent: { width: 2.6, height: 0.9 },
        timeStep: 0.8,
        edges: 'open',
        params: {
          ...defaults.params,
          density: 1,
          pressure,
          margin: 1,
          // The edges draw the air to that of a wind. It is so slight that bubbles wait where they are.
          inflowSpeed: 0.001,
          topSpeed: 0.001,
          inflowDensity: 1,
          inflowPressure: pressure,
          shock: 1.5,
          burstPressure: pressure,
          burstDensity: bubbleDensity[0],
          burstRadius: 0.08,
        },
        inputs: {
          walls: { object: walls.id, mapping: { level: 0 } },
          density: { object: rings.id, mapping: { level: 0, value: bubbleDensity[0] } },
        },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}

/** Where a shock starts, in world units from the left edge: far enough behind for the air to push on for a while. */
export const shockFrom = 0.5;
/** A shock that was sent: scene seconds since the Restart, and how many times as fast as sound it is. */
export type SentShock = Readonly<{ at: number; mach: number }>;

/** One sent so many seconds after another catches up with the air that pushes behind it, and makes no front of its own. */
const joins = 1.5;

/** What someone before the middle of the window hears: nothing until a shock gets there, as it is faster than sound; then its bang. */
export function createShockListener() {
  let sounds: readonly SceneSounding[] = [],
    known: SentShock | undefined;
  return (
    shock: SentShock | undefined,
    { frame, grid: { extent, params } }: GridFieldObject,
  ): readonly SceneSounding[] => {
    if (shock !== known) {
      const sound = Math.sqrt((gasGamma * params.pressure) / params.density),
        way = 0.5 - (frame.x - extent.width / 2 + shockFrom);
      const earlier = shock && known && shock.at >= known.at ? known : undefined;
      if (!shock || !earlier) {
        sounds = [];
      }
      if (shock && !(earlier && shock.at - earlier.at < joins)) {
        sounds = [
          ...sounds.filter(({ at }) => shock.at < at + 7),
          {
            at: shock.at + way / (shock.mach * sound + params.inflowSpeed),
            // How much more pressure there is behind it than before it.
            of: tubeBang(((2 * gasGamma) / (gasGamma + 1)) * (shock.mach ** 2 - 1), tubeListener),
          },
        ];
      }
      known = shock;
    }
    return sounds;
  };
}
