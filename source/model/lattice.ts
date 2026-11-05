/** Node (x, y) of the grid sits at world ((i0 + x) * h, (j0 + y) * h), so a node's place never depends on the camera. */
export type Lattice = Readonly<{ i0: number; j0: number; nx: number; ny: number; h: number }>;

/** The scene square with n nodes per side, endpoints included. */
export function squareLattice(n: number): Lattice {
  return { i0: 0, j0: 0, nx: n, ny: n, h: 1 / (n - 1) };
}
