/**
 * A tokamak seen in its cross-section: where the hot gas sits, which shape it takes and how hot it is. SI units, keV for
 * temperatures; `flux` is per radian, so B = (-dflux/dz, dflux/dr) / r.
 *
 * The gas has next to no mass, so its forces balance at every moment (Grad-Shafranov equation, solved anew each step). What
 * takes time is the current that a move of the gas drives in the steel vessel: only as fast as that dies out can the gas drift.
 */
const mu0 = 4e-7 * Math.PI,
  keV = 1.602e-16,
  /** Cells across and up. */
  across = 64,
  up = 128,
  column = up + 1,
  nodes = (across + 1) * column;

export type Ring = Readonly<{ r: number; z: number }>;
export type Machine = Readonly<{
  /** The part of the cross-section that is solved: it holds all of the first wall. */
  box: Readonly<{ left: number; right: number; bottom: number; top: number }>;
  /** Corners of the first wall, in order. */
  wall: readonly Ring[];
  /** Middles of the vessel's pieces, in order, each with its resistivity over its thickness, ohms. */
  vessel: readonly (Ring & Readonly<{ sheet: number }>)[];
  coils: readonly Ring[];
  /** Field of the D-shaped coils times the distance from the axis, T m: what their current makes. */
  round: number;
  /** A field that nothing here makes, for checks. */
  given?: (r: number, z: number) => number;
}>;

/** Flux per radian at (r, z) of 1 A in a ring at (a, h), never closer than `near` to its wire. */
export function ringFlux(r: number, z: number, a: number, h: number, near = 0): number {
  const across2 = (r + a) ** 2 + (z - h) ** 2,
    gap = Math.max((r - a) ** 2 + (z - h) ** 2, near ** 2) / across2;
  // Both complete elliptic integrals by the arithmetic-geometric mean.
  let mean = 1,
    other = Math.sqrt(gap),
    sum = (1 - gap) / 2,
    weight = 1;
  for (let turn = 0; turn < 6; turn++) {
    const half = (mean - other) / 2;
    [mean, other] = [(mean + other) / 2, Math.sqrt(mean * other)];
    sum += weight * half ** 2;
    weight *= 2;
  }
  const first = Math.PI / 2 / mean,
    second = first * (1 - sum);
  return (mu0 / (2 * Math.PI)) * Math.sqrt(across2) * ((1 - (1 - gap) / 2) * first - second);
}

/** Solves d/dr (1/r dflux/dr) r + d²flux/dz² = source inside a box whose edge already holds the flux. */
export function createFluxSolve({ left, right, bottom, top }: Machine['box']) {
  const dr = (right - left) / across,
    dz = (top - bottom) / up,
    radius = (i: number) => left + i * dr,
    long = 2 * up,
    cos = Float64Array.from({ length: up }, (_, k) => Math.cos((Math.PI * k) / up)),
    sin = Float64Array.from({ length: up }, (_, k) => Math.sin((Math.PI * k) / up)),
    re = new Float64Array(long),
    im = new Float64Array(long),
    waves = new Float64Array(nodes),
    carry = new Float64Array(nodes);
  /** Sine sums of two columns at once: an odd row has a purely imaginary transform. */
  function sines(from: Float64Array, a: number, b: number, to: Float64Array, scale: number) {
    re.fill(0);
    im.fill(0);
    for (let j = 1; j < up; j++) {
      re[j] = from[a + j];
      re[long - j] = -from[a + j];
      im[j] = from[b + j];
      im[long - j] = -from[b + j];
    }
    for (let i = 1, j = 0; i < long; i++) {
      let bit = long >> 1;
      for (; j & bit; bit >>= 1) {
        j ^= bit;
      }
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= long; size *= 2) {
      const half = size / 2,
        stride = long / size;
      for (let start = 0; start < long; start += size) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * stride],
            s = -sin[k * stride],
            p = start + k,
            q = p + half,
            x = re[q] * c - im[q] * s,
            y = re[q] * s + im[q] * c;
          re[q] = re[p] - x;
          im[q] = im[p] - y;
          re[p] += x;
          im[p] += y;
        }
      }
    }
    for (let j = 1; j < up; j++) {
      to[b + j] = (scale * re[j]) / 2;
      to[a + j] = (-scale * im[j]) / 2;
    }
  }
  const inner = (i: number) => radius(i) / radius(i - 0.5) / dr ** 2,
    outer = (i: number) => radius(i) / radius(i + 0.5) / dr ** 2,
    pivots = new Float64Array(nodes);
  for (let i = 1; i < across; i++) {
    for (let m = 1; m < up; m++) {
      const middle = -inner(i) - outer(i) - (2 - 2 * Math.cos((Math.PI * m) / up)) / dz ** 2,
        before = i > 1 ? inner(i) * outer(i - 1) * pivots[(i - 1) * column + m] : 0;
      pivots[i * column + m] = 1 / (middle - before);
    }
  }
  return {
    dr,
    dz,
    radius,
    height: (j: number) => bottom + j * dz,
    solve(source: Float64Array, flux: Float64Array) {
      for (let i = 1; i < across; i++) {
        const at = i * column;
        for (let j = 1; j < up; j++) {
          carry[at + j] = source[at + j];
        }
        carry[at + 1] -= flux[at] / dz ** 2;
        carry[at + up - 1] -= flux[at + up] / dz ** 2;
        if (i === 1) {
          for (let j = 1; j < up; j++) {
            carry[at + j] -= inner(1) * flux[j];
          }
        }
        if (i === across - 1) {
          for (let j = 1; j < up; j++) {
            carry[at + j] -= outer(i) * flux[at + column + j];
          }
        }
      }
      // The last one has no partner: column 0 is the edge and stays out of it.
      for (let i = 1; i < across; i += 2) {
        sines(carry, i * column, ((i + 1) % across) * column, waves, 1);
      }
      for (let i = 1; i < across; i++) {
        const at = i * column,
          k = i > 1 ? inner(i) : 0;
        for (let m = 1; m < up; m++) {
          waves[at + m] = (waves[at + m] - k * waves[at - column + m]) * pivots[at + m];
        }
      }
      for (let i = across - 2; i > 0; i--) {
        const at = i * column,
          k = outer(i);
        for (let m = 1; m < up; m++) {
          waves[at + m] -= k * pivots[at + m] * waves[at + column + m];
        }
      }
      for (let i = 1; i < across; i += 2) {
        sines(waves, i * column, ((i + 1) % across) * column, carry, 2 / up);
      }
      for (let i = 1; i < across; i++) {
        for (let j = 1; j < up; j++) {
          flux[i * column + j] = carry[i * column + j];
        }
      }
    },
  };
}

/** Shells of equal width in the root of the volume they enclose, from the middle out. */
export const shells = 32;
/** How often a second everything is solved again. */
export const stepSeconds = 1 / 60;

export type TokamakState = {
  /** Middle of the gas, metres: the one place where the field has no part in this plane. */
  r: number;
  z: number;
  /** Ampere round the ring, and in each coil and each piece of the vessel. */
  current: number;
  coils: Float64Array;
  vessel: Float64Array;
  /** Flux through each piece of the vessel, Wb: only its resistance changes it. */
  linked: Float64Array;
  /** keV in each shell, electrons and nuclei alike. */
  heat: Float64Array;
  /** Metal from the wall for each electron. */
  metal: number;
  /** °C in the layers of each patch of the first wall, `tileLayers` of them from its face inwards. */
  tiles: Float64Array;
  /** Flux per radian on the grid, of the gas alone and of all together. */
  own: Float64Array;
  flux: Float64Array;
  /** Ampere in each cell. */
  cells: Float64Array;
  seen: Reading;
};
export type Reading = {
  /** Flux in the middle and on the last closed surface. */
  middle: number;
  edge: number;
  /** The gas ends at a crossing of the field, not at the wall. */
  crossing: Ring | undefined;
  volume: number;
  /** Turns the long way round for each turn the short way, near the edge. */
  safety: number;
  /** J in the gas; W that reach the wall, that light takes, and that the current itself heats with. */
  energy: number;
  lost: number;
  light: number;
  ohmic: number;
  /** Poloidal beta, inductance and height over width, as the textbooks define them. */
  beta: number;
  inductance: number;
  tall: number;
  /** Tesla that the balance of the forces misses still, sideways and upwards. */
  missing: readonly [number, number];
  /** The steel no longer holds it: it moves at the speed limit. */
  loose: boolean;
  /** Where the gas lies on the wall itself, and W that go in there: the divertor's own are not counted. */
  contact: Ring;
  touching: number;
  /** N upwards on the vessel with all in it. */
  push: number;
  /** Gone out: too little current or room is left for a ring. */
  out: boolean;
};
export type Drive = Readonly<{
  /** Ampere wanted in each coil. */
  coils: ArrayLike<number>;
  /** W from outside, and ampere wanted round the ring. */
  watts: number;
  current?: number;
  /** The gas keeps its temperature and current: for checks. */
  frozen?: boolean;
}>;

/** Set: electrons in a cubic metre, the same everywhere. */
export const density = 0.8e20;
const /**
   * Set: how easily heat crosses the field, m²/s at 1 keV and 10 MA. It grows as the temperature to the power 1.5, as small
   * eddies make it (gyro-Bohm), and falls with the current as measured (test/tokamak.test.ts compares with the ITER scaling).
   */
  leak = 0.1,
  /** Set: keV where the gas ends, free and at the wall. */
  rim = { free: 0.15, touching: 0.03 },
  /** Set: below this safety factor the ring kinks and its heat is out within milliseconds. */
  kink = 2,
  kinked = 60,
  /** Set: seconds in which a coil follows, in which the metal leaves, and m/s at most. */
  supply = 0.08,
  cleaning = 6,
  fastest = 30,
  /** Set: volts round the ring that the middle coil can give. */
  mostVolts = 6,
  /** Set: metres over which the heat outside the last closed surface falls off. */
  fringe = 0.025,
  /** Set: metal atoms that stay in the gas for each joule on the wall itself (the divertor keeps its own). */
  sputter = 2.5e11,
  /**
   * Set: a centimetre of tungsten in layers of so many metres, thin at its face, where a short blow stays; W/(m K) and J/(m³ K) of hot
   * tungsten, and W/(m² K) into the water behind it. It melts at 3422 °C: no face gets hotter, and what melts is left out.
   */
  tile = {
    layers: [2e-4, 4e-4, 8e-4, 1.6e-3, 3e-3, 4e-3],
    conducts: 110,
    holds: 2.8e6,
    cools: 3e4,
    melts: 3422,
    water: 100,
  };
export const tileLayers = tile.layers.length;
/** Set: cubic metres below which no ring is left. */
const smallest = 25;
/** W m³ that each metal atom shines with for each electron, by keV: set, of the order of tungsten's. */
const shine = (warmth: number) => 3e-31 / (1 + (warmth / 3) ** 2) + 3e-32;

export type Tokamak = ReturnType<typeof createTokamak>;

export function createTokamak(machine: Machine) {
  const grid = createFluxSolve(machine.box),
    { dr, dz, radius, height } = grid,
    { coils, vessel, round } = machine,
    { box } = machine,
    cell = dr * dz,
    rings = [...coils, ...vessel],
    first = coils.length,
    pieces = vessel.length,
    spread = Math.hypot(dr, dz),
    /** Flux of 1 A in each ring on the whole grid. */
    tables = rings.map((ring) => {
      const table = new Float64Array(nodes);
      for (let i = 0; i <= across; i++) {
        for (let j = 0; j <= up; j++) {
          table[i * column + j] = ringFlux(radius(i), height(j), ring.r, ring.z, spread);
        }
      }
      return table;
    }),
    given = new Float64Array(nodes),
    lengths = vessel.map((one, k) => {
      const before = vessel[(k + pieces - 1) % pieces],
        after = vessel[(k + 1) % pieces];
      return Math.hypot(after.r - before.r, after.z - before.z) / 2;
    }),
    ohms = vessel.map(({ r, sheet }, k) => (sheet * 2 * Math.PI * r) / lengths[k]),
    /** Henries between the pieces, and between each piece and each coil. A flat strip counts as a wire of e^-1.5 of its width. */
    mutual = vessel.map((one, k) =>
      vessel.map(
        (other) => 2 * Math.PI * ringFlux(one.r, one.z, other.r, other.z, lengths[k] * Math.exp(-1.5)),
      ),
    ),
    coupled = vessel.map((one) =>
      coils.map((coil) => 2 * Math.PI * ringFlux(one.r, one.z, coil.r, coil.z, 0.2)),
    );
  /** N upwards on each piece for 1 A in it and in each coil. */
  const lifts = vessel.map((one) =>
    coils.map(
      (coil) =>
        (2 *
          Math.PI *
          (ringFlux(one.r, one.z + 0.05, coil.r, coil.z, 0.2) -
            ringFlux(one.r, one.z - 0.05, coil.r, coil.z, 0.2))) /
        0.1,
    ),
  );
  if (machine.given) {
    for (let i = 0; i <= across; i++) {
      for (let j = 0; j <= up; j++) {
        given[i * column + j] = machine.given(radius(i), height(j));
      }
    }
  }
  /** Turns flux through the pieces into their currents one step later. */
  const answer = inverse(
    mutual.map((row, k) => row.map((value, l) => value + (k === l ? stepSeconds * ohms[k] : 0))),
  );

  // The grid's edge, once round: where it is, which node lies inside it, and how much of it each node stands for.
  const edge: { node: number; inward: number; step: number; long: number; r: number; z: number }[] = [];
  for (let j = 1; j < up; j++) {
    edge.push({ node: j, inward: column, step: dr, long: dz, r: radius(0), z: height(j) });
    edge.push({
      node: across * column + j,
      inward: -column,
      step: dr,
      long: dz,
      r: radius(across),
      z: height(j),
    });
  }
  for (let i = 1; i < across; i++) {
    edge.push({ node: i * column, inward: 1, step: dz, long: dr, r: radius(i), z: height(0) });
    edge.push({ node: i * column + up, inward: -1, step: dz, long: dr, r: radius(i), z: height(up) });
  }
  const edges = edge.length,
    /** Flux on the edge from what flows as if on the edge (von Hagenow and Lackner). */
    outside = new Float64Array(edges * edges);
  edge.forEach((to, a) => {
    edge.forEach((from, b) => {
      outside[a * edges + b] =
        (ringFlux(to.r, to.z, from.r, from.z, a === b ? from.long / 2 / Math.E : 0) * from.long) /
        (mu0 * from.r * 2 * from.step);
    });
  });

  const source = new Float64Array(nodes),
    closed = new Float64Array(nodes),
    shed = new Float64Array(edges);
  /** Flux of the gas alone, with nothing but space round it. */
  function solveOwn(cells: Float64Array, own: Float64Array) {
    for (let i = 0; i <= across; i++) {
      const factor = (-mu0 * radius(i)) / cell;
      for (let j = 0; j <= up; j++) {
        source[i * column + j] = factor * cells[i * column + j];
      }
    }
    closed.fill(0);
    grid.solve(source, closed);
    edge.forEach(({ node, inward }, b) => {
      shed[b] = 4 * closed[node + inward] - closed[node + 2 * inward];
    });
    own.fill(0);
    for (let a = 0; a < edges; a++) {
      let sum = 0;
      for (let b = 0; b < edges; b++) {
        sum += outside[a * edges + b] * shed[b];
      }
      own[edge[a].node] = sum;
    }
    grid.solve(source, own);
  }

  /** The first wall in patches of about a hand's width times two, with their area once round. */
  const patches: (Ring & { area: number })[] = [];
  machine.wall.forEach((from, k) => {
    const to = machine.wall[(k + 1) % machine.wall.length],
      long = Math.hypot(to.r - from.r, to.z - from.z),
      count = Math.max(1, Math.round(long / 0.16));
    for (let n = 0; n < count; n++) {
      const share = (n + 0.5) / count,
        r = from.r + (to.r - from.r) * share;
      patches.push({
        r,
        z: from.z + (to.z - from.z) * share,
        area: (2 * Math.PI * r * long) / count,
      });
    }
  });
  const within = new Uint8Array(nodes);
  for (let i = 0; i <= across; i++) {
    for (let j = 0; j <= up; j++) {
      within[i * column + j] = Number(inside(machine.wall, radius(i), height(j)));
    }
  }

  const at = (field: Float64Array, r: number, z: number) => {
    const x = Math.max(0, Math.min(across - 1e-9, (r - box.left) / dr)),
      y = Math.max(0, Math.min(up - 1e-9, (z - box.bottom) / dz)),
      i = Math.floor(x),
      j = Math.floor(y),
      k = i * column + j,
      a = x - i,
      b = y - j;
    return (
      (1 - a) * ((1 - b) * field[k] + b * field[k + 1]) +
      a * ((1 - b) * field[k + column] + b * field[k + column + 1])
    );
  };
  /** Value, slopes and bends of a field at a place, from the nine nodes round it. */
  const bend = (field: Float64Array, r: number, z: number) => {
    const i = Math.max(1, Math.min(across - 1, Math.round((r - box.left) / dr))),
      j = Math.max(1, Math.min(up - 1, Math.round((z - box.bottom) / dz))),
      k = i * column + j,
      x = r - radius(i),
      y = z - height(j),
      rr = (field[k + column] - 2 * field[k] + field[k - column]) / dr ** 2,
      zz = (field[k + 1] - 2 * field[k] + field[k - 1]) / dz ** 2,
      rz =
        (field[k + column + 1] - field[k + column - 1] - field[k - column + 1] + field[k - column - 1]) /
        (4 * cell),
      slopeR = (field[k + column] - field[k - column]) / (2 * dr) + rr * x + rz * y,
      slopeZ = (field[k + 1] - field[k - 1]) / (2 * dz) + zz * y + rz * x;
    return {
      value: field[k] + slopeR * x + slopeZ * y - (rr * x * x) / 2 - (zz * y * y) / 2 - rz * x * y,
      slopeR,
      slopeZ,
      rr,
      zz,
      rz,
    };
  };

  const steady = new Float64Array(nodes),
    stack = new Int32Array(nodes),
    mask = new Uint8Array(nodes);
  /** Where the gas ends in `state.flux`, whose middle is held at (r, z). Leaves its cells in `stack`, and returns how many. */
  function outline(state: TokamakState) {
    const { flux, seen } = state,
      middle = bend(flux, state.r, state.z).value;
    let crossing: Ring | undefined,
      most = -Infinity;
    for (let i = 2; i < across - 1; i++) {
      for (let j = 2; j < up - 1; j++) {
        const k = i * column + j;
        if (!within[k] || flux[k] < most - 1 || flux[k] >= middle) {
          continue;
        }
        const slopeR = flux[k + column] - flux[k - column],
          slopeZ = flux[k + 1] - flux[k - 1],
          rr = flux[k + column] - 2 * flux[k] + flux[k - column],
          zz = flux[k + 1] - 2 * flux[k] + flux[k - 1];
        // Cheap first: no crossing lies within a cell if a slope is steeper than the bends could undo.
        if (Math.abs(slopeR) + Math.abs(slopeZ) > 4 * (Math.abs(rr) + Math.abs(zz))) {
          continue;
        }
        const here = bend(flux, radius(i), height(j)),
          turn = here.rr * here.zz - here.rz ** 2;
        if (turn >= 0) {
          continue;
        }
        const x = (here.rz * here.slopeZ - here.zz * here.slopeR) / turn,
          y = (here.rz * here.slopeR - here.rr * here.slopeZ) / turn;
        if (Math.abs(x) > 0.6 * dr || Math.abs(y) > 0.6 * dz) {
          continue;
        }
        const value = here.value + (here.slopeR * x + here.slopeZ * y) / 2;
        if (value > most && value < middle) {
          most = value;
          crossing = { r: radius(i) + x, z: height(j) + y };
        }
      }
    }
    /** Beyond the crossing, seen from the middle. */
    const beyond = ({ r, z }: Ring) =>
      crossing !== undefined &&
      (r - crossing.r) * (state.r - crossing.r) + (z - crossing.z) * (state.z - crossing.z) < 0;
    let last = most;
    for (const patch of patches) {
      if (!beyond(patch)) {
        last = Math.max(last, at(flux, patch.r, patch.z));
      }
    }
    seen.middle = middle;
    seen.edge = Math.min(last, middle - 1e-3);
    seen.crossing = last === most ? crossing : undefined;
    // Everything that hangs together with the middle and lies above the last closed surface.
    mask.fill(0);
    let count = 0;
    const start = Math.round((state.r - box.left) / dr) * column + Math.round((state.z - box.bottom) / dz);
    const take = (k: number) => {
      if (mask[k] || !within[k] || flux[k] <= seen.edge) {
        return;
      }
      if (crossing && beyond({ r: radius(Math.floor(k / column)), z: height(k % column) })) {
        return;
      }
      mask[k] = 1;
      stack[count++] = k;
    };
    take(start);
    for (let n = 0; n < count; n++) {
      const k = stack[n];
      take(k + 1);
      take(k - 1);
      take(k + column);
      take(k - column);
    }
    return count;
  }

  /** Volume and flux of the D-shaped coils that each share of the flux encloses, 0 in the middle to 1 at the edge. */
  const levels = 40,
    enclosed = new Float64Array(levels + 1),
    turned = new Float64Array(levels + 1);

  /** One round of the balance of forces: shape from the currents, currents from the shape. */
  function balance(state: TokamakState) {
    const { flux, own, cells, seen } = state;
    steady.set(given);
    for (let n = 0; n < rings.length; n++) {
      const amps = n < first ? state.coils[n] : state.vessel[n - first];
      if (amps === 0) {
        continue;
      }
      const table = tables[n];
      for (let k = 0; k < nodes; k++) {
        steady[k] += amps * table[k];
      }
    }
    // Two even fields hold the middle where it is. What they need to be is the force that is not balanced.
    for (let k = 0; k < nodes; k++) {
      flux[k] = steady[k] + own[k];
    }
    const pull = bend(flux, state.r, state.z),
      sideways = -pull.slopeR / state.r,
      upwards = -pull.slopeZ;
    for (let i = 0; i <= across; i++) {
      const add = (sideways * radius(i) ** 2) / 2;
      for (let j = 0; j <= up; j++) {
        flux[i * column + j] += add + upwards * height(j);
      }
    }
    const count = outline(state),
      depth = seen.middle - seen.edge;
    let volume = 0,
      sumR = 0,
      sumOver = 0,
      pressed = 0,
      low = Infinity,
      high = -Infinity,
      near = Infinity,
      far = -Infinity;
    enclosed.fill(0);
    turned.fill(0);
    for (let n = 0; n < count; n++) {
      const k = stack[n],
        r = radius(Math.floor(k / column)),
        z = height(k % column),
        share = Math.max(0, Math.min(1, (flux[k] - seen.edge) / depth)),
        level = Math.min(levels - 1, Math.floor((1 - share) * levels));
      volume += 2 * Math.PI * r * cell;
      sumR += (r / state.r) * share * cell;
      sumOver += (state.r / r) * share * cell;
      pressed += (share ** 2 / 2) * 2 * Math.PI * r * cell;
      enclosed[level + 1] += 2 * Math.PI * r * cell;
      turned[level + 1] += (round / r) * cell;
      low = Math.min(low, z);
      high = Math.max(high, z);
      near = Math.min(near, r);
      far = Math.max(far, r);
    }
    for (let n = 1; n <= levels; n++) {
      enclosed[n] += enclosed[n - 1];
      turned[n] += turned[n - 1];
    }
    // The pressure takes the share of the current that its slope needs; the rest runs along the field.
    const byPressure = Math.min(
        seen.energy / ((1.5 * depth * pressed) / state.r),
        (1.3 * state.current) / Math.max(sumR, 1e-9),
      ),
      along = (state.current - byPressure * sumR) / Math.max(sumOver, 1e-9);
    cells.fill(0);
    for (let n = 0; n < count; n++) {
      const k = stack[n],
        r = radius(Math.floor(k / column)),
        share = Math.max(0, Math.min(1, (flux[k] - seen.edge) / depth));
      cells[k] = ((byPressure * r) / state.r + (along * state.r) / r) * share * cell;
    }
    solveOwn(cells, own);

    // What follows is only read off.
    const wide = Math.max(dr, far - near),
      a = wide / 2,
      kappa = Math.max(1, high - low) / wide,
      lap = 2 * Math.PI * a * Math.sqrt((1 + kappa ** 2) / 2),
      field = (mu0 * state.current) / lap;
    let stored = 0;
    for (let n = 0; n < count; n++) {
      const k = stack[n],
        r = radius(Math.floor(k / column)),
        x = (flux[k + column] - flux[k - column]) / (2 * dr),
        y = (flux[k + 1] - flux[k - 1]) / (2 * dz);
      stored += ((x * x + y * y) / (r * r)) * 2 * Math.PI * r * cell;
    }
    seen.volume = volume;
    seen.tall = kappa;
    seen.beta = (((2 * seen.energy) / 1.5 / Math.max(volume, 1e-6)) * mu0) / field ** 2;
    seen.inductance = stored / Math.max(volume, 1e-6) / field ** 2;
    const from = Math.round(0.85 * levels),
      to = Math.round(0.975 * levels);
    seen.safety = (turned[to] - turned[from]) / (((to - from) / levels) * depth) / (2 * Math.PI);
    seen.missing = [sideways, upwards / state.r];
    return { count, sideways };
  }

  const reach = new Float64Array(3 * pieces),
    slopes = new Float64Array(3 * nodes);
  const settle = (state: TokamakState, wanted: ArrayLike<number>) => {
    for (let n = 0; n < first; n++) {
      state.coils[n] += (wanted[n] - state.coils[n]) * (1 - Math.exp(-stepSeconds / supply));
    }
  };

  /** Lets the vessel's currents run for a step and moves the gas to where they and the coils balance it. */
  function drift(state: TokamakState, wanted: ArrayLike<number>) {
    const { count, sideways } = balance(state),
      { cells, seen } = state,
      before = Float64Array.from(state.vessel);
    // How the flux through each piece answers to the gas: as it is, moved outwards and moved up.
    slopes.fill(0);
    for (let n = 0; n < count; n++) {
      const k = stack[n],
        amps = cells[k];
      slopes[k + column + nodes] += amps / (2 * dr);
      slopes[k - column + nodes] -= amps / (2 * dr);
      slopes[k + 1 + 2 * nodes] += amps / (2 * dz);
      slopes[k - 1 + 2 * nodes] -= amps / (2 * dz);
    }
    reach.fill(0);
    const coilPull = new Float64Array(2 * first);
    for (let i = 1; i < across; i++) {
      for (let j = 1; j < up; j++) {
        const k = i * column + j,
          x = slopes[k + nodes],
          y = slopes[k + 2 * nodes];
        if (x === 0 && y === 0 && cells[k] === 0) {
          continue;
        }
        for (let n = 0; n < pieces; n++) {
          const value = tables[first + n][k];
          reach[n] += cells[k] * value;
          reach[pieces + n] += x * value;
          reach[2 * pieces + n] += y * value;
        }
        for (let n = 0; n < first; n++) {
          coilPull[n] += x * tables[n][k];
          coilPull[first + n] += y * tables[n][k];
        }
      }
    }
    let fieldRR = 0,
      fieldRZ = 0,
      fieldZZ = 0,
      lift = 0;
    for (let n = 0; n < count; n++) {
      const k = stack[n],
        amps = cells[k] / state.current;
      fieldRR += (amps * (steady[k + column] - 2 * steady[k] + steady[k - column])) / dr ** 2;
      fieldZZ += (amps * (steady[k + 1] - 2 * steady[k] + steady[k - 1])) / dz ** 2;
      fieldRZ +=
        (amps *
          (steady[k + column + 1] -
            steady[k + column - 1] -
            steady[k - column + 1] +
            steady[k - column - 1])) /
        (4 * cell);
      lift += (amps * (steady[k + 1] - steady[k - 1])) / (2 * dz);
    }
    const old = Float64Array.from(state.coils);
    settle(state, wanted);
    // The vessel's currents if the gas stayed.
    const missing = state.linked.map((value, k) => {
        let sum = value - 2 * Math.PI * reach[k];
        for (let n = 0; n < first; n++) {
          sum -= coupled[k][n] * state.coils[n];
        }
        return sum;
      }),
      stay = times(answer, missing),
      out = times(answer, reach.subarray(pieces, 2 * pieces)),
      rise = times(answer, reach.subarray(2 * pieces));
    let forceR = -sideways * state.r,
      forceZ = lift,
      rr = fieldRR + (mu0 * state.current) / (4 * Math.PI * state.r),
      rz = fieldRZ,
      zz = fieldZZ;
    for (let n = 0; n < pieces; n++) {
      const x = reach[pieces + n],
        y = reach[2 * pieces + n];
      forceR += ((stay[n] - before[n]) * x) / state.current;
      forceZ += ((stay[n] - before[n]) * y) / state.current;
      rr -= (2 * Math.PI * out[n] * x) / state.current;
      rz -= (2 * Math.PI * rise[n] * x) / state.current;
      zz -= (2 * Math.PI * rise[n] * y) / state.current;
    }
    for (let n = 0; n < first; n++) {
      forceR += ((state.coils[n] - old[n]) * coilPull[n]) / state.current;
      forceZ += ((state.coils[n] - old[n]) * coilPull[first + n]) / state.current;
    }
    // Stiff against both, or else nothing holds it and it goes as fast as it may.
    const stiff = (-mu0 * state.current) / (400 * Math.PI * state.r);
    seen.loose = zz > stiff || rr > stiff;
    zz = Math.min(zz, stiff);
    rr = Math.min(rr, stiff);
    const turn = Math.max(rr * zz - rz ** 2, (rr * zz) / 4);
    let x = -(zz * forceR - rz * forceZ) / turn,
      y = -(rr * forceZ - rz * forceR) / turn;
    const limit = Math.min(1, (fastest * stepSeconds) / Math.max(Math.hypot(x, y), 1e-12));
    x *= limit;
    y *= limit;
    // What the coils pull at gas and vessel together ends up on the vessel: the gas has no weight to take it.
    seen.push = 0;
    for (let n = 0; n < first; n++) {
      seen.push += 2 * Math.PI * state.coils[n] * coilPull[first + n];
      for (let k = 0; k < pieces; k++) {
        seen.push += state.coils[n] * state.vessel[k] * lifts[k][n];
      }
    }
    for (let n = 0; n < pieces; n++) {
      state.vessel[n] = stay[n] - 2 * Math.PI * (out[n] * x + rise[n] * y);
      state.linked[n] -= stepSeconds * ohms[n] * state.vessel[n];
    }
    state.r += x;
    state.z += y;
    // Its own field goes with it, or the next balance would take the lag for a force.
    closed.set(state.own);
    for (let i = 1; i < across; i++) {
      for (let j = 1; j < up; j++) {
        const k = i * column + j;
        state.own[k] -=
          (x * (closed[k + column] - closed[k - column])) / (2 * dr) +
          (y * (closed[k + 1] - closed[k - 1])) / (2 * dz);
      }
    }
  }

  /** Heat for a step: what comes in, how it crosses the shells, what the light and the wall take. */
  function warm(state: TokamakState, watts: number, before: number) {
    const { heat, seen } = state,
      electrons = density * seen.volume,
      ratio = Math.sqrt(seen.volume / before);
    let old = 0,
      now = 0;
    for (let n = 0; n < shells; n++) {
      old += heat[n] * (2 * n + 1);
    }
    // A shell keeps its heat while it stays closed: what the wall cuts off is lost, what is new is cold.
    const edgeHeat = seen.crossing ? rim.free : rim.touching,
      carried = heat.map((_, n) => {
        const place = (n + 0.5) * ratio - 0.5,
          k = Math.floor(place);
        if (place >= shells - 0.5) {
          return edgeHeat;
        }
        const one = heat[Math.max(0, k)],
          other = k + 1 < shells ? heat[k + 1] : edgeHeat;
        return one + (other - one) * (place - k);
      });
    for (let n = 0; n < shells; n++) {
      now += carried[n] * (2 * n + 1);
    }
    const each = (3 * density * keV) / shells ** 2,
      cutOff = Math.max(0, each * (old * before - now * seen.volume)),
      // As wide as a round tube of the same volume.
      a = Math.sqrt(seen.volume / (2 * Math.PI ** 2 * state.r)),
      open = seen.safety < kink ? kinked : 1,
      spreadOut = (warmth: number) =>
        (leak * warmth ** 1.5 * (1e7 / state.current) ** 2.5 + (open > 1 ? 3 * open : 0)) *
        (stepSeconds / a ** 2) *
        shells ** 2,
      lower = new Float64Array(shells),
      upper = new Float64Array(shells),
      right = new Float64Array(shells),
      swirl = resistance(state) * state.current ** 2;
    let shares = 0;
    for (let n = 0; n < shells; n++) {
      shares += Math.exp(-(((n + 0.5) / shells / 0.45) ** 2)) * (2 * n + 1);
    }
    let light = 0;
    for (let n = 0; n < shells; n++) {
      const ring = (2 * n + 1) / shells ** 2,
        inHere = (watts * Math.exp(-(((n + 0.5) / shells / 0.45) ** 2))) / shares,
        flow = 1 - ((n + 0.5) / shells) ** 2,
        shines = density ** 2 * (state.metal * shine(carried[n]) + 5.35e-37 * 1.5 * Math.sqrt(carried[n])),
        // Light never takes more than half of the heat in a step.
        takes = Math.min(shines, (1.5 * density * carried[n] * keV) / stepSeconds);
      light += takes * ring * seen.volume;
      right[n] =
        carried[n] +
        (stepSeconds *
          ((inHere * (2 * n + 1)) / (ring * seen.volume) + (2 * swirl * flow) / seen.volume - takes)) /
          (3 * density * keV);
      lower[n] = n === 0 ? 0 : (spreadOut((carried[n - 1] + carried[n]) / 2) * 2 * n) / (2 * n + 1);
      upper[n] =
        (spreadOut(n + 1 < shells ? (carried[n] + carried[n + 1]) / 2 : (carried[n] + edgeHeat) / 2) *
          2 *
          (n + 1) *
          (n + 1 < shells ? 1 : 2)) /
        (2 * n + 1);
    }
    const c = new Float64Array(shells);
    for (let n = 0; n < shells; n++) {
      const pivot = 1 + lower[n] + upper[n] - (n ? lower[n] * c[n - 1] : 0);
      c[n] = upper[n] / pivot;
      right[n] = (right[n] + (n ? lower[n] * right[n - 1] : 0)) / pivot;
    }
    let next = edgeHeat;
    for (let n = shells - 1; n >= 0; n--) {
      next = right[n] + c[n] * next;
      heat[n] = Math.max(next, 0.003);
    }
    const crossed =
      (upper[shells - 1] * (heat[shells - 1] - edgeHeat) * (2 * shells - 1) * each * seen.volume) /
      stepSeconds;
    let total = 0;
    for (let n = 0; n < shells; n++) {
      total += heat[n] * (2 * n + 1);
    }
    seen.energy = each * total * seen.volume;
    seen.ohmic = swirl;
    seen.light = light;
    seen.lost = Math.max(0, crossed) + cutOff / stepSeconds;
    touch(state, seen.lost, electrons);
  }

  const share = new Float64Array(patches.length);
  /** Spreads the heat that leaves over the first wall, along the field that ends there. */
  function touch(state: TokamakState, watts: number, electrons: number) {
    const { flux, seen, tiles } = state,
      width =
        (fringe * (seen.middle - seen.edge) * 2) / Math.sqrt(seen.volume / (2 * Math.PI ** 2 * state.r)),
      { crossing } = seen;
    let sum = 0,
      main = 0,
      most = 0;
    patches.forEach((patch, n) => {
      const past = seen.edge - at(flux, patch.r, patch.z),
        beyond =
          crossing &&
          (patch.r - crossing.r) * (state.r - crossing.r) + (patch.z - crossing.z) * (state.z - crossing.z) <
            0,
        part = Math.exp(-Math.abs(past) / width);
      share[n] = part * patch.area;
      sum += share[n];
      if (!beyond) {
        main += share[n];
        if (part > most) {
          most = part;
          seen.contact = { r: patch.r, z: patch.z };
        }
      }
    });
    seen.touching = (watts * main) / Math.max(sum, 1e-9);
    heatTiles(tiles, (n) => (watts * share[n]) / Math.max(sum, 1e-9) / patches[n].area);
    state.metal += stepSeconds * ((sputter * seen.touching) / electrons - state.metal / cleaning);
  }

  /** A step of heat into the tiles, W/m² on each patch, through their layers and into the water. */
  function heatTiles(tiles: Float64Array, flow: (patch: number) => number) {
    const { layers, conducts, holds, cools, water, melts } = tile,
      carried = new Float64Array(tileLayers);
    for (let n = 0; n < patches.length; n++) {
      // Down to the water and back up, each layer with the one below it at the end of the step.
      let above = 0,
        gives = 0;
      for (let k = 0; k < tileLayers; k++) {
        const i = n * tileLayers + k,
          store = (layers[k] * holds) / stepSeconds,
          below =
            k + 1 < tileLayers
              ? (2 * conducts) / (layers[k] + layers[k + 1])
              : 1 / (1 / cools + layers[k] / 2 / conducts),
          pivot = store + below + above * (1 - gives);
        tiles[i] =
          (store * tiles[i] +
            (k ? above * tiles[i - 1] : flow(n)) +
            (k + 1 < tileLayers ? 0 : below * water)) /
          pivot;
        carried[k] = gives = below / pivot;
        above = below;
      }
      for (let k = tileLayers - 2; k >= 0; k--) {
        tiles[n * tileLayers + k] += carried[k] * tiles[n * tileLayers + k + 1];
      }
      tiles[n * tileLayers] = Math.min(melts, tiles[n * tileLayers]);
    }
  }

  /** Ohms once round the ring (Spitzer, with one and a half times the charge). */
  function resistance({ heat, r, seen }: TokamakState) {
    let conducts = 0;
    for (let n = 0; n < shells; n++) {
      conducts += heat[n] ** 1.5 * (2 * n + 1);
    }
    const area = seen.volume / (2 * Math.PI * r);
    return (2 * Math.PI * r) / ((area * conducts) / shells ** 2 / (1.5 * 2.8e-8));
  }

  return {
    grid,
    patches,
    machine,
    tables,
    solveOwn,
    at,
    levels,
    enclosed,
    /** Gas at (r, z) with this current, all of it at `warmth` keV on average, in fields that have stood for long. */
    start(place: Ring, current: number, coilAmps: ArrayLike<number>, warmth: number): TokamakState {
      const state: TokamakState = {
        ...place,
        current,
        coils: Float64Array.from(coilAmps),
        vessel: new Float64Array(pieces),
        linked: new Float64Array(pieces),
        heat: Float64Array.from({ length: shells }, (_, n) => 2 * warmth * (1 - ((n + 0.5) / shells) ** 2)),
        metal: 0,
        tiles: new Float64Array(patches.length * tileLayers).fill(tile.water),
        own: new Float64Array(nodes),
        flux: new Float64Array(nodes),
        cells: new Float64Array(nodes),
        seen: {
          middle: 0,
          edge: 0,
          crossing: undefined,
          volume: 1,
          safety: 4,
          energy: 0,
          lost: 0,
          light: 0,
          ohmic: 0,
          beta: 0,
          inductance: 0,
          tall: 1,
          missing: [0, 0],
          loose: false,
          contact: place,
          touching: 0,
          push: 0,
          out: false,
        },
      };
      // A round blob to begin with; the balance shapes it.
      let sum = 0;
      for (let i = 1; i < across; i++) {
        for (let j = 1; j < up; j++) {
          const amps = Math.exp(-(((radius(i) - place.r) ** 2 + (height(j) - place.z) ** 2) / 0.7));
          state.cells[i * column + j] = amps;
          sum += amps;
        }
      }
      for (let k = 0; k < nodes; k++) {
        state.cells[k] *= current / sum;
      }
      solveOwn(state.cells, state.own);
      for (let turn = 0; turn < 40; turn++) {
        balance(state);
        state.seen.energy = 3 * density * keV * warmth * state.seen.volume;
      }
      state.linked = Float64Array.from(vessel, (_, k) => {
        let linked = 0;
        for (let n = 0; n < first; n++) {
          linked += coupled[k][n] * state.coils[n];
        }
        for (let i = 1; i < across; i++) {
          for (let j = 1; j < up; j++) {
            const node = i * column + j;
            if (state.cells[node]) {
              linked += 2 * Math.PI * state.cells[node] * tables[first + k][node];
            }
          }
        }
        return linked;
      });
      return state;
    },
    balance,
    step(state: TokamakState, drive: Drive) {
      if (state.seen.out) {
        // Only the tiles are still warm.
        state.seen.lost = state.seen.light = state.seen.touching = 0;
        heatTiles(state.tiles, () => 0);
        return;
      }
      const before = state.seen.volume;
      drift(state, drive.coils);
      state.seen.out = state.seen.volume < smallest || state.current < 3e5;
      if (state.seen.out) {
        return;
      }
      if (drive.frozen) {
        return;
      }
      warm(state, drive.watts, before);
      // The middle coil keeps the current up as far as its volts reach.
      const ohm = resistance(state),
        henries = mu0 * state.r * (Math.log((8 * state.r) / 2) - 2 + state.seen.inductance / 2),
        rise = drive.current === undefined ? 0 : (drive.current - state.current) * henries,
        volts = Math.max(0, Math.min(mostVolts, ohm * state.current + rise));
      state.current *= 1 / (1 + (stepSeconds * (ohm - volts / state.current)) / henries);
    },
  };
}

function times(matrix: readonly Float64Array[], by: ArrayLike<number>) {
  return Float64Array.from(matrix, (row) => {
    let sum = 0;
    for (let n = 0; n < row.length; n++) {
      sum += row[n] * by[n];
    }
    return sum;
  });
}

function inverse(matrix: readonly (readonly number[])[]) {
  const size = matrix.length,
    rows = matrix.map((row, k) =>
      Float64Array.from({ length: 2 * size }, (_, n) => (n < size ? row[n] : Number(n - size === k))),
    );
  for (let k = 0; k < size; k++) {
    // Symmetric with its largest values on the diagonal, so no rows are swapped.
    const pivot = rows[k][k];
    for (let n = 0; n < 2 * size; n++) {
      rows[k][n] /= pivot;
    }
    for (let m = 0; m < size; m++) {
      const by = rows[m][k];
      if (m === k || by === 0) {
        continue;
      }
      for (let n = k; n < 2 * size; n++) {
        rows[m][n] -= by * rows[k][n];
      }
    }
  }
  return rows.map((row) => row.slice(size));
}

function inside(shape: readonly Ring[], r: number, z: number) {
  let odd = false;
  shape.forEach((one, k) => {
    const other = shape[(k + 1) % shape.length];
    if (one.z > z !== other.z > z && r < one.r + ((other.r - one.r) * (z - one.z)) / (other.z - one.z)) {
      odd = !odd;
    }
  });
  return odd;
}
