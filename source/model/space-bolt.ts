/**
 * Bolts of the Lightning strike scene, grown in space: the rule of `fields/grid-growth.wgsl` (dielectric breakdown: Niemeyer,
 * Pietronero and Wiesmann, Phys. Rev. Lett. 52, 1033, 1984; in three dimensions Satpathy, Phys. Rev. B 33, 5093, 1986) in a
 * box of cells of 7 metres between the cloud and a plain with a mast, a church and a tree. On the CPU, beside the page.
 */
import { stormGround, stormMetres } from './growth-scenes';
import { draws } from './sound-tools';

/** Cells to a world unit; the box is as wide as the scene's grid and as deep as it is high. */
const cells = 72;
const wide = 2.2;
const nx = Math.round(wide * cells),
  ny = cells,
  nz = cells,
  layer = nx * ny,
  total = layer * nz;
/** The strongest tip waits 1 / `rate` rounds: slower bolts have fewer branches, but then every fifth misses all that stands. */
const rate = 0.5;
/** Rounds the field gets before each growth, and from its start or once something has moved. */
const sweeps = 4,
  settling = 160;
/** A bolt that fills the box like moss stops here. */
const mostCells = 14_000;

type Four = readonly [number, number, number, number];
/** Where things stand, in world units: how far the cloud was moved; of the others foot part, turn and size, as the picture has them. */
export type StormPlaces = Readonly<{
  cloud: readonly [right: number, down: number];
  mast: Four;
  church: Four;
  tree: Four;
}>;
export type Struck = 'mast' | 'church' | 'tree' | 'ground';
type Point = readonly [x: number, y: number, z: number];

/** Floats to a piece: an end and the root of the current through it against the struck path's, the same of the other end, when it
 * grew (0 to 1), 1 on the struck path, and two left free. */
export const pieceFloats = 12;
export type SpaceBolt = Readonly<{
  /** In metres: right of the world's 0.5, above the ground, and away from the eye behind the plane of what stands. */
  pieces: Float32Array;
  /** The struck path from the cloud down, a point a cell. */
  path: readonly Point[];
  struck: Struck;
  /** On the nodes of the scene's grid: when a node grew (0 to 1, 0 never), the neighbour it grew from, whether it was struck. */
  front: Float32Array;
  /** The potential in the plane of what stands, before the bolt and with it, on the same nodes. */
  rest: Float32Array;
  full: Float32Array;
}>;

/** Half sizes in world units and heights over the foot of the parts of a church, a mast and a tree; `deep` is along the sight. */
type Part = Readonly<{ x: number; y: number; half: number; high: number; deep: number }>;
const parts: Readonly<Record<'mast' | 'church' | 'tree', readonly Part[]>> = {
  mast: [{ x: 0, y: 0.12, half: 0.004, high: 0.12, deep: 0.004 }],
  church: [
    { x: 0, y: 0.022, half: 0.041, high: 0.022, deep: 0.018 },
    { x: -0.052, y: 0.04, half: 0.009, high: 0.04, deep: 0.009 },
    { x: -0.052, y: 0.112, half: 0.004, high: 0.038, deep: 0.004 },
  ],
  tree: [{ x: 0, y: 0.032, half: 0.018, high: 0.032, deep: 0.018 }],
};
/** Height of the foot part's middle, from which a thing is placed. */
const feet = { mast: 0.12, church: 0.011, tree: 0.014 };
const names = ['ground', 'mast', 'church', 'tree'] as const;

/** How low the cloud conducts at a place of the box, in the world's y: the scene's discs, turned about the lowest one. */
const cloudBase = (x: number, z: number) => {
  const off = Math.hypot(x, z);
  return 0.13 - 0.035 * off + 0.12 * Math.exp(-((off / 0.14) ** 2));
};

/** A box that keeps the field between cloud and ground for as long as nothing moves. */
export function createStormBox() {
  /** 0 is air, 1 the cloud, 2 and more what stands on the ground. */
  const holds = new Uint8Array(total),
    calm = new Float32Array(total).fill(-1);
  let known = '';
  const relax = (potential: Float32Array, held: Uint8Array, rounds: number, over: number) => {
    for (let half = 0; half < 2 * rounds; half++) {
      for (let k = 0; k < nz; k++) {
        const back = k ? -layer : layer,
          front = k < nz - 1 ? layer : -layer;
        for (let j = 0; j < ny; j++) {
          const row = k * layer + j * nx,
            up = j ? -nx : nx,
            down = j < ny - 1 ? nx : -nx;
          for (let i = (j + k + half) & 1; i < nx; i += 2) {
            const at = row + i;
            if (!held[at]) {
              const around =
                potential[i ? at - 1 : at + 1] +
                potential[i < nx - 1 ? at + 1 : at - 1] +
                potential[at + up] +
                potential[at + down] +
                potential[at + back] +
                potential[at + front];
              potential[at] += over * (around / 6 - potential[at]);
            }
          }
        }
      }
    }
  };
  const place = (places: StormPlaces) => {
    const name = JSON.stringify(places);
    if (name === known) {
      return;
    }
    const fresh = !known;
    known = name;
    const stands = (['mast', 'church', 'tree'] as const).map((what) => {
      const [x, y, turn, size] = places[what];
      return { what, x, y, cos: Math.cos(turn), sin: Math.sin(turn), size };
    });
    for (let at = 0; at < total; at++) {
      const x = 0.5 - wide / 2 + ((at % nx) + 0.5) / cells,
        y = ((Math.floor(at / nx) % ny) + 0.5) / cells,
        z = (Math.floor(at / layer) + 0.5) / cells - nz / cells / 2;
      let hold = y > stormGround ? 2 : 0;
      for (let n = 0; n < 3 && !hold; n++) {
        const { what, x: x0, y: y0, cos, sin, size } = stands[n];
        if (size && Math.abs(x - x0) < 0.4 * size) {
          const right = (cos * (x - x0) + sin * (y - y0)) / size,
            high = feet[what] - (cos * (y - y0) - sin * (x - x0)) / size,
            // A thing thinner than a cell still fills the one it stands in.
            least = 0.501 / cells / size;
          if (
            parts[what].some(
              (part) =>
                Math.abs(right - part.x) <= Math.max(part.half, least) &&
                Math.abs(high - part.y) <= part.high &&
                Math.abs(z / size) <= Math.max(part.deep, least),
            )
          ) {
            hold = 3 + n;
          }
        }
      }
      if (y - places.cloud[1] < cloudBase(x - 0.5 - places.cloud[0], z)) {
        hold = 1;
      }
      holds[at] = hold;
      calm[at] = hold ? Number(hold === 1) : calm[at] < 0 || fresh ? Math.max(0, 1 - y) : calm[at];
    }
    relax(calm, holds, settling, 1.93);
  };

  return (
    places: StormPlaces,
    exponent: number,
    seed: number,
    nodes: readonly [number, number],
  ): SpaceBolt => {
    place(places);
    const random = draws(seed).even,
      potential = calm.slice(),
      held = holds.slice(),
      grown = new Int32Array(total),
      parent = new Int32Array(total).fill(-1),
      seen = new Int32Array(total),
      waits = new Float32Array(total).fill(Infinity),
      grownCells: number[] = [];
    let round = 1,
      landed = -1,
      best = -1,
      most = 0;
    // The first cell under the cloud is the one with the strongest field, with some luck.
    for (let at = layer; at < total - layer; at++) {
      if (!holds[at] && holds[at - nx] === 1) {
        const field = (1 - potential[at]) * (0.6 + 0.8 * random());
        if (field > most) {
          most = field;
          best = at;
        }
      }
    }
    const start = best,
      add = (at: number, from: number) => {
        parent[at] = from;
        grown[at] = round;
        held[at] = 1;
        potential[at] = 1;
        grownCells.push(at);
      };
    add(start, -1);
    const inside = (i: number, j: number, k: number) =>
      i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz;
    while (landed < 0 && round < 3000 && grownCells.length < mostCells) {
      round++;
      relax(potential, held, sweeps, 1.6);
      const beside: (readonly [at: number, from: number, field: number])[] = [];
      let peak = 0;
      for (const cell of grownCells) {
        const ci = cell % nx,
          cj = Math.floor(cell / nx) % ny,
          ck = Math.floor(cell / layer);
        for (let q = 0; q < 27; q++) {
          const i = ci + (q % 3) - 1,
            j = cj + (Math.floor(q / 3) % 3) - 1,
            k = ck + Math.floor(q / 9) - 1,
            at = k * layer + j * nx + i;
          if (!inside(i, j, k) || seen[at] === round || grown[at] || holds[at] === 1) {
            continue;
          }
          seen[at] = round;
          let near = 0,
            least = 9,
            way = 1,
            from = -1;
          for (let p = 0; p < 27; p++) {
            const u = (p % 3) - 1,
              v = (Math.floor(p / 3) % 3) - 1,
              w = Math.floor(p / 9) - 1,
              other = at + w * layer + v * nx + u;
            if (inside(i + u, j + v, k + w) && grown[other]) {
              near++;
              const long = Math.hypot(u, v, w),
                far = long + 0.1 * random();
              if (far < least) {
                least = far;
                way = long;
                from = other;
              }
            }
          }
          // More grown neighbours: beside a branch, not ahead of one.
          if (near < 3 || holds[at]) {
            const field = Math.max(0, 1 - potential[at]) / way;
            if (field > 0) {
              beside.push([at, from, field]);
              peak = Math.max(peak, field);
            }
          }
        }
      }
      for (const [at, , field] of beside) {
        waits[at] = -Math.log(1 - random()) / (rate * (field / peak) ** exponent);
      }
      const winners = beside.filter(([at]) => {
        const wait = waits[at];
        if (wait >= 1) {
          return false;
        }
        const i = at % nx,
          j = Math.floor(at / nx) % ny,
          k = Math.floor(at / layer);
        for (let q = 0; q < 125; q++) {
          const u = (q % 5) - 2,
            v = (Math.floor(q / 5) % 5) - 2,
            w = Math.floor(q / 25) - 2;
          if (inside(i + u, j + v, k + w) && waits[at + w * layer + v * nx + u] < wait) {
            return false;
          }
        }
        return true;
      });
      beside.forEach(([at]) => (waits[at] = Infinity));
      for (const [at, from] of winners) {
        add(at, from);
        if (holds[at]) {
          landed = at;
        }
      }
    }
    // Straightness near 0 may fill the box first; then the lowest cell strikes the ground below it.
    landed =
      landed < 0
        ? grownCells.reduce((a, b) => (Math.floor(b / nx) % ny > Math.floor(a / nx) % ny ? b : a))
        : landed;
    const struck = names[Math.max(0, holds[landed] - 2)];
    return {
      struck,
      ...drawn(places, { grownCells, grown, parent, landed, start, round, struck }, random, nodes),
      rest: section(calm, nodes),
      full: section(potential, nodes),
    };
  };
}

/** The potential halfway deep in the box, on the nodes of the scene's grid. */
function section(potential: Float32Array, [wideNodes, highNodes]: readonly [number, number]): Float32Array {
  const plane = layer * (nz >> 1),
    out = new Float32Array(wideNodes * highNodes);
  for (let j = 0; j < highNodes; j++) {
    const y = Math.min(ny - 1.001, Math.max(0, ((j + 0.5) * ny) / highNodes - 0.5)),
      j0 = Math.floor(y);
    for (let i = 0; i < wideNodes; i++) {
      const x = Math.min(nx - 1.001, Math.max(0, ((i + 0.5) * nx) / wideNodes - 0.5)),
        i0 = Math.floor(x),
        at = plane + j0 * nx + i0,
        row = (from: number) => potential[from] + (x - i0) * (potential[from + 1] - potential[from]);
      out[j * wideNodes + i] = row(at) + (y - j0) * (row(at + nx) - row(at));
    }
  }
  return out;
}

type Grown = Readonly<{
  grownCells: readonly number[];
  grown: Int32Array;
  parent: Int32Array;
  landed: number;
  start: number;
  round: number;
  struck: Struck;
}>;
/** What the picture and the views draw of a grown bolt. */
function drawn(
  places: StormPlaces,
  { grownCells, grown, parent, landed, start, round, struck }: Grown,
  random: () => number,
  [wideNodes, highNodes]: readonly [number, number],
): Pick<SpaceBolt, 'pieces' | 'path' | 'front'> {
  const size = stormMetres / cells,
    beyond = new Map<number, number>(),
    next = new Map<number, number[]>(),
    onPath = new Set<number>();
  for (const at of grownCells.toReversed()) {
    const own = (beyond.get(at) ?? 0) + 1;
    beyond.set(at, own);
    if (parent[at] >= 0) {
      beyond.set(parent[at], (beyond.get(parent[at]) ?? 0) + own);
      next.set(parent[at], [...(next.get(parent[at]) ?? []), at]);
    }
  }
  for (let at = landed; at >= 0; at = parent[at]) {
    onPath.add(at);
  }
  // Anywhere in its cell, so that no branch keeps to the grid; the last one is what was struck.
  const loose = (at: number): Point => {
      const j = Math.floor(at / nx) % ny,
        spread = () => 0.8 * (random() - 0.5);
      return [
        stormMetres * -wide * 0.5 + size * ((at % nx) + 0.5 + spread()),
        stormMetres * stormGround - size * (j + 0.5 + spread()),
        size * (Math.floor(at / layer) + 0.5 - nz / 2 + spread()),
      ];
    },
    joints = new Map(grownCells.map((at) => [at, loose(at)]));
  if (struck === 'mast' || struck === 'church') {
    const [x, y, turn, scale] = places[struck],
      [, high] = joints.get(landed)!,
      tip = parts[struck].at(-1)!,
      right = tip.x * scale,
      up = (tip.y + tip.high - feet[struck]) * scale,
      top = [
        stormMetres * (x - 0.5 + Math.cos(turn) * right + Math.sin(turn) * up),
        stormMetres * (stormGround - y - Math.sin(turn) * right + Math.cos(turn) * up),
      ];
    joints.set(landed, high > top[1] - 3 * size ? [top[0], top[1], 0] : [joints.get(landed)![0], high, 0]);
  } else {
    const [x, , z] = joints.get(landed)!;
    joints.set(landed, [x, struck === 'ground' ? 0 : joints.get(landed)![1], z]);
  }
  /** A link's finer bends, which are drawn and not grown: the middle of each half gives way a little. */
  const bent = (from: Point, to: Point, times: number): Point[] => {
    if (!times) {
      return [to];
    }
    const long = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]),
      middle = from.map((v, k) => (v + to[k]) / 2 + 0.3 * long * (random() - 0.5)) as unknown as Point;
    return [...bent(from, middle, times - 1), ...bent(middle, to, times - 1)];
  };
  const pieces: number[][] = [],
    path: Point[] = [joints.get(start)!],
    /** A branch is as thick as what hangs on it asks. */
    // A branch carries off the charge of all that hangs on it, and is as wide as the root of its current.
    width = (at: number) => (onPath.has(at) ? 1 : Math.sqrt(beyond.get(at)! / grownCells.length)),
    walks: (readonly [first: number, root: number])[] = [[start, -1]];
  for (let walk = walks.pop(); walk; walk = walks.pop()) {
    const [first, root] = walk,
      main = onPath.has(first),
      chain: { at: Point; wide: number; born: number }[] = [];
    if (root < 0) {
      // Down through the cloud, where it is hidden: from 60 m above where the cloud conducts.
      const [x, y, z] = joints.get(first)!,
        top: Point = [x + 30 * (random() - 0.5), y + 60, z + 30 * (random() - 0.5)];
      chain.push(
        { at: top, wide: 1, born: 0 },
        ...bent(top, [x, y, z], 4).map((at) => ({ at, wide: 1, born: 0 })),
      );
    } else {
      chain.push({ at: joints.get(root)!, wide: width(first), born: grown[root] / round });
    }
    for (let at: number | undefined = first; at !== undefined;) {
      if (at !== start) {
        const to = joints.get(at)!,
          born = grown[at] / round,
          last = chain.at(-1)!;
        bent(last.at, to, 2).forEach((point, k, all) =>
          chain.push({
            at: point,
            wide: last.wide + ((k + 1) / all.length) * (width(at!) - last.wide),
            born: last.born + ((k + 1) / all.length) * (born - last.born),
          }),
        );
        if (main) {
          path.push(to);
        }
      }
      const ahead: number[] = (next.get(at) ?? []).toSorted(
          (a, b) => Number(onPath.has(b)) - Number(onPath.has(a)) || beyond.get(b)! - beyond.get(a)!,
        ),
        here = at;
      at = main && !onPath.has(ahead[0]) ? undefined : ahead[0];
      ahead.forEach((other) => other !== at && walks.push([other, here]));
    }
    if (!main) {
      // It ends in a point.
      chain.at(-1)!.wide = 0.02;
    }
    for (let k = 1; k < chain.length; k++) {
      const [from, to] = [chain[k - 1], chain[k]];
      pieces.push([...from.at, from.wide, ...to.at, to.wide, to.born, Number(main), 0, 0]);
    }
  }

  // Seen from the front on the scene's grid, for the views of the bare field.
  const count = wideNodes * highNodes,
    front = new Float32Array(3 * count),
    node = ([x, y]: Point) =>
      [
        Math.round(((x / stormMetres + wide / 2) / wide) * wideNodes - 0.5),
        Math.round((stormGround - y / stormMetres) * highNodes - 0.5),
      ] as const;
  for (const at of grownCells) {
    const from = parent[at];
    if (from < 0) {
      continue;
    }
    let [i, j] = node(joints.get(from)!);
    const [toI, toJ] = node(joints.get(at)!),
      steps = Math.max(Math.abs(toI - i), Math.abs(toJ - j)),
      [fromI, fromJ] = [i, j],
      born = grown[at] / round,
      hit = onPath.has(at);
    for (let step = 1; step <= steps; step++) {
      const nextI = Math.round(fromI + ((toI - fromI) * step) / steps),
        nextJ = Math.round(fromJ + ((toJ - fromJ) * step) / steps),
        k = nextJ * wideNodes + nextI;
      if (
        nextI >= 0 &&
        nextJ >= 0 &&
        nextI < wideNodes &&
        nextJ < highNodes &&
        (!front[k] || (hit && !front[2 * count + k]))
      ) {
        const code = 3 * (j - nextJ + 1) + (i - nextI + 1);
        front[k] = born;
        // In reading order round the node, from 1.
        front[count + k] = code + (code < 4 ? 1 : 0);
        front[2 * count + k] = Number(hit);
      }
      [i, j] = [nextI, nextJ];
    }
  }
  return { pieces: new Float32Array(pieces.flat()), path, front };
}
