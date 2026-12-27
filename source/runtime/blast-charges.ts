import type { CompositionFrame } from '../composition';
import { gasGamma } from '../model/grid-field';
import type { BlastRecipe, SceneSounding } from '../model/scene-hearing';
import type { AirPicture } from './air-pictures';
import { firstCharge } from './grid-solvers/gas-dynamics';
import type { GridAdapter } from './grid-webgpu';

/** A charge that went off: when, in scene seconds since the Restart, and where in the world. */
export type Charge = Readonly<{ at: number; x: number; y: number; radius: number }>;

/** Scene seconds after a charge when it has passed the listener and died away. */
const heardSeconds = 14;
/** The house is 0.18 wide and stands for one of 10 m. */
const metres = 55;

/** The grid of a scene with charges, which stays in its `frame`; it remembers when and where they went off. */
export function withCharges(grid: GridAdapter, frame: CompositionFrame): GridAdapter {
  let charges: readonly Charge[] = [],
    wanted: { x: number; y: number }[] = [],
    // The scene's own goes off unless a click comes first.
    own = true;
  const preparePokes: GridAdapter['preparePokes'] = (pokes, ...rest) => {
    const commit = grid.preparePokes(pokes, ...rest);
    return () => {
      commit();
      own = false;
      wanted.push(...pokes);
    };
  };
  return Object.create(
    grid,
    Object.getOwnPropertyDescriptors({
      get charges() {
        return charges;
      },
      preparePokes,
      poke(...[pokes, world]: Parameters<GridAdapter['poke']>) {
        preparePokes(pokes, world)();
      },
      restart(sceneTime: number) {
        charges = [];
        wanted = [];
        own = true;
        grid.restart(sceneTime);
      },
      advance(...[seconds, ...rest]: Parameters<GridAdapter['advance']>) {
        const { since, definition } = grid,
          { burstRadius: radius, burstX, burstY } = definition.params,
          more: Charge[] = wanted.map(({ x, y }) => ({ at: since, x, y, radius }));
        if (own && since <= firstCharge && firstCharge < since + seconds) {
          more.push({ at: firstCharge, x: frame.x + burstX, y: frame.y + burstY, radius });
        }
        wanted = [];
        if (more.length) {
          charges = [...charges.filter(({ at }) => since - at < heardSeconds), ...more];
        }
        return grid.advance(seconds, ...rest);
      },
    }),
  ) as GridAdapter;
}

/**
 * Scene seconds from a charge until its front is `way` off. It starts far faster than sound and slows to it: sound's own
 * time less a head start that grows with the root of the way, measured in the running scene for charges of 0.025 to 0.08 at
 * heights of 0.05 to 0.5, to 0.1 s. Near the ground its echo joins it and speeds it up.
 */
export function frontSeconds(way: number, radius: number, height: number, sound: number): number {
  const ahead = Math.max(1.3, 1.68 - (0.04 * height) / radius);
  return Math.max(0, way - ahead * Math.sqrt(way * radius)) / sound;
}

/** What someone at the house hears of the charges: each once, when its front gets there. */
export function createBlastListener() {
  const heard = new WeakMap<Charge, SceneSounding<BlastRecipe>>();
  return (
    charges: readonly Charge[],
    { things, ground, pressure, density }: AirPicture,
  ): readonly SceneSounding[] =>
    charges.map((charge) => {
      const known = heard.get(charge);
      if (known) {
        return known;
      }
      const { x, y, radius } = charge,
        [wall, house] = things,
        // Without the house its place is still that of the listener.
        [middle, high, half] = house[2] ? house : [1.13, ground - 0.056, 0],
        aside = x - middle,
        side = middle + half * Math.sign(aside),
        // Over a wall in between the front has to bend, and runs on as sound.
        top = wall[1] - wall[3],
        share = (wall[0] - x) / (side - x),
        behind = wall[2] > 0 && share > 0 && share < 1 && y + share * (high - y) > top,
        [endX, endY] = behind ? [wall[0], top] : Math.abs(aside) > half ? [side, high] : [x, high],
        rest = behind ? Math.hypot(side - endX, high - endY) : 0,
        way = Math.hypot(endX - x, endY - y),
        speed = Math.sqrt((gasGamma * pressure) / density),
        far = Math.max(4, metres * (way + rest)),
        sound: SceneSounding<BlastRecipe> = {
          at: charge.at + frontSeconds(way, radius, ground - y, speed) + rest / speed,
          of: {
            kind: 'blast',
            // The picture is seen from the front, so its left is to the left, but half ahead.
            blast: {
              metres: far,
              side: 0.6 * Math.max(-1, Math.min(1, (metres * aside) / far)),
              size: 1.3 * metres * radius,
            },
          },
        };
      heard.set(charge, sound);
      return sound;
    });
}
