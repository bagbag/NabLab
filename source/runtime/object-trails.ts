import { sourceColorHex } from '../colors';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { enabledSourceLeaves, spatialWorldFrames, type SpatialRuntimeState } from './spatial-state';

export type TrailPoint = Readonly<{ time: number; x: number; y: number }>;
export type ObjectTrail = Readonly<{ id: string; color: string; points: readonly TrailPoint[] }>;

// Every fixed slice fits at the default rate for a 30 s trail. Above that, choose a stride over real slice poses.
const retainedPoints = 8192;
const renderPoints = 1024;
const samePosition = (a: TrailPoint, b: TrailPoint) => a.x === b.x && a.y === b.y;

/** Build a command-local batch; an edit that fails to commit must not leave trails behind. */
export function trailSliceSamples(
  root: FieldDocument['root'],
  branch: string,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  state: SpatialRuntimeState,
  rate: number,
  seconds: number,
) {
  const sources = enabledSourceLeaves(root, branch, state);
  const colored = sources.map(({ id }) => ({
    id,
    color: sourceColorHex({ id, color: fieldColor(index.get(id)) }),
  }));
  const stride = Math.max(1, Math.ceil((rate * seconds) / (retainedPoints - 2)));
  let previousTime = state.time;
  let previous = spatialWorldFrames(root, state);
  const paths = new Map<string, { id: string; color: string; points: TrailPoint[] }>();
  return {
    paths,
    sample(time: number, poses: SpatialRuntimeState['poses']) {
      if (Math.round(time * rate) % stride !== 0) {
        return;
      }
      const current = spatialWorldFrames(root, { ...state, poses });
      for (const { id, color } of colored) {
        if (poses[id].removed) {
          continue;
        }
        const old = previous.get(id)!,
          next = current.get(id)!,
          from = { time: previousTime, x: old.x, y: old.y },
          to = { time, x: next.x, y: next.y };
        if (samePosition(from, to)) {
          continue;
        }
        const path = paths.get(id);
        if (path) {
          path.points.push(to);
        } else {
          paths.set(id, { id, color, points: [from, to] });
        }
      }
      previous = current;
      previousTime = time;
    },
  };
}

function fieldColor(node: FieldObjectDefinition | undefined): string | undefined {
  return node && 'color' in node ? node.color : undefined;
}

type Ring = { color: string; points: (TrailPoint | undefined)[]; head: number; size: number };
const pointAt = (ring: Ring, i: number) => ring.points[(ring.head + i) % ring.points.length]!;

function append(ring: Ring, point: TrailPoint): void {
  if (ring.size === retainedPoints) {
    ring.points[ring.head] = point;
    ring.head = (ring.head + 1) % ring.points.length;
    return;
  }
  if (ring.size === ring.points.length) {
    const grown = Array<TrailPoint | undefined>(ring.size * 2);
    for (let i = 0; i < ring.size; i++) {
      grown[i] = pointAt(ring, i);
    }
    ring.points = grown;
    ring.head = 0;
  }
  ring.points[(ring.head + ring.size++) % ring.points.length] = point;
}

export class ObjectTrailHistory {
  private readonly rings = new Map<string, Ring>();

  clear(): void {
    this.rings.clear();
  }

  discard(ids: readonly string[]): void {
    for (const id of ids) {
      this.rings.delete(id);
    }
  }

  advance(
    paths: Iterable<ObjectTrail>,
    time: number,
    seconds: number,
    drawn?: Readonly<{ sliceTime: number; frames: ReturnType<typeof spatialWorldFrames> }>,
  ): readonly ObjectTrail[] {
    for (const { id, color, points } of paths) {
      let ring = this.rings.get(id);
      if (!ring) {
        ring = { color, points: Array<TrailPoint | undefined>(16), head: 0, size: 0 };
        this.rings.set(id, ring);
      }
      ring.color = color;
      for (const point of ring.size ? points.slice(1) : points) {
        append(ring, point);
      }
    }

    const result: ObjectTrail[] = [];
    for (const [id, ring] of this.rings) {
      while (ring.size && pointAt(ring, 0).time < time - seconds) {
        ring.points[ring.head] = undefined;
        ring.head = (ring.head + 1) % ring.points.length;
        ring.size--;
      }
      if (!ring.size) {
        this.rings.delete(id);
      } else if (ring.size > 1) {
        const points: TrailPoint[] = [];
        const step = Math.ceil((ring.size - 1) / (renderPoints - 1));
        for (let i = 0; i < ring.size - 1; i += step) {
          points.push(pointAt(ring, i));
        }
        const last = pointAt(ring, ring.size - 1);
        // The newest point ends at the displayed pose, which interpolates the last motion slice.
        const frame = last.time === drawn?.sliceTime ? drawn.frames.get(id) : undefined;
        points.push(frame ? { time: last.time, x: frame.x, y: frame.y } : last);
        result.push({ id, color: ring.color, points });
      }
    }
    return result;
  }
}
