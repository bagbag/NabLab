import type { AirPicture } from './air-pictures';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** The one upright front near the ground that a shock and its echo from the ground have joined into: its foot in the world. */
export type MachStem = Readonly<{ x: number; y: number }>;

/** The columns where the pressure falls to the right as in a front, the rightmost first. */
export function fronts(values: ArrayLike<number>, rest: number): number[] {
  // Two samples span the middle of a jump.
  const jump = (x: number) => (x > 0 && x < values.length - 1 ? values[x - 1] - values[x + 1] : 0);
  let strongest = 0;
  for (let x = 1; x < values.length - 1; x++) {
    strongest = Math.max(strongest, jump(x));
  }
  const cutoff = Math.max(0.05 * rest, 0.12 * strongest),
    found: number[] = [];
  for (let x = values.length - 2; x > 0; x--) {
    const here = jump(x);
    if (here >= cutoff && here > jump(x + 1) && here >= jump(x - 1)) {
      const last = found.at(-1);
      if (last === undefined || last - x >= 3) {
        found.push(x);
      } else if (here > jump(last)) {
        found[found.length - 1] = x;
      }
    }
  }
  return found;
}

/**
 * The stem of the front that leads to the right in `rows` of pressures, from the ground up, `reach` columns behind which
 * the echo runs at most: how many rows high it is, and its column at the ground.
 */
export function stemRows(
  rows: readonly ArrayLike<number>[],
  rest: number,
  reach: number,
): Readonly<{ rows: number; column: number }> | undefined {
  const stem: number[] = [];
  for (const row of rows) {
    const [lead, next] = fronts(row, rest);
    if (lead === undefined) {
      return undefined;
    }
    if (lead - next <= reach) {
      return stem.length && Math.max(...stem) - Math.min(...stem) <= Math.max(3, 0.05 * reach)
        ? { rows: stem.length, column: stem[0] }
        : undefined;
    }
    stem.push(lead);
  }
  return undefined;
}

/** World heights: how far up the rows go, how far apart they are, and the least that is shown as a stem. */
const look = { up: 0.24, step: 0.008, least: 0.032 } as const;
/** How far behind its front an echo runs at most, in the world. */
export const echoReach = 0.2;

/** Finds the tallest stem on open ground, between the wall and the house, without holding up a frame for it. */
export function createMachStemFinder(context: WebGpuContext) {
  let run = '',
    pending: Promise<void> | undefined,
    seen: Readonly<{ time: number; stem: Readonly<{ x: number; way: number }> }> | undefined,
    speed = 0;
  return {
    /** The stem at `time`, moved on from where it was last found. */
    async read(
      key: string,
      time: number,
      picture: AirPicture,
      source: GPUBuffer,
      exact: boolean,
    ): Promise<MachStem | undefined> {
      if (key !== run || (seen && time < seen.time)) {
        run = key;
        seen = undefined;
      }
      if (!pending) {
        const { x, y, words, pressure, ground, things } = picture,
          size = x[0],
          step = Math.max(1, Math.round(look.step * size)),
          floor = Math.floor(y[1] * ground + y[2] - 1),
          rows = Array.from({ length: Math.floor((look.up * size) / step) }, (_, k) => floor - k * step),
          walls = things
            .slice(0, 2)
            .filter(([, , half]) => half > 0)
            .map(([middle, , half]) => [middle - half, middle + half].map((at) => x[0] * at + x[2]))
            .toSorted((a, b) => a[0] - b[0]),
          edges = [0, ...walls.flat(), x[3] - 1],
          open = edges.flatMap((from, k) =>
            k % 2 ? [] : [[Math.ceil(from) + 2, Math.floor(edges[k + 1]) - 2]],
          );
        pending = readWords(
          context,
          source,
          rows.map((row) => ({ word: words[1] + row * x[3], count: x[3] })),
        )
          .then((values) => {
            if (key !== run) {
              return;
            }
            const all = rows.map((_, k) => values.subarray(k * x[3], (k + 1) * x[3]));
            const stems = open
              .filter(([from, to]) => to - from > 20)
              .flatMap(([from, to]) =>
                [1, -1].flatMap((way) => {
                  const strips = all.map((row) =>
                      way > 0 ? row.subarray(from, to) : row.slice(from, to).toReversed(),
                    ),
                    found = stemRows(strips, pressure, echoReach * size);
                  if (!found || found.rows * step < look.least * size) {
                    return [];
                  }
                  const column = way > 0 ? from + found.column : to - 1 - found.column;
                  return [{ way, x: (column - x[2]) / x[0], height: (found.rows * step) / size }];
                }),
              )
              .toSorted((a, b) => b.height - a.height);
            const [stem] = stems;
            speed =
              stem && seen?.stem.way === stem.way && time > seen.time
                ? (stem.x - seen.stem.x) / (time - seen.time)
                : 0;
            seen = stem && { time, stem };
          })
          .catch(() => {
            // The picture is submitted without its label.
          })
          .finally(() => {
            pending = undefined;
          });
      }
      if (exact) {
        await pending;
      }
      return seen && { x: seen.stem.x + speed * Math.min(0.1, time - seen.time), y: picture.ground };
    },
  };
}
