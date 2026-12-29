import roomsWgsl from '../fields/loco-rooms.wgsl?raw';
import { locoSizes } from './loco-sizes';
import { bent, type Point } from './solid-shapes';

const { ways, front, rear, nozzle, bores } = locoSizes;
/** The middle lines of the steam's pipes, bent as the metal round them is (model/loco-body.ts). */
export const locoBends = {
  dry: [0.14, 8],
  live: [0.24, 10],
  receiver: [0.2, 10],
  exhaust: [0.24, 10],
} as const;
export type LocoPipe = keyof typeof locoBends;
/** The middle line of one; the exhaust's goes on through the nozzle to its mouth. */
export const bentWay = (name: LocoPipe) =>
  bent(
    ways[name].map(([x, y, z], k, { length }) =>
      name === 'exhaust' && k === length - 1 ? ([x, nozzle.y, z] as const) : ([x, y, z] as const),
    ),
    locoBends[name][0],
    locoBends[name][1],
  );

/** Half of a pipe's bore at a place of its line: the nozzle narrows it. */
export const boreAt = (name: LocoPipe, [x, y]: Point | readonly number[]) =>
  name === 'exhaust' && Math.abs(x - ways.exhaust.at(-1)![0]) < 0.01 && y > nozzle.foot
    ? bores.exhaust + ((nozzle.radius - bores.exhaust) * (y - nozzle.foot)) / (nozzle.y - nozzle.foot)
    : bores[name];

/** Up to here a pipe that comes from above lies in the casting, whose own edge is then its wall. */
export const castTop = {
  live: locoSizes.saddle.high,
  receiver: front.valve.y + locoSizes.valve.bore / 2 + locoSizes.casting.roof,
  exhaust: front.valve.y + locoSizes.valve.bore / 2 + locoSizes.casting.narrows,
};
/**
 * A pipe that comes into a chest from above, parted at the casting's top: its line above it and within, and within both edges
 * of its bore from the chest up, the one on the side of smaller x first. It runs over by 2 cm above, so that no crack is left.
 */
export const mouth = (name: keyof typeof castTop) => {
  const top = castTop[name],
    r = locoSizes.bores[name],
    /** Up to a height, and its place there. */
    upTo = <T extends readonly number[]>(line: readonly T[], y: number) => {
      const k = line.findIndex((p) => p[1] >= y - 1e-6),
        [a, b] = [line[Math.max(0, k - 1)], line[k]],
        t = k && (y - a[1]) / (b[1] - a[1]);
      return { k, place: a.map((v, axis) => v + t * (b[axis] - v)) as unknown as T };
    },
    whole = name === 'exhaust' ? bentWay(name) : bentWay(name).toReversed(),
    chest = upTo(
      whole,
      (name === 'live' ? rear : front).valve.y + locoSizes.valve.bore / 2 + locoSizes.casting.liner,
    ),
    all = [chest.place, ...whole.slice(chest.k + (whole[chest.k][1] - chest.place[1] < 1e-6 ? 1 : 0))],
    low = upTo(all, top - 0.02),
    high = upTo(all, top),
    edge = (side: 1 | -1) => {
      const line = all.map(([x, y], k, some): Point => {
          const way = (a: number, b: number) => {
              const [dx, dy] = [some[b][0] - some[a][0], some[b][1] - some[a][1]],
                long = Math.hypot(dx, dy);
              return [dx / long, dy / long];
            },
            before = way(Math.max(0, k - 1), Math.max(1, k)),
            after = way(Math.min(some.length - 2, k), Math.min(some.length - 1, k + 1)),
            sum = Math.hypot(before[0] + after[0], before[1] + after[1]),
            [ax, ay] = [(before[0] + after[0]) / sum, (before[1] + after[1]) / sum],
            wide = r / Math.max(0.5, ax * after[0] + ay * after[1]);
          return [x + side * ay * wide, y - side * ax * wide];
        }),
        end = upTo(line, top);
      return [...line.slice(0, end.k), end.place];
    };
  // The receiver's other end lies level in the intercepting valve's casting.
  const { end } = locoSizes.saddle,
    out = all.slice(low.k).filter(([x]) => name !== 'receiver' || x > end);
  return {
    above: [
      low.place,
      ...out,
      ...(name === 'receiver' ? [[end - 0.02, rear.valve.y, all.at(-1)![2]] as const] : []),
    ],
    within: [...all.slice(0, high.k), high.place],
    edges: [edge(-1), edge(1)] as const,
  };
};

/**
 * Where a pipe goes over into a unit's solved flow: up to these x, m from the unit's cylinder, it lies flat and level.
 * `side`: on which side of it the pipe is; `along`: the way x goes along the pipe's own.
 */
export const locoSeams = [
  { unit: 0, pipe: 'live', x: 0.32, side: 1, along: -1 },
  { unit: 0, pipe: 'receiver', x: 0.84, side: 1, along: 1 },
  { unit: 1, pipe: 'receiver', x: -0.36, side: -1, along: 1 },
  { unit: 1, pipe: 'exhaust', x: 0.04, side: -1, along: -1 },
] as const;

/** Both units' lines of one kind, one after the other, and where each begins. */
const lines = (name: string, both: readonly (readonly [LocoPipe, unit: 0 | 1, seam: number])[]) => {
  const kept = both.map(([pipe, unit, k]) => {
    const { cylinder, valve } = unit ? front : rear,
      { x: seam, side } = locoSeams[k],
      all = bentWay(pipe).map(([x, y]) => [x - cylinder, y]),
      inside = all.map(([x, y]) => side * (x - seam) < 0.3 && Math.abs(x) < 1.2 && y > valve.y - 0.01);
    // One place more, so that the line goes on past the seam.
    return all.filter((_, n) => inside[n] || inside[n - 1] || inside[n + 1]);
  });
  return `const ${name}_FROM = array<u32, 3>(0u, ${kept[0].length}u, ${kept[0].length + kept[1].length}u);
const ${name}_LINE = array<vec2f, ${kept.flat().length}>(${kept
    .flat()
    .map(([x, y]) => `vec2f(${x.toFixed(5)}, ${y.toFixed(5)})`)
    .join(', ')});`;
};
/** Both units' rooms (fields/loco-rooms.wgsl), after `locoSizeWords`. */
export const locoRoomsWgsl = [
  lines('IN', [
    ['live', 0, 0],
    ['receiver', 1, 2],
  ]),
  lines('OUT', [
    ['receiver', 0, 1],
    ['exhaust', 1, 3],
  ]),
  roomsWgsl,
].join('\n');
