import { beforeWall, districtWalls, type DistrictLook } from '../model/district-sound';
import { townWords, type AirPicture } from './air-pictures';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

type Pressure = Readonly<{ push: number; peak: number }>;
/**
 * A gauge in a town: where it stands, the pressure there now and the highest so far over the air's own, undefined in a house.
 * One in a house has both of the nearest place `outside` its walls.
 */
export type PeakGauge = Readonly<{ id: string; name: string; x: number; y: number }> &
  (
    | (Pressure & Readonly<{ outside?: undefined }>)
    | Readonly<{
        push?: undefined;
        peak?: undefined;
        outside?: Pressure & Readonly<{ x: number; y: number }>;
      }>
  );

/** The nearest place outside the house that holds a place, or nothing for one in the open. */
export function outsideOf(
  { x, y }: Readonly<{ x: number; y: number }>,
  houses: AirPicture['things'],
): Readonly<{ x: number; y: number }> | undefined {
  const house = houses.find(([cx, cy, wide, deep]) => Math.abs(x - cx) < wide && Math.abs(y - cy) < deep);
  if (!house) {
    return undefined;
  }
  const [cx, cy, wide, deep] = house;
  return wide - Math.abs(x - cx) < deep - Math.abs(y - cy)
    ? { x: cx + (x < cx ? -1 : 1) * (wide + beforeWall), y }
    : { x, y: cy + (y < cy ? -1 : 1) * (deep + beforeWall) };
}

/** Follows the gauges of a town without holding up a frame for them. */
export function createPeakGauges(context: WebGpuContext) {
  let latest: Readonly<{ at: number; gauges: readonly PeakGauge[] }> = { at: 0, gauges: [] },
    pending: Promise<void> | undefined;
  return {
    /** `at` is the time of the reading, in scene seconds since the Restart. */
    async read(air: AirPicture, source: GPUBuffer, since: number, exact: boolean): Promise<typeof latest> {
      const { gauges = [], pressure, things } = air;
      if (!gauges.length) {
        return { at: since, gauges };
      }
      if (exact) {
        await pending;
      }
      const outside = gauges.map((gauge) => outsideOf(gauge, things));
      pending ??= readWords(
        context,
        source,
        gauges.flatMap((gauge, k) =>
          townWords(air, { ...gauge, ...outside[k] }).map((word) => ({ word, count: 1 })),
        ),
      )
        .then((values) => {
          latest = {
            at: since,
            gauges: gauges.map((gauge, k) => {
              const read = {
                push: values[2 * k] / pressure - 1,
                peak: Math.max(0, values[2 * k + 1] / pressure - 1),
              };
              return outside[k] ? { ...gauge, outside: { ...outside[k], ...read } } : { ...gauge, ...read };
            }),
          };
        })
        .catch(() => {
          // The picture is submitted without its instrument.
        })
        .finally(() => {
          pending = undefined;
        });
      if (exact) {
        await pending;
      }
      return latest;
    },
  };
}

/** Scene seconds between two looks at the walls, and how long after a charge its wave still breaks something. */
const apart = 0.1,
  breaking = 8;

/** Looks now and then how hard the walls of a town were hit, while a wave runs through it. */
export function createWallGauges(context: WebGpuContext) {
  let latest: DistrictLook['walls'],
    looked = -Infinity,
    pending = false;
  /** `struck` is when the latest charge went off. */
  return (air: AirPicture, source: GPUBuffer, since: number, struck: number): DistrictLook['walls'] => {
    if (since < looked) {
      looked = -Infinity;
      latest = undefined;
    }
    if (!pending && since - looked >= apart && since - struck < breaking) {
      const within = ([a, b, c, n]: AirPicture['x'], x: number, y: number) => {
          const cell = a * x + b * y + c;
          return cell >= 0 && cell < n;
        },
        // Some rows run on past the calculated air.
        places = districtWalls(air.things).filter(({ x, y }) => within(air.x, x, y) && within(air.y, x, y)),
        asked = (looked = since);
      pending = true;
      void readWords(
        context,
        source,
        places.map((place) => ({ word: townWords(air, place)[1], count: 1 })),
      )
        .then((values) => {
          // A Restart meanwhile starts over.
          if (asked <= looked) {
            latest = {
              at: asked,
              key: air.things.join(),
              places,
              peaks: Array.from(values, (value) => value / air.pressure - 1),
            };
          }
        })
        .catch(() => {
          // The town breaks without a sound.
        })
        .finally(() => (pending = false));
    }
    return latest;
  };
}
