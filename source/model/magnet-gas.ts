/**
 * Magnetised gas in the plane (ideal MHD with a little resistance), as a calculation on the processor: the reference for
 * `fields/magnet-gas.wgsl`. Units are those in which magnetic pressure is B²/2.
 *
 * - The field is B = B0 + curl(A). B0 is given, has no current and no sources (the Earth's magnet); A sits at the corners
 *   of the cells, so the field has no sources by construction, and A0 + A is constant along field lines, which makes the
 *   lines contours. Only the energy without B0 is kept (Tanaka, J. Comput. Phys. 111, 1994), else the gas pressure near the
 *   magnet would be the small difference of two large numbers.
 * - The step is the gas solver's: one unsplit MUSCL-Hancock step, here with the HLLD flux (Miyoshi and Kusano, J. Comput.
 *   Phys. 208, 2005) written for the energy without B0, and the plain HLL flux where a predicted state is not physical
 *   (from the cells' own states) and in shocks, which HLLD lets grow bumps where they lie along the grid. A follows
 *   from the same fluxes, taken to the corners after Gardiner and Stone (J. Comput. Phys. 205, 2005).
 */

export type Wind = { density: number; speed: number; pressure: number; field: number };
export type MagnetGasSetup = {
  columns: number;
  rows: number;
  /** The width of a cell. */
  cell: number;
  gamma: number;
  resistivity: number;
  /** Gas that streams in at the left and leaves at the other sides; without it both directions are periodic. */
  wind?: Wind;
  /** B0 at a place. */
  background?: (x: number, y: number) => readonly [number, number];
  /** The left and lower edge. */
  origin?: readonly [number, number];
  /** Magnetic waves run at most this fast: gas too thin for the field it is in is made as dense as that takes. */
  waveLimit?: number;
  /** The lowest gas pressure. */
  leastPressure?: number;
  /** A resting ball round (0, 0): its radius, the state of the gas on it and how fast field lines slip through it. */
  body?: { radius: number; density: number; pressure: number; slip: number };
};
/** ρ, u, v, p. */
export type GasState = readonly [number, number, number, number];

const ghosts = 2;
/** The share of a cell the fastest waves of both axes together cross in a step. */
export const courant = 0.8;

const flux = new Float64Array(5);

/**
 * HLLD across a face. `n` is along its normal and `t` along the face; `bt` is the field without B0 along the face, `bn`
 * the one through it, which both sides share. `plain` takes the one state of HLL between the waves. Leaves the fluxes of ρ, ρun, ρut, E and Bt in `flux`.
 */
function faceFlux(
  gamma: number,
  rl: number,
  nl: number,
  tl: number,
  pl: number,
  bl: number,
  rr: number,
  nr: number,
  tr: number,
  pr: number,
  br: number,
  bn: number,
  n0: number,
  t0: number,
  plain: boolean,
) {
  const field = n0 + bn,
    fl = t0 + bl,
    fr = t0 + br,
    square = field * field,
    al = (gamma * pl) / rl,
    ar = (gamma * pr) / rr,
    ml = al + (square + fl * fl) / rl,
    mr = ar + (square + fr * fr) / rr,
    cl = Math.sqrt(0.5 * (ml + Math.sqrt(Math.max(0, ml * ml - (4 * al * square) / rl)))),
    cr = Math.sqrt(0.5 * (mr + Math.sqrt(Math.max(0, mr * mr - (4 * ar * square) / rr)))),
    // Pressure of gas and field, without that of B0.
    ql = pl + bn * (0.5 * bn + n0) + bl * (0.5 * bl + t0),
    qr = pr + bn * (0.5 * bn + n0) + br * (0.5 * br + t0),
    pull = bn * (2 * n0 + bn),
    g = gamma / (gamma - 1),
    el = pl / (gamma - 1) + 0.5 * rl * (nl * nl + tl * tl) + 0.5 * (bn * bn + bl * bl),
    er = pr / (gamma - 1) + 0.5 * rr * (nr * nr + tr * tr) + 0.5 * (bn * bn + br * br),
    wl = nl * bn + tl * bl,
    wr = nr * bn + tr * br,
    l0 = rl * nl,
    l1 = l0 * nl + ql - pull,
    l2 = l0 * tl - (field * bl + bn * t0),
    l3 = nl * (0.5 * rl * (nl * nl + tl * tl) + g * pl + field * bn + fl * bl) - field * wl,
    l4 = nl * fl - tl * field,
    r0 = rr * nr,
    r1 = r0 * nr + qr - pull,
    r2 = r0 * tr - (field * br + bn * t0),
    r3 = nr * (0.5 * rr * (nr * nr + tr * tr) + g * pr + field * bn + fr * br) - field * wr,
    r4 = nr * fr - tr * field;
  const fast = Math.max(cl, cr),
    sl = Math.min(nl, nr) - fast,
    sr = Math.max(nl, nr) + fast;
  if (sl >= 0) {
    flux[0] = l0;
    flux[1] = l1;
    flux[2] = l2;
    flux[3] = l3;
    flux[4] = l4;
    return;
  }
  if (sr <= 0) {
    flux[0] = r0;
    flux[1] = r1;
    flux[2] = r2;
    flux[3] = r3;
    flux[4] = r4;
    return;
  }
  if (plain) {
    const k = sl * sr,
      width = sr - sl;
    flux[0] = (sr * l0 - sl * r0 + k * (rr - rl)) / width;
    flux[1] = (sr * l1 - sl * r1 + k * (r0 - l0)) / width;
    flux[2] = (sr * l2 - sl * r2 + k * (rr * tr - rl * tl)) / width;
    flux[3] = (sr * l3 - sl * r3 + k * (er - el)) / width;
    flux[4] = (sr * l4 - sl * r4 + k * (br - bl)) / width;
    return;
  }
  const kl = rl * (sl - nl),
    kr = rr * (sr - nr),
    // The speed and pressure between the two fast waves.
    sm = (kr * nr - kl * nl - qr + ql) / (kr - kl),
    q = (kr * ql - kl * qr + kl * kr * (nr - nl)) / (kr - kl),
    dl = sl - sm,
    dr = sr - sm,
    rls = kl / dl,
    rrs = kr / dr,
    nearl = kl * dl - square,
    nearr = kr * dr - square,
    stillL = Math.abs(nearl) <= 1e-6 * Math.max(square, kl * dl),
    stillR = Math.abs(nearr) <= 1e-6 * Math.max(square, kr * dr),
    tls = stillL ? tl : tl - (field * fl * (sm - nl)) / nearl,
    trs = stillR ? tr : tr - (field * fr * (sm - nr)) / nearr,
    fls = stillL ? fl : (fl * (kl * (sl - nl) - square)) / nearl,
    frs = stillR ? fr : (fr * (kr * (sr - nr) - square)) / nearr,
    bls = fls - t0,
    brs = frs - t0,
    wls = sm * bn + tls * bls,
    wrs = sm * bn + trs * brs,
    els = ((sl - nl) * el - ql * nl + q * sm + field * (wl - wls)) / dl,
    ers = ((sr - nr) * er - qr * nr + q * sm + field * (wr - wrs)) / dr,
    rootl = Math.sqrt(rls),
    rootr = Math.sqrt(rrs),
    size = Math.abs(field),
    left = sm >= 0;
  // Between the two Alfvén waves the speed and field along the face are shared.
  const inner = left ? sm - size / rootl < 0 : sm + size / rootr > 0;
  let t = left ? tls : trs,
    b = left ? bls : brs,
    e = left ? els : ers;
  const r = left ? rls : rrs;
  if (inner && size > 0) {
    const way = Math.sign(field),
      sum = rootl + rootr;
    t = (rootl * tls + rootr * trs + (frs - fls) * way) / sum;
    b = (rootl * frs + rootr * fls + rootl * rootr * (trs - tls) * way) / sum - t0;
    const w = sm * bn + t * b;
    e = left ? els - rootl * (wls - w) * way : ers + rootr * (wrs - w) * way;
  }
  if (left) {
    flux[0] = l0 + sl * (rls - rl);
    flux[1] = l1 + sl * (rls * sm - l0);
    flux[2] = l2 + sl * (rls * tls - rl * tl);
    flux[3] = l3 + sl * (els - el);
    flux[4] = l4 + sl * (bls - bl);
    if (inner) {
      const s = sm - size / rootl;
      flux[2] += s * r * (t - tls);
      flux[3] += s * (e - els);
      flux[4] += s * (b - bls);
    }
  } else {
    flux[0] = r0 + sr * (rrs - rr);
    flux[1] = r1 + sr * (rrs * sm - r0);
    flux[2] = r2 + sr * (rrs * trs - rr * tr);
    flux[3] = r3 + sr * (ers - er);
    flux[4] = r4 + sr * (brs - br);
    if (inner) {
      const s = sm + size / rootr;
      flux[2] += s * r * (t - trs);
      flux[3] += s * (e - ers);
      flux[4] += s * (b - brs);
    }
  }
}

/** What the four faces of a cell bring it: ρ, ρu, ρv, E, Bx and By. */
const change = new Float64Array(6);

/** Adds the flux of a face state (ρ, u, v, p, B without B0, B0) of a cell to `change`. */
function own(
  gamma: number,
  r: number,
  u: number,
  v: number,
  p: number,
  bx: number,
  by: number,
  x0: number,
  y0: number,
  way: number,
  alongY: boolean,
) {
  const gx = bx + x0,
    gy = by + y0,
    n = alongY ? v : u,
    // The field through the face, whole and without B0.
    whole = alongY ? gy : gx,
    part = alongY ? by : bx,
    q = p + bx * (0.5 * bx + x0) + by * (0.5 * by + y0),
    m = r * n,
    drift = way * (u * gy - v * gx);
  change[0] += way * m;
  change[1] += way * (m * u - whole * bx - part * x0 + (alongY ? 0 : q));
  change[2] += way * (m * v - whole * by - part * y0 + (alongY ? q : 0));
  change[3] +=
    way *
    (n * (0.5 * r * (u * u + v * v) + (gamma / (gamma - 1)) * p + gx * bx + gy * by) -
      whole * (u * bx + v * by));
  if (alongY) {
    change[4] -= drift;
  } else {
    change[5] += drift;
  }
}

/** Writes a face state half a step ahead: ρ, u, v, p and the field along the face without B0. */
function ahead(
  into: Float32Array,
  o: number,
  gamma: number,
  half: number,
  r: number,
  u: number,
  v: number,
  p: number,
  bx: number,
  by: number,
  alongY: boolean,
) {
  const rn = r + half * change[0],
    un = (r * u + half * change[1]) / rn,
    vn = (r * v + half * change[2]) / rn,
    hx = half * change[4],
    hy = half * change[5];
  into[o] = rn;
  into[o + 1] = un;
  into[o + 2] = vn;
  into[o + 3] =
    p +
    (gamma - 1) *
      (0.5 * r * (u * u + v * v) +
        half * change[3] -
        0.5 * rn * (un * un + vn * vn) -
        hx * (bx + 0.5 * hx) -
        hy * (by + 0.5 * hy));
  into[o + 4] = alongY ? bx + hx : by + hy;
}

/** The mean slope, at most twice the smaller of the two (monotonized central). */
function slope(a: number, b: number) {
  if (a * b <= 0) {
    return 0;
  }
  const mean = 0.5 * (a + b),
    least = 2 * Math.min(Math.abs(a), Math.abs(b));
  return Math.abs(mean) < least ? mean : Math.sign(a) * least;
}

/** The column or row a periodic grid of `n` has there. */
const wrap = (i: number, n: number) => ((i % n) + n) % n;
/** Whether a predicted state is physical. */
const good = (f: Float32Array, o: number) => f[o] > 0 && f[o + 3] > 0;
/** The value from the side gas streams from. */
const pick = (m: number, minus: number, plus: number) =>
  m > 0 ? minus : m < 0 ? plus : 0.5 * (minus + plus);

export type MagnetGas = ReturnType<typeof createMagnetGas>;

export function createMagnetGas(
  setup: MagnetGasSetup,
  start: (x: number, y: number) => GasState,
  potential: (x: number, y: number) => number = () => 0,
) {
  const { columns, rows, cell, gamma } = setup,
    [left, low] = setup.origin ?? [0, 0],
    { body, waveLimit, leastPressure = 0 } = setup,
    wide = columns + 2 * ghosts + 1,
    high = rows + 2 * ghosts + 1,
    count = wide * high,
    plane = () => new Float32Array(count);
  // Cells are kept at the index of their lower left corner.
  const rho = plane(),
    mx = plane(),
    my = plane(),
    energy = plane(),
    a = plane(),
    u = plane(),
    v = plane(),
    p = plane(),
    bx = plane(),
    by = plane(),
    // The predicted states at a cell's west, east, south and north face, five numbers each.
    west = new Float32Array(5 * count),
    east = new Float32Array(5 * count),
    south = new Float32Array(5 * count),
    north = new Float32Array(5 * count),
    across = new Float32Array(5 * count),
    upward = new Float32Array(5 * count),
    push = plane(),
    swept = plane(),
    shocked = new Uint8Array(count),
    // B0 in the cells, on west faces and on south faces.
    x0 = plane(),
    y0 = plane(),
    wx0 = plane(),
    wy0 = plane(),
    sx0 = plane(),
    sy0 = plane(),
    cellIn = new Uint8Array(count),
    cornerIn = new Uint8Array(count);
  const at = (i: number, j: number) => (j + ghosts) * wide + i + ghosts;
  const state = {
    time: 0,
    steps: 0,
    /** How often a cell was given the least pressure, and a face the flux of its cells' own states. */
    lifted: 0,
    rough: 0,
    /** Taken off A everywhere: under a steady wind A would grow without end and lose its digits. */
    gauge: 0,
    wind: setup.wind && { ...setup.wind },
  };

  /** Sets B0; the field without it stays. */
  function magnet(background: NonNullable<MagnetGasSetup['background']>) {
    for (let j = -ghosts; j <= rows + ghosts; j++) {
      for (let i = -ghosts; i <= columns + ghosts; i++) {
        const k = at(i, j),
          x = left + i * cell,
          y = low + j * cell;
        [x0[k], y0[k]] = background(x + cell / 2, y + cell / 2);
        [wx0[k], wy0[k]] = background(x, y + cell / 2);
        [sx0[k], sy0[k]] = background(x + cell / 2, y);
      }
    }
  }
  if (setup.background) {
    magnet(setup.background);
  }

  for (let j = -ghosts; j <= rows + ghosts; j++) {
    for (let i = -ghosts; i <= columns + ghosts; i++) {
      const k = at(i, j),
        x = left + i * cell,
        y = low + j * cell;
      a[k] = potential(x, y);
      if (body) {
        cornerIn[k] = Math.hypot(x, y) < body.radius ? 1 : 0;
        cellIn[k] = Math.hypot(x + cell / 2, y + cell / 2) < body.radius ? 1 : 0;
      }
    }
  }
  const fieldOf = (k: number) => {
    bx[k] = (a[k + wide] - a[k] + a[k + wide + 1] - a[k + 1]) / (2 * cell);
    by[k] = (a[k] - a[k + 1] + a[k + wide] - a[k + wide + 1]) / (2 * cell);
  };
  const put = (k: number, [r, s, t, q]: GasState) => {
    rho[k] = r;
    mx[k] = r * s;
    my[k] = r * t;
    energy[k] = q / (gamma - 1) + 0.5 * r * (s * s + t * t) + 0.5 * (bx[k] ** 2 + by[k] ** 2);
  };
  edges();
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const k = at(i, j);
      fieldOf(k);
      put(k, start(left + (i + 0.5) * cell, low + (j + 0.5) * cell));
    }
  }

  function edges() {
    const { wind } = state;
    if (!wind) {
      for (let j = -ghosts; j <= rows + ghosts; j++) {
        for (let i = -ghosts; i <= columns + ghosts; i++) {
          if (i >= 0 && i < columns && j >= 0 && j < rows) {
            continue;
          }
          const k = at(i, j),
            from = at(wrap(i, columns), wrap(j, rows));
          for (const f of [rho, mx, my, energy, a]) {
            f[k] = f[from];
          }
        }
      }
      return;
    }
    // The wind brings its own field and nothing of the magnet's.
    const inflow = wind.pressure / (gamma - 1) + 0.5 * wind.density * wind.speed ** 2;
    for (let j = 0; j <= rows; j++) {
      const k = at(0, j),
        e = at(columns, j);
      for (let g = 1; g <= ghosts; g++) {
        a[k - g] = a[k - g + 1] + cell * (wind.field - sy0[k - g]);
        a[e + g] = 2 * a[e + g - 1] - a[e + g - 2];
        rho[k - g] = wind.density;
        mx[k - g] = wind.density * wind.speed;
        my[k - g] = 0;
        energy[k - g] = inflow + 0.5 * ((wind.field - y0[k - g]) ** 2 + x0[k - g] ** 2);
        for (const f of [rho, mx, my, energy]) {
          f[e + g - 1] = f[e - 1];
        }
      }
    }
    for (let i = -ghosts; i <= columns + ghosts; i++) {
      const k = at(i, 0),
        e = at(i, rows);
      for (let g = 1; g <= ghosts; g++) {
        a[k - g * wide] = 2 * a[k - (g - 1) * wide] - a[k - (g - 2) * wide];
        a[e + g * wide] = 2 * a[e + (g - 1) * wide] - a[e + (g - 2) * wide];
        for (const f of [rho, mx, my, energy]) {
          f[k - g * wide] = f[k];
          f[e + (g - 1) * wide] = f[e - wide];
        }
      }
    }
  }

  /** One step, not beyond `until`. */
  function step(until = Infinity) {
    edges();
    let fastest = 1e-9;
    for (let j = -ghosts; j < rows + ghosts; j++) {
      for (let k = at(-ghosts, j), end = at(columns + ghosts, j); k < end; k++) {
        fieldOf(k);
        const r = rho[k],
          s = mx[k] / r,
          t = my[k] / r,
          q = (gamma - 1) * (energy[k] - 0.5 * r * (s * s + t * t) - 0.5 * (bx[k] * bx[k] + by[k] * by[k]));
        u[k] = s;
        v[k] = t;
        p[k] = Math.max(q, leastPressure);
        if (cellIn[k]) {
          continue;
        }
        const fx = bx[k] + x0[k],
          fy = by[k] + y0[k];
        fastest = Math.max(
          fastest,
          Math.abs(s) + Math.abs(t) + 2 * Math.sqrt((gamma * p[k] + fx * fx + fy * fy) / r),
        );
      }
    }
    const eta = setup.resistivity;
    let dt = (courant * cell) / fastest;
    if (eta) {
      dt = Math.min(dt, (0.2 * cell * cell) / eta);
    }
    dt = Math.min(dt, until - state.time);
    const half = (0.5 * dt) / cell;

    for (let j = -1; j <= rows; j++) {
      for (let k = at(-1, j), end = at(columns, j); k <= end; k++) {
        const r = rho[k],
          s = u[k],
          t = v[k],
          q = p[k],
          fx = bx[k],
          fy = by[k],
          below = k - wide,
          above = k + wide,
          // Gas squeezed this hard within a cell is in a shock, where slopes would only shake what comes behind it.
          shock = u[k + 1] - u[k - 1] + v[above] - v[below] < -0.6 * Math.sqrt((gamma * q) / r),
          steep = shock ? 0 : 0.5,
          rx = steep * slope(r - rho[k - 1], rho[k + 1] - r),
          ry = steep * slope(r - rho[below], rho[above] - r),
          ux = steep * slope(s - u[k - 1], u[k + 1] - s),
          uy = steep * slope(s - u[below], u[above] - s),
          vx = steep * slope(t - v[k - 1], v[k + 1] - t),
          vy = steep * slope(t - v[below], v[above] - t),
          px = steep * slope(q - p[k - 1], p[k + 1] - q),
          py = steep * slope(q - p[below], p[above] - q),
          bt = steep * slope(fy - by[k - 1], by[k + 1] - fy),
          bs = steep * slope(fx - bx[below], bx[above] - fx);
        // The field through the four faces, without B0.
        const bw = (a[above] - a[k]) / cell,
          be = (a[above + 1] - a[k + 1]) / cell,
          bd = (a[k] - a[k + 1]) / cell,
          bu = (a[above] - a[above + 1]) / cell;
        // Half a step by the cell's own fluxes, from its own face states.
        change.fill(0);
        own(gamma, r - rx, s - ux, t - vx, q - px, bw, fy - bt, wx0[k], wy0[k], 1, false);
        own(gamma, r + rx, s + ux, t + vx, q + px, be, fy + bt, wx0[k + 1], wy0[k + 1], -1, false);
        own(gamma, r - ry, s - uy, t - vy, q - py, fx - bs, bd, sx0[k], sy0[k], 1, true);
        own(gamma, r + ry, s + uy, t + vy, q + py, fx + bs, bu, sx0[above], sy0[above], -1, true);
        const o = 5 * k,
          hx = half * change[4],
          hy = half * change[5];
        ahead(west, o, gamma, half, r - rx, s - ux, t - vx, q - px, fx, fy - bt, false);
        ahead(east, o, gamma, half, r + rx, s + ux, t + vx, q + px, fx, fy + bt, false);
        ahead(south, o, gamma, half, r - ry, s - uy, t - vy, q - py, fx - bs, fy, true);
        ahead(north, o, gamma, half, r + ry, s + uy, t + vy, q + py, fx + bs, fy, true);
        shocked[k] = shock ? 1 : 0;
        const rn = r + half * change[0];
        push[k] =
          ((r * s + half * change[1]) * (fy + hy + y0[k]) - (r * t + half * change[2]) * (fx + hx + x0[k])) /
          rn;
      }
    }

    for (let j = -1; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const k = at(i, j),
          l = k - 1,
          o = 5 * k,
          w = 5 * l,
          bn = (a[k + wide] - a[k]) / cell;
        if (good(east, w) && good(west, o)) {
          faceFlux(
            gamma,
            east[w],
            east[w + 1],
            east[w + 2],
            east[w + 3],
            east[w + 4],
            west[o],
            west[o + 1],
            west[o + 2],
            west[o + 3],
            west[o + 4],
            bn,
            wx0[k],
            wy0[k],
            shocked[l] + shocked[k] > 0,
          );
        } else {
          state.rough++;
          faceFlux(
            gamma,
            rho[l],
            u[l],
            v[l],
            p[l],
            by[l],
            rho[k],
            u[k],
            v[k],
            p[k],
            by[k],
            bn,
            wx0[k],
            wy0[k],
            true,
          );
        }
        across.set(flux, o);
      }
    }
    for (let j = 0; j <= rows; j++) {
      for (let i = -1; i <= columns; i++) {
        const k = at(i, j),
          l = k - wide,
          o = 5 * k,
          w = 5 * l,
          bn = (a[k] - a[k + 1]) / cell;
        if (good(north, w) && good(south, o)) {
          faceFlux(
            gamma,
            north[w],
            north[w + 2],
            north[w + 1],
            north[w + 3],
            north[w + 4],
            south[o],
            south[o + 2],
            south[o + 1],
            south[o + 3],
            south[o + 4],
            bn,
            sy0[k],
            sx0[k],
            shocked[l] + shocked[k] > 0,
          );
        } else {
          state.rough++;
          faceFlux(
            gamma,
            rho[l],
            v[l],
            u[l],
            p[l],
            bx[l],
            rho[k],
            v[k],
            u[k],
            p[k],
            bx[k],
            bn,
            sy0[k],
            sx0[k],
            true,
          );
        }
        upward[o] = flux[0];
        upward[o + 1] = flux[2];
        upward[o + 2] = flux[1];
        upward[o + 3] = flux[3];
        upward[o + 4] = flux[4];
      }
    }

    // How fast A changes at each corner: u·By − v·Bx less the resistance.
    const steady = state.wind ? state.wind.speed * state.wind.field : 0;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const k = at(i, j),
          sw = k - wide - 1,
          se = k - wide,
          nw = k - 1,
          current = -(a[k - 1] + a[k + 1] + a[k - wide] + a[k + wide] - 4 * a[k]) / (cell * cell);
        if (cornerIn[k]) {
          swept[k] = -body!.slip * current - steady;
          continue;
        }
        const lower = across[5 * se + 4],
          upper = across[5 * k + 4],
          before = -upward[5 * nw + 4],
          after = -upward[5 * k + 4];
        swept[k] =
          0.25 * (lower + upper + before + after) +
          0.25 *
            (pick(across[5 * se], before - push[sw], after - push[se]) +
              pick(across[5 * k], before - push[nw], after - push[k]) +
              pick(upward[5 * nw], lower - push[sw], upper - push[nw]) +
              pick(upward[5 * k], lower - push[se], upper - push[k])) -
          eta * current -
          steady;
      }
    }

    const pace = dt / cell;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const k = at(i, j),
          o = 5 * k,
          n = 5 * (k + wide);
        if (cellIn[k]) {
          continue;
        }
        rho[k] += pace * (across[o] - across[o + 5] + upward[o] - upward[n]);
        mx[k] += pace * (across[o + 1] - across[o + 6] + upward[o + 1] - upward[n + 1]);
        my[k] += pace * (across[o + 2] - across[o + 7] + upward[o + 2] - upward[n + 2]);
        energy[k] += pace * (across[o + 3] - across[o + 8] + upward[o + 3] - upward[n + 3]);
        if (eta) {
          // What the resistance carries: −ηJ·By through the faces across x, ηJ·Bx through those across y.
          const curl = (c: number) =>
              -(a[c - 1] + a[c + 1] + a[c - wide] + a[c + wide] - 4 * a[c]) / (cell * cell),
            c0 = curl(k),
            c1 = curl(k + 1),
            c2 = curl(k + wide),
            c3 = curl(k + wide + 1);
          energy[k] +=
            pace *
            eta *
            0.25 *
            (-(c0 + c2) * (by[k - 1] + by[k]) +
              (c1 + c3) * (by[k] + by[k + 1]) +
              (c0 + c1) * (bx[k - wide] + bx[k]) -
              (c2 + c3) * (bx[k] + bx[k + wide]));
        }
      }
    }
    for (let j = 0; j <= rows; j++) {
      for (let k = at(0, j), end = at(columns, j); k <= end; k++) {
        a[k] += dt * swept[k];
      }
    }
    state.gauge += dt * steady;

    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const k = at(i, j);
        fieldOf(k);
        if (cellIn[k]) {
          put(k, [body!.density, 0, 0, body!.pressure]);
          continue;
        }
        if (waveLimit) {
          const least = ((bx[k] + x0[k]) ** 2 + (by[k] + y0[k]) ** 2) / (waveLimit * waveLimit);
          if (rho[k] < least) {
            const more = least / rho[k];
            energy[k] += (0.5 * (more - 1) * (mx[k] ** 2 + my[k] ** 2)) / rho[k];
            rho[k] = least;
            mx[k] *= more;
            my[k] *= more;
          }
        }
        const rest = (0.5 * (mx[k] ** 2 + my[k] ** 2)) / rho[k] + 0.5 * (bx[k] ** 2 + by[k] ** 2),
          floor = rest + leastPressure / (gamma - 1);
        if (energy[k] < floor) {
          energy[k] = floor;
          state.lifted++;
        }
      }
    }
    state.time += dt;
    state.steps++;
    return dt;
  }

  /** ρ, u, v, p and the whole field in a cell. */
  const read = (i: number, j: number) => {
    const k = at(i, j);
    fieldOf(k);
    const r = rho[k],
      s = mx[k] / r,
      t = my[k] / r;
    return {
      density: r,
      u: s,
      v: t,
      pressure: (gamma - 1) * (energy[k] - 0.5 * r * (s * s + t * t) - 0.5 * (bx[k] ** 2 + by[k] ** 2)),
      bx: bx[k] + x0[k],
      by: by[k] + y0[k],
    };
  };
  return {
    setup,
    state,
    step,
    magnet,
    read,
    at,
    planes: { rho, mx, my, energy, a },
    run: (until: number) => {
      while (state.time < until - 1e-9) {
        step(until);
      }
    },
  };
}
