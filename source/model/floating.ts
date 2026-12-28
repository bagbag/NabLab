/**
 * Rigid bodies and moving water that push each other, in a section seen from the side. Metres, seconds, kilograms per
 * metre of depth; y points down.
 *
 * The water is that of Splashing water (fields/grid-splash.wgsl): particles carry it, a staggered grid keeps it
 * incompressible, conjugate gradients with one multigrid cycle a turn find the pressure. New here:
 * - The bodies' speeds are unknowns of the same pressure solve (Batty, Bertails and Bridson 2007), so the push goes both
 *   ways within a slice. A body with what rests on it counts as one there; the touches then share the forces out.
 * - Air that cannot reach the sky takes part as a fluid of little weight and keeps its volume.
 */
export const waterDensity = 1000;
export const floatingGravity = 9.81;
/** Seconds of a slice. */
export const floatingSlice = 1 / 120;
/** Kilograms per cubic metre. */
export const floatingMaterials = { cork: 100, wood: 600, ice: 917, steel: 7850 } as const;

/** A slab: its middle, half its length, half its thickness and its turn, all in the body's own frame. */
export type Slab = readonly [x: number, y: number, long: number, thick: number, turn: number];
export type FloatingBody = {
  slabs: readonly Slab[];
  density: number;
  mass: number;
  inertia: number;
  x: number;
  y: number;
  turn: number;
  vx: number;
  vy: number;
  spin: number;
};

/** What both this model and the graphics chip (fields/ship.wgsl) go by. Set, not worked out. */
export const floatingParts = {
  /** Trapped air against water. Real air is a tenth of this; it makes no visible difference and is harder to solve. */
  airWeight: 0.01,
  /** Share of a particle's own speed it keeps beyond what the grid can hold. */
  flip: 0.97,
  /** What stays open of a joint between two bodies, so that the water's pressure gets in. */
  joint: 0.05,
  friction: 0.4,
  touchTurns: 12,
} as const;
const { airWeight, flip, joint, friction, touchTurns } = floatingParts,
  perCell = 4,
  /** Cells a particle moves in a slice at most. */
  reach = 8,
  none = -1,
  tank = -2,
  f = Math.fround;

/** The covered area, its middle and its inertia about it, per unit of density. Where slabs overlap each has its share. */
function measure(slabs: readonly Slab[]) {
  let area = 0,
    sx = 0,
    sy = 0,
    square = 0;
  for (const [x, y, long, thick, turn] of slabs) {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      rows = 8,
      columns = Math.ceil((rows * long) / thick);
    for (let k = 0; k < rows * columns; k++) {
      const a = long * ((2 * (k % columns) + 1) / columns - 1),
        d = thick * ((2 * Math.floor(k / columns) + 1) / rows - 1),
        px = x + c * a - s * d,
        py = y + s * a + c * d,
        share = (4 * long * thick) / (rows * columns * slabs.filter((slab) => within(slab, px, py)).length);
      area += share;
      sx += share * px;
      sy += share * py;
      square += share * (px * px + py * py);
    }
  }
  const x = sx / area,
    y = sy / area;
  return { area, x, y, inertia: square - area * (x * x + y * y) };
}
function within([x, y, long, thick, turn]: Slab, px: number, py: number) {
  const c = Math.cos(turn),
    s = Math.sin(turn),
    dx = px - x,
    dy = py - y;
  return Math.abs(c * dx + s * dy) <= long && Math.abs(c * dy - s * dx) <= thick;
}

/** A body from slabs placed as in the world, at rest. */
export function floatingBody(slabs: readonly Slab[], density: number): FloatingBody {
  const { area, x, y, inertia } = measure(slabs);
  return {
    slabs: slabs.map(([sx, sy, ...rest]) => [sx - x, sy - y, ...rest]),
    density,
    mass: density * area,
    inertia: density * inertia,
    x,
    y,
    turn: 0,
    vx: 0,
    vy: 0,
    spin: 0,
  };
}
export const block = (x: number, y: number, width: number, height: number, density: number, turn = 0) =>
  floatingBody([[x, y, width / 2, height / 2, turn]], density);

/** Slabs from corner to corner, as a hull is drawn. */
export const slabsAlong = (points: readonly (readonly [number, number])[], thickness: number): Slab[] =>
  points.slice(1).map(([x, y], i) => {
    const [ax, ay] = points[i];
    return [
      (ax + x) / 2,
      (ay + y) / 2,
      Math.hypot(x - ax, y - ay) / 2 + thickness / 2,
      thickness / 2,
      Math.atan2(y - ay, x - ax),
    ];
  });

export type Floating = ReturnType<typeof createFloating>;

export function createFloating({
  columns: nx,
  rows: ny,
  cell: h,
  turns,
  water,
  bodies,
}: Readonly<{
  columns: number;
  rows: number;
  cell: number;
  /** Turns of the pressure solve a slice. */
  turns: number;
  /** Whether there is water at a place at the start. */
  water: (x: number, y: number) => boolean;
  bodies: FloatingBody[];
}>) {
  const n = nx * ny,
    dt = floatingSlice,
    plane = () => new Float32Array(n);

  // Water ---------------------------------------------------------------------------------------------------------
  const seeds: number[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      for (let k = 0; k < perCell; k++) {
        const x = i + 0.25 + 0.5 * (k & 1) + 0.1 * (noise(8 * (j * nx + i) + 2 * k) - 0.5),
          y = j + 0.25 + 0.5 * (k >> 1) + 0.1 * (noise(8 * (j * nx + i) + 2 * k + 1) - 0.5);
        if (water(x * h, y * h) && !bodies.some((body) => inBody(body, x * h, y * h))) {
          seeds.push(x, y);
        }
      }
    }
  }
  const count = seeds.length / 2,
    // Places in cells, speeds in metres a second, their gradient (du/dx, du/dy, dv/dx) per cell.
    px = Float32Array.from({ length: count }, (_, i) => seeds[2 * i]),
    py = Float32Array.from({ length: count }, (_, i) => seeds[2 * i + 1]),
    pu = new Float32Array(count),
    pv = new Float32Array(count),
    g0 = new Float32Array(count),
    g1 = new Float32Array(count),
    g2 = new Float32Array(count);

  // Faces: u on a cell's left, v on its top; 0 on the tank's own.
  const u = plane(),
    v = plane(),
    u0 = plane(),
    v0 = plane(),
    wu = plane(),
    wv = plane(),
    // The covered share of a face and the body it belongs to.
    su = plane(),
    sv = plane(),
    ou = new Int16Array(n),
    ov = new Int16Array(n),
    solid = plane(),
    mass = plane(),
    fill = plane(),
    // 0 water, 1 trapped air, 2 air under the sky or nothing: held at no pressure.
    kind = new Uint8Array(n),
    psi = plane(),
    r = plane(),
    z = plane(),
    p = plane(),
    ap = plane(),
    b = plane();
  type Level = Readonly<{
    nx: number;
    ny: number;
    cx: Float32Array;
    cy: Float32Array;
    g: Float32Array;
    x: Float32Array;
    f: Float32Array;
  }>;
  const levels: Level[] = [];
  for (let lx = nx, ly = ny; ; lx = Math.ceil(lx / 2), ly = Math.ceil(ly / 2)) {
    const make = () => new Float32Array(lx * ly);
    levels.push({
      nx: lx,
      ny: ly,
      cx: make(),
      cy: make(),
      g: make(),
      x: levels.length ? make() : z,
      f: levels.length ? make() : r,
    });
    if (Math.max(lx, ly) <= 8) {
      break;
    }
  }

  // Bodies --------------------------------------------------------------------------------------------------------
  /** Which bodies move as one in the pressure solve, and the sums of each. */
  let group: number[] = [];
  type Whole = { x: number; y: number; m: number; i: number; vx: number; vy: number; spin: number };
  let wholes: Whole[] = [];
  let touches = new Map<number, Touch>();

  function gather() {
    group = bodies.map((_, i) => i);
    const root = (i: number): number => (group[i] === i ? i : root(group[i]));
    for (const { a, b: other, push } of touches.values()) {
      if (a >= 0 && other >= 0 && push > 0) {
        group[root(a)] = root(other);
      }
    }
    group = group.map((_, i) => root(i));
    wholes = bodies.map(() => ({ x: 0, y: 0, m: 0, i: 0, vx: 0, vy: 0, spin: 0 }));
    bodies.forEach((body, i) => {
      const whole = wholes[group[i]];
      whole.m += body.mass;
      whole.x += body.mass * body.x;
      whole.y += body.mass * body.y;
      whole.vx += body.mass * body.vx;
      whole.vy += body.mass * body.vy;
    });
    for (const whole of wholes) {
      if (whole.m) {
        for (const key of ['x', 'y', 'vx', 'vy'] as const) {
          whole[key] /= whole.m;
        }
      }
    }
    bodies.forEach((body, i) => {
      const whole = wholes[group[i]],
        dx = body.x - whole.x,
        dy = body.y - whole.y;
      whole.i += body.inertia + body.mass * (dx * dx + dy * dy);
      whole.spin += body.inertia * body.spin + body.mass * (dx * body.vy - dy * body.vx);
    });
    for (const whole of wholes) {
      whole.spin /= whole.i || 1;
    }
  }

  /** The share of the stretch from (x, y) to a cell further along an axis that a body covers. In cells. */
  function covered(body: FloatingBody, x: number, y: number, axis: 0 | 1) {
    let from = 2,
      to = -1,
      more = 0;
    for (const [cx, cy, long, thick, turn] of body.slabs) {
      const c = Math.cos(body.turn),
        s = Math.sin(body.turn),
        dx = x - (body.x + c * cx - s * cy) / h,
        dy = y - (body.y + s * cx + c * cy) / h,
        co = Math.cos(body.turn + turn),
        si = Math.sin(body.turn + turn);
      let lo = 0,
        hi = 1;
      for (const [at, way, half] of [
        [co * dx + si * dy, axis ? si : co, long / h],
        [co * dy - si * dx, axis ? co : -si, thick / h],
      ]) {
        if (Math.abs(way) < 1e-9) {
          if (Math.abs(at) > half) {
            hi = -1;
          }
        } else {
          const one = (-half - at) / way,
            two = (half - at) / way;
          lo = Math.max(lo, Math.min(one, two));
          hi = Math.min(hi, Math.max(one, two));
        }
      }
      if (hi <= lo) {
        continue;
      }
      if (to < 0 || (lo <= to && hi >= from)) {
        from = Math.min(from, lo);
        to = Math.max(to, hi);
      } else {
        more += hi - lo;
      }
    }
    return Math.min(1, Math.max(0, to - from) + more);
  }

  function cover() {
    su.fill(0);
    sv.fill(0);
    ou.fill(none);
    ov.fill(none);
    bodies.forEach((body, k) => {
      const far = 1 + Math.max(...body.slabs.map(([x, y, a, c]) => Math.hypot(x, y) + Math.hypot(a, c))) / h,
        i0 = Math.max(0, Math.floor(body.x / h - far)),
        i1 = Math.min(nx - 1, Math.ceil(body.x / h + far)),
        j0 = Math.max(0, Math.floor(body.y / h - far)),
        j1 = Math.min(ny - 1, Math.ceil(body.y / h + far));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const c = j * nx + i;
          for (const axis of [0, 1] as const) {
            const [shares, owners] = axis ? [su, ou] : [sv, ov],
              share = covered(body, i, j, axis);
            if (share > 1e-4) {
              if (share > shares[c]) {
                owners[c] = k;
              }
              shares[c] = Math.min(1, shares[c] + share);
            }
          }
        }
      }
    });
    // A joint between two bodies, or a body and the tank, lets the pressure in.
    const owner = (i: number, j: number, own: Int16Array) =>
      i < 0 || j < 0 || i >= nx || j >= ny ? tank : own[j * nx + i];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        for (const [shares, own, right, down] of [
          [su, ou, 0, 1],
          [sv, ov, 1, 0],
        ] as const) {
          if (shares[c] > 1 - joint) {
            const k = own[c];
            for (const [di, dj] of [
              [-1, 0],
              [1, 0],
              [0, -1],
              [0, 1],
            ]) {
              const other = owner(i + di, j + dj, own);
              // Along the face only: a slot runs beside the wall, not through it.
              if (other !== none && other !== k && (di ? right : down)) {
                shares[c] = 1 - joint;
              }
            }
          }
        }
      }
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        solid[c] =
          0.25 * (su[c] + sv[c] + (i + 1 < nx ? su[c + 1] : su[c]) + (j + 1 < ny ? sv[c + nx] : sv[c]));
      }
    }
  }
  const covers = (i: number, j: number) => (i < 0 || i >= nx || j >= ny ? 1 : j < 0 ? 0 : solid[j * nx + i]);

  // A slice -------------------------------------------------------------------------------------------------------
  function scatter() {
    for (const plain of [u, v, wu, wv, mass]) {
      plain.fill(0);
    }
    for (let k = 0; k < count; k++) {
      for (let axis = 0; axis < 2; axis++) {
        const x = axis ? px[k] - 0.5 : px[k],
          y = axis ? py[k] : py[k] - 0.5,
          i = Math.floor(x),
          j = Math.floor(y),
          tx = x - i,
          ty = y - j,
          speed = axis ? pv[k] : pu[k],
          sx = axis ? g2[k] : g0[k],
          sy = axis ? -g0[k] : g1[k],
          [to, weight] = axis ? [v, wv] : [u, wu];
        for (let q = 0; q < 4; q++) {
          const a = q & 1,
            d = q >> 1,
            ii = i + a,
            jj = j + d;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) {
            continue;
          }
          const w = (a ? tx : 1 - tx) * (d ? ty : 1 - ty),
            c = jj * nx + ii;
          weight[c] += w;
          to[c] += w * (speed + sx * (a - tx) + sy * (d - ty));
        }
      }
      const i = Math.floor(px[k]),
        j = Math.floor(py[k]);
      for (let q = 0; q < 9; q++) {
        const ii = i + (q % 3) - 1,
          jj = j + Math.floor(q / 3) - 1;
        if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) {
          mass[jj * nx + ii] += (bump(px[k] - ii - 0.5) * bump(py[k] - jj - 0.5)) / perCell;
        }
      }
    }
    for (let c = 0; c < n; c++) {
      u[c] = wu[c] > 1e-3 ? u[c] / wu[c] : 0;
      v[c] = wv[c] > 1e-3 ? v[c] / wv[c] : 0;
      if (c % nx === 0) {
        u[c] = 0;
      }
      if (c < nx) {
        v[c] = 0;
      }
    }
    u0.set(u);
    v0.set(v);
  }

  const queue = new Int32Array(n);
  function sort() {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        let walls = 0;
        for (let q = 0; q < 9; q++) {
          const a = (q % 3) - 1,
            d = Math.floor(q / 3) - 1;
          walls += (a ? 0.125 : 0.75) * (d ? 0.125 : 0.75) * covers(i + a, j + d);
        }
        fill[c] = mass[c] < 0.06 ? 0 : mass[c] + walls;
        kind[c] = fill[c] > 0.5 && solid[c] < 0.98 ? 0 : 1;
      }
    }
    // A lone gap in the water is one the particles left, not air.
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const c = j * nx + i;
        if (kind[c] === 1 && solid[c] < 0.5) {
          let wet = 0;
          for (let q = 0; q < 9; q++) {
            wet += kind[c + (q % 3) - 1 + nx * (Math.floor(q / 3) - 1)] === 0 ? 1 : 0;
          }
          if (wet >= 7) {
            kind[c] = 0;
          }
        }
      }
    }
    // The sky reaches down through whatever is open.
    let end = 0;
    const visit = (c: number, share: number) => {
      if (kind[c] === 1 && share < 0.999) {
        kind[c] = 2;
        queue[end++] = c;
      }
    };
    for (let i = 0; i < nx; i++) {
      visit(i, 0);
    }
    for (let at = 0; at < end; at++) {
      const c = queue[at],
        i = c % nx;
      if (i > 0) {
        visit(c - 1, su[c]);
      }
      if (i + 1 < nx) {
        visit(c + 1, su[c + 1]);
      }
      if (c >= nx) {
        visit(c - nx, sv[c]);
      }
      if (c + nx < n) {
        visit(c + nx, sv[c + nx]);
      }
    }
  }

  function gravity() {
    for (let c = nx; c < n; c++) {
      if (kind[c] !== 0 && kind[c - nx] !== 0) {
        continue;
      }
      let share = 1;
      // The surface stands inside a cell: only the water of that face has weight.
      if (
        kind[c] === 0 &&
        kind[c - nx] !== 0 &&
        c + 2 * nx < n &&
        kind[c + nx] === 0 &&
        kind[c + 2 * nx] === 0
      ) {
        const height = fill[Math.max(0, c - 2 * nx)] + fill[c - nx] + fill[c] + fill[c + nx] - 1;
        share = 1 - Math.min(1, Math.max(-0.5, 1.5 - height));
      }
      v[c] += share * floatingGravity * dt;
    }
    for (const body of bodies) {
      body.vy += floatingGravity * dt;
    }
    // A wall anywhere in a cell feels the pressure of the cell's middle. The weight of the water between the two, which
    // is the wall's part of the cell less that of the faces above and below, makes a flat floor float at its own height.
    for (let c = 0; c < n; c++) {
      if (kind[c] !== 0 || solid[c] === 0) {
        continue;
      }
      const i = c % nx,
        j = Math.floor(c / nx);
      for (const [at, shares, own, way] of [
        [c, su, ou, 1],
        [i + 1 < nx ? c + 1 : -1, su, ou, 1],
        [c, sv, ov, -1],
        [j + 1 < ny ? c + nx : -1, sv, ov, -1],
      ] as const) {
        if (at >= 0 && own[at] >= 0) {
          const body = bodies[own[at]],
            lift = 0.5 * way * shares[at] * waterDensity * h * h * floatingGravity * dt;
          body.vy -= lift / body.mass;
          body.spin -= (lift * ((i + 0.5) * h - body.x)) / body.inertia;
        }
      }
    }
  }

  /** A whole's own speed at a face. */
  const bodyU = (whole: Whole, j: number) => whole.vx - whole.spin * ((j + 0.5) * h - whole.y);
  const bodyV = (whole: Whole, i: number) => whole.vy + whole.spin * ((i + 0.5) * h - whole.x);
  const sum = (a: Float32Array, c: Float32Array) => {
    let total = 0;
    for (let j = 0; j < ny; j++) {
      let row = 0;
      for (let i = j * nx; i < (j + 1) * nx; i++) {
        row = f(row + f(a[i] * c[i]));
      }
      total = f(total + row);
    }
    return total;
  };
  /** What the pressure `x` gives each body (`each`) or whole: change of speed times mass. */
  const pushes = new Float32Array(3 * 64);
  function press(x: Float32Array, each: boolean) {
    pushes.fill(0);
    const scale = waterDensity * h * h;
    for (let c = 0; c < n; c++) {
      if (ou[c] >= 0 && c % nx) {
        const k = each ? ou[c] : group[ou[c]],
          middle = each ? bodies[k] : wholes[k],
          force = f(-scale * su[c] * (x[c] - x[c - 1]));
        pushes[3 * k] += force;
        pushes[3 * k + 2] -= force * ((Math.floor(c / nx) + 0.5) * h - middle.y);
      }
      if (ov[c] >= 0 && c >= nx) {
        const k = each ? ov[c] : group[ov[c]],
          middle = each ? bodies[k] : wholes[k],
          force = f(-scale * sv[c] * (x[c] - x[c - nx]));
        pushes[3 * k + 1] += force;
        pushes[3 * k + 2] += force * (((c % nx) + 0.5) * h - middle.x);
      }
    }
  }
  /** What flows out of each cell, less what the walls let through: the divergence with the bodies' speeds in it. */
  function apply(x: Float32Array, out: Float32Array) {
    const { cx, cy } = levels[0];
    press(x, false);
    const moved = wholes.map((whole, k) => ({
      ...whole,
      vx: whole.m ? f(pushes[3 * k] / whole.m) : 0,
      vy: whole.m ? f(pushes[3 * k + 1] / whole.m) : 0,
      spin: whole.m ? f(pushes[3 * k + 2] / whole.i) : 0,
    }));
    out.fill(0);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (i) {
          let flux = cx[c - 1] * (x[c] - x[c - 1]);
          if (ou[c] >= 0) {
            flux -= su[c] * bodyU(moved[group[ou[c]]], j);
          }
          out[c] += flux;
          out[c - 1] -= flux;
        }
        if (j) {
          let flux = cy[c - nx] * (x[c] - x[c - nx]);
          if (ov[c] >= 0) {
            flux -= sv[c] * bodyV(moved[group[ov[c]]], i);
          }
          out[c] += flux;
          out[c - nx] -= flux;
        }
      }
    }
    for (let c = 0; c < n; c++) {
      if (idle[c]) {
        out[c] = 0;
      }
    }
  }

  /** Cells with no pressure of their own. */
  const idle = new Uint8Array(n);
  let left = 0;
  function solve() {
    const [{ cx, cy }] = levels;
    for (let c = 0; c < n; c++) {
      const other = c + 1,
        below = c + nx,
        weight = (a: number, d: number) => (kind[a] === 0 || kind[d] === 0 ? 1 : 1 / airWeight);
      cx[c] = other % nx ? (1 - su[other]) * weight(c, other) : 0;
      cy[c] = below < n ? (1 - sv[below]) * weight(c, below) : 0;
    }
    for (let c = 0; c < n; c++) {
      const open = cx[c] + cy[c] + (c % nx ? cx[c - 1] : 0) + (c >= nx ? cy[c - nx] : 0);
      idle[c] = kind[c] === 2 || open <= 0 ? 1 : 0;
      if (idle[c]) {
        psi[c] = 0;
      }
    }
    coarsen();
    // What flows in, less what an overfull cell should give.
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        b[c] = 0;
        if (idle[c]) {
          continue;
        }
        let leaves = 0;
        leaves -= i ? flowU(c, j) : 0;
        leaves += i + 1 < nx ? flowU(c + 1, j) : 0;
        leaves -= j ? flowV(c, i) : 0;
        leaves += j + 1 < ny ? flowV(c + nx, i) : 0;
        let over = 0;
        if (kind[c] === 0) {
          over = fill[c] - 1;
          const walled = solid[c] > 0 || i === 0 || i === nx - 1 || j === ny - 1;
          if (over > 0 && walled) {
            over = Math.max(0, over - 0.3);
          }
          const inner =
            i > 0 && i + 1 < nx && j > 0 && kind[c - 1] === 0 && kind[c + 1] === 0 && kind[c - nx] === 0;
          over = Math.min(0.6, Math.max(inner ? -0.2 : 0, over));
        }
        b[c] = (over * 0.15 * h) / dt - leaves;
      }
    }
    apply(psi, ap);
    for (let c = 0; c < n; c++) {
      r[c] = idle[c] ? 0 : b[c] - ap[c];
    }
    let rz = 0;
    for (let turn = 0; turn < turns; turn++) {
      z.fill(0);
      cycle(0);
      const next = sum(r, z),
        beta = turn && rz > 0 ? next / rz : 0;
      rz = next;
      for (let c = 0; c < n; c++) {
        p[c] = z[c] + beta * p[c];
      }
      apply(p, ap);
      const pap = sum(p, ap),
        alpha = pap > 0 && rz > 0 ? rz / pap : 0;
      for (let c = 0; c < n; c++) {
        psi[c] += alpha * p[c];
        r[c] -= alpha * ap[c];
      }
    }
    left = 0;
    for (let c = 0; c < n; c++) {
      left = Math.max(left, Math.abs(r[c]));
    }
  }
  const flowU = (c: number, j: number) =>
    (1 - su[c]) * u[c] + (ou[c] >= 0 ? su[c] * bodyU(wholes[group[ou[c]]], j) : 0);
  const flowV = (c: number, i: number) =>
    (1 - sv[c]) * v[c] + (ov[c] >= 0 ? sv[c] * bodyV(wholes[group[ov[c]]], i) : 0);

  function coarsen() {
    for (let l = 0; l + 1 < levels.length; l++) {
      const fine = levels[l],
        rough = levels[l + 1],
        off = (c: number) => l === 0 && idle[c] === 1;
      rough.g.fill(0);
      rough.cx.fill(0);
      rough.cy.fill(0);
      for (let y = 0; y < fine.ny; y++) {
        for (let x = 0; x < fine.nx; x++) {
          const c = y * fine.nx + x,
            to = (y >> 1) * rough.nx + (x >> 1);
          rough.g[to] += off(c) ? 0 : fine.g[c];
          for (const [other, by, sideways] of [
            [c + 1, x + 1 < fine.nx ? fine.cx[c] : 0, true],
            [c + fine.nx, y + 1 < fine.ny ? fine.cy[c] : 0, false],
          ] as const) {
            if (!by) {
              continue;
            }
            if (off(c) !== off(other)) {
              const own = off(c) ? other : c;
              rough.g[(Math.floor(own / fine.nx) >> 1) * rough.nx + ((own % fine.nx) >> 1)] += by;
            } else if (!off(c) && (sideways ? x & 1 : y & 1)) {
              (sideways ? rough.cx : rough.cy)[to] += by;
            }
          }
        }
      }
    }
  }
  function relax(l: number, colour: number) {
    const { nx: w, ny: d, cx, cy, g, x, f: right } = levels[l];
    for (let j = 0; j < d; j++) {
      for (let i = (j + colour) & 1; i < w; i += 2) {
        const c = j * w + i;
        if (l === 0 && idle[c]) {
          continue;
        }
        const a = i ? cx[c - 1] : 0,
          e = i + 1 < w ? cx[c] : 0,
          t = j ? cy[c - w] : 0,
          s = j + 1 < d ? cy[c] : 0,
          whole = g[c] + a + e + t + s;
        if (whole > 0) {
          x[c] =
            (right[c] +
              (a && a * x[c - 1]) +
              (e && e * x[c + 1]) +
              (t && t * x[c - w]) +
              (s && s * x[c + w])) /
            whole;
        }
      }
    }
  }
  function cycle(l: number) {
    const { nx: w, ny: d, cx, cy, g, x, f: right } = levels[l];
    if (l + 1 === levels.length) {
      for (let turn = 0; turn < 100; turn++) {
        relax(l, turn & 1);
      }
      return;
    }
    const rough = levels[l + 1];
    for (let k = 0; k < 4; k++) {
      relax(l, k & 1);
    }
    rough.f.fill(0);
    rough.x.fill(0);
    for (let j = 0; j < d; j++) {
      for (let i = 0; i < w; i++) {
        const c = j * w + i;
        if (l === 0 && idle[c]) {
          continue;
        }
        const a = i ? cx[c - 1] : 0,
          e = i + 1 < w ? cx[c] : 0,
          t = j ? cy[c - w] : 0,
          s = j + 1 < d ? cy[c] : 0;
        rough.f[(j >> 1) * rough.nx + (i >> 1)] +=
          right[c] -
          (g[c] + a + e + t + s) * x[c] +
          (a && a * x[c - 1]) +
          (e && e * x[c + 1]) +
          (t && t * x[c - w]) +
          (s && s * x[c + w]);
      }
    }
    cycle(l + 1);
    for (let j = 0; j < d; j++) {
      for (let i = 0; i < w; i++) {
        const c = j * w + i;
        if (!(l === 0 && idle[c])) {
          x[c] += rough.x[(j >> 1) * rough.nx + (i >> 1)];
        }
      }
    }
    for (let k = 0; k < 4; k++) {
      relax(l, k & 1);
    }
  }

  function project() {
    press(psi, true);
    bodies.forEach((body, k) => {
      body.vx += pushes[3 * k] / body.mass;
      body.vy += pushes[3 * k + 1] / body.mass;
      body.spin += pushes[3 * k + 2] / body.inertia;
    });
    press(psi, false);
    for (const [k, whole] of wholes.entries()) {
      if (whole.m) {
        whole.vx += pushes[3 * k] / whole.m;
        whole.vy += pushes[3 * k + 1] / whole.m;
        whole.spin += pushes[3 * k + 2] / whole.i;
      }
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (i) {
          if (su[c] < 0.999) {
            if (kind[c] === 0 || kind[c - 1] === 0) {
              u[c] -= psi[c] - psi[c - 1];
            }
          } else {
            u[c] = beside(u[c], wu[c], bodyU(wholes[group[ou[c]]], j), covers(i, j) - covers(i - 1, j));
          }
        }
        if (j) {
          if (sv[c] < 0.999) {
            if (kind[c] === 0 || kind[c - nx] === 0) {
              v[c] -= psi[c] - psi[c - nx];
            }
          } else {
            v[c] = beside(v[c], wv[c], bodyV(wholes[group[ov[c]]], i), covers(i, j) - covers(i, j - 1));
          }
        }
      }
    }
  }

  function move() {
    const before = bodies.map(({ x, y, turn }) => ({ x, y, turn }));
    collide();
    for (const body of bodies) {
      body.x += dt * body.vx;
      body.y += dt * body.vy;
      body.turn += dt * body.spin;
    }
    // Each slab in cells, before and after, to keep what is beside it on its side.
    const slabs = bodies.flatMap((body, k) =>
      body.slabs.map(([x, y, long, thick, turn]) => {
        const place = (at: { x: number; y: number; turn: number }) => {
          const c = Math.cos(at.turn),
            s = Math.sin(at.turn);
          return [
            (at.x + c * x - s * y) / h,
            (at.y + s * x + c * y) / h,
            Math.cos(at.turn + turn),
            Math.sin(at.turn + turn),
          ] as const;
        };
        return { body, long: long / h, thick: thick / h, was: place(before[k]), is: place(body) };
      }),
    );
    for (let k = 0; k < count; k++) {
      const now = [0, 0],
        old = [0, 0];
      let ux = 0,
        uy = 0,
        vx = 0,
        vy = 0;
      for (let axis = 0; axis < 2; axis++) {
        const x = axis ? px[k] - 0.5 : px[k],
          y = axis ? py[k] : py[k] - 0.5,
          i = Math.floor(x),
          j = Math.floor(y),
          tx = x - i,
          ty = y - j,
          [after, first] = axis ? [v, v0] : [u, u0],
          pick = (from: Float32Array, a: number, d: number) => {
            const ii = i + a,
              jj = j + d;
            return axis === 0 && (ii <= 0 || ii >= nx)
              ? 0
              : axis === 1 && jj >= ny
                ? 0
                : from[Math.min(ny - 1, Math.max(0, jj)) * nx + Math.min(nx - 1, Math.max(0, ii))];
          },
          a = pick(after, 0, 0),
          e = pick(after, 1, 0),
          d = pick(after, 0, 1),
          o = pick(after, 1, 1),
          mix = (q: number, w: number, s: number, t: number) =>
            (q * (1 - tx) + w * tx) * (1 - ty) + (s * (1 - tx) + t * tx) * ty;
        now[axis] = mix(a, e, d, o);
        old[axis] = mix(pick(first, 0, 0), pick(first, 1, 0), pick(first, 0, 1), pick(first, 1, 1));
        const across = (e - a) * (1 - ty) + (o - d) * ty,
          down = (d - a) * (1 - tx) + (o - e) * tx;
        if (axis) {
          vx = across;
          vy = down;
        } else {
          ux = across;
          uy = down;
        }
      }
      pu[k] = now[0] + flip * (pu[k] - old[0]);
      pv[k] = now[1] + flip * (pv[k] - old[1]);
      g0[k] = 0.5 * (ux - vy);
      g1[k] = uy;
      g2[k] = vx;
      const half = (0.5 * dt) / h;
      let dx = (dt / h) * (now[0] + half * (ux * now[0] + uy * now[1])),
        dy = (dt / h) * (now[1] + half * (vx * now[0] + vy * now[1]));
      const crowd = Math.min(1, Math.max(0, mass[cellOf(px[k], py[k])] - 1.4)) * 0.6;
      if (crowd) {
        dx += crowd * (noise(k + Math.floor(4096 * px[k])) - 0.5);
        dy += crowd * (noise(k + Math.floor(4096 * py[k])) - 0.5);
      }
      const far = Math.hypot(dx, dy);
      if (far > reach) {
        dx *= reach / far;
        dy *= reach / far;
      }
      let x = px[k] + dx,
        y = py[k] + dy;
      for (const { body, long, thick, was, is } of slabs) {
        const wide = long + thick + reach;
        if (Math.abs(px[k] - was[0]) > wide || Math.abs(py[k] - was[1]) > wide) {
          continue;
        }
        const ax = px[k] - was[0],
          ay = py[k] - was[1],
          ex = x - is[0],
          ey = y - is[1],
          // From and to, along and across the slab.
          al = was[2] * ax + was[3] * ay,
          at = was[2] * ay - was[3] * ax,
          bl = is[2] * ex + is[3] * ey,
          bt = is[2] * ey - is[3] * ex;
        let lo = -1,
          hi = 1,
          side = 0;
        for (const [q, w, half, which] of [
          [al, bl, long, 1],
          [at, bt, thick, 2],
        ]) {
          const way = w - q;
          if (Math.abs(way) < 1e-9) {
            if (Math.abs(q) >= half) {
              hi = -2;
            }
            continue;
          }
          const one = (-half - q) / way,
            two = (half - q) / way,
            first = Math.min(one, two);
          if (first > lo) {
            lo = first;
            side = which;
          }
          hi = Math.min(hi, Math.max(one, two));
        }
        if (hi <= Math.max(lo, 0)) {
          continue;
        }
        // It would enter, or sits inside: out by the side it came from, or the nearest.
        let nl = bl,
          nt = bt;
        if (lo < 0 || side === 0) {
          side = long - Math.abs(al) < thick - Math.abs(at) ? 1 : 2;
        }
        if (side === 1) {
          nl = Math.sign(al || 1) * (long + 0.02);
        } else {
          nt = Math.sign(at || 1) * (thick + 0.02);
        }
        x = is[0] + is[2] * nl - is[3] * nt;
        y = is[1] + is[3] * nl + is[2] * nt;
        const ox = side === 1 ? is[2] * Math.sign(al || 1) : -is[3] * Math.sign(at || 1),
          oy = side === 1 ? is[3] * Math.sign(al || 1) : is[2] * Math.sign(at || 1),
          into =
            (pu[k] - body.vx + body.spin * (y * h - body.y)) * ox +
            (pv[k] - body.vy - body.spin * (x * h - body.x)) * oy;
        if (into < 0) {
          pu[k] -= into * ox;
          pv[k] -= into * oy;
        }
      }
      px[k] = Math.min(nx - 0.02, Math.max(0.02, x));
      py[k] = Math.min(ny - 0.02, Math.max(0.02, y));
    }
  }
  const cellOf = (x: number, y: number) =>
    Math.min(ny - 1, Math.max(0, Math.floor(y))) * nx + Math.min(nx - 1, Math.max(0, Math.floor(x)));

  // Touches: impulses in turn, as in Catto's Box2D Lite (2006) ------------------------------------------------------
  type Touch = {
    a: number;
    b: number;
    x: number;
    y: number;
    nx: number;
    ny: number;
    deep: number;
    push: number;
    rub: number;
  };
  const width = nx * h,
    /** Things lie a cell above the tank's floor, so that the water gets under them and lets them rise. */
    height = (ny - 1) * h;
  /** The four corners of a slab in the world, and its two axes. */
  function corners(body: FloatingBody, [x, y, long, thick, turn]: Slab) {
    const c = Math.cos(body.turn),
      s = Math.sin(body.turn),
      mx = body.x + c * x - s * y,
      my = body.y + s * x + c * y,
      co = Math.cos(body.turn + turn),
      si = Math.sin(body.turn + turn);
    return {
      x: mx,
      y: my,
      co,
      si,
      long,
      thick,
      at: [
        [1, 1],
        [1, -1],
        [-1, -1],
        [-1, 1],
      ].map(([a, d]) => [mx + a * long * co - d * thick * si, my + a * long * si + d * thick * co] as const),
    };
  }
  type Corners = ReturnType<typeof corners>;
  /** How deep a corner is in a slab, and the way out: along the slab's face that the other's middle lies beyond. */
  function apart(one: Corners, two: Corners) {
    let best = { gap: -Infinity, nx: 0, ny: 0, own: true };
    for (const own of [true, false]) {
      const [box, other] = own ? [one, two] : [two, one];
      for (const [ax, ay, half] of [
        [box.co, box.si, box.long],
        [-box.si, box.co, box.thick],
      ]) {
        const middle = (other.x - box.x) * ax + (other.y - box.y) * ay,
          way = middle < 0 ? -1 : 1,
          near = Math.min(...other.at.map(([x, y]) => way * ((x - box.x) * ax + (y - box.y) * ay))),
          gap = near - half;
        if (gap > best.gap + 1e-3 * h) {
          best = { gap, nx: way * ax * (own ? 1 : -1), ny: way * ay * (own ? 1 : -1), own };
        }
      }
    }
    return best;
  }
  function find() {
    const found = new Map<number, Touch>(),
      add = (key: number, touch: Omit<Touch, 'push' | 'rub'>) => {
        const was = touches.get(key);
        found.set(key, { ...touch, push: was?.push ?? 0, rub: was?.rub ?? 0 });
      },
      all = bodies.map((body) => body.slabs.map((slab) => corners(body, slab)));
    all.forEach((slabs, a) => {
      slabs.forEach((slab, i) => {
        slab.at.forEach(([x, y], q) => {
          const key = ((a * 32 + i) * 4 + q) * 4;
          if (y > height) {
            add(key, { a, b: tank, x, y, nx: 0, ny: 1, deep: y - height });
          }
          if (x < 0) {
            add(key + 1, { a, b: tank, x, y, nx: -1, ny: 0, deep: -x });
          }
          if (x > width) {
            add(key + 2, { a, b: tank, x, y, nx: 1, ny: 0, deep: x - width });
          }
        });
        for (let d = a + 1; d < bodies.length; d++) {
          all[d].forEach((other, j) => {
            const { gap, nx: ox, ny: oy, own } = apart(slab, other);
            if (gap > 0) {
              return;
            }
            // The corners of the one that lie within the other's face, and the face's own ends within the one.
            const [face, guest] = own ? [slab, other] : [other, slab],
              way = own ? 1 : -1,
              fx = way * ox,
              fy = way * oy,
              tx = -fy,
              ty = fx,
              top = Math.max(...face.at.map(([x, y]) => x * fx + y * fy)),
              span = face.at.map(([x, y]) => x * tx + y * ty),
              lo = Math.min(...span),
              hi = Math.max(...span),
              edge = guest.at
                .map(([x, y]) => [x * fx + y * fy, x * tx + y * ty])
                .toSorted((q, w) => q[0] - w[0])
                .slice(0, 2)
                .toSorted((q, w) => q[1] - w[1]),
              [[d0, t0], [d1, t1]] = edge;
            [lo, hi].forEach((_, q) => {
              const t = q ? Math.min(hi, t1) : Math.max(lo, t0),
                depth = t1 - t0 > 1e-9 ? d0 + ((d1 - d0) * (t - t0)) / (t1 - t0) : d0;
              if (t < t0 - 1e-9 || t > t1 + 1e-9 || depth > top) {
                return;
              }
              const key = 1e6 + ((((a * 32 + i) * 64 + d) * 32 + j) * 2 + q) * 2 + (own ? 1 : 0);
              add(key, {
                a,
                b: d,
                x: fx * depth + tx * t,
                y: fy * depth + ty * t,
                nx: ox,
                ny: oy,
                deep: top - depth,
              });
            });
          });
        }
      });
    });
    touches = found;
  }
  /** What hangs on a crane: the middle of its first slab's upper side, by a rope of a length from a place. */
  let rope: Readonly<{ body: number; x: number; y: number; length: number }> | undefined;
  const still: FloatingBody = {
    slabs: [],
    density: 0,
    mass: Infinity,
    inertia: Infinity,
    x: 0,
    y: 0,
    turn: 0,
    vx: 0,
    vy: 0,
    spin: 0,
  };
  function collide() {
    find();
    const list = [...touches.values()].map((touch) => ({
      touch,
      a: bodies[touch.a],
      b: touch.b >= 0 ? bodies[touch.b] : still,
    }));
    const hit = ({ touch, a, b: other }: (typeof list)[number], ix: number, iy: number) => {
        a.vx -= ix / a.mass;
        a.vy -= iy / a.mass;
        a.spin -= ((touch.x - a.x) * iy - (touch.y - a.y) * ix) / a.inertia;
        other.vx += ix / other.mass;
        other.vy += iy / other.mass;
        other.spin += ((touch.x - other.x) * iy - (touch.y - other.y) * ix) / other.inertia;
      },
      /** How fast the two part along a way, and the mass that a push there meets. */
      along = ({ touch, a, b: other }: (typeof list)[number], wx: number, wy: number) => {
        const ra = (touch.x - a.x) * wy - (touch.y - a.y) * wx,
          rb = (touch.x - other.x) * wy - (touch.y - other.y) * wx;
        return {
          speed: (other.vx - a.vx) * wx + (other.vy - a.vy) * wy + rb * other.spin - ra * a.spin,
          heavy: 1 / (1 / a.mass + 1 / other.mass + (ra * ra) / a.inertia + (rb * rb) / other.inertia),
        };
      };
    for (const item of list) {
      const { nx: x, ny: y, push, rub } = item.touch;
      hit(item, x * push - y * rub, y * push + x * rub);
    }
    const load = rope && bodies[rope.body],
      lx = load ? Math.sin(load.turn) * load.slabs[0][3] : 0,
      ly = load ? -Math.cos(load.turn) * load.slabs[0][3] : 0,
      wx = load ? load.x + lx - rope!.x : 0,
      wy = load ? load.y + ly - rope!.y : 1,
      far = Math.hypot(wx, wy),
      over = far - (rope?.length ?? 0),
      lever = (lx * wy - ly * wx) / far;
    let pulled = 0;
    if (load) {
      // The air's drag on what swings, chosen.
      load.vx *= Math.exp(-0.35 * dt);
      load.spin *= Math.exp(-1.5 * dt);
    }
    for (let turn = 0; turn < touchTurns; turn++) {
      if (load) {
        const speed = (load.vx * wx + load.vy * wy) / far + load.spin * lever,
          goal = over < 0 ? -over / dt : -Math.min((0.3 * over) / dt, 3),
          pull = Math.min(
            0,
            Math.max(
              -6 * floatingGravity * dt * load.mass,
              pulled - (speed - goal) / (1 / load.mass + lever ** 2 / load.inertia),
            ),
          ),
          more = pull - pulled;
        load.vx += (more * wx) / far / load.mass;
        load.vy += (more * wy) / far / load.mass;
        load.spin += (more * lever) / load.inertia;
        pulled = pull;
      }
      for (const item of list) {
        const { touch } = item,
          { nx: x, ny: y } = touch,
          straight = along(item, x, y),
          // Pushed apart by a tenth of what is too deep each slice, but for a skin that keeps the touch.
          apartBy = (0.1 / dt) * Math.max(0, touch.deep - 0.1 * h),
          push = Math.max(0, touch.push + straight.heavy * (apartBy - straight.speed));
        hit(item, x * (push - touch.push), y * (push - touch.push));
        touch.push = push;
        const sideways = along(item, -y, x),
          most = friction * push,
          rub = Math.min(most, Math.max(-most, touch.rub - sideways.heavy * sideways.speed));
        hit(item, -y * (rub - touch.rub), x * (rub - touch.rub));
        touch.rub = rub;
      }
    }
  }

  return {
    bodies,
    columns: nx,
    rows: ny,
    cell: h,
    count,
    px,
    py,
    pu,
    pv,
    fill,
    kind,
    psi,
    solid,
    step() {
      cover();
      scatter();
      sort();
      gravity();
      gather();
      solve();
      project();
      move();
    },
    /** The most a cell still gains or loses after the last solve, in metres a second through one face. */
    leftOver: () => left,
    group: () => group,
    touches: () => touches,
    hang: (from: typeof rope) => (rope = from),
  };
}

const bump = (t: number) => {
  const a = Math.abs(t);
  return a < 0.5 ? 0.75 - a * a : a < 1.5 ? 0.5 * (1.5 - a) ** 2 : 0;
};
function noise(seed: number) {
  let h = Math.imul(seed, 747796405) + 2891336453;
  h = Math.imul((h >>> ((h >>> 28) + 4)) ^ h, 277803737);
  return (((h >>> 22) ^ h) >>> 8) / 16777216;
}
export function inBody(body: FloatingBody, x: number, y: number) {
  const c = Math.cos(body.turn),
    s = Math.sin(body.turn),
    dx = x - body.x,
    dy = y - body.y;
  return body.slabs.some((slab) => within(slab, c * dx + s * dy, c * dy - s * dx));
}
/** The speed of a face inside a wall: along with the water, but not into the wall. `rise` is where the wall lies. */
function beside(speed: number, weight: number, wall: number, rise: number) {
  if (weight <= 1e-3) {
    return wall;
  }
  return rise > 0 ? Math.min(speed, wall) : rise < 0 ? Math.max(speed, wall) : speed;
}
