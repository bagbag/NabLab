/**
 * What the falling building sounds like, with the falling city's sounds: each charge, then what breaks and lands, moment by
 * moment. One listens from as far off as there, at the side from which the picture shows the house: the picture has no
 * perspective, so its eye stands nowhere, and zooming or tipping it is no walk.
 */
import { buildingKinds } from './building';
import { blockKinds, type BuildingPlace } from './building-block';
import { cityKinds } from './city-block';
import { cityListener, cityQuarters, quarterMetres } from './rubble-sound';
import type { SceneSounding } from './scene-hearing';
import { soundSpeed } from './surroundings';

/** A charge that went off at a scene time, where it burst in metres from the house's middle, and how long its ε is. */
export type BuildingCharge = Readonly<{ since: number; x: number; y: number; z: number; reach: number }>;
/** What broke and landed since the Restart, by the place's quarters and `buildingKinds`: joints and energy in turn. It runs on and may pass the end of 32 bits. */
export type BuildingHeard = Readonly<{ at: number; totals: Uint32Array }>;
/** Parts of a unit in which the energy that landed is counted. */
export const buildingLandedUnits = 64;

/** Scene seconds of breaking and falling that are worked out together. */
const momentSeconds = 0.25;
/** Scene seconds in which a moment is worked out, so that none loses its beginning when the reading comes late. */
const workSeconds = 0.18;
/** Scene seconds after its beginning when any of these sounds has died away. */
const heardSeconds = 8;
/** Joints broken in a moment, and energy landed, below which none of it is worth a sound. */
const quiet = { broken: 5, landed: 20 } as const;
/**
 * Of ε, how large a charge sounds: like those that bring a house down in the falling city. By its front it would be four
 * times as large, and so deep that little else is heard.
 */
const sized = 0.18;
/**
 * The house's pieces are fewer and larger than the city's. What lands counts so many times, so that single late ones are
 * heard, and all of it is so loud beside the city, so that the collapse is as loud as one there.
 */
const landing = 10,
  loud = 0.7;
/** A pane is one piece here and many in the city, where a joint in glass counts an eighth: here half. More would ring. */
const pane = 4;

/** `right` is where the picture's right points on the house's ground, of length 1. */
export function createBuildingListener() {
  let sounds: readonly SceneSounding[] = [],
    known: readonly BuildingCharge[] = [],
    last: BuildingHeard | undefined,
    // The last charge: when it went off and when it is heard.
    struck = { since: 0, at: 0 },
    seed = 0;
  return (
    {
      charges,
      heard,
      each,
      place: { houses, quarters, wide },
    }: Readonly<{
      charges: readonly BuildingCharge[];
      heard: BuildingHeard | undefined;
      each: readonly number[];
      place: Pick<BuildingPlace, 'houses' | 'quarters' | 'wide'>;
    }>,
    since: number,
    right: readonly [number, number],
  ): readonly SceneSounding[] => {
    const more: SceneSounding[] = [],
      aside = (x: number, y: number) => wide * (x * right[0] + y * right[1]);
    if (last && (!heard || heard.at < last.at)) {
      sounds = [];
      last = undefined;
      struck = { since: 0, at: 0 };
    }
    for (const charge of charges.filter((one) => !known.includes(one))) {
      const { x, y, z, reach } = charge,
        across = aside(x, y),
        metres = Math.hypot(across, cityListener),
        inside = houses.some(({ kind, at }, k) => {
          const { long, deep, storeys } = blockKinds[kind];
          return (
            each[k] > 0.5 &&
            Math.abs(x - at[0]) < long / 2 &&
            Math.abs(y - at[1]) < deep / 2 &&
            z < 3 * storeys
          );
        });
      struck = { since: charge.since, at: charge.since + metres / soundSpeed };
      more.push({
        at: struck.at,
        of: {
          kind: 'charge',
          town: true,
          of: {
            metres,
            side: across / metres,
            size: sized * reach,
            ...(inside && { within: 'building' }),
          },
        },
      });
    }
    known = charges;
    if (heard && !last) {
      last = heard;
    } else if (heard && last && heard.at - last.at >= momentSeconds) {
      const { at, totals } = last,
        none = () => Array.from({ length: cityQuarters * cityKinds.length }, () => 0),
        broken = none(),
        landed = none();
      heard.totals.forEach((total, k) => {
        // Totals run on past the end of 32 bits.
        const passed = (total - totals[k]) >>> 0,
          kind = cityKinds.indexOf(buildingKinds[(k >> 1) % buildingKinds.length]),
          [x, y] = quarters[Math.floor(k / 2 / buildingKinds.length)],
          // Between the middles of two quarters of the street, both have a share.
          place = Math.max(
            0,
            Math.min(cityQuarters - 1, aside(x, y) / quarterMetres + (cityQuarters - 1) / 2),
          ),
          first = Math.min(cityQuarters - 2, Math.floor(place)),
          into = k % 2 ? landed : broken,
          amount =
            k % 2
              ? (landing * passed) / buildingLandedUnits
              : cityKinds[kind] === 'glass'
                ? pane * passed
                : passed;
        into[first * cityKinds.length + kind] += (1 - place + first) * amount;
        into[(first + 1) * cityKinds.length + kind] += (place - first) * amount;
      });
      const sum = (all: readonly number[]) => all.reduce((whole, own) => whole + own, 0);
      if (sum(broken) > quiet.broken || sum(landed) > quiet.landed) {
        more.push({
          // What a charge breaks is not heard before it.
          at: Math.max(
            at + cityListener / soundSpeed,
            since + workSeconds,
            struck.since <= heard.at ? struck.at : 0,
          ),
          of: {
            kind: 'rubble',
            town: true,
            of: { seconds: Math.min(heard.at - at, 3 * momentSeconds), broken, landed, seed: ++seed, loud },
          },
        });
      }
      last = heard;
    }
    if (more.length || sounds.some(({ at }) => since - at > heardSeconds)) {
      sounds = [...sounds.filter(({ at }) => since - at <= heardSeconds), ...more];
    }
    return sounds;
  };
}
