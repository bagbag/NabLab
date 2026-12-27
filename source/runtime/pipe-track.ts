export type Corner = readonly [x: number, y: number];
/** A pipe with its corners rounded over `round` units on each side, by how far along it: x, y and the way there. */
export function track(corners: readonly Corner[], round = 26) {
  const ends = corners.reduce<number[]>((sums, [x, y], k) => {
      const before = corners[k - 1];
      return [...sums, k ? sums[k - 1] + Math.hypot(x - before[0], y - before[1]) : 0];
    }, []),
    length = ends.at(-1)!,
    on = (along: number): Corner => {
      const k = Math.max(
          0,
          ends.findLastIndex((end, n) => end <= along && n < ends.length - 1),
        ),
        share = (along - ends[k]) / (ends[k + 1] - ends[k]),
        [[ax, ay], [bx, by]] = [corners[k], corners[k + 1]];
      return [ax + share * (bx - ax), ay + share * (by - ay)];
    },
    steps = Math.ceil(length / 7),
    table = new Float32Array(4 * (steps + 1));
  for (let k = 0; k <= steps; k++) {
    const along = (k / steps) * length,
      [ax, ay] = on(along - round),
      [bx, by] = on(along + round),
      [mx, my] = on(along),
      far = Math.hypot(bx - ax, by - ay) || 1;
    table.set([(ax + bx + 2 * mx) / 4, (ay + by + 2 * my) / 4, (bx - ax) / far, (by - ay) / far], 4 * k);
  }
  return { table, steps, length };
}
