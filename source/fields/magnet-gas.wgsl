// Magnetised gas in the plane (ideal MHD). Units: magnetic pressure is B²/2. y runs up: row 0 is the lowest.
// A cell holds the gas (ρ, ρu, ρv, E without B0) in its middle and A at its lower left corner; B = B0 + curl(A). So the
// field has no sources by construction, and A0 + A is constant along field lines, which makes the lines contours. Only
// the energy without B0 is kept (Tanaka, J. Comput. Phys. 111, 1994), else the gas pressure near the magnet would be the
// small difference of two large numbers.
// The step is the gas solver's: one unsplit MUSCL-Hancock step, here with the HLLD flux (Miyoshi and Kusano, J. Comput.
// Phys. 208, 2005) written for the energy without B0, and the plain HLL flux where a predicted state is not physical (from
// the cells' own states) and in shocks, which HLLD lets grow bumps where they lie along the grid. A follows from the same
// fluxes, taken to the corners after Gardiner and Stone (J. Comput. Phys. 205, 2005).
// Wind comes in at the left; the other sides are open. Whoever composes this gives `mg_given(at)`, the field B0 at a place,
// which must have no current and no sources, and a resting ball round (0, 0) or a radius of 0.

struct MagnetGas {
  nodes: vec2u,
  cell: f32,
  slice: f32, // the longest step
  wind: vec4f, // density, speed, pressure and the field up
  ball: vec4f, // its radius, the gas on it (density, pressure) and how fast field lines slip through it
  origin: vec2f, // the lower left edge
  least: f32, // the lowest gas pressure
  limit: f32, // magnetic waves run at most this fast: gas too thin for its field is made as dense as that takes
}
// `turn`: A is only told up to a constant, and what a steady wind adds to it is taken off. `turn` is that, within
// MG_TURN, so that A keeps its digits.
struct MagnetPace { fastest: atomic<u32>, slice: f32, turn: f32, pad: f32, }

@group(0) @binding(0) var<uniform> mg: MagnetGas;
@group(0) @binding(1) var<storage, read> gas_now: array<vec4f>;
@group(0) @binding(2) var<storage, read> lines_now: array<f32>;
@group(0) @binding(3) var<storage, read_write> gas_next: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> lines_next: array<f32>;
@group(0) @binding(5) var<storage, read_write> mg_pace: MagnetPace;

const MG_GAMMA = 1.6666667;
// The share of a cell the fastest waves of both axes together cross in a step.
const MG_COURANT = 0.8;
const MG_TURN = 10.24;

// A group's 8 x 8 cells with two more on every side: ρ, u, v, p; and A at the corners of these.
const MG_NEAR = 12i;
var<workgroup> mg_near: array<vec4f, 144>;
const MG_CORNERS = 13i;
var<workgroup> mg_lines: array<f32, 169>;
// The group's cells and one more on every side: their states at their west, east, south and north face half a step ahead
// (ρ, u, v, p, the field along the face without B0), how fast A changes in them, and whether they are in a shock.
const MG_RING = 10i;
var<workgroup> mg_ahead: array<f32, 2000>;
var<workgroup> mg_push: array<f32, 100>;
var<workgroup> mg_shock: array<f32, 100>;
// Fluxes of ρ, ρu, ρv, E and the field along the face: through west faces, then south faces, 9 x 9 each; the first lies
// left of and below the group.
var<workgroup> mg_flux: array<f32, 810>;
var<workgroup> mg_fast: atomic<u32>;

fn mg_index(c: vec2i) -> u32 { return u32(c.y) * mg.nodes.x + u32(c.x); }
fn mg_place(c: vec2f) -> vec2f { return mg.origin + mg.cell * c; }

// A at a corner of a row in the grid, also left and right of it: the wind brings its own field and nothing of B0.
fn mg_along(i: i32, j: i32) -> f32 {
  let last = i32(mg.nodes.x) - 1;
  if (i < 0) {
    var a = lines_now[mg_index(vec2i(0, j))];
    for (var k = -1; k >= i; k--) {
      a += mg.cell * (mg.wind.w - mg_given(mg_place(vec2f(f32(k) + 0.5, f32(j)))).y);
    }
    return a;
  }
  if (i > last) {
    let a = lines_now[mg_index(vec2i(last, j))];
    return a + f32(i - last) * (a - lines_now[mg_index(vec2i(last - 1, j))]);
  }
  return lines_now[mg_index(vec2i(i, j))];
}
fn mg_corner(c: vec2i) -> f32 {
  let last = i32(mg.nodes.y) - 1;
  if (c.y < 0) {
    let a = mg_along(c.x, 0);
    return a + f32(-c.y) * (a - mg_along(c.x, 1));
  }
  if (c.y > last) {
    let a = mg_along(c.x, last);
    return a + f32(c.y - last) * (a - mg_along(c.x, last - 1));
  }
  return mg_along(c.x, c.y);
}

fn mg_load_line(k: i32, group: vec2i) {
  mg_lines[k] = mg_corner(8 * group + vec2i(k % MG_CORNERS, k / MG_CORNERS) - 2);
}
fn mg_load_gas(k: i32, group: vec2i) {
  let c = 8 * group + vec2i(k % MG_NEAR, k / MG_NEAR) - 2;
  mg_near[k] = gas_now[mg_index(clamp(c, vec2i(0), vec2i(mg.nodes) - 1))];
}

// The field in a cell without B0, from the corners at `k`.
fn mg_inside(k: i32) -> vec2f {
  let a = mg_lines[k];
  let b = mg_lines[k + 1];
  let c = mg_lines[k + MG_CORNERS];
  let d = mg_lines[k + MG_CORNERS + 1];
  return vec2f(c - a + d - b, a - b + c - d) / (2.0 * mg.cell);
}
fn mg_corner_of(near: i32) -> i32 { return near + near / MG_NEAR; }

// From what is stored to ρ, u, v, p.
fn mg_unpack(k: i32, group: vec2i) {
  let c = 8 * group + vec2i(k % MG_NEAR, k / MG_NEAR) - 2;
  if (c.x < 0) {
    mg_near[k] = vec4f(mg.wind.x, mg.wind.y, 0.0, mg.wind.z);
    return;
  }
  // A cell beyond the grid is the last one in it, whose field its energy counts.
  let back = clamp(c, vec2i(0), vec2i(mg.nodes) - 1) - c;
  let b = mg_inside(mg_corner_of(k) + back.x + back.y * MG_CORNERS);
  let u = mg_near[k];
  let v = u.yz / u.x;
  let p = (MG_GAMMA - 1.0) * (u.w - 0.5 * u.x * dot(v, v) - 0.5 * dot(b, b));
  mg_near[k] = vec4f(u.x, v, max(p, mg.least));
}

// The mean slope, at most twice the smaller of the two (monotonized central), halved: the way to a face.
fn mg_slope(a: vec4f, b: vec4f) -> vec4f {
  let least = 2.0 * min(abs(a), abs(b));
  let mean = 0.5 * (a + b);
  return 0.5 * select(vec4f(0.0), clamp(mean, -least, least), a * b > vec4f(0.0));
}
fn mg_slope_one(a: f32, b: f32) -> f32 {
  let least = 2.0 * min(abs(a), abs(b));
  return 0.5 * select(0.0, clamp(0.5 * (a + b), -least, least), a * b > 0.0);
}

struct MagnetRate { gas: vec4f, field: vec2f, }
// The flux of ρ, ρu, ρv, E and B through a face where the state is w and the field b besides B0 = g.
fn mg_through(w: vec4f, b: vec2f, g: vec2f, up: bool) -> MagnetRate {
  let whole = b + g;
  let n = select(w.y, w.z, up);
  let through = select(whole.x, whole.y, up);
  let part = select(b.x, b.y, up);
  let q = w.w + 0.5 * dot(b, b) + dot(b, g);
  let m = w.x * n;
  let v = w.yz;
  let push = m * v - through * b - part * g + select(vec2f(q, 0.0), vec2f(0.0, q), up);
  let heat = n * (0.5 * w.x * dot(v, v) + MG_GAMMA / (MG_GAMMA - 1.0) * w.w + dot(whole, b)) - through * dot(v, b);
  let drift = w.y * whole.y - w.z * whole.x;
  return MagnetRate(vec4f(m, push, heat), select(vec2f(0.0, drift), vec2f(-drift, 0.0), up));
}

// Keeps the state w at a face half a step on: `d` is what the cell's four faces bring it in that time.
fn mg_keep(o: i32, w: vec4f, b: vec2f, d: MagnetRate, up: bool) {
  let r = w.x + d.gas.x;
  let v = (w.x * w.yz + d.gas.yz) / r;
  let more = 0.5 * w.x * dot(w.yz, w.yz) - 0.5 * r * dot(v, v) + d.gas.w - dot(d.field, b + 0.5 * d.field);
  mg_ahead[o] = r;
  mg_ahead[o + 1] = v.x;
  mg_ahead[o + 2] = v.y;
  mg_ahead[o + 3] = w.w + (MG_GAMMA - 1.0) * more;
  mg_ahead[o + 4] = select(b.y + d.field.y, b.x + d.field.x, up);
}

fn mg_predict(k: i32, group: vec2i) {
  let ring = vec2i(k % MG_RING, k / MG_RING);
  let near = (ring.y + 1) * MG_NEAR + ring.x + 1;
  let corner = mg_corner_of(near);
  let w = mg_near[near];
  let left = mg_near[near - 1];
  let right = mg_near[near + 1];
  let below = mg_near[near - MG_NEAR];
  let above = mg_near[near + MG_NEAR];
  // Gas squeezed this hard within a cell is in a shock, where slopes would only shake what comes behind it.
  let squeeze = right.y - left.y + above.z - below.z;
  let shock = squeeze < -0.6 * sqrt(MG_GAMMA * w.w / w.x);
  mg_shock[k] = select(0.0, 1.0, shock);
  let flat = select(1.0, 0.0, shock);
  let sx = flat * mg_slope(w - left, right - w);
  let sy = flat * mg_slope(w - below, above - w);
  let b = mg_inside(corner);
  let ty = flat * mg_slope_one(b.y - mg_inside(corner - 1).y, mg_inside(corner + 1).y - b.y);
  let tx = flat * mg_slope_one(b.x - mg_inside(corner - MG_CORNERS).x, mg_inside(corner + MG_CORNERS).x - b.x);
  let a00 = mg_lines[corner];
  let a10 = mg_lines[corner + 1];
  let a01 = mg_lines[corner + MG_CORNERS];
  let a11 = mg_lines[corner + MG_CORNERS + 1];
  let at = mg_place(vec2f(8 * group + ring) - 1.0);
  let h = mg.cell;
  let rw = mg_through(w - sx, vec2f((a01 - a00) / h, b.y - ty), mg_given(at + vec2f(0.0, 0.5 * h)), false);
  let re = mg_through(w + sx, vec2f((a11 - a10) / h, b.y + ty), mg_given(at + vec2f(h, 0.5 * h)), false);
  let rs = mg_through(w - sy, vec2f(b.x - tx, (a00 - a10) / h), mg_given(at + vec2f(0.5 * h, 0.0)), true);
  let rn = mg_through(w + sy, vec2f(b.x + tx, (a01 - a11) / h), mg_given(at + vec2f(0.5 * h, h)), true);
  let half = 0.5 * mg_pace.slice / h;
  let d = MagnetRate(half * (rw.gas - re.gas + rs.gas - rn.gas), half * (rw.field - re.field + rs.field - rn.field));
  mg_keep(20 * k, w - sx, vec2f(b.x, b.y - ty), d, false);
  mg_keep(20 * k + 5, w + sx, vec2f(b.x, b.y + ty), d, false);
  mg_keep(20 * k + 10, w - sy, vec2f(b.x - tx, b.y), d, true);
  mg_keep(20 * k + 15, w + sy, vec2f(b.x + tx, b.y), d, true);
  let v = (w.x * w.yz + d.gas.yz) / (w.x + d.gas.x);
  let field = b + d.field + mg_given(at + vec2f(0.5 * h));
  mg_push[k] = v.x * field.y - v.y * field.x;
}

// The state beside a face: ρ, the speed through and along it, p, and the field along it without B0.
struct MagnetSide { r: f32, n: f32, t: f32, p: f32, b: f32, }
fn mg_side(o: i32, up: bool) -> MagnetSide {
  let u = mg_ahead[o + 1];
  let v = mg_ahead[o + 2];
  return MagnetSide(mg_ahead[o], select(u, v, up), select(v, u, up), mg_ahead[o + 3], mg_ahead[o + 4]);
}
fn mg_side_near(near: i32, up: bool) -> MagnetSide {
  let w = mg_near[near];
  let b = mg_inside(mg_corner_of(near));
  return MagnetSide(w.x, select(w.y, w.z, up), select(w.z, w.y, up), w.w, select(b.y, b.x, up));
}

struct MagnetFan { flux: array<f32, 5>, state: array<f32, 5>, fast: f32, q: f32, }
// What one side brings to a face through which the field `bn` goes besides B0 = g (through, along).
fn mg_fan(s: MagnetSide, bn: f32, g: vec2f) -> MagnetFan {
  let field = g.x + bn;
  let along = g.y + s.b;
  let sound = MG_GAMMA * s.p / s.r;
  let both = sound + (field * field + along * along) / s.r;
  let fast = sqrt(0.5 * (both + sqrt(max(0.0, both * both - 4.0 * sound * field * field / s.r))));
  // The pressure of gas and field, without that of B0.
  let q = s.p + bn * (0.5 * bn + g.x) + s.b * (0.5 * s.b + g.y);
  let motion = 0.5 * s.r * (s.n * s.n + s.t * s.t);
  let turn = s.n * bn + s.t * s.b;
  let m = s.r * s.n;
  let flux = array<f32, 5>(
    m,
    m * s.n + q - bn * (2.0 * g.x + bn),
    m * s.t - (field * s.b + bn * g.y),
    s.n * (motion + MG_GAMMA / (MG_GAMMA - 1.0) * s.p + field * bn + along * s.b) - field * turn,
    s.n * along - s.t * field,
  );
  let energy = s.p / (MG_GAMMA - 1.0) + motion + 0.5 * (bn * bn + s.b * s.b);
  return MagnetFan(flux, array<f32, 5>(s.r, m, s.r * s.t, energy, s.b), fast, q);
}

fn mg_put(o: i32, f: array<f32, 5>, up: bool) {
  mg_flux[o] = f[0];
  mg_flux[o + 1] = select(f[1], f[2], up);
  mg_flux[o + 2] = select(f[2], f[1], up);
  mg_flux[o + 3] = f[3];
  mg_flux[o + 4] = f[4];
}

// HLLD (Miyoshi and Kusano 2005) for the energy without B0, or HLL's one state between the waves where `plain`.
fn mg_cross(o: i32, l: MagnetSide, r: MagnetSide, bn: f32, g: vec2f, plain: bool, up: bool) {
  let fl = mg_fan(l, bn, g);
  let fr = mg_fan(r, bn, g);
  let fast = max(fl.fast, fr.fast);
  let sl = min(l.n, r.n) - fast;
  let sr = max(l.n, r.n) + fast;
  if (sl >= 0.0) {
    mg_put(o, fl.flux, up);
    return;
  }
  if (sr <= 0.0) {
    mg_put(o, fr.flux, up);
    return;
  }
  if (plain) {
    var f: array<f32, 5>;
    for (var k = 0; k < 5; k++) {
      f[k] = (sr * fl.flux[k] - sl * fr.flux[k] + sl * sr * (fr.state[k] - fl.state[k])) / (sr - sl);
    }
    mg_put(o, f, up);
    return;
  }
  let field = g.x + bn;
  let square = field * field;
  let kl = l.r * (sl - l.n);
  let kr = r.r * (sr - r.n);
  // The speed and pressure between the two fast waves.
  let sm = (kr * r.n - kl * l.n - fr.q + fl.q) / (kr - kl);
  let q = (kr * fl.q - kl * fr.q + kl * kr * (r.n - l.n)) / (kr - kl);
  let rl = kl / (sl - sm);
  let rr = kr / (sr - sm);
  let nl = kl * (sl - sm) - square;
  let nr = kr * (sr - sm) - square;
  let still_l = abs(nl) <= 1e-5 * max(square, kl * (sl - sm));
  let still_r = abs(nr) <= 1e-5 * max(square, kr * (sr - sm));
  let al = g.y + l.b;
  let ar = g.y + r.b;
  let tl = select(l.t - field * al * (sm - l.n) / nl, l.t, still_l);
  let tr = select(r.t - field * ar * (sm - r.n) / nr, r.t, still_r);
  let bl = select(al * (kl * (sl - l.n) - square) / nl, al, still_l) - g.y;
  let br = select(ar * (kr * (sr - r.n) - square) / nr, ar, still_r) - g.y;
  let wl = sm * bn + tl * bl;
  let wr = sm * bn + tr * br;
  let el = ((sl - l.n) * fl.state[3] - fl.q * l.n + q * sm + field * (l.n * bn + l.t * l.b - wl)) / (sl - sm);
  let er = ((sr - r.n) * fr.state[3] - fr.q * r.n + q * sm + field * (r.n * bn + r.t * r.b - wr)) / (sr - sm);
  let root_l = sqrt(rl);
  let root_r = sqrt(rr);
  let way = sign(field);
  let first = sm - abs(field) / root_l;
  let last = sm + abs(field) / root_r;
  // Between the two Alfvén waves the speed and field along the face are shared.
  let t = (root_l * tl + root_r * tr + (br - bl) * way) / (root_l + root_r);
  let b = (root_l * br + root_r * bl + root_l * root_r * (tr - tl) * way) / (root_l + root_r);
  let w = sm * bn + t * b;
  var f = fl.flux;
  if (sm >= 0.0) {
    let s = select(0.0, first, first < 0.0);
    f[0] += sl * (rl - fl.state[0]);
    f[1] += sl * (rl * sm - fl.state[1]);
    f[2] += sl * (rl * tl - fl.state[2]) + s * rl * (t - tl);
    f[3] += sl * (el - fl.state[3]) - s * root_l * (wl - w) * way;
    f[4] += sl * (bl - fl.state[4]) + s * (b - bl);
  } else {
    let s = select(0.0, last, last > 0.0);
    f = fr.flux;
    f[0] += sr * (rr - fr.state[0]);
    f[1] += sr * (rr * sm - fr.state[1]);
    f[2] += sr * (rr * tr - fr.state[2]) + s * rr * (t - tr);
    f[3] += sr * (er - fr.state[3]) + s * root_r * (wr - w) * way;
    f[4] += sr * (br - fr.state[4]) + s * (b - br);
  }
  mg_put(o, f, up);
}

// The faces: first those across x, whose cells are i 0 to 8 and j -1 to 7, then those across y with i -1 to 7, j 0 to 8.
fn mg_face(k: i32, group: vec2i) {
  let up = k >= 81;
  let f = k % 81;
  let c = vec2i(f % 9, f / 9) - select(vec2i(0, 1), vec2i(1, 0), up);
  let ring = (c.y + 1) * MG_RING + c.x + 1;
  let near = (c.y + 2) * MG_NEAR + c.x + 2;
  let corner = mg_corner_of(near);
  let before = select(1, MG_RING, up);
  let far = 20 * (ring - before) + select(5, 15, up);
  let own = 20 * ring + select(0, 10, up);
  let a = mg_lines[corner];
  let bn = select(mg_lines[corner + MG_CORNERS] - a, a - mg_lines[corner + 1], up) / mg.cell;
  let g = mg_given(mg_place(vec2f(8 * group + c) + select(vec2f(0.0, 0.5), vec2f(0.5, 0.0), up)));
  let given = select(g, g.yx, up);
  // A state that is not physical: the cells' own ones, by the plain flux.
  let real = min(min(mg_ahead[far], mg_ahead[far + 3]), min(mg_ahead[own], mg_ahead[own + 3])) > 0.0;
  if (real) {
    let plain = mg_shock[ring] + mg_shock[ring - before] > 0.0;
    mg_cross(5 * k, mg_side(far, up), mg_side(own, up), bn, given, plain, up);
  } else {
    let other = near - select(1, MG_NEAR, up);
    mg_cross(5 * k, mg_side_near(other, up), mg_side_near(near, up), bn, given, true, up);
  }
}

fn mg_flux_at(o: i32) -> vec4f { return vec4f(mg_flux[o], mg_flux[o + 1], mg_flux[o + 2], mg_flux[o + 3]); }
// The value from the side gas streams from.
fn mg_pick(m: f32, minus: f32, plus: f32) -> f32 {
  return select(select(0.5 * (minus + plus), plus, m < 0.0), minus, m > 0.0);
}

struct MagnetCell { gas: vec4f, more: f32, } // more: A, or how fast its waves cross both axes together
// The cell `at` of the group a step later, and A at its corner.
fn mg_after(at: vec2i, group: vec2i) -> MagnetCell {
  let c = 8 * group + at;
  let near = (at.y + 2) * MG_NEAR + at.x + 2;
  let corner = mg_corner_of(near);
  let ring = (at.y + 1) * MG_RING + at.x + 1;
  let x = 5 * ((at.y + 1) * 9 + at.x);
  let y = 5 * (81 + at.y * 9 + at.x + 1);
  let h = mg.cell;
  let dt = mg_pace.slice;
  let a = mg_lines[corner];
  let steady = mg.wind.y * mg.wind.w;
  let here = mg_place(vec2f(c));
  var line = a;
  if (length(here) < mg.ball.x) {
    let around = mg_lines[corner - 1] + mg_lines[corner + 1] + mg_lines[corner - MG_CORNERS] + mg_lines[corner + MG_CORNERS];
    line += dt * (mg.ball.w * (around - 4.0 * a) / (h * h) - steady);
  } else {
    // A changes by u·By − v·Bx, taken from the four faces that meet here (Gardiner and Stone 2005).
    let lower = mg_flux[x - 45 + 4];
    let upper = mg_flux[x + 4];
    let before = -mg_flux[y - 5 + 4];
    let after = -mg_flux[y + 4];
    let sw = mg_push[ring - MG_RING - 1];
    let se = mg_push[ring - MG_RING];
    let nw = mg_push[ring - 1];
    let ne = mg_push[ring];
    let sides = mg_pick(mg_flux[x - 45], before - sw, after - se) + mg_pick(mg_flux[x], before - nw, after - ne)
      + mg_pick(mg_flux[y - 5], lower - sw, upper - nw) + mg_pick(mg_flux[y], lower - se, upper - ne);
    line += dt * (0.25 * (lower + upper + before + after + sides) - steady);
  }
  var gas = gas_now[mg_index(c)];
  if (length(here + 0.5 * h) >= mg.ball.x) {
    gas += dt / h * (mg_flux_at(x) - mg_flux_at(x + 5) + mg_flux_at(y) - mg_flux_at(y + 45));
  }
  return MagnetCell(gas, line);
}

// What must hold of a stored cell, given its corners: gas on the ball rests, none is too thin for its field or too cold.
fn mg_hold(gas: vec4f, b: vec2f, middle: vec2f) -> MagnetCell {
  var u = gas;
  let own = 0.5 * dot(b, b);
  if (length(middle) < mg.ball.x) {
    return MagnetCell(vec4f(mg.ball.y, 0.0, 0.0, mg.ball.z / (MG_GAMMA - 1.0) + own), 0.0);
  }
  let whole = b + mg_given(middle);
  let square = dot(whole, whole);
  let dense = square / (mg.limit * mg.limit);
  let v = u.yz / u.x;
  if (u.x < dense) {
    u.w += 0.5 * (dense - u.x) * dot(v, v);
    u = vec4f(dense, dense * v, u.w);
  }
  let rest = 0.5 * u.x * dot(v, v) + own;
  let p = max((MG_GAMMA - 1.0) * (u.w - rest), mg.least);
  u.w = rest + p / (MG_GAMMA - 1.0);
  return MagnetCell(u, abs(v.x) + abs(v.y) + 2.0 * sqrt((MG_GAMMA * p + square) / u.x));
}

@compute @workgroup_size(8, 8)
fn magnet_step(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) local: u32) {
  let group = vec2i(id.xy);
  let own = i32(local);
  for (var k = own; k < 169; k += 64) { mg_load_line(k, group); }
  for (var k = own; k < 144; k += 64) { mg_load_gas(k, group); }
  workgroupBarrier();
  for (var k = own; k < 144; k += 64) { mg_unpack(k, group); }
  workgroupBarrier();
  for (var k = own; k < 100; k += 64) { mg_predict(k, group); }
  workgroupBarrier();
  for (var k = own; k < 162; k += 64) { mg_face(k, group); }
  workgroupBarrier();
  let at = vec2i(own % 8, own / 8);
  let c = 8 * group + at;
  if (all(c < vec2i(mg.nodes))) {
    let next = mg_after(at, group);
    let index = mg_index(c);
    gas_next[index] = next.gas;
    lines_next[index] = next.more;
  }
}

// After every step: each cell's own rules, which need the new A at its corners, and the length of the next step.
@group(0) @binding(6) var<storage, read_write> gas_held: array<vec4f>;
@compute @workgroup_size(8, 8)
fn magnet_hold(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) local: u32) {
  let c = vec2i(id.xy);
  if (all(c < vec2i(mg.nodes))) {
    let a = mg_corner(c);
    let b = mg_corner(c + vec2i(1, 0));
    let d = mg_corner(c + vec2i(0, 1));
    let e = mg_corner(c + vec2i(1, 1));
    let field = vec2f(d - a + e - b, a - b + d - e) / (2.0 * mg.cell);
    let held = mg_hold(gas_held[mg_index(c)], field, mg_place(vec2f(c) + 0.5));
    gas_held[mg_index(c)] = held.gas;
    atomicMax(&mg_fast, bitcast<u32>(held.more));
  }
  workgroupBarrier();
  if (local == 0u) { atomicMax(&mg_pace.fastest, atomicLoad(&mg_fast)); }
}
// Where waves outrun what the longest step allows, the next is shorter and the gas falls a little behind the clock.
@compute @workgroup_size(1)
fn magnet_pace() {
  let fastest = bitcast<f32>(atomicExchange(&mg_pace.fastest, 0u));
  let turned = mg_pace.turn + mg_pace.slice * mg.wind.y * mg.wind.w;
  mg_pace.turn = turned - MG_TURN * floor(turned / MG_TURN);
  mg_pace.slice = min(mg.slice, MG_COURANT * mg.cell / max(fastest, 1e-9));
}
