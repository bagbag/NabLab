import type { CompositionFrame } from '../composition';

/** Node (x, y) of the grid sits at world ((i0 + x) * h, (j0 + y) * h), so a node's place never depends on the camera. */
export type Lattice = Readonly<{ i0: number; j0: number; nx: number; ny: number; h: number }>;

/** The scene square with n nodes per side, endpoints included. */
export function squareLattice(n: number): Lattice {
  return { i0: 0, j0: 0, nx: n, ny: n, h: 1 / (n - 1) };
}

/**
 * Maps the unit square onto the lattice's extent. Square lattices only: the GPU programs still address nodes as
 * `n` per side, and a non-square lattice would be read wrongly rather than refused.
 */
export function latticeUnitFrame(lattice: Lattice): CompositionFrame {
  if (lattice.nx !== lattice.ny) {
    throw Error('Only square lattices are supported by the GPU programs');
  }
  const size = (lattice.nx - 1) * lattice.h;
  return { x: lattice.i0 * lattice.h + size / 2, y: lattice.j0 * lattice.h + size / 2, size, rotation: 0 };
}
