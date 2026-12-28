/**
 * Where thunder comes back from, for the picture: points down the face that each mountain turns to a strike, and how far
 * the sound has come by the time it leaves each. `thunder_ahead` in fields/field-thunder.wgsl draws from them.
 */
import { landHeight, rockDepth, type Mountain } from './thunder-scene';

/** Points down a mountain's face, from its summit to its foot. */
export const facePoints = 8;

type Place = readonly [x: number, y: number];
/** A place in metres, the metres sound has come when it leaves it, once off this rock and by way of the other mountain; -1 where none comes. */
export type EchoPoint = readonly [x: number, y: number, path: number, second: number];

const away = ([x, y]: Place, [u, v]: Place) => Math.hypot(x - u, y - v);

function sees(mountains: readonly Mountain[], from: Place, to: Place): boolean {
  const steps = Math.ceil(away(from, to) / 25);
  for (let k = 1; k < steps; k++) {
    const x = from[0] + (k / steps) * (to[0] - from[0]),
      y = from[1] + (k / steps) * (to[1] - from[1]);
    if (rockDepth(mountains, x, y) > 4) {
      return false;
    }
  }
  return true;
}

/** The shortest way to a place over one of the sources that see it, each with the way it has behind it. */
const reach = (mountains: readonly Mountain[], at: Place, sources: readonly (readonly [Place, number])[]) =>
  sources
    .map(([from, path]) => [path + away(from, at), from] as const)
    .sort((a, b) => a[0] - b[0])
    .find(([, from]) => sees(mountains, at, from))?.[0] ?? -1;

/** The faces of the first two mountains toward a main channel, `facePoints` each; a mountain that is not there gets none. */
export function echoPoints(
  mountains: readonly Mountain[],
  channel: readonly (readonly [x: number, y: number, x2: number, y2: number])[],
): readonly EchoPoint[] {
  const points = channel.flatMap(([x, y, x2, y2]): Place[] => [
      [x, y],
      [x2, y2],
    ]),
    middle = points.reduce((sum, [x]) => sum + x, 0) / points.length,
    sources = points.map((at) => [at, 0] as const);
  const faces = [0, 1].map((m) => {
    const mountain = mountains[m];
    if (!mountain) {
      return Array.from({ length: facePoints }, () => ({ at: [0, 0] as Place, path: -1 }));
    }
    const side = middle < mountain.x ? -1 : 1,
      // As wide as the outermost peak on that side reaches (`peaks` in thunder-scene.ts).
      foot = (side > 0 ? 730 : 530) * mountain.size;
    return Array.from({ length: facePoints }, (_, k) => {
      const x = mountain.x + (side * (foot - 30) * k) / (facePoints - 1),
        // Off the rock, so that its own roughness does not hide it.
        at: Place = [x, landHeight([mountain], x) + 8];
      return { at, path: reach(mountains, at, sources) };
    });
  });
  return faces.flatMap((face, m) => {
    const lit = faces[1 - m].flatMap(({ at, path }) => (path < 0 ? [] : [[at, path] as const]));
    return face.map(({ at, path }): EchoPoint => [at[0], at[1], path, reach(mountains, at, lit)]);
  });
}

/**
 * The metres that sound has come when it first is at a place by way of one mountain's face, once or by way of the other
 * one first; Infinity where none does. Between two points of the face the way so far changes evenly.
 */
export function echoPath(points: readonly EchoPoint[], mountain: 0 | 1, order: 1 | 2, [x, y]: Place): number {
  let least = Infinity;
  const value = order === 1 ? 2 : 3;
  for (let k = facePoints * mountain + 1; k < facePoints * (mountain + 1); k++) {
    const a = points[k - 1],
      b = points[k];
    if (a[value] < 0 || b[value] < 0) {
      continue;
    }
    const long = away([a[0], a[1]], [b[0], b[1]]),
      [ux, uy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long],
      along = (x - a[0]) * ux + (y - a[1]) * uy,
      off = (x - a[0]) * uy - (y - a[1]) * ux,
      slope = Math.max(-0.98, Math.min(0.98, (b[value] - a[value]) / long)),
      from = Math.max(0, Math.min(long, along - (slope * Math.abs(off)) / Math.sqrt(1 - slope * slope)));
    least = Math.min(least, a[value] + slope * from + Math.hypot(along - from, off));
  }
  return least;
}
