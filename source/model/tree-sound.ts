/** A tree in a storm: wind in the open and in the leaves, and wood that breaks, made of the sounds of the campfire. */
import type { SceneHearing, SceneSounding } from './scene-hearing';
import { steadyBeds } from './steady-sound';

const heardSeconds = 1;
/** Seconds from a break to its sound, in which that is worked out. */
const ahead = 0.05;

export function createTreeListener() {
  let waiting: number[] = [],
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
    /** Wood so many metres thick has broken. */
    breaks: (thick: number) => void waiting.push(thick),
    /** Now, in scene seconds since the Restart, in a wind of so many m/s. */
    hear(since: number, wind: number) {
      let { sounds } = hearing;
      if (waiting.length && since - last > 0.15) {
        const thick = Math.max(...waiting),
          size = Math.min(1, 0.45 + 1.6 * thick);
        last = since;
        // Thick wood tears fibre by fibre, then drops.
        const cracks: SceneSounding[] = Array.from(
          { length: Math.min(6, 2 + Math.floor(14 * thick)) },
          (_, k) => ({
            at: since + ahead + 0.07 * k * (1 + 0.3 * Math.sin(5 * k)),
            of: { kind: 'crack', of: { size: k ? 0.8 * size : size, side: 0, seed: ++seed } },
          }),
        );
        sounds = [...sounds, ...cracks];
        if (thick > 0.1) {
          sounds = [
            ...sounds,
            {
              at: since + ahead,
              of: { kind: 'knock', of: { on: 'wood', energy: 40 * thick, side: 0, seed: ++seed } },
            },
          ];
        }
      }
      waiting = [];
      if (sounds.some(({ at }) => since - at > heardSeconds)) {
        sounds = sounds.filter(({ at }) => since - at <= heardSeconds);
      }
      const much = wind / 25;
      hearing = {
        sounds,
        steady: [
          { of: steadyBeds.wind, level: Math.min(1, 0.6 * much ** 1.6), side: 0, pace: 0.75 + 0.45 * much },
          // The leaves.
          { of: steadyBeds.foam, level: Math.min(0.3, 0.14 * much ** 1.2), side: 0.1 },
        ],
      };
    },
  };
}
