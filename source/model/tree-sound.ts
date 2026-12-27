/** A tree in a storm: wind in the open and in the leaves, and wood that breaks, made of the sounds of the campfire. */
import { heardShare } from './microphone';
import type { SceneHearing, SceneSounding } from './scene-hearing';
import { steadyBeds } from './steady-sound';
import { soundSpeed } from './surroundings';
import type { ViewPoint } from './view-transform';

const heardSeconds = 1;
/** Seconds from a break to its sound, in which that is worked out. */
const ahead = 0.05;
/** Where one listens at first, in metres from the foot of the trunk: on the ground beside the tree. */
export const treeListener = { x: 13, y: 1.7 } as const;
/** Metres that one keeps at least from the middle of the crown, which is all around, and from wood that breaks. */
const least = { crown: 4, wood: 2 } as const;
/** Metres from there over which the sides come in: at first all of it is heard from the middle. */
const sidesIn = 4;
/** How loud what happens at a place is against how it is at first, how much later it comes and from which side. */
function heardOf(from: ViewPoint, at: ViewPoint, metres: number) {
  const away = Math.hypot(from.x - at.x, from.y - at.y, metres),
    moved = Math.min(1, Math.hypot(at.x - treeListener.x, at.y - treeListener.y) / sidesIn);
  return {
    loud: Math.sqrt(heardShare(from, at, treeListener, metres)),
    late: away / soundSpeed,
    side: (0.6 * moved * (from.x - at.x)) / away,
  };
}

export function createTreeListener() {
  let waiting: (ViewPoint & { thick: number })[] = [],
    seed = 0,
    last = -1,
    hearing: Omit<SceneHearing, 'now'> = { sounds: [] };
  return {
    get hearing() {
      return hearing;
    },
    /** A new tree. */
    begin() {
      waiting = [];
      last = -1;
      hearing = { sounds: [] };
    },
    /** Wood so many metres thick has broken at a place in metres from the foot of the trunk. */
    breaks: (thick: number, { x, y }: ViewPoint) => void waiting.push({ thick, x, y }),
    /** Now, in scene seconds since the Restart, in a wind of so many m/s; the middle of the crown and who listens in metres. */
    hear(since: number, wind: number, crown: ViewPoint, at: ViewPoint) {
      let { sounds } = hearing;
      if (waiting.length && since - last > 0.15) {
        const broken = waiting.reduce((most, one) => (one.thick > most.thick ? one : most)),
          { thick } = broken,
          { loud, late, side } = heardOf(broken, at, least.wood),
          start = since + ahead + late,
          size = Math.min(1, 0.45 + 1.6 * thick);
        last = since;
        // Thick wood tears fibre by fibre, then drops.
        const cracks: SceneSounding[] = Array.from(
          { length: Math.min(6, 2 + Math.floor(14 * thick)) },
          (_, k) => ({
            at: start + 0.07 * k * (1 + 0.3 * Math.sin(5 * k)),
            of: { kind: 'crack', of: { size: k ? 0.8 * size : size, side, seed: ++seed, loud } },
          }),
        );
        sounds = [...sounds, ...cracks];
        if (thick > 0.1) {
          sounds = [
            ...sounds,
            {
              at: start,
              of: { kind: 'knock', of: { on: 'wood', energy: 40 * thick, side, seed: ++seed, loud } },
            },
          ];
        }
      }
      waiting = [];
      if (sounds.some(({ at }) => since - at > heardSeconds)) {
        sounds = sounds.filter(({ at }) => since - at <= heardSeconds);
      }
      const much = wind / 25,
        leaves = heardOf(crown, at, least.crown);
      hearing = {
        sounds,
        steady: [
          { of: steadyBeds.wind, level: Math.min(1, 0.6 * much ** 1.6), side: 0, pace: 0.75 + 0.45 * much },
          {
            of: steadyBeds.foam,
            level: leaves.loud * Math.min(0.3, 0.14 * much ** 1.2),
            side: leaves.side,
          },
        ],
      };
    },
  };
}
