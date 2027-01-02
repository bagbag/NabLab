import type { Point } from './solid-shapes';

/** Numbers of a stretch: its start, its way, and 1 over its length squared. */
const each = 5;

/** dm round the place last looked at from where only the stretches are asked that can be nearest there: enough for a tile of
 * a gas grid's cells. */
const r = 0.085;

/**
 * How far places are from a line; with `closed` below 0 inside the outline that its ends make together (from the way
 * between those two nothing is measured). Grids and castings ask for one place beside the last, so it remembers which
 * stretches can be the nearest round there and asks only those: the answer is the same as of all.
 */
export function offLine(line: readonly Point[], closed = false) {
  const count = line.length - 1,
    all = new Float64Array(each * line.length),
    near = new Float64Array(each * count),
    /** Of an outline those that a level line to the right from round there can cross. */
    level = new Float64Array(closed ? each * line.length : 0),
    offs = new Float64Array(count);
  let nears = 0,
    levels = 0,
    cx = Number.NaN,
    cy = Number.NaN;
  for (let k = 0; k <= count; k++) {
    const [a, b] = [line[k]!, line[(k + 1) % line.length]!],
      [u, v] = [b[0] - a[0], b[1] - a[1]];
    all.set([a[0], a[1], u, v, 1 / (u * u + v * v || 1)], each * k);
  }
  const square = (of: Float64Array, k: number, x: number, y: number) => {
      const u = of[k + 2]!,
        v = of[k + 3]!,
        p = x - of[k]!,
        q = y - of[k + 1]!,
        on = (p * u + q * v) * of[k + 4]!,
        t = on < 0 ? 0 : on > 1 ? 1 : on,
        dx = p - t * u,
        dy = q - t * v;
      return dx * dx + dy * dy;
    },
    look = (x: number, y: number) => {
      let least = Infinity;
      for (let k = 0; k < count; k++) {
        offs[k] = Math.sqrt(square(all, each * k, x, y));
        least = Math.min(least, offs[k]!);
      }
      [cx, cy, nears, levels] = [x, y, 0, 0];
      for (let k = 0; k <= count; k++) {
        const at = each * k;
        // From no place within `r` can one be nearest that is this much further off than the nearest.
        if (k < count && offs[k]! <= least + 2.001 * r) {
          near.set(all.subarray(at, at + each), each * nears++);
        }
        if (closed) {
          const [from, to] = [all[at + 1]!, all[at + 1]! + all[at + 3]!],
            right = Math.max(all[at]!, all[at]! + all[at + 2]!);
          if (Math.min(from, to) <= y + r && Math.max(from, to) >= y - r && right >= x - r) {
            level.set(all.subarray(at, at + each), each * levels++);
          }
        }
      }
    };
  return (x: number, y: number) => {
    const [dx, dy] = [x - cx, y - cy];
    if (!(dx * dx + dy * dy <= r * r)) {
      look(x, y);
    }
    let least = Infinity,
      inside = false;
    for (let k = 0; k < each * nears; k += each) {
      const off = square(near, k, x, y);
      if (off < least) {
        least = off;
      }
    }
    for (let k = 0; k < each * levels; k += each) {
      const low = level[k + 1]!,
        v = level[k + 3]!;
      if (low > y !== low + v > y && x < level[k]! + (level[k + 2]! * (y - low)) / v) {
        inside = !inside;
      }
    }
    return inside ? -Math.sqrt(least) : Math.sqrt(least);
  };
}
