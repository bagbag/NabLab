/**
 * The air of a closed room in section, as plain numbers: the same scheme as the buffer tank's water
 * (fields/heat-tank.wgsl), with air for water. Speeds lie on the cells' sides; heat goes through the sides as what
 * leaves one cell and enters the next, so none is lost, which the Fluid grid's advection cannot promise. Metres,
 * seconds, °C; row 0 lies on the floor and up is positive.
 */
export type RoomAir = {
  readonly nx: number;
  readonly ny: number;
  readonly cell: number;
  celsius: Float32Array;
  /** To the right through each cell's left side, `nx + 1` a row, and up through its lower side. */
  across: Float32Array;
  up: Float32Array;
};
/** Air that comes in at a cell while as much leaves at others: m² of the section a second, its °C and speed. */
export type Inlet = Readonly<{ cell: number; flow: number; celsius: number; across: number; up: number }>;
export type Outlet = Readonly<{ cell: number; flow: number }>;

const gravity = 9.81;
/** A swirl breaks up in the depth that a flat picture lacks: this share of the speed a second, as in the other rooms. */
export const roomBreaksUp = 0.12;
/** m²/s by which swirls too small for the grid spread heat, as they spread vapour in Airing a house: set. */
export const roomSpreads = 0.003;
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

export function stillAir(width: number, height: number, nx: number, celsius: number): RoomAir {
  const cell = width / nx,
    ny = Math.round(height / cell);
  return {
    nx,
    ny,
    cell,
    celsius: new Float32Array(nx * ny).fill(celsius),
    across: new Float32Array((nx + 1) * ny),
    up: new Float32Array(nx * (ny + 1)),
  };
}

/** A plane of `wide` columns at a place between its points, through sixteen of them and within the four around it. */
function taken(plane: Float32Array, wide: number, high: number, px: number, py: number) {
  const x = clamp(px, 0, wide - 1),
    y = clamp(py, 0, high - 1),
    i = Math.min(wide - 2, Math.floor(x)),
    j = Math.min(high - 2, Math.floor(y)),
    s = x - i,
    t = y - j;
  const a = plane[j * wide + i],
    b = plane[j * wide + i + 1],
    c = plane[(j + 1) * wide + i],
    d = plane[(j + 1) * wide + i + 1];
  if (i < 1 || j < 1 || i > wide - 3 || j > high - 3) {
    return (a + (b - a) * s) * (1 - t) + (c + (d - c) * s) * t;
  }
  const row = (at: number) => {
    const [p, q, r, u] = [plane[at - 1], plane[at], plane[at + 1], plane[at + 2]];
    return q + 0.5 * s * (r - p + s * (2 * p - 5 * q + 4 * r - u + s * (3 * (q - r) + u - p)));
  };
  const p = row((j - 1) * wide + i),
    q = row(j * wide + i),
    r = row((j + 1) * wide + i),
    u = row((j + 2) * wide + i),
    sum = q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - u + t * (3 * (q - r) + u - p)));
  return clamp(sum, Math.min(a, b, c, d), Math.max(a, b, c, d));
}

const cosines = new Map<number, Float64Array>();
/**
 * The pressure in a closed box, exactly: cosines from floor to ceiling, a sweep along each. The graphics chip has
 * runtime/poisson-solve.ts for it, which also knows walls.
 */
function pressure({ nx, ny }: RoomAir, source: Float64Array) {
  let table = cosines.get(ny);
  if (!table) {
    table = Float64Array.from({ length: ny * ny }, (_, n) =>
      Math.cos((Math.PI * Math.floor(n / ny) * ((n % ny) + 0.5)) / ny),
    );
    cosines.set(ny, table);
  }
  const result = new Float64Array(nx * ny),
    line = new Float64Array(nx),
    bend = new Float64Array(nx);
  for (let k = 0; k < ny; k++) {
    line.fill(0);
    for (let y = 0; y < ny; y++) {
      const share = table[k * ny + y];
      for (let x = 0; x < nx; x++) {
        line[x] += share * source[y * nx + x];
      }
    }
    // The even part of the pressure is free: a trace of give holds it.
    const give = 2 - 2 * Math.cos((Math.PI * k) / ny) + (k ? 0 : 1e-9);
    let before = 0;
    for (let x = 0; x < nx; x++) {
      const middle = +(x > 0) + +(x < nx - 1) + give - (x ? bend[x - 1] : 0);
      bend[x] = 1 / middle;
      before = line[x] = (line[x] + before) / middle;
    }
    for (let x = nx - 2; x >= 0; x--) {
      line[x] += bend[x] * line[x + 1];
    }
    for (let y = 0; y < ny; y++) {
      const share = (table[k * ny + y] * (k ? 2 : 1)) / ny;
      for (let x = 0; x < nx; x++) {
        result[y * nx + x] += share * line[x];
      }
    }
  }
  return result;
}

/** A step from one cell to the next, held back where the one before was smaller or went the other way. */
function held(d: number, back: number) {
  return d * back <= 0
    ? 0
    : Math.sign(d) * Math.min(2 * Math.abs(back), 2 * Math.abs(d), 0.5 * Math.abs(d + back));
}
function through(c: number, spreads: number, a: number, b: number, d: number, e: number) {
  const rises = held(d - b, c > 0 ? b - a : e - d);
  return c * (c > 0 ? b : d) + 0.5 * Math.abs(c) * (1 - Math.abs(c)) * rises - spreads * (d - b);
}

/** Moves the air by its weight and by what is blown in, and carries its heat along. */
export function stepRoomAir(
  air: RoomAir,
  dt: number,
  inlets: readonly Inlet[] = [],
  outlets: readonly Outlet[] = [],
): void {
  const { nx, ny, cell, across, up } = air,
    wide = nx + 1,
    c = dt / cell,
    keep = Math.exp(-roomBreaksUp * dt);
  let mean = 0;
  for (const celsius of air.celsius) {
    mean += celsius / (nx * ny);
  }
  const lift = (0.5 * dt * gravity) / (mean + 273.15);
  const acrossAt = (x: number, y: number) => taken(across, wide, ny, x, y - 0.5),
    upAt = (x: number, y: number) => taken(up, nx, ny + 1, x - 0.5, y);
  const nextAcross = new Float32Array(across.length),
    nextUp = new Float32Array(up.length);
  const carry = (x: number, y: number, at: (x: number, y: number) => number) => {
    const mx = x - 0.5 * c * acrossAt(x, y),
      my = y - 0.5 * c * upAt(x, y);
    return keep * at(x - c * acrossAt(mx, my), y - c * upAt(mx, my));
  };
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      if (x) {
        nextAcross[y * wide + x] = carry(x, y + 0.5, acrossAt);
      }
      if (y) {
        const n = y * nx + x;
        nextUp[n] = carry(x + 0.5, y, upAt) + lift * (air.celsius[n] + air.celsius[n - nx] - 2 * mean);
      }
    }
  }
  // What comes in brings its own speed along, half of it to each side of its cell.
  const source = new Float64Array(nx * ny);
  for (const { cell: n, flow, across: right, up: rises } of inlets) {
    const [x, y] = [n % nx, Math.floor(n / nx)],
      share = 0.5 * -Math.expm1((-dt * flow) / cell ** 2);
    for (const face of [y * wide + x, y * wide + x + 1]) {
      nextAcross[face] += share * (right - nextAcross[face]);
    }
    for (const face of [n, n + nx]) {
      nextUp[face] += share * (rises - nextUp[face]);
    }
    source[n] += flow / cell;
  }
  for (const { cell: n, flow } of outlets) {
    source[n] -= flow / cell;
  }
  for (let y = 0; y < ny; y++) {
    nextAcross[y * wide] = nextAcross[y * wide + nx] = 0;
    for (let x = 0; x < nx; x++) {
      nextUp[x] = nextUp[ny * nx + x] = 0;
      const n = y * nx + x;
      source[n] -= nextAcross[y * wide + x + 1] - nextAcross[y * wide + x] + nextUp[n + nx] - nextUp[n];
    }
  }
  const p = pressure(air, source);
  let fastest = 0;
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const n = y * nx + x;
      if (x) {
        nextAcross[y * wide + x] -= p[n] - p[n - 1];
      }
      if (y) {
        nextUp[n] -= p[n] - p[n - nx];
      }
      fastest = Math.max(fastest, Math.abs(nextAcross[y * wide + x]) + Math.abs(nextUp[n]));
    }
  }
  air.across = nextAcross;
  air.up = nextUp;

  const parts = Math.max(1, Math.ceil(2 * c * fastest)),
    part = c / parts,
    spreads = (roomSpreads * part) / cell;
  for (let k = 0; k < parts; k++) {
    const now = air.celsius,
      next = now.slice();
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const n = y * nx + x;
        if (x) {
          const goes = through(
            part * nextAcross[y * wide + x],
            spreads,
            now[x > 1 ? n - 2 : n - 1],
            now[n - 1],
            now[n],
            now[x < nx - 1 ? n + 1 : n],
          );
          next[n - 1] -= goes;
          next[n] += goes;
        }
        if (y) {
          const goes = through(
            part * nextUp[n],
            spreads,
            now[y > 1 ? n - 2 * nx : n - nx],
            now[n - nx],
            now[n],
            now[y < ny - 1 ? n + nx : n],
          );
          next[n - nx] -= goes;
          next[n] += goes;
        }
      }
    }
    for (const { cell: n, flow, celsius } of inlets) {
      next[n] += ((part * flow) / cell) * celsius;
    }
    for (const { cell: n, flow } of outlets) {
      next[n] -= ((part * flow) / cell) * now[n];
    }
    air.celsius = next;
  }
}
