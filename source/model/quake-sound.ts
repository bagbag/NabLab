/** What someone in the street hears of an earthquake: the ground rumbles, and what gives way in the town comes down. */
import { cityKinds, type CityKind } from './city-block';
import { townForces, type TownFelt } from './quake-ground';
import { cityQuarters } from './rubble-sound';
import type { SceneSounding } from './scene-hearing';
import { steadyBeds, type Steady } from './steady-sound';

/**
 * Ground that shakes, on the left and on the right, in shares of a shaking that brings houses down. The waves themselves
 * are too slow to hear; what is heard is the rattle of ground and walls that goes with them, so it is louder than it is fast.
 */
export const rumbleSounds = (shaking: readonly number[]): readonly Steady[] =>
  shaking.map((much, k) => ({
    of: steadyBeds.rumble,
    level: 1.6 * Math.max(0, Math.min(2, much) - 0.02) ** 0.7,
    side: k ? 0.5 : -0.5,
  }));

/** Follows how hard something shakes: up at once, and down in some tenths of a second, over the turns of a wave. */
export function createShaking(fades = 0.35) {
  let last = 0,
    held: readonly number[] = [];
  return (since: number, now: readonly number[]): readonly number[] => {
    const stays = since < last ? 0 : Math.exp((last - since) / fades);
    last = since;
    return (held = now.map((much, k) => Math.max(much, stays * (held[k] ?? 0))));
  };
}

/** Scene seconds in which such a sound is worked out, and after which it has died away. */
const workSeconds = 0.18,
  heardSeconds = 6;
/** What comes down of a building in the town, in the units of a falling street (model/rubble-sound.ts). */
type Loss = Readonly<{
  from: number;
  broken: Partial<Record<CityKind, number>>;
  landed: Partial<Record<CityKind, number>>;
}>;
const houseLosses: readonly Loss[] = [
    { from: townForces.tiles, broken: { brick: 25 }, landed: { brick: 700 } },
    { from: townForces.chimney, broken: { brick: 70 }, landed: { brick: 2500 } },
  ],
  towerLosses: readonly Loss[] = [
    { from: townForces.windows, broken: { glass: 700 }, landed: { glass: 500 } },
  ];

/** The town's damage as sounds, each when the force on a building passes what it stands. `sides` are the quarters they are in. */
export function createTownListener() {
  let sounds: readonly SceneSounding[] = [],
    before: TownFelt | undefined,
    seed = 0;
  return (town: TownFelt, quarters: Readonly<Record<'house' | 'neighbour' | 'tower', number>>) => {
    if (before && town.since < before.since) {
      before = undefined;
      sounds = [];
    }
    // A building that is put elsewhere takes over what the ground there went through: nothing breaks.
    const was = before && String(before.places) !== String(town.places) ? town : before;
    before = town;
    const fresh = (['house', 'neighbour', 'tower'] as const).flatMap((id) =>
      (id === 'tower' ? towerLosses : houseLosses)
        .filter(({ from }) => town[id] >= from && !((was?.[id] ?? 0) >= from))
        .map(({ broken, landed }): SceneSounding => {
          const amounts = (of: Loss['broken']) =>
            Array.from({ length: cityQuarters * cityKinds.length }, (_, k) =>
              Math.floor(k / cityKinds.length) === quarters[id]
                ? (of[cityKinds[k % cityKinds.length]] ?? 0)
                : 0,
            );
          return {
            at: town.since + workSeconds,
            of: {
              kind: 'rubble',
              town: true,
              of: { seconds: 0.5, broken: amounts(broken), landed: amounts(landed), seed: ++seed },
            },
          };
        }),
    );
    if (fresh.length || sounds.some(({ at }) => town.since - at > heardSeconds)) {
      sounds = [...sounds.filter(({ at }) => town.since - at <= heardSeconds), ...fresh];
    }
    return sounds;
  };
}
