import { compositionTransformVector } from '../composition';
import type { MotionRelease } from '../field';
import { sliceRateOf, type FieldDocument } from '../model/field-document';
import type { ViewPoint } from '../model/view-transform';
import { advanceSpatialState, spatialWorldFrames, type SpatialRuntimeState } from '../runtime/spatial-state';
import type { SpatialEditTarget } from './spatial-edit-plan';

type Vector = Readonly<{ x: number; y: number }>;
/** A pointer position in world units at an event's time stamp (ms). */
export type PointerSample = Readonly<{ time: number; world: ViewPoint }>;

/** A throw takes the pointer's mean velocity over the last 100 ms before release. */
const throwWindowMs = 100;
/** Slingshot launch speed per world unit of pull: a 0.15 pull launches at 0.3 per second, about a strength-1
 * mass's circular orbit speed at radius 0.25. */
const slingshotGain = 2;
/** The aim line forward-simulates this many scene seconds, a point every `aimStep`. */
const aimSeconds = 3;
const aimStep = 1 / 30;

/** The thrown velocity in world units per scene second: measured in wall time and divided by Speed, so a throw
 * looks the same at every Speed (fx-oi6xf). A pointer at rest for the whole window throws nothing. */
export function throwVelocity(samples: readonly PointerSample[], speed: number): Vector {
  const last = samples.at(-1);
  if (!last) {
    return { x: 0, y: 0 };
  }
  const first = samples.find(({ time }) => time >= last.time - throwWindowMs)!,
    seconds = ((last.time - first.time) / 1000) * speed;
  return seconds > 0
    ? { x: (last.world.x - first.world.x) / seconds, y: (last.world.y - first.world.y) / seconds }
    : { x: 0, y: 0 };
}

/** Pulling back from a source launches it the opposite way. */
export function slingshotVelocity(pull: Vector): Vector {
  return { x: -slingshotGain * pull.x, y: -slingshotGain * pull.y };
}

/** Pulling back launches instead of moving when every target is set to Slingshot and can keep a velocity. */
export function slingshotTargets(targets: readonly SpatialEditTarget[]): boolean {
  return (
    targets.length > 0 &&
    targets.every((target) => launches(target) && target.motion.settings.release === 'slingshot')
  );
}

function launches(target: SpatialEditTarget): boolean {
  return target.motion.mode !== 'orbit' && target.motion.mode !== 'still';
}

/** What a drag holds: a still object too, which a grid may move (magnets). Orbit keeps running along its path. */
export function heldTargets(targets: readonly SpatialEditTarget[]): string[] {
  return targets.filter(({ motion }) => motion.mode !== 'orbit').map(({ id }) => id);
}

/** Running velocities, in each parent's units, for letting go of `targets` with world velocity `velocity`: targets
 * set to `release` take it, the rest stop. Orbit and Still keep their own motion, so they get none. */
export function releaseLaunch(
  targets: readonly SpatialEditTarget[],
  velocity: Vector,
  release: MotionRelease,
): Record<string, Vector> {
  const launch: Record<string, Vector> = {};
  for (const target of targets.filter(launches)) {
    launch[target.id] =
      target.motion.settings.release === release
        ? compositionTransformVector(target.inverseParentWorldFrame, velocity.x, velocity.y)
        : { x: 0, y: 0 };
  }
  return launch;
}

/** The world path each launched object takes over the next seconds: a ghost copy of the scene stepped by the same
 * integrator and slices as the running one, so the line is where the launch goes while nothing else changes. */
export function planAimPaths(
  document: FieldDocument,
  spatial: SpatialRuntimeState,
  subtreeId: string,
  launch: Readonly<Record<string, Vector>>,
): Map<string, ViewPoint[]> {
  const ids = Object.keys(launch),
    paths = new Map<string, ViewPoint[]>(ids.map((id) => [id, []]));
  const record = (state: SpatialRuntimeState) => {
    const frames = spatialWorldFrames(document.root, state);
    for (const id of ids) {
      const frame = frames.get(id);
      if (frame && !state.poses[id]?.removed) {
        paths.get(id)!.push({ x: frame.x, y: frame.y });
      }
    }
  };
  let state = spatial;
  record(state);
  for (let step = 0; step < Math.round(aimSeconds / aimStep); step++) {
    state = advanceSpatialState(
      document.root,
      state,
      aimStep,
      sliceRateOf(document),
      undefined,
      subtreeId,
      step === 0 ? { launch } : {},
    );
    record(state);
  }
  return paths;
}
