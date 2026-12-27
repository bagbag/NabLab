import { cityPiece, cityView } from '../model/city-block';
import { cityListener } from '../model/rubble-sound';
import type { SceneSounding } from '../model/scene-hearing';
import { soundSpeed } from '../model/surroundings';
import { landedUnits, type CityCharge, type CityHeard, type CityPicture } from './city-grid';

/** Seconds of breaking and falling that are worked out together. */
const momentSeconds = 0.25;
/** Units landed or joints broken in a moment below which none of it is worth a sound. */
const quiet = 5;
const late = cityListener / soundSpeed;
/** Scene seconds in which a moment is worked out, so that none loses its beginning when the reading comes late. */
const workSeconds = 0.18;
/** Scene seconds after its beginning when any of these sounds has died away. */
const heardSeconds = 8;
/** What an upright charge of so much strength is like: metres from it at which its front is as strong as the air's pressure. */
const sizeOf = (strength: number) => 0.07 * Math.sqrt(strength);

/**
 * What someone in front of the street hears of it, in scene seconds since the Restart: each charge, and what breaks and
 * lands, moment by moment. Slow motion spreads the knocks out, but each keeps its natural tone.
 */
export function createCityListener() {
  let sounds: readonly SceneSounding[] = [],
    known: readonly (CityCharge | undefined)[] = [],
    last: CityHeard | undefined,
    // The last charge: when it went off and when it is heard.
    struck = { since: 0, at: 0 },
    seed = 0;
  return (city: CityPicture, since: number): readonly SceneSounding[] => {
    const { charges, buried, heard, standing, buildings, country, side } = city,
      town = !country,
      more: SceneSounding[] = [];
    if (last && (!heard || heard.at < last.at)) {
      sounds = [];
      last = undefined;
      struck = { since: 0, at: 0 };
    }
    const all = [...charges, ...(buried ? [buried] : [])];
    for (const charge of all.filter((one) => !known.includes(one))) {
      const { x, y, strength } = charge,
        aside = x - cityView.width / 2,
        metres = Math.hypot(aside, cityListener),
        inside = buildings.some(
          ({ left, right, height }, b) =>
            x > left && x < right && y < height && (standing.each[b] ?? 1) > 0.5,
        );
      struck = { since, at: since + metres / soundSpeed };
      more.push({
        at: struck.at,
        of: {
          kind: 'charge',
          town,
          of: {
            metres,
            side: aside / metres,
            size: sizeOf(strength),
            ...(charge === buried ? { within: 'ground' } : inside && { within: 'building' }),
          },
        },
      });
    }
    known = all;
    if (heard && !last) {
      last = heard;
    } else if (heard && last && heard.at - last.at >= momentSeconds) {
      const { at, totals } = last,
        // Totals run on past the end of 32 bits.
        passed = Array.from(heard.totals, (total, k) => (total - totals[k]) >>> 0),
        // Finer pieces have more joints to a crack.
        broken = passed.filter((_, k) => k % 2 === 0).map((joints) => (joints * side) / cityPiece),
        landed = passed.filter((_, k) => k % 2 === 1).map((units) => units / landedUnits),
        seconds = heard.at - at;
      last = heard;
      if (Math.max(...broken) > quiet || landed.reduce((sum, units) => sum + units, 0) > quiet) {
        more.push({
          // What a charge breaks is not heard before it.
          at: Math.max(at + late, since + workSeconds, struck.since <= heard.at ? struck.at : 0),
          of: {
            kind: 'rubble',
            town,
            of: {
              seconds: Math.min(seconds, 3 * momentSeconds),
              broken,
              landed,
              seed: ++seed,
            },
          },
        });
      }
    }
    if (more.length || sounds.some(({ at }) => since - at > heardSeconds)) {
      sounds = [...sounds.filter(({ at }) => since - at <= heardSeconds), ...more];
    }
    return sounds;
  };
}
