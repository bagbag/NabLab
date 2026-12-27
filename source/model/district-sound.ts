/**
 * What someone at one gauge of the district hears: each blast when its front gets there, as strong as the air's pressure
 * rises there, what the houses send back, and the windows and walls that break. All of it keeps the picture's slow time.
 */
import { heardLead, type Blast } from './blast-sound';
import { cityKinds, cityView, type CityKind } from './city-block';
import { districtMetres, districtSteps } from './district-scene';
import { cityListener, cityQuarters, quarterMetres } from './rubble-sound';
import type { SceneSounding, SoundRecipe } from './scene-hearing';

type Place = Readonly<{ x: number; y: number }>;
type Charge = Place & Readonly<{ at: number; radius: number }>;
export type DistrictLook = Readonly<{
  /** Scene seconds since the Restart. */
  since: number;
  charges: readonly Charge[];
  /** How far sound runs in a scene second, in world units. */
  sound: number;
  /** The listener, and the pressure there `at` a time and the highest so far, over the air's own; none while nobody can listen. */
  gauge?: Place & Readonly<{ at: number; push: number; peak: number }>;
  /** The highest pressure so far before the walls; another `key` for houses that stand elsewhere. */
  walls?: Readonly<{ at: number; key: string; places: readonly Place[]; peaks: readonly number[] }>;
}>;

/** World units between two places before a wall: one room of `district_break` in fields/field-district.wgsl. */
const room = 0.046;
/** World units before a wall at which one outside it stands. */
export const beforeWall = 0.0045;
/** Places before the walls of houses given by their middle and half sizes. */
export function districtWalls(houses: readonly (readonly number[])[]): readonly Place[] {
  return houses.flatMap(([x, y, wide, deep]) =>
    wide > 0
      ? [wide, deep].flatMap((half, k) => {
          const count = Math.max(1, Math.round((2 * half) / room)),
            off = (k ? wide : deep) + beforeWall;
          return Array.from({ length: count }, (_, i) => ((2 * i + 1) / count - 1) * half).flatMap((along) =>
            [-off, off].map((out) => (k ? { x: x + out, y: y + along } : { x: x + along, y: y + out })),
          );
        })
      : [],
  );
}

/** How far the pressure jumps over open ground, fitted to the running scene for charges of 0.01 to 0.04. */
const openRise = (way: number, radius: number) => (0.076 / way) * (radius / 0.0125) ** 1.2;
/** The least a front jumps to be heard, and how much of the first jump one has that is sent back. */
const least = 0.02,
  returned = 0.4;
/** Scene seconds in which a front rises. */
const rising = 0.07;
/** Scene seconds from a front to its bang, which must be worked out first. */
const late = { front: 0.2, now: 0.13 } as const;
/** Scene seconds of breaking that are worked out together, and how long before. */
const moment = 0.25,
  ahead = 0.25;
/** All of it is heard as from so many metres, in the echoes of one place. */
const away = 29;
/** Beside a blast in the falling city, and what breaks beside what does there: below the page's limit, or all would be as loud. */
const loudness = 0.09,
  breaking = 0.11,
  /** The most a bang is, right beside it. */
  loudest = 0.2;
const heardSeconds = 6;

/** Finds fronts in the readings of a gauge: when one came and how far the pressure jumped. */
function frontFinder() {
  let trace: { at: number; push: number }[] = [],
    highest = Infinity,
    front: { at: number; from: number; top: number } | undefined;
  return {
    clear() {
      trace = [];
      highest = Infinity;
      front = undefined;
    },
    next(at: number, now: number, peak: number): Readonly<{ at: number; rise: number }> | undefined {
      if (at <= (trace.at(-1)?.at ?? -Infinity)) {
        return undefined;
      }
      // Where pictures come slowly, the top of a front may pass between two readings.
      const push = peak > highest ? peak : now;
      highest = peak;
      trace = [...trace.filter((one, k) => k === trace.length - 1 || one.at > at - rising), { at, push }];
      if (front) {
        if (push > front.top && at - front.at < 2 * rising) {
          front.top = push;
          return undefined;
        }
        const found = { at: front.at, rise: front.top - front.from };
        trace = [{ at, push }];
        front = undefined;
        return found;
      }
      const from = Math.min(...trace.map((one) => one.push));
      if (push - from >= least) {
        front = { at, from, top: push };
      }
      return undefined;
    },
  };
}

/** What breaks before a wall at each step of damage, by what it is made of: joints, and what lands within a second. */
const breaks: readonly (readonly [CityKind, broken: number, landed: number])[] = [
  ['glass', 20, 0],
  ['brick', 6, 80],
  ['brick', 10, 1000],
];
/** Joints broken in a moment below which none of it is worth a sound, and a tenth of what lands. */
const quiet = 40;
/** How what a wall brings down is spread over the moments after. */
const falls = [0.15, 0.35, 0.3, 0.2];
type Broken = Readonly<{ at: number; x: number; y: number; step: number; by?: Charge }>;

export function createDistrictListener() {
  const fronts = frontFinder(),
    recipes = new Map<string, SoundRecipe>(),
    from = { x: 0, y: 2, away };
  let sounds: readonly SceneSounding[] = [],
    last = 0,
    here = '',
    /** When each charge was heard, how strong, and how often it came back. */
    heard = new Map<Charge, { at: number; rise: number; more: number }>(),
    latest: Charge | undefined,
    wallsAt = -1,
    wallsKey = '',
    known: readonly number[] = [],
    waiting: readonly Broken[] = [],
    moments = new Map<number, { broken: number[]; landed: number[] }>(),
    seed = 0;

  /** Bangs alike to the ear are one sound, worked out once. */
  function bang(blast: Blast): SoundRecipe {
    const key = JSON.stringify(blast),
      known = recipes.get(key),
      of: SoundRecipe = known ?? { kind: 'charge', town: true, from, of: blast };
    recipes.set(key, of);
    return of;
  }

  return (look: DistrictLook): readonly SceneSounding[] => {
    const { since, charges, sound, gauge, walls } = look,
      more: SceneSounding[] = [];
    if (since < last) {
      fronts.clear();
      sounds = [];
      heard = new Map();
      latest = undefined;
      wallsAt = -1;
      known = [];
      waiting = [];
      moments = new Map();
    }
    last = since;
    heard = new Map([...heard].filter(([charge]) => charges.includes(charge)));
    /** The scene's fronts start faster than sound; this is just before one can come. */
    const soonest = ({ at, x, y, radius }: Charge, to: Place) => {
      const way = Math.hypot(x - to.x, y - to.y);
      return at + Math.max(0, way - 1.68 * Math.sqrt(way * radius)) / sound - 0.1;
    };

    // Dragged, a gauge passes from one pressure to another without a front.
    const place = gauge ? `${gauge.x} ${gauge.y}` : '';
    if (place !== here) {
      here = place;
      fronts.clear();
    }
    // A reading from before a Restart may come after it.
    const front = gauge && gauge.at <= since && fronts.next(gauge.at, gauge.push, gauge.peak);
    if (gauge && front) {
      const come = charges.filter((charge) => {
          const early = soonest(charge, gauge);
          return !heard.has(charge) && front.at >= early && front.at < early + 1.5;
        }),
        way = ({ x, y }: Charge) => Math.max(0.02, Math.hypot(x - gauge.x, y - gauge.y)),
        open = (charge: Charge) => openRise(way(charge), charge.radius),
        // Fronts that come together are one bang, of the strongest.
        [first] = come.toSorted((a, b) => open(b) - open(a)),
        of = first ?? latest,
        before = of && heard.get(of),
        at = Math.max(front.at + late.front, since + late.now),
        near = sounds.filter((one) => one.of.kind !== 'rubble' && Math.abs(one.at + heardLead - at) < 0.8);
      come.forEach((charge) => heard.set(charge, { at, rise: front.rise, more: 0 }));
      const back = !first && before && before.more < 2 && front.rise >= returned * before.rise;
      latest = of;
      if (of && (first || back) && !near.some((one) => Math.abs(one.at + heardLead - at) < 0.12)) {
        if (back) {
          before.more++;
        }
        const share = front.rise / open(of),
          // Behind a house the front is weaker than over open ground. What bends round corners has lost its high tones.
          below = Math.min(first ? 8000 : 900, Math.max(250, 8000 * Math.min(1, share) ** 3.2)),
          loud = (loudness * Math.sqrt(front.rise / 0.19) * (first ? 1 : 0.35)) / Math.sqrt(1 + near.length);
        more.push({
          at: at - heardLead,
          of: bang({
            metres: cityListener,
            // What comes back comes from all around.
            side: first ? Math.round((8 * (of.x - gauge.x)) / way(of)) / 10 : 0,
            size: Math.round(76 * districtMetres * (of.radius / 0.0125) ** 1.2) / 1000,
            heard: {
              loud: 2 ** (Math.round(4 * Math.log2(Math.min(loudest, loud))) / 4),
              ...(below < 7000 && {
                below: Math.round(125 * 2 ** (Math.round(2 * Math.log2(below / 125)) / 2)),
              }),
            },
          }),
        });
      }
    }

    if (walls && walls.at > wallsAt) {
      const steps = walls.peaks.map((peak) => districtSteps.filter(({ from }) => peak >= from).length);
      // A house that was moved shows the damage of its new place, which is no news.
      if (walls.key === wallsKey && known.length) {
        const by = charges.at(-1);
        waiting = [
          ...waiting,
          ...steps.flatMap((step, k) =>
            Array.from({ length: Math.max(0, step - known[k]) }, (_, i) => ({
              at: walls.at,
              ...walls.places[k],
              step: known[k] + i,
              by,
            })),
          ),
        ];
      }
      wallsAt = walls.at;
      wallsKey = walls.key;
      known = steps;
    }
    if (gauge) {
      // What a charge breaks is not heard before it.
      const free = ({ by }: Broken) => !by || heard.has(by) || since > soonest(by, gauge) + 1.5;
      for (const { at, x, y, step, by } of waiting.filter(free)) {
        const aside = districtMetres * (x - gauge.x),
          metres = Math.max(6, districtMetres * Math.hypot(x - gauge.x, y - gauge.y)),
          comes = Math.max(
            at + metres / districtMetres / sound,
            (by && heard.get(by)?.at) ?? 0,
            since + ahead,
          ),
          [kind, broken, landed] = breaks[step],
          // As far to the side of the street that these sounds are made for as it is here.
          across = (away * aside) / Math.max(6, Math.abs(districtMetres * (y - gauge.y))),
          quarter = Math.max(
            0,
            Math.min(cityQuarters - 1, Math.floor((across + cityView.width / 2) / quarterMetres)),
          ),
          slot = quarter * cityKinds.length + cityKinds.indexOf(kind),
          nearer = Math.min(2, away / metres);
        falls.forEach((share, k) => {
          const index = Math.ceil(comes / moment) + k,
            none = () => Array.from({ length: cityQuarters * cityKinds.length }, () => 0),
            one = moments.get(index) ?? { broken: none(), landed: none() };
          one.broken[slot] += k ? 0 : broken * nearer;
          one.landed[slot] += share * landed * nearer;
          moments.set(index, one);
        });
      }
      waiting = waiting.filter((one) => !free(one));
    } else {
      waiting = [];
      moments.clear();
    }
    for (const [index, { broken, landed }] of moments) {
      if (index * moment <= since + ahead) {
        moments.delete(index);
        const sum = (all: readonly number[]) => all.reduce((much, one) => much + one, 0);
        if (sum(broken) < quiet && sum(landed) < 10 * quiet) {
          continue;
        }
        more.push({
          at: index * moment,
          of: {
            kind: 'rubble',
            town: true,
            from,
            of: { seconds: moment, broken, landed, seed: ++seed, loud: breaking },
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
