/**
 * Bolts by the growth rule of the Lightning strike scene (`fields/grid-growth.wgsl`): the channel holds the cloud's
 * potential, and cells beside it join with a chance that rises with the field across them (dielectric breakdown:
 * Niemeyer, Pietronero and Wiesmann, Phys. Rev. Lett. 52, 1033, 1984). Here on the CPU, on cells of 14 metres, because
 * the thunder needs every branch as a line, before the flash.
 */
import { draws } from './sound-tools';

/** Metres along a cell. */
const cell = 14;
/** How high the cloud's underside is above the flat ground, in metres; every bolt grows down from there. */
export const cloudBase = 1470;
const nx = 157,
  ny = cloudBase / cell;
/** The strongest tip waits 1 / `rate` rounds; `exponent` thins the branches out. */
const rate = 1.7;
const exponent = 2.5;

/**
 * Straight pieces in metres, x to the right of where the main stroke lands and y above the ground. `energy` is a metre's
 * against the main stroke's, whose is 1; `born` from 0 to 1 when it grew; `way` which branch it belongs to, 0 the main.
 */
export type BoltPiece = Readonly<{
  from: readonly [x: number, y: number];
  to: readonly [x: number, y: number];
  energy: number;
  born: number;
  way: number;
}>;

export function growBolt(seed: number): readonly BoltPiece[] {
  const random = draws(seed).even,
    total = nx * ny,
    potential = new Float64Array(total),
    grown = new Uint16Array(total),
    parent = new Int32Array(total).fill(-1);
  for (let k = 0; k < total; k++) {
    potential[k] = 1 - Math.floor(k / nx) / ny;
  }
  const edge = (i: number, j: number) => i < 0 || i >= nx || j < 0 || j >= ny;
  // The cloud above the first row and the ground under the last one hold 1 and 0; the sides let nothing through.
  const relax = (sweeps: number) => {
    for (let sweep = 0; sweep < 2 * sweeps; sweep++) {
      for (let j = 0; j < ny; j++) {
        for (let i = (j + sweep) & 1; i < nx; i += 2) {
          const k = j * nx + i;
          if (!grown[k]) {
            const around =
              potential[i ? k - 1 : k + 1] +
              potential[i < nx - 1 ? k + 1 : k - 1] +
              (j ? potential[k - nx] : 1) +
              (j < ny - 1 ? potential[k + nx] : 0);
            potential[k] += 1.8 * (around / 4 - potential[k]);
          }
        }
      }
    }
  };
  const start = Math.floor(nx * (0.35 + 0.3 * random()));
  let round = 1,
    landed = -1;
  grown[start] = round;
  potential[start] = 1;
  const cells = [start];
  relax(60);
  while (landed < 0 && round < 5000) {
    round++;
    relax(6);
    const waits = new Map<number, readonly [wait: number, from: number]>();
    const fields: (readonly [at: number, from: number, field: number])[] = [];
    const seen = new Set<number>();
    let peak = 0;
    for (const from of cells) {
      for (let q = 0; q < 9; q++) {
        const i = (from % nx) + (q % 3) - 1,
          j = Math.floor(from / nx) + Math.floor(q / 3) - 1,
          at = j * nx + i;
        if (edge(i, j) || grown[at] || seen.has(at)) {
          continue;
        }
        seen.add(at);
        let near = 0,
          least = 9,
          best = -1;
        for (let p = 0; p < 9; p++) {
          const u = i + (p % 3) - 1,
            v = j + Math.floor(p / 3) - 1,
            other = v * nx + u;
          if (!edge(u, v) && grown[other]) {
            near++;
            const far = Math.hypot(u - i, v - j) + 0.1 * random();
            if (far < least) {
              least = far;
              best = other;
            }
          }
        }
        // More grown neighbours: beside a branch, not ahead of one.
        if (near < 3) {
          const field =
            Math.max(0, 1 - potential[at]) / Math.hypot((best % nx) - i, Math.floor(best / nx) - j);
          fields.push([at, best, field]);
          peak = Math.max(peak, field);
        }
      }
    }
    for (const [at, from, field] of fields) {
      waits.set(at, [-Math.log(1 - random()) / (rate * (field / peak) ** exponent), from]);
    }
    for (const [at, [wait, from]] of waits) {
      let first = wait < 1;
      for (let q = 0; first && q < 25; q++) {
        first = (waits.get(at + (q % 5) - 2 + nx * (Math.floor(q / 5) - 2))?.[0] ?? 9) >= wait;
      }
      if (first) {
        grown[at] = round;
        parent[at] = from;
        potential[at] = 1;
        cells.push(at);
        if (at >= total - nx) {
          landed = at;
        }
      }
    }
  }
  // How much of the bolt hangs on each cell, and what goes on from it.
  const beyond = new Float64Array(total),
    next = new Map<number, number[]>(),
    struck = new Set<number>();
  for (const at of cells.toReversed()) {
    beyond[at]++;
    if (parent[at] >= 0) {
      beyond[parent[at]] += beyond[at];
      next.set(parent[at], [...(next.get(parent[at]) ?? []), at]);
    }
  }
  for (let at = landed; at >= 0; at = parent[at]) {
    struck.add(at);
  }
  // Anywhere in its cell, so that no branch keeps to the grid.
  const foot = cell * (landed % nx),
    places = new Map(
      cells.map((at) => [
        at,
        [
          cell * ((at % nx) + 0.8 * (random() - 0.5)) - foot,
          cell * (ny - Math.floor(at / nx) - 0.5 + 0.8 * (random() - 0.5)),
        ] as const,
      ]),
    );
  const pieces: BoltPiece[] = [];
  let way = 0;
  const walks: (readonly [start: number, root: number])[] = [[start, -1]];
  for (let walk = walks.pop(); walk; walk = walks.pop()) {
    const [first, root] = walk,
      main = root < 0,
      energy = main ? 1 : Math.sqrt(beyond[first] / cells.length);
    let from = main ? ([places.get(start)![0], cloudBase] as const) : places.get(root)!;
    for (let at: number | undefined = first; at !== undefined;) {
      const to = places.get(at)!;
      pieces.push({ from, to, energy, born: grown[at] / round, way });
      from = to;
      const ahead: number[] = (next.get(at) ?? []).toSorted(
          (a, b) => Number(struck.has(b)) - Number(struck.has(a)) || beyond[b] - beyond[a],
        ),
        here = at;
      at = main && !struck.has(ahead[0]) ? undefined : ahead[0];
      ahead.forEach((other) => other !== at && walks.push([other, here]));
    }
    if (main) {
      pieces.push({ from, to: [from[0], 0], energy, born: 1, way });
    }
    way++;
  }
  return pieces;
}
