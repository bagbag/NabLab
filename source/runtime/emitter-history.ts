// A moving emitter's recorded path for the exact view's Doppler (docs/field-experiments.md#grid-foundation): world
// positions by scene time over the scrub window, the window of them a view needs, and the stillness test. Pure; the
// session owns the rings (runtime/field-session.ts) and fp_emitter (runtime/field-wgsl.ts) solves on the window.
import { openSpaceSpeed, type EmitterSample, type EmitterTiming } from '../model/emitter';

type Position = Readonly<{ x: number; y: number }>;
type Pose = Position & Readonly<{ time: number }>;
type Extent = Readonly<{ left: number; top: number; right: number; bottom: number }>;
/** Each emitter's poses by id, oldest first. */
export type EmitterHistory = ReadonlyMap<string, readonly Pose[]>;

/** The scrub window (fx-5qsqi): older poses are dropped. */
const reach = 60;
/** A play advance keeps a pose only once this much scene time has passed since the last kept one. */
const spacing = 1 / 60;
/** A path within this many shortest wavelengths of the current pose is still: at most 6e-3 rad of phase. */
const stillWavelengths = 1e-3;

/** A new history of one pose at `time` per emitter: a restart, a Loop lap or a replacement. */
export function seedEmitterHistory(time: number, positions: ReadonlyMap<string, Position>): EmitterHistory {
  return new Map([...positions].map(([id, { x, y }]) => [id, [{ time, x, y }]]));
}

/**
 * A play advance to `time`: drops poses at or after it, then appends the current one if `spacing` has passed. Never
 * replaces, so short advances keep a path; a seek calls neither this nor anything else here. Emitters gone from
 * `positions` lose their ring; a new one starts a ring of its own.
 */
export function advanceEmitterHistory(
  history: EmitterHistory,
  time: number,
  positions: ReadonlyMap<string, Position>,
): EmitterHistory {
  return new Map(
    [...positions].map(([id, { x, y }]) => {
      const ring = (history.get(id) ?? []).filter((pose) => pose.time < time && pose.time >= time - reach),
        last = ring[ring.length - 1];
      return [id, !last || time - last.time >= spacing - 1e-9 ? [...ring, { time, x, y }] : ring];
    }),
  );
}

/** An edit moved these emitters in the world: their past moves with them, as the exact view applies every edit. */
export function shiftEmitterHistory(
  history: EmitterHistory,
  moved: ReadonlyMap<string, Readonly<{ dx: number; dy: number }>>,
): EmitterHistory {
  return new Map(
    [...history].map(([id, ring]) => {
      const by = moved.get(id);
      return [id, by ? ring.map((pose) => ({ ...pose, x: pose.x + by.dx, y: pose.y + by.dy })) : ring];
    }),
  );
}

const farthestCorner = (extent: Extent, x: number, y: number): number =>
  Math.hypot(Math.max(x - extent.left, extent.right - x), Math.max(y - extent.top, extent.bottom - y));

export type EmitterWindow = Readonly<{
  /** Newest first, ages increasing, the first the current pose at age 0. */
  samples: readonly EmitterSample[];
  /** Some stretch of the path moves at or above the wave speed. */
  fast: boolean;
}>;

/**
 * The poses a view of `extent` needs of this emitter now: the current one, then the recorded ones strictly older,
 * back to the first whose age puts the farthest corner within reach of the front, so every view point's retarded point
 * lies inside. Undefined where the emitter has stayed still (its distance table serves): displacement, not Motion.
 */
export function emitterWindow(
  ring: readonly Pose[],
  now: number,
  current: Position,
  extent: Extent,
  timing: EmitterTiming,
): EmitterWindow | undefined {
  const samples: EmitterSample[] = [{ age: 0, ...current }];
  for (let i = ring.length - 1; i >= 0; i--) {
    // The pose at `now` is the current one; poses after it belong to a scrubbed-back future.
    if (ring[i].time >= now) {
      continue;
    }
    const { x, y } = ring[i],
      age = now - ring[i].time;
    samples.push({ age, x, y });
    if (openSpaceSpeed * age >= farthestCorner(extent, x, y)) {
      break;
    }
  }
  const tolerance = (stillWavelengths * openSpaceSpeed) / timing.topFrequency;
  if (samples.every(({ x, y }) => Math.hypot(x - current.x, y - current.y) <= tolerance)) {
    return undefined;
  }
  const fast = samples.some(
    (sample, i) =>
      i > 0 &&
      Math.hypot(sample.x - samples[i - 1].x, sample.y - samples[i - 1].y) >=
        openSpaceSpeed * (sample.age - samples[i - 1].age),
  );
  return { samples, fast };
}
