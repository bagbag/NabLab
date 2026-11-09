// A CPU twin of the Ising sweep in fields/grid-spins.wgsl (same pcg3d stream, same checkerboard), and the exact
// statistics of a small periodic lattice by enumeration, for the checks in grid-spins.test.ts.

const u32 = (x: number) => x >>> 0;

/** pcg3d (Jarzynski and Olano 2020) on three u32 words. */
function pcg3d(x: number, y: number, z: number): [number, number, number] {
  let [a, b, c] = [
    u32(Math.imul(x, 1664525) + 1013904223),
    u32(Math.imul(y, 1664525) + 1013904223),
    u32(Math.imul(z, 1664525) + 1013904223),
  ];
  a = u32(a + Math.imul(b, c));
  b = u32(b + Math.imul(c, a));
  c = u32(c + Math.imul(a, b));
  [a, b, c] = [a ^ (a >>> 16), b ^ (b >>> 16), c ^ (c >>> 16)].map(u32) as [number, number, number];
  a = u32(a + Math.imul(b, c));
  b = u32(b + Math.imul(c, a));
  c = u32(c + Math.imul(a, b));
  return [a, b, c];
}

/** The kernel's uniform draws in [0, 1) for node (x, y) at a sweep count and stream. */
export function spinsDraw(
  x: number,
  y: number,
  count: number,
  stream: number,
  seed: number,
): [number, number, number] {
  const [a, b, c] = pcg3d(x, y, u32((count * 4 + stream) ^ Math.imul(seed, 2654435761)));
  return [(a >>> 8) / 2 ** 24, (b >>> 8) / 2 ** 24, (c >>> 8) / 2 ** 24];
}

/** ΔE of flipping spin s with neighbour sum `around` in field h (J = 1). */
export const isingFlipEnergy = (s: number, around: number, h: number) => 2 * s * (around + h);

/** One sweep (even half, then odd) of an n by n periodic lattice, in place; `sweep` is every node's count. */
export function isingSweep(
  spins: Int8Array,
  n: number,
  temperature: number,
  field: number,
  seed: number,
  sweep: number,
) {
  for (const half of [0, 1]) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if ((x + y) % 2 !== half) {
          continue;
        }
        const around =
          spins[y * n + ((x + n - 1) % n)] +
          spins[y * n + ((x + 1) % n)] +
          spins[((y + n - 1) % n) * n + x] +
          spins[((y + 1) % n) * n + x];
        const [accept] = spinsDraw(x, y, sweep, half, seed);
        if (accept < Math.exp(-isingFlipEnergy(spins[y * n + x], around, field) / temperature)) {
          spins[y * n + x] *= -1;
        }
      }
    }
  }
}

/** E of a lattice in J = 1 units: -Σ bonds s s' - h Σ s. */
export function isingEnergy(spins: ArrayLike<number>, n: number, field: number): number {
  let energy = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const s = spins[y * n + x];
      energy -= s * (spins[y * n + ((x + 1) % n)] + spins[((y + 1) % n) * n + x]) + field * s;
    }
  }
  return energy;
}

/** The exact Boltzmann weights of every state of the n by n lattice (bit k of a state is spin k, 1 is up). */
export function isingEnumerate(n: number, temperature: number, field: number) {
  const count = n * n,
    states = 2 ** count,
    energy = new Float64Array(states),
    magnetization = new Float64Array(states),
    weight = new Float64Array(states),
    spins = new Int8Array(count);
  let z = 0;
  for (let state = 0; state < states; state++) {
    for (let k = 0; k < count; k++) {
      spins[k] = (state >> k) & 1 ? 1 : -1;
    }
    energy[state] = isingEnergy(spins, n, field);
    magnetization[state] = spins.reduce((sum, s) => sum + s, 0);
    weight[state] = Math.exp(-energy[state] / temperature);
    z += weight[state];
  }
  const mean = (values: Float64Array, f: (x: number) => number = (x) => x) =>
    values.reduce((sum, v, state) => sum + (f(v) * weight[state]) / z, 0) / count;
  return {
    states,
    energy,
    weight,
    z,
    /** <E> per spin. */
    meanEnergy: mean(energy),
    /** <|M|> per spin. */
    meanAbsMagnetization: mean(magnetization, Math.abs),
  };
}
