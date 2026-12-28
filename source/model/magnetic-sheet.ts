// The magnet scenes' field (runtime/grid-solvers/magnets.ts) worked out on the processor, with two things more: coils that
// carry current, and iron that saturates. Everything is flat and goes on without end into the picture.
//
// The potential is A = A_magnets + A_added. The magnets' part is a formula, so magnets may turn without touching the grid;
// iron and coils stay where they are on it, and the grid holds what they add:
//   -div(ν grad A_added) = μ0 J + div((ν - 1) grad A_magnets),   ν = 1/μ, 1 outside iron.
// The solve is that of fields/poisson-solve.wgsl, conjugate gradients with a V-cycle of halved grids, but for three things: the
// sweeps on the way up take the colours in the opposite order, what halved grids find counts 1.8 times (`lift`), and steel
// needs rounds of Newton's method, with one 1/μ for what is out of balance and a stiffer one for the step.
// Coils on an open sheet: the rim ends some two table units out and holds A at 0 there, which weakens their field far off.
// Lengths are table units (the sheet is 2 high, its middle at 0), B is in tesla, A in tesla times table units.

const mu0 = 4e-7 * Math.PI;

/**
 * Field strength (A/m) that a lamination of M400-50A needs for a flux density of 0, 0.1, 0.2 ... 1.8 T: Cogent, "Electrical
 * Steel Non Oriented Fully Processed", typical peak values at 50 Hz.
 */
const steel = [
  0, 40.1, 52.5, 60.8, 68.1, 75.2, 82.5, 90.4, 99.3, 110, 125, 146, 181, 251, 443, 1110, 2900, 6020, 10600,
];
/** 1/μ of that steel at B² = 0, 0.05 ... 8 T². Beyond the table it nears its limit as the last two values foretell. */
export const steelTable = Float32Array.from({ length: 161 }, (_, k) => {
  const b = Math.sqrt(k / 20);
  if (b < 0.1) {
    return (mu0 * steel[1]) / 0.1;
  }
  if (b < 1.8) {
    const at = Math.floor(b * 10 + 1e-9),
      share = b * 10 - at;
    return (mu0 * (steel[at] * (1 - share) + steel[at + 1] * share)) / b;
  }
  const slope = 0.1 / (1 / steel[17] - 1 / steel[18]),
    limit = 1.8 + slope / steel[18];
  let h = steel[18];
  for (let round = 0; round < 60; round++) {
    h += 0.5 * (Math.max(steel[18], (b - limit + slope / h) / mu0) - h);
  }
  return Math.min(1, (mu0 * h) / b);
});

/** 1/μ at a squared flux density. */
export function steelReluctivity(square: number): number {
  if (square >= 8) {
    // Full: what is added goes through as if through air.
    return 1 - ((1 - steelTable[160]) * Math.sqrt(8)) / Math.sqrt(square);
  }
  const at = square * 20,
    k = Math.floor(at);
  return steelTable[k] + (at - k) * (steelTable[k + 1] - steelTable[k]);
}

/**
 * The magnets on a sheet: their own potential at each node, and how it rises along the face to the right and below, less what
 * their magnetism makes of it there (B - M, which is what drives the iron).
 */
export type SheetMagnets = Readonly<{
  potential: Float32Array;
  rise: readonly [Float32Array, Float32Array];
}>;

export type SheetParts = Readonly<{
  /** Cells over the sheet's height. */
  cells: number;
  /** Metres in a table unit. */
  metres: number;
  /** Nothing holds the field together, so the rim's cells grow outwards and stand in for the open. */
  open?: true;
  /** How deep a point lies inside iron, negative outside. */
  iron: (x: number, y: number) => number;
  /** 1/μ of the iron where nothing saturates; without it the steel's own curve holds. */
  reluctivity?: number;
  /** Where each coil's wires go into the picture (1), come out of it (-1), or are not (0). */
  coils: readonly ((x: number, y: number) => number)[];
}>;

/** What the rim adds on each side, and by how much each of its cells is larger than the one before on an open sheet. */
const rim = 16,
  /** Halved grids answer too weakly by about this. */
  lift = 1.8,
  /** A cell that once stiffened gives way no faster than to this share a round, or full iron would swing to and fro. */
  caution = 0.3,
  /** The share of each round's step that is taken: at the knee of the curve whole steps swing between two fields for ever. */
  stride = 0.7;

type Level = {
  readonly nx: number;
  readonly right: Float32Array;
  readonly below: Float32Array;
  readonly ground: Float32Array;
  readonly phi: Float32Array;
  readonly f: Float32Array;
};

export function createSheet({ cells, metres, open, iron, reluctivity, coils }: SheetParts) {
  const nx = cells + 2 * rim,
    growth = open ? 1.15 : 1,
    n = nx * nx,
    h = 2 / cells,
    place = (i: number) => (i - (nx - 1) / 2) * h,
    each = (visit: (x: number, y: number, i: number) => void) => {
      for (let j = 0; j < nx; j++) {
        for (let i = 0; i < nx; i++) {
          visit(place(i), place(j), j * nx + i);
        }
      }
    },
    width = (i: number) => growth ** Math.max(0, rim - i, i - (nx - 1 - rim));
  /** The share of iron in the face to the right of and below each node, on four lines across it. */
  const shares = [new Float32Array(4 * n), new Float32Array(4 * n)],
    geometry = [new Float32Array(n), new Float32Array(n)],
    soaked = [new Uint8Array(n), new Uint8Array(n)];
  each((x, y, i) => {
    const [column, row] = [i % nx, Math.floor(i / nx)];
    [
      [1, 0],
      [0, 1],
    ].forEach(([dx, dy], way) => {
      if (column + dx >= nx || row + dy >= nx) {
        return;
      }
      const [along, across] = way ? [row, column] : [column, row];
      geometry[way][i] = (2 * width(across)) / (width(along) + width(along + 1));
      for (let k = 0; k < 4; k++) {
        const t = ((k - 1.5) / 4) * h,
          a = iron(x + dy * t, y + dx * t),
          b = iron(x + dx * h + dy * t, y + dy * h + dx * t),
          [low, high] = [Math.min(a, b), Math.max(a, b)],
          share = low >= 0 ? 1 : high <= 0 ? 0 : high / (high - low);
        shares[way][4 * i + k] = share;
        soaked[way][i] ||= Number(share > 0);
      }
    });
  });
  /** Each coil as current through every cell, 1 A into the picture and 1 A out: sixteen points a cell. */
  const wires = coils.map((coil) => {
    const field = new Float32Array(n);
    each((x, y, i) => {
      for (let k = 0; k < 16; k++) {
        field[i] += coil(x + (((k % 4) - 1.5) / 4) * h, y + ((Math.floor(k / 4) - 1.5) / 4) * h);
      }
    });
    for (const sign of [1, -1]) {
      const total = field.reduce((sum, value) => sum + Math.max(0, sign * value), 0);
      field.forEach((value, i) => (field[i] = sign * value > 0 ? value / total : value));
    }
    return field;
  });

  const levels: Level[] = [];
  for (let size = nx; ; size = Math.ceil(size / 2)) {
    const array = () => new Float32Array(size * size);
    levels.push({ nx: size, right: array(), below: array(), ground: array(), phi: array(), f: array() });
    if (size <= 8) {
      break;
    }
  }
  const [fine] = levels,
    added = new Float32Array(n),
    residual = fine.f,
    z = fine.phi,
    p = new Float32Array(n),
    ap = new Float32Array(n),
    /** 1/μ in each cell between four nodes, as last worked out. */
    nu = new Float32Array(n).fill(reluctivity ?? steelTable[0]),
    /** What one more tesla asks for: this along x and y in place of 1/μ makes each round a Newton step. */
    stiff = [nu.slice(), nu.slice()],
    truly = [new Float32Array(n), new Float32Array(n)],
    taken = reluctivity === undefined ? stride : 1;
  const held = ({ nx: size }: Level, i: number) =>
    size === nx && (i % size === 0 || i % size === size - 1 || i < size || i >= size * (size - 1));

  const relax = (level: Level, color: number) => {
    const { nx: size, right, below, ground, phi, f } = level,
      // The finest level's outermost nodes are held; on halved ones the held edge has become one more way to 0.
      edge = size === nx ? 1 : 0;
    for (let j = edge; j < size - edge; j++) {
      for (let i = edge + ((j + edge + color) & 1); i < size - edge; i += 2) {
        const at = j * size + i,
          l = i ? right[at - 1] : 0,
          r = right[at],
          u = j ? below[at - size] : 0,
          d = below[at],
          sum = l + r + u + d + ground[at];
        if (sum > 0) {
          phi[at] =
            (f[at] +
              (i ? l * phi[at - 1] : 0) +
              (i < size - 1 ? r * phi[at + 1] : 0) +
              (j ? u * phi[at - size] : 0) +
              (j < size - 1 ? d * phi[at + size] : 0)) /
            sum;
        }
      }
    }
  };
  const apply = (level: Level, v: Float32Array, at: number) => {
    const { nx: size, right, below, ground } = level,
      i = at % size;
    let sum = ground[at] * v[at];
    if (i) {
      sum += right[at - 1] * (v[at] - v[at - 1]);
    }
    if (i < size - 1) {
      sum += right[at] * (v[at] - v[at + 1]);
    }
    if (at >= size) {
      sum += below[at - size] * (v[at] - v[at - size]);
    }
    if (at < size * (size - 1)) {
      sum += below[at] * (v[at] - v[at + size]);
    }
    return sum;
  };
  const coarsen = () => {
    for (let k = 1; k < levels.length; k++) {
      const [from, to] = [levels[k - 1], levels[k]];
      to.right.fill(0);
      to.below.fill(0);
      to.ground.fill(0);
      for (let at = 0; at < from.nx ** 2; at++) {
        const i = at % from.nx,
          j = (at - i) / from.nx,
          into = (j >> 1) * to.nx + (i >> 1),
          fixed = held(from, at);
        if (!fixed) {
          to.ground[into] += from.ground[at];
        }
        for (const [value, next, inside, coarse] of [
          [from.right[at], at + 1, !(i & 1), to.right],
          [from.below[at], at + from.nx, !(j & 1), to.below],
        ] as const) {
          if (!value) {
            continue;
          }
          const other = held(from, next);
          if (fixed !== other) {
            const free = fixed ? next : at;
            to.ground[(Math.floor(free / from.nx) >> 1) * to.nx + ((free % from.nx) >> 1)] += value;
          } else if (!fixed && !inside) {
            coarse[into] += value;
          }
        }
      }
    }
  };
  const cycle = (k: number): void => {
    const level = levels[k],
      sweeps = k === levels.length - 1 ? 50 : 2;
    for (let sweep = 0; sweep < sweeps; sweep++) {
      relax(level, 0);
      relax(level, 1);
    }
    if (k === levels.length - 1) {
      return;
    }
    const coarse = levels[k + 1],
      size = level.nx;
    coarse.f.fill(0);
    coarse.phi.fill(0);
    for (let at = 0; at < size * size; at++) {
      if (!held(level, at)) {
        coarse.f[(Math.floor(at / size) >> 1) * coarse.nx + ((at % size) >> 1)] +=
          level.f[at] - apply(level, level.phi, at);
      }
    }
    cycle(k + 1);
    for (let at = 0; at < size * size; at++) {
      if (!held(level, at)) {
        level.phi[at] += lift * coarse.phi[(Math.floor(at / size) >> 1) * coarse.nx + ((at % size) >> 1)];
      }
    }
    for (let sweep = 0; sweep < 2; sweep++) {
      relax(level, 1);
      relax(level, 0);
    }
  };
  const dot = (a: Float32Array, b: Float32Array) => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += a[i] * b[i];
    }
    return sum;
  };

  let { potential: magnets, rise: drive }: SheetMagnets = {
    potential: new Float32Array(n),
    rise: [new Float32Array(n), new Float32Array(n)],
  };

  /** 1/μ of the steel in the field as it is now, and how much harder more field across x or y would be. */
  function saturate() {
    if (reluctivity !== undefined) {
      return;
    }
    for (let j = rim; j < nx - 1 - rim; j++) {
      for (let i = rim; i < nx - 1 - rim; i++) {
        const at = j * nx + i;
        if (!(soaked[0][at] || soaked[0][at + nx])) {
          continue;
        }
        const total = (k: number) => added[k] + magnets[k],
          gx = (total(at + 1) - total(at) + total(at + nx + 1) - total(at + nx)) / (2 * h),
          gy = (total(at + nx) - total(at) + total(at + nx + 1) - total(at + 1)) / (2 * h),
          square = gx * gx + gy * gy,
          k = Math.min(Math.floor(square * 20), 159),
          slope = 40 * (steelTable[k + 1] - steelTable[k]);
        nu[at] = steelReluctivity(square);
        stiff[0][at] = Math.max(caution * stiff[0][at], Math.min(1, nu[at] + slope * gx * gx));
        stiff[1][at] = Math.max(caution * stiff[1][at], Math.min(1, nu[at] + slope * gy * gy));
      }
    }
  }
  /** The conductance of every face, from 1/μ in the cells on its two sides. */
  function faces(out: Float32Array, way: number, value: Float32Array) {
    const beside = way ? 1 : nx;
    for (let at = 0; at < n; at++) {
      let mean = 1;
      if (soaked[way][at]) {
        mean = 0;
        for (let k = 0; k < 4; k++) {
          const share = shares[way][4 * at + k];
          mean += 0.25 / (1 - share + share / value[k < 2 ? at - beside : at]);
        }
      }
      out[at] = geometry[way][at] * mean;
    }
  }

  return {
    nx,
    cell: h,
    each,
    added,
    setMagnets(next: SheetMagnets) {
      ({ potential: magnets, rise: drive } = next);
    },
    /**
     * `rounds` times: what the steel lets through in the last field, then `steps` towards the field in which all of it
     * balances. Returns what was out of balance before the last round, as a share of what drives the field.
     */
    solve(ampereTurns: readonly number[], rounds = 1, steps = 4) {
      let error = 0;
      for (let round = 0; round < rounds; round++) {
        saturate();
        [fine.right, fine.below].forEach((out, way) => {
          faces(truly[way], way, nu);
          faces(out, way, stiff[way]);
        });
        coarsen();
        /** What pushes through a face: 1/μ of the whole field, less the magnets' own, which balances by itself. */
        const through = (way: number, at: number, next: number) =>
          truly[way][at] * (added[next] - added[at] + drive[way][at]) - geometry[way][at] * drive[way][at];
        let size = 0,
          out = 0;
        for (let at = 0; at < n; at++) {
          residual[at] = 0;
          if (held(fine, at)) {
            continue;
          }
          for (let k = 0; k < wires.length; k++) {
            residual[at] += (mu0 / metres) * ampereTurns[k] * wires[k][at];
          }
          const own =
            truly[0][at] * drive[0][at] -
            geometry[0][at] * drive[0][at] -
            truly[0][at - 1] * drive[0][at - 1] +
            geometry[0][at - 1] * drive[0][at - 1] +
            truly[1][at] * drive[1][at] -
            geometry[1][at] * drive[1][at] -
            truly[1][at - nx] * drive[1][at - nx] +
            geometry[1][at - nx] * drive[1][at - nx];
          size += (residual[at] + own) ** 2;
          residual[at] +=
            through(0, at, at + 1) -
            through(0, at - 1, at) +
            through(1, at, at + nx) -
            through(1, at - nx, at);
          out += residual[at] ** 2;
        }
        error = Math.sqrt(out / (size || 1));
        z.fill(0);
        cycle(0);
        p.set(z);
        let rz = dot(residual, z);
        for (let step = 0; step < steps && rz > 0; step++) {
          for (let at = 0; at < n; at++) {
            ap[at] = held(fine, at) ? 0 : apply(fine, p, at);
          }
          const alpha = rz / dot(p, ap);
          for (let at = 0; at < n; at++) {
            added[at] += taken * alpha * p[at];
            residual[at] -= alpha * ap[at];
          }
          if (step === steps - 1) {
            break;
          }
          z.fill(0);
          cycle(0);
          const next = dot(residual, z);
          for (let at = 0; at < n; at++) {
            p[at] = z[at] + (next / rz) * p[at];
          }
          rz = next;
        }
      }
      return error;
    },
    /** The energy set free, per metre of depth, as the magnets change by `change` while the currents stay as they are, J/m. */
    freed(change: SheetMagnets, ampereTurns: readonly number[]) {
      let sum = 0;
      for (let at = 0; at < n; at++) {
        if (held(fine, at)) {
          continue;
        }
        for (const [way, next] of [
          [0, at + 1],
          [1, at + nx],
        ]) {
          const across = added[next] - added[at] + drive[way][at];
          sum -= (truly[way][at] - geometry[way][at]) * across * change.rise[way][at];
        }
        for (let k = 0; k < wires.length; k++) {
          sum += (mu0 / metres) * ampereTurns[k] * wires[k][at] * change.potential[at];
        }
      }
      return (sum * metres * metres) / mu0;
    },
    /** What the grid adds to A at a point, straight between nodes. */
    addedAt(x: number, y: number) {
      const u = x / h + (nx - 1) / 2,
        v = y / h + (nx - 1) / 2,
        i = Math.floor(u),
        j = Math.floor(v),
        at = j * nx + i,
        s = u - i,
        t = v - j;
      return (
        (1 - t) * ((1 - s) * added[at] + s * added[at + 1]) +
        t * ((1 - s) * added[at + nx] + s * added[at + nx + 1])
      );
    },
    /** The flux a coil of one turn catches in each metre of depth, Wb/m. */
    flux: (coil: number) => metres * (dot(wires[coil], added) + dot(wires[coil], magnets)),
  };
}
export type MagneticSheet = ReturnType<typeof createSheet>;
