/** What the pieces of the house are made of, in the order of their kinds; a pane that burst is `shards`. */
export const buildingKinds = ['concrete', 'brick', 'glass'] as const;
/** Metres across the ground that the grid stands for; the house stands in its middle, x to the right, y down the flat picture, z up. */
export const buildingView = Object.freeze({ width: 90, height: 54 });
export const buildingStoreys = 7;
/** The ground is counted by quarters for what is heard: a place in the middle of each, from the house's own, in metres. */
export const buildingQuarters = [
  [-3.25, -2.25],
  [3.25, -2.25],
  [-3.25, 2.25],
  [3.25, 2.25],
] as const;
/** The most joints a piece can have. */
export const buildingLinks = 12;
/** Pieces of a pane as it bursts. */
export const paneShards = 24;

type Vector = [number, number, number];
type Kind = 0 | 1 | 2;
/** A box of the house: its middle and half its size in metres. */
export type BuildingPiece = Readonly<{
  at: Vector;
  half: Vector;
  kind: Kind;
  /** -1 is the ground floor's slab, which never moves. */
  storey: number;
  /** Pieces cast or laid in one go hold together better: see `join`. */
  chunk: number;
  /** Which side is painted: 1 and 2 across y, 3 and 4 across x; 7 a wall between flats. */
  face: number;
  /** Its own chance, from 0 to 1. */
  seed: number;
}>;
export type BuildingJoint = Readonly<{ a: number; b: number; numbers: readonly number[] }>;

/** Over concrete's density: joints this stiff let the house bend some six times as far as a real one would. */
const stiffness = 250_000;
const materials = [
  { density: 1, stiff: 1 },
  { density: 0.75, stiff: 0.6 },
  { density: 0.6, stiff: 0.12 },
] as const;

/** An invented block of flats, 13 by 9 metres: columns every 4 m, slabs, brick fronts with windows. */
export function buildingPieces(storeys = buildingStoreys): readonly BuildingPiece[] {
  let state = 3;
  const chance = () => (state = (state * 16807) % 2147483647) / 2147483647,
    pieces: BuildingPiece[] = [],
    [long, deep] = [13, 9],
    add = (at: Vector, half: Vector, kind: Kind, storey: number, chunk = 0, face = 0) =>
      pieces.push({
        at: [at[0] - (long - 1) / 2, at[1] - (deep - 1) / 2, at[2]],
        half,
        kind,
        storey,
        chunk,
        face,
        seed: chance(),
      }),
    /** A row of wall round the house, `half` as high. */
    round = (z: number, half: number, storey: number, kind: (along: number) => Kind, chunk: number) => {
      for (let x = 0; x < long; x++) {
        add([x, -0.4, z], [0.5, 0.1, half], kind(x), storey, chunk && chunk + (x >> 1), 1);
        add([x, deep - 0.6, z], [0.5, 0.1, half], kind(x), storey, chunk && chunk + (x >> 1), 2);
      }
      for (let y = 0; y < deep; y++) {
        const low = y === 0 ? -0.3 : y - 0.5,
          high = y === deep - 1 ? deep - 0.7 : y + 0.5;
        for (const [x, face] of [
          [-0.4, 3],
          [long - 0.6, 4],
        ]) {
          add(
            [x, (low + high) / 2, z],
            [0.1, (high - low) / 2, half],
            kind(y),
            storey,
            chunk && chunk + 100 + (y >> 1),
            face,
          );
        }
      }
    };
  for (let x = 0; x < long; x++) {
    for (let y = 0; y < deep; y++) {
      add([x, y, -0.15], [0.5, 0.5, 0.15], 0, -1);
    }
  }
  for (let storey = 0; storey < storeys; storey++) {
    const floor = 3 * storey;
    for (let x = 0; x < long; x++) {
      for (let y = 0; y < deep; y++) {
        add([x, y, floor + 2.85], [0.5, 0.5, 0.15], 0, storey, 1 + (x >> 1) + 8 * (y >> 1));
        for (let k = 0; x % 4 === 0 && y % 4 === 0 && k < 3; k++) {
          add([x, y, floor + 0.45 + 0.9 * k], [0.25, 0.25, 0.45], 0, storey, 200 + x + 20 * y);
        }
      }
    }
    for (let k = 0; k < 3; k++) {
      const z = floor + 0.45 + 0.9 * k;
      // Shop windows below, two windows between two columns above.
      round(z, 0.45, storey, (along) => ((storey ? k > 0 && along % 2 === 1 : along % 4 !== 0) ? 2 : 1), 600);
      // A wall between the flats, with doors.
      for (let x = 1; x < long - 1; x += 2) {
        add([x, 4, z], [0.5, 0.08, 0.45], 1, storey, 900 + (x >> 1), 7);
      }
    }
  }
  round(3 * storeys + 0.3, 0.3, storeys, () => 1, 0);
  // The panes last: their shards are drawn from there on.
  return pieces.sort((a, b) => Number(a.kind === 2) - Number(b.kind === 2));
}

/** The joints between pieces that touch, each with 28 numbers as `Bond` in fields/building.wgsl has them. */
export function buildingJoints(pieces: readonly BuildingPiece[]): readonly BuildingJoint[] {
  const joints: BuildingJoint[] = [];
  let state = 5;
  const chance = () => (state = (state * 16807) % 2147483647) / 2147483647;
  pieces.forEach((a, i) => {
    pieces.forEach((b, j) => {
      const fixed = a.storey < 0 && b.storey < 0;
      if (i === j || fixed || a.at.some((x, k) => Math.abs(x - b.at[k]) > 1.6)) {
        return;
      }
      for (let n = 0; n < 3; n++) {
        if (Math.abs(a.at[n] + a.half[n] - b.at[n] + b.half[n]) > 1e-3) {
          continue;
        }
        const [u, v] = [0, 1, 2].filter((k) => k !== n),
          spot: Vector = [0, 0, 0],
          size: Vector = [0, 0, 0];
        spot[n] = a.at[n] + a.half[n];
        for (const k of [u, v]) {
          const low = Math.max(a.at[k] - a.half[k], b.at[k] - b.half[k]),
            high = Math.min(a.at[k] + a.half[k], b.at[k] + b.half[k]);
          spot[k] = (low + high) / 2;
          size[k] = high - low;
        }
        if (size[u] < 0.04 || size[v] < 0.04) {
          continue;
        }
        const area = size[u] * size[v],
          stiff =
            (stiffness * Math.min(materials[a.kind].stiff, materials[b.kind].stiff)) /
            Math.abs(a.at[n] - b.at[n]),
          bends: Vector = [0, 0, 0],
          bears: Vector = [0, 0, 0],
          axis: Vector = [0, 0, 0];
        // Second moments of the joint's area about its two ways across, and of both about its axis.
        bends[u] = (size[u] * size[v] ** 3) / 12;
        bends[v] = (size[v] * size[u] ** 3) / 12;
        bends[n] = bends[u] + bends[v];
        bears[u] = size[v] / 2 / bends[u];
        bears[v] = size[u] / 2 / bends[v];
        bears[n] = Math.max(size[u], size[v]) / 2 / bends[n];
        axis[n] = 1;
        const together = a.chunk && a.chunk === b.chunk && a.storey === b.storey;
        joints.push({
          a: i,
          b: j,
          numbers: [
            ...spot.map((x, k) => x - a.at[k]),
            0,
            ...spot.map((x, k) => x - b.at[k]),
            0,
            ...axis,
            stiff * area,
            ...bends.map((x, k) => stiff * x * (k === n ? 0.35 : 1)),
            0.35 * stiff * area,
            ...bears,
            area,
            0,
            0,
            0,
            0,
            1,
            0,
            // How well it was made; what was cast in one go is stronger.
            (0.8 + 0.4 * chance()) * (together ? 2.5 : 1),
            0,
          ],
        });
      }
    });
  });
  return joints;
}

/** Mass over concrete's density. */
export const pieceMass = ({ half: [x, y, z], kind }: BuildingPiece) =>
  8 * x * y * z * materials[kind].density;
