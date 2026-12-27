/**
 * A cylinder of attracting atoms closed by a piston moved by hand. Between the atoms acts the Lennard-Jones force, cut
 * off at 2.5σ and shifted so that it ends at zero there; the walls are mirrors. Heat comes and goes only where
 * `stepPiston` is given a warm or cold floor or glass panes. Boiling, droplets, their warmth and the pressure follow.
 *
 * Reduced units as in the grid row `crystal`: atom size σ, bond energy ε, mass 1, time τ = σ·sqrt(m/ε), temperature in ε.
 * All arithmetic is in 32 bits, as on the graphics chip.
 */
const f = Math.fround;

export const pistonCutoff = 2.5;
/** The atoms' weight in the scene, in ε/σ (set): enough that the liquid lies at the bottom. */
export const pistonWeight = 0.003;
/** Time step in τ. */
export const pistonStep = 0.02;
/** The neighbour list reaches this much past the cutoff, so it lasts until an atom has moved half of it. */
const skin = 0.5;
/** Pair force over distance and pair energy at the cutoff before the shift. */
const cut6 = pistonCutoff ** -6,
  endForce = f((24 / pistonCutoff) * cut6 * (2 * cut6 - 1)),
  endEnergy = f(4 * cut6 * (cut6 - 1));

export type Piston = {
  readonly count: number;
  readonly height: number;
  /** The atoms' weight, towards larger y. */
  readonly weight: number;
  /** Where the piston stands; the end wall is at 0. */
  length: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly fx: Float32Array;
  readonly fy: Float32Array;
  /** Atoms within 1.5σ of each: four or more make it liquid. */
  readonly near: Uint8Array;
  /** That of the pairs and of the weight. */
  potential: number;
  /** Σ dx·Fx over the pairs, for `readPiston`'s pressure. */
  virial: number;
  /**
   * Totals since the start: the piston's work on the atoms, heat from floor and glass, and the push on piston and end
   * wall together, which over 2 · height · time is the pressure. The side walls would add the push of drops that lie
   * against them.
   */
  work: number;
  heat: number;
  push: number;
  random: number;
  list: Int32Array;
  readonly ends: Int32Array;
  readonly oldX: Float32Array;
  readonly oldY: Float32Array;
};

function draw(piston: Piston) {
  piston.random = (piston.random + 0x6d2b79f5) | 0;
  let t = Math.imul(piston.random ^ (piston.random >>> 15), 1 | piston.random);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const normal = (piston: Piston) =>
  Math.sqrt(-2 * Math.log(1 - draw(piston))) * Math.cos(2 * Math.PI * draw(piston));

/** Atoms at rest spacing in a block against the end wall when `block`, else spread evenly. */
export function createPiston({
  count,
  height,
  length,
  temperature,
  block = false,
  weight = 0,
  seed = 1,
}: Readonly<{
  count: number;
  height: number;
  length: number;
  temperature: number;
  block?: boolean;
  weight?: number;
  seed?: number;
}>): Piston {
  const floats = () => new Float32Array(count),
    piston: Piston = {
      count,
      height,
      weight,
      length,
      x: floats(),
      y: floats(),
      vx: floats(),
      vy: floats(),
      fx: floats(),
      fy: floats(),
      near: new Uint8Array(count),
      potential: 0,
      virial: 0,
      work: 0,
      heat: 0,
      push: 0,
      random: seed,
      list: new Int32Array(count * 24),
      ends: new Int32Array(count),
      oldX: floats(),
      oldY: floats(),
    },
    pitch = block ? 1.17 : Math.sqrt((height * length) / count),
    rows = Math.max(1, Math.floor(height / pitch)),
    columns = Math.ceil(count / rows);
  for (let i = 0; i < count; i++) {
    const column = Math.floor(i / rows);
    piston.x[i] = (column + 0.5) * (block ? pitch : length / columns);
    piston.y[i] = (((i % rows) + 0.5) * height) / rows;
    piston.vx[i] = Math.sqrt(temperature) * normal(piston);
    piston.vy[i] = Math.sqrt(temperature) * normal(piston);
  }
  buildList(piston);
  forces(piston);
  return piston;
}

function buildList(piston: Piston) {
  const { count, height, x, y, ends } = piston,
    reach = pistonCutoff + skin,
    columns = Math.max(1, Math.floor(piston.length / reach)),
    rows = Math.max(1, Math.floor(height / reach)),
    heads = new Int32Array(columns * rows).fill(-1),
    next = new Int32Array(count);
  const column = (i: number) => Math.min(columns - 1, Math.floor((x[i] / piston.length) * columns)),
    row = (i: number) => Math.min(rows - 1, Math.floor((y[i] / height) * rows));
  let end = 0;
  // Each atom looks at those already placed, so a pair is listed once.
  for (let i = 0; i < count; i++) {
    const cx = column(i),
      cy = row(i);
    if (piston.list.length < end + 200) {
      const longer = new Int32Array(piston.list.length * 2);
      longer.set(piston.list);
      piston.list = longer;
    }
    for (let ry = Math.max(0, cy - 1); ry <= Math.min(rows - 1, cy + 1); ry++) {
      for (let rx = Math.max(0, cx - 1); rx <= Math.min(columns - 1, cx + 1); rx++) {
        for (let j = heads[ry * columns + rx]; j >= 0; j = next[j]) {
          if ((x[i] - x[j]) ** 2 + (y[i] - y[j]) ** 2 < reach * reach) {
            piston.list[end++] = j;
          }
        }
      }
    }
    ends[i] = end;
    next[i] = heads[cy * columns + cx];
    heads[cy * columns + cx] = i;
  }
  piston.oldX.set(x);
  piston.oldY.set(y);
}

function forces(piston: Piston) {
  const { count, weight, x, y, fx, fy, near, list, ends } = piston;
  fx.fill(0);
  fy.fill(0);
  near.fill(0);
  let potential = 0,
    virial = 0;
  for (let i = 0, k = 0; i < count; i++) {
    let sumX = f(0),
      sumY = f(0);
    for (; k < ends[i]; k++) {
      const j = list[k],
        dx = f(x[i] - x[j]),
        dy = f(y[i] - y[j]),
        r2 = f(f(dx * dx) + f(dy * dy));
      if (r2 >= pistonCutoff * pistonCutoff) {
        continue;
      }
      const r = f(Math.sqrt(r2)),
        q = f(1 / r2),
        q6 = f(f(q * q) * q),
        pull = f(f(f(f(24 * q) * q6) * f(f(2 * q6) - 1)) - f(endForce / r)),
        px = f(pull * dx),
        py = f(pull * dy);
      sumX = f(sumX + px);
      sumY = f(sumY + py);
      fx[j] -= px;
      fy[j] -= py;
      virial += f(px * dx);
      potential += f(f(4 * q6) * f(q6 - 1)) - endEnergy + (r - pistonCutoff) * endForce;
      if (r2 < 2.25) {
        near[i]++;
        near[j]++;
      }
    }
    fx[i] += sumX;
    fy[i] += sumY + weight;
    potential -= weight * y[i];
  }
  piston.potential = potential;
  piston.virial = virial;
}

/**
 * One step: the piston moves with `speed` (outward positive). `plate` is the floor's temperature. `glass` stands for the
 * two panes the atoms lie between, front and back: their temperature and the rate per τ at which an atom takes it
 * (Langevin, the bath of the grid row `crystal`). They act only across the piston's way: along it they would hold the
 * gas back, and the piston would push against that drag instead of the pressure. Without either no heat comes or goes.
 */
export function stepPiston(
  piston: Piston,
  speed: number,
  {
    plate,
    glass,
  }: Readonly<{ plate?: number; glass?: Readonly<{ temperature: number; rate: number }> }> = {},
) {
  const { count, height, x, y, vx, vy, fx, fy } = piston,
    dt = f(pistonStep),
    half = f(dt / 2),
    keep = f(Math.exp(-(glass?.rate ?? 0) * pistonStep)),
    shake = f(Math.sqrt((1 - keep * keep) * (glass?.temperature ?? 0)));
  piston.length += speed * pistonStep;
  const { length } = piston;
  let moved = 0;
  for (let i = 0; i < count; i++) {
    let u = f(vx[i] + f(half * fx[i])),
      v = f(vy[i] + f(half * fy[i])),
      a = f(x[i] + f(dt * u)),
      b = f(y[i] + f(dt * v));
    if (a > length) {
      const after = f(2 * speed - u);
      piston.work += (after * after - u * u) / 2;
      piston.push += u - after;
      u = after;
      a = f(2 * length - a);
    } else if (a < 0) {
      piston.push -= 2 * u;
      u = f(-u);
      a = f(-a);
    }
    if (b > height) {
      v = f(-v);
      b = f(2 * height - b);
    } else if (b < 0) {
      if (plate === undefined) {
        v = f(-v);
      } else {
        const before = u * u + v * v;
        u = f(Math.sqrt(plate) * normal(piston));
        v = f(Math.sqrt(-2 * plate * Math.log(1 - draw(piston))));
        piston.heat += (u * u + v * v - before) / 2;
      }
      b = f(-b);
    }
    x[i] = a;
    y[i] = b;
    vx[i] = u;
    vy[i] = v;
    moved = Math.max(moved, (a - piston.oldX[i]) ** 2 + (b - piston.oldY[i]) ** 2);
  }
  if (moved > (skin / 2) ** 2) {
    buildList(piston);
  }
  forces(piston);
  for (let i = 0; i < count; i++) {
    vx[i] = f(vx[i] + f(half * fx[i]));
    vy[i] = f(vy[i] + f(half * fy[i]));
    if (glass) {
      const before = vy[i] ** 2;
      vy[i] = keep * vy[i] + shake * normal(piston);
      piston.heat += (vy[i] ** 2 - before) / 2;
    }
  }
}

/**
 * Temperature, energy per atom, the share of atoms in liquid, and the pressure on the piston. The pressure comes from all
 * atoms at once, by the virial theorem along the piston's way: over time it equals the pushes on the piston (`push`),
 * also when a drop leans on the floor, and it jitters far less.
 */
export function readPiston({ count, height, length, vx, vy, near, potential, virial }: Piston) {
  let along = 0,
    across = 0,
    liquid = 0;
  for (let i = 0; i < count; i++) {
    along += vx[i] ** 2;
    across += vy[i] ** 2;
    liquid += near[i] >= 4 ? 1 : 0;
  }
  return {
    temperature: (along + across) / 2 / count,
    energy: ((along + across) / 2 + potential) / count,
    liquid: liquid / count,
    pressure: (along + virial) / (length * height),
  };
}
