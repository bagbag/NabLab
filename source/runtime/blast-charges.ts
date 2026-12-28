import type { CompositionFrame } from '../composition';
import { detourOf, overOutline } from '../model/crest';
import { blastMetres as metres, blastMicrophone } from '../model/gas-blast-scene';
import { gasGamma } from '../model/grid-field';
import { houseRoom } from '../model/microphone';
import type { BlastRecipe, SceneSounding } from '../model/scene-hearing';
import type { ViewPoint } from '../model/view-transform';
import type { AirPicture } from './air-pictures';
import type { GridAdapter } from './grid-webgpu';

/** A charge that went off: when, in scene seconds since the Restart, and where in the world. */
export type Charge = Readonly<{ at: number; x: number; y: number; radius: number }>;

/** Scene seconds after a charge when it has passed the microphone and died away. */
const heardSeconds = 14;
/** A click this close to the first charge sets off that one. */
const near = 0.02;

/** The grid of a scene with charges, which stays in its `frame`; it remembers when and where they went off. */
export function withCharges(grid: GridAdapter, frame: CompositionFrame): GridAdapter {
  let charges: readonly Charge[] = [],
    wanted: { x: number; y: number }[] = [],
    // The scene's own goes off as its time starts, unless a click starts it; then it goes on hanging there.
    own = true,
    hangs = true;
  const preparePokes: GridAdapter['preparePokes'] = (pokes, ...rest) => {
    const commit = grid.preparePokes(pokes, ...rest);
    return () => {
      commit();
      const { burstX, burstY } = grid.definition.params;
      own = false;
      hangs &&= !pokes.some(({ x, y }) => Math.hypot(x - frame.x - burstX, y - frame.y - burstY) < near);
      wanted.push(...pokes);
    };
  };
  return Object.create(
    grid,
    Object.getOwnPropertyDescriptors({
      get charges() {
        return charges;
      },
      get hangs() {
        return hangs;
      },
      preparePokes,
      poke(...[pokes, world]: Parameters<GridAdapter['poke']>) {
        preparePokes(pokes, world)();
      },
      restart(sceneTime: number) {
        charges = [];
        wanted = [];
        own = hangs = true;
        grid.restart(sceneTime);
      },
      advance(...[seconds, ...rest]: Parameters<GridAdapter['advance']>) {
        const { since, definition } = grid,
          { burstRadius: radius, burstX, burstY } = definition.params,
          more: Charge[] = wanted.map(({ x, y }) => ({ at: since, x, y, radius }));
        if (own && since === 0 && seconds > 0) {
          hangs = false;
          more.push({ at: 0, x: frame.x + burstX, y: frame.y + burstY, radius });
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

type Place = readonly [x: number, y: number];
/** From a charge to a place, over the wall and the roof where they are in between; heights are over the ground. */
function wayTo(from: Place, to: Place, { things: [wall, house], ground }: AirPicture) {
  const [left, right] = from[0] < to[0] ? [from, to] : [to, from],
    [wallX, wallY, wallHalf, wallTall] = wall,
    [x, y, half, tall] = house,
    eaves = ground - y + tall,
    tops: readonly Place[] = [
      ...(wallHalf ? [[wallX, ground - wallY + wallTall] as const] : []),
      ...(half
        ? ([
            [x - half, eaves],
            [x, eaves + half],
            [x + half, eaves],
          ] as const)
        : []),
    ],
    thread = overOutline([
      left,
      ...tops.filter(([at]) => at > left[0] + 1e-6 && at < right[0] - 1e-6).toSorted(([a], [b]) => a - b),
      right,
    ]),
    way = left === from ? thread : thread.toReversed(),
    [first, ...rest] = way.slice(1).map(([u, v], k) => Math.hypot(u - way[k][0], v - way[k][1]));
  return { first, rest: rest.reduce((sum, leg) => sum + leg, 0), detour: detourOf(thread) };
}

/** What the microphone hears of the charges: each once, when its front gets there. */
export function createBlastListener() {
  const heard = new WeakMap<Charge, SceneSounding<BlastRecipe> & Readonly<{ from: ViewPoint }>>();
  return (
    charges: readonly Charge[],
    air: AirPicture,
    /** Where in the world the microphone hangs. */
    from: ViewPoint = blastMicrophone,
  ): readonly SceneSounding[] =>
    charges.map((charge) => {
      const known = heard.get(charge);
      if (known?.from.x === from.x && known.from.y === from.y) {
        return known;
      }
      const { x, y, radius } = charge,
        { things, ground, pressure, density } = air,
        [middle, , half] = things[1],
        // In the house one hears what comes to its nearer wall.
        ears = houseRoom(from, things[1]) ? middle + half * Math.sign(x - middle) : from.x,
        charged = [x, ground - y] as const,
        { first, rest, detour } = wayTo(charged, [ears, ground - from.y], air),
        start = wayTo(charged, [blastMicrophone.x, ground - blastMicrophone.y], air),
        speed = Math.sqrt((gasGamma * pressure) / density),
        far = Math.max(4, metres * (first + rest)),
        sound = {
          at: charge.at + frontSeconds(first, radius, ground - y, speed) + rest / speed,
          same: charge,
          from,
          of: {
            kind: 'blast',
            // The picture is seen from the front, so its left is to the left, but half ahead.
            blast: {
              metres: far,
              side: 0.6 * Math.max(-1, Math.min(1, (1.2 * metres * (x - ears)) / far)),
              size: 1.3 * metres * radius,
              // At the place it starts from it is as loud and clear as one always heard it there, also behind the wall.
              nearer: Math.sqrt(Math.max(4, metres * (start.first + start.rest)) / far),
              over: metres * Math.max(0, detour - start.detour),
            },
          },
        } as const;
      heard.set(charge, sound);
      return sound;
    });
}
