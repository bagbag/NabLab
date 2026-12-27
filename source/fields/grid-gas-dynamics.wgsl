// Compressible gas dynamics (fx-0maku, ruling fx-k7fy1): the Euler equations for an ideal gas, γ = 1.4, on the grid's
// cells. A node holds the conserved state (ρ, ρu, ρv, E) in world units and scene seconds, y down. A slice is one
// dimensionally unsplit MUSCL-Hancock step with the HLLC flux (Toro, Riemann Solvers and Numerical Methods for Fluid
// Dynamics, 3rd ed., 2009, ch. 13 and 10): each cell reconstructs its primitives to its four faces with the minmod
// limiter, advances those face states half a step by its own x and y flux differences, and every face then takes one
// Riemann flux from the two cells it joins. A face whose predicted state on either side has ρ <= 0 or p <= 0 takes the
// first-order Rusanov flux of the two cell states instead. The decision is the face's, made from its two cells alone, so
// both cells sharing it get the same flux and mass, momentum and energy stay conserved.
// Walls (the medium's plane 0, solid where positive) reflect: a wall beside a cell is that cell's own state in a mirror
// (gd_mirror), and wall cells never change. Reflect edges mirror the same way, wrap edges are periodic and
// open edges copy the edge cell (zero gradient), except that an authored inflow state fills the ghost cells left of the
// grid. Planes 1 and 2 are the initial density and pressure (the value where the input exceeds the level, else 0 for the
// ambient parameters).
// Composed after grid-common.wgsl, which wants grid_value and grid_wall: the state is not read through them here.

struct Gas {
  shape: GridShape,
  a: vec4f, // dt/h in scene seconds per world unit, ambient density, ambient pressure, 1 for open edges
  b: vec4f, // inflow speed, density, pressure, 1 where open edges inflow at the left
  fill: u32, // unused
  charge: f32, // the density of a charge
  cooling: f32, // the share of its excess heat hot gas gives off in a slice
  cells: f32, // along a world unit
  keeps: f32, // 1 where each cell keeps the highest pressure it has felt since Restart
}
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> gas: Gas;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// Planes of one cell count each: walls (input minus level), initial density, initial pressure.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// The words the pace is kept in: the fastest signal seen since the last slice, where one outran the authored bound, then
// dt/h of the slice under way. Both are bits of an f32, which sort as the numbers do. After them, where the grid keeps it,
// the highest pressure of each cell but the last two.
@group(0) @binding(6) var<storage, read_write> haste: array<atomic<u32>>;
// Sticky: nonzero once a value ran away or left the physical range; the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const GD_GAMMA = 1.4;
// Hot gas cools down to this many times the temperature of the air at rest.
const GD_EMBER = 1.7;
// In a wind, waves run out into a strip this many world units wide along the edges, where the gas is drawn to the wind's own
// state: a plain open edge throws a slanting shock back.
const GD_CALM = 0.083;
const GD_X = vec2i(1, 0);
const GD_Y = vec2i(0, 1);

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn gd_outside(id: vec3u) -> bool {
  return any(id.xy >= gas.shape.nodes);
}

fn gd_cells() -> u32 {
  return gas.shape.nodes.x * gas.shape.nodes.y;
}

fn gd_pressure(u: vec4f) -> f32 {
  return (GD_GAMMA - 1.0) * (u.w - 0.5 * (u.y * u.y + u.z * u.z) / u.x);
}

fn gd_conserved(rho: f32, v: vec2f, p: f32) -> vec4f {
  return vec4f(rho, rho * v, p / (GD_GAMMA - 1.0) + 0.5 * rho * dot(v, v));
}

// (ρ, u, v, p)
fn gd_primitive(u: vec4f) -> vec4f {
  return vec4f(u.x, u.y / u.x, u.z / u.x, gd_pressure(u));
}

fn gd_from_primitive(w: vec4f) -> vec4f {
  return gd_conserved(w.x, w.yz, w.w);
}

fn gd_valid(u: vec4f) -> bool {
  return u.x > 0.0 && gd_pressure(u) > 0.0;
}

fn gd_sound(u: vec4f) -> f32 {
  return sqrt(GD_GAMMA * gd_pressure(u) / u.x);
}

// The flux across a face normal to x; y faces swap the momentum components in and out (gd_flux).
fn gd_physical(u: vec4f) -> vec4f {
  let v = u.y / u.x;
  let p = gd_pressure(u);
  return vec4f(u.y, u.y * v + p, u.z * v, (u.w + p) * v);
}

fn gd_swap(u: vec4f) -> vec4f {
  return vec4f(u.x, u.z, u.y, u.w);
}

fn gd_node_index(p: vec2i) -> u32 {
  return u32(p.y) * gas.shape.nodes.x + u32(p.x);
}

fn gd_in_range(p: vec2i) -> bool {
  return all(p >= vec2i(0)) && all(p < vec2i(gas.shape.nodes));
}

fn gd_is_wall(index: u32) -> bool {
  return medium[index] > 0.0;
}

// The node p reads as: wrap folds it, reflect mirrors it with the normal momentum reversed, open clamps it. The
// authored inflow replaces what lies left of the grid.
fn gd_ghost_source(p: vec2i) -> vec2i {
  let n = vec2i(gas.shape.nodes);
  if (gas.shape.edges == 1u) {
    return (p % n + n) % n;
  }
  if (gas.a.w > 0.5) {
    return clamp(p, vec2i(0), n - 1);
  }
  return select(select(p, 2 * n - 1 - p, p >= n), -1 - p, p < vec2i(0));
}

fn gd_raw(index: u32) -> vec4f {
  let b = 4u * index;
  return vec4f(current[b], current[b + 1u], current[b + 2u], current[b + 3u]);
}

// The state at p, whether p is in the grid or a ghost (never a wall: a wall is handled by gd_beside).
fn gd_state(p: vec2i) -> vec4f {
  if (gd_in_range(p)) {
    return gd_raw(gd_node_index(p));
  }
  if (gas.a.w > 0.5 && gas.b.w > 0.5 && p.x < 0) {
    return gd_conserved(gas.b.y, vec2f(gas.b.x, 0.0), gas.b.z);
  }
  let q = gd_ghost_source(p);
  var u = gd_raw(gd_node_index(q));
  if (gas.shape.edges == 0u && gas.a.w < 0.5) {
    if (q.x != p.x) {
      u.y = -u.y;
    }
    if (q.y != p.y) {
      u.z = -u.z;
    }
  }
  return u;
}

// Whether p is solid: a wall node, or a ghost that copies one.
fn gd_wall_at(p: vec2i) -> bool {
  if (gd_in_range(p)) {
    return gd_is_wall(gd_node_index(p));
  }
  if (gas.a.w > 0.5 && gas.b.w > 0.5 && p.x < 0) {
    return false;
  }
  return gd_is_wall(gd_node_index(gd_ghost_source(p)));
}

// A slice stays stable while the signals of both axes together cross at most this many cells in it.
const GD_COURANT = 1.0;

fn gd_sane(u: vec4f) -> bool {
  return gd_valid(u) && !(grid_runaway(u.x) || grid_runaway(u.y) || grid_runaway(u.z) || grid_runaway(u.w));
}

// Tells the next slice of a cell whose signals outrun the authored bound.
fn gd_watch(u: vec4f) {
  let told = gd_signals(u);
  if (told > 0u) { atomicMax(&haste[0], told); }
}
// The bits of its signals where they outrun the bound, else 0.
fn gd_signals(u: vec4f) -> u32 {
  let signals = (abs(u.y) + abs(u.z)) / u.x + 2.0 * gd_sound(u);
  return select(0u, bitcast<u32>(signals), signals * gas.a.x > GD_COURANT);
}

// How long the slice is that follows: dt/h as authored, or shorter while something outruns the bound. The gas then falls a
// moment behind the clock, and nothing is lost: every face still hands on what it takes.
@compute @workgroup_size(1)
fn gas_pace() {
  let fastest = bitcast<f32>(atomicExchange(&haste[0], 0u));
  atomicStore(&haste[1], bitcast<u32>(min(gas.a.x, GD_COURANT / max(fastest, 1e-9))));
}

// The state u of the fluid cell c in the mirror of the wall beside it. The cells' own edges are the mirror, which keeps
// every gram; in a wind, where gas comes and goes anyway, it is the wall's true slope, so that a slanted wall is not felt
// as a stair.
fn gd_mirror(u: vec4f, c: vec2i, along_y: bool) -> vec4f {
  if (gas.a.w > 0.5 && gas.b.w > 0.5) {
    let top = vec2i(gas.shape.nodes) - 1;
    let at = clamp(c, vec2i(1), top - 1);
    let slope = vec2f(
      medium[gd_node_index(at + GD_X)] - medium[gd_node_index(at - GD_X)],
      medium[gd_node_index(at + GD_Y)] - medium[gd_node_index(at - GD_Y)],
    );
    let steep = length(slope);
    if (steep > 1e-6) {
      let normal = slope / steep;
      return vec4f(u.x, u.yz - 2.0 * dot(u.yz, normal) * normal, u.w);
    }
  }
  return select(vec4f(u.x, -u.y, u.z, u.w), vec4f(u.x, u.y, -u.z, u.w), along_y);
}

// The state a fluid cell c sees at its neighbour c + d: a wall is c's own state in its mirror.
fn gd_beside(c: vec2i, d: vec2i, own: vec4f) -> vec4f {
  if (gd_wall_at(c + d)) {
    return gd_mirror(own, c, d.x == 0);
  }
  return gd_state(c + d);
}

// A group's 8 x 8 cells and the two rings around them, read once: their states, zero in a wall.
const GD_NEAR = 12u;
var<workgroup> gd_near: array<vec4f, 144>;
// Whether anything happens in the group: gas that is the same all over it stays as it is.
var<workgroup> gd_busy: atomic<u32>;
// The fastest signals in the group, so that not all its cells wait for the one word they are told in.
var<workgroup> gd_fast: atomic<u32>;
fn gd_tell() {
  let told = atomicLoad(&gd_fast);
  if (told > 0u) { atomicMax(&haste[0], told); }
}

// The same for the cell c at `near` in the group's cells.
fn gd_next(c: vec2i, near: u32, d: vec2i, own: vec4f) -> vec4f {
  let there = gd_near[u32(i32(near) + d.x + d.y * i32(GD_NEAR))];
  if (there.x == 0.0) {
    return gd_mirror(own, c, d.x == 0);
  }
  return there;
}

fn gd_minmod(a: vec4f, b: vec4f) -> vec4f {
  return select(vec4f(0.0), select(max(a, b), min(a, b), a > vec4f(0.0)), a * b > vec4f(0.0));
}

// The slope in a cell of state w. The edge of another gas, where the density jumps and the pressure does not, gets the
// steeper mean of van Leer, so that bubbles and smoke keep their curls. A shock and the faint streaks behind it do not.
fn gd_slope(w: vec4f, a: vec4f, b: vec4f) -> vec4f {
  let least = gd_minmod(a, b);
  let rise = abs(least.xw) / w.xw;
  let steep = select(least.x, 2.0 * a.x * b.x / (a.x + b.x), a.x * b.x > 0.0);
  return vec4f(mix(least.x, steep, smoothstep(0.02, 0.08, rise.x - rise.y)), least.yzw);
}

// The half-step face states of cell c in the order west, east, south, north (conserved). The primitives (ρ, u, v, p)
// are limited slopes of the cell's own two neighbours along each axis.
fn gd_predict(c: vec2i, near: u32, own: vec4f) -> array<vec4f, 4> {
  let w = gd_primitive(own);
  let dx = gd_slope(w, w - gd_primitive(gd_next(c, near, -GD_X, own)), gd_primitive(gd_next(c, near, GD_X, own)) - w);
  let dy = gd_slope(w, w - gd_primitive(gd_next(c, near, -GD_Y, own)), gd_primitive(gd_next(c, near, GD_Y, own)) - w);
  let uw = gd_from_primitive(w - 0.5 * dx);
  let ue = gd_from_primitive(w + 0.5 * dx);
  let us = gd_from_primitive(w - 0.5 * dy);
  let un = gd_from_primitive(w + 0.5 * dy);
  // The cell's own flux difference over half a step, both axes, added to every face state.
  let evolve = 0.5 * bitcast<f32>(atomicLoad(&haste[1])) * (
    gd_physical(uw) - gd_physical(ue) + gd_swap(gd_physical(gd_swap(us))) - gd_swap(gd_physical(gd_swap(un)))
  );
  return array<vec4f, 4>(uw + evolve, ue + evolve, us + evolve, un + evolve);
}

// HLLC (Toro 10.4) across a face normal to x from L to R, with the wave speeds of the pressure-based estimates (10.5.2).
fn gd_hllc(ul: vec4f, ur: vec4f) -> vec4f {
  let wl = gd_primitive(ul);
  let wr = gd_primitive(ur);
  let cl = gd_sound(ul);
  let cr = gd_sound(ur);
  let pmean = 0.5 * (wl.w + wr.w) - 0.125 * (wr.y - wl.y) * (wl.x + wr.x) * (cl + cr);
  let pstar = max(0.0, pmean);
  let g = (GD_GAMMA + 1.0) / (2.0 * GD_GAMMA);
  let ql = select(sqrt(1.0 + g * (pstar / wl.w - 1.0)), 1.0, pstar <= wl.w);
  let qr = select(sqrt(1.0 + g * (pstar / wr.w - 1.0)), 1.0, pstar <= wr.w);
  let sl = wl.y - cl * ql;
  let sr = wr.y + cr * qr;
  let fl = gd_physical(ul);
  let fr = gd_physical(ur);
  if (sl >= 0.0) {
    return fl;
  }
  if (sr <= 0.0) {
    return fr;
  }
  let sm = (wr.w - wl.w + wl.x * wl.y * (sl - wl.y) - wr.x * wr.y * (sr - wr.y)) /
    (wl.x * (sl - wl.y) - wr.x * (sr - wr.y));
  if (sm >= 0.0) {
    let k = wl.x * (sl - wl.y) / (sl - sm);
    let star = vec4f(k, k * sm, k * wl.z, k * (ul.w / wl.x + (sm - wl.y) * (sm + wl.w / (wl.x * (sl - wl.y)))));
    return fl + sl * (star - ul);
  }
  let k = wr.x * (sr - wr.y) / (sr - sm);
  let star = vec4f(k, k * sm, k * wr.z, k * (ur.w / wr.x + (sm - wr.y) * (sm + wr.w / (wr.x * (sr - wr.y)))));
  return fr + sr * (star - ur);
}

// First order: the local Lax-Friedrichs flux, which keeps density and pressure positive under the CFL limit.
fn gd_rusanov(ul: vec4f, ur: vec4f) -> vec4f {
  let smax = max(abs(ul.y / ul.x) + gd_sound(ul), abs(ur.y / ur.x) + gd_sound(ur));
  return 0.5 * (gd_physical(ul) + gd_physical(ur)) - 0.5 * smax * (ur - ul);
}

// The flux across the face between a and b = a + d in x or y: from the predicted states `pl` (a's far face) and `pr`
// (b's near face) unless either left the physical range, else Rusanov on the cell states `ul` and `ur`.
fn gd_flux(pl: vec4f, pr: vec4f, ul: vec4f, ur: vec4f, along_y: bool) -> vec4f {
  var l = pl;
  var r = pr;
  let fallback = !(gd_valid(pl) && gd_valid(pr));
  if (fallback) {
    l = ul;
    r = ur;
  }
  if (along_y) {
    l = gd_swap(l);
    r = gd_swap(r);
  }
  let f = select(gd_hllc(l, r), gd_rusanov(l, r), fallback);
  return select(f, gd_swap(f), along_y);
}

// The half-step face states of a group's 8 x 8 cells and of the ring around them, each made once for the up to five cells
// that read it.
const GD_RING = 10u;
var<workgroup> gd_faces: array<array<vec4f, 4>, 100>;
// The fluxes through the group's faces: those across x, 9 a row, then those across y, 8 a row.
const GD_FACES = 72u;
var<workgroup> gd_fluxes: array<vec4f, 144>;

// The flux into cell c from c - d. A solid neighbour is the fluid cell's own state reversed, so its face is a mirror.
fn gd_face(c: vec2i, ring: vec2i, d: vec2i, along_y: bool) -> vec4f {
  let before = c - d;
  let near = u32(ring.y + 1) * GD_NEAR + u32(ring.x + 1);
  let own_before = gd_near[near - select(1u, GD_NEAR, along_y)];
  let own = gd_near[near];
  let from_wall = own_before.x == 0.0;
  let to_wall = own.x == 0.0;
  if (from_wall && to_wall) {
    return vec4f(0.0);
  }
  let at = u32(ring.y) * GD_RING + u32(ring.x);
  var l = gd_faces[at - select(1u, GD_RING, along_y)][select(1, 3, along_y)];
  var r = gd_faces[at][select(0, 2, along_y)];
  if (from_wall) {
    l = gd_mirror(r, c, along_y);
  }
  if (to_wall) {
    r = gd_mirror(l, before, along_y);
  }
  if (gd_valid(l) && gd_valid(r)) {
    return gd_flux(l, r, l, r, along_y);
  }
  // The first-order flux needs the cells' own states.
  var ul = own_before;
  var ur = own;
  if (from_wall) {
    ul = gd_mirror(ur, c, along_y);
  }
  if (to_wall) {
    ur = gd_mirror(ul, before, along_y);
  }
  return gd_flux(l, r, ul, ur, along_y);
}

@compute @workgroup_size(8, 8)
fn gas_step(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_index) local: u32,
) {
  gd_slice(id, group, local);
  workgroupBarrier();
  if (local == 0u) { gd_tell(); }
}

// Its caller tells the fastest signals behind a barrier (gd_tell).
fn gd_slice(id: vec3u, group: vec3u, local: u32) {
  for (var k = local; k < GD_NEAR * GD_NEAR; k += 64u) {
    let c = 8 * vec2i(group.xy) + vec2i(vec2u(k % GD_NEAR, k / GD_NEAR)) - 2;
    var u = vec4f(0.0);
    if (all(c <= vec2i(gas.shape.nodes) + 1) && !gd_wall_at(c)) {
      u = gd_state(c);
    }
    gd_near[k] = u;
  }
  workgroupBarrier();
  for (var k = local; k < GD_NEAR * GD_NEAR; k += 64u) {
    if (any(abs(gd_near[k] - gd_near[0]) > 4e-7 * (abs(gd_near[0]) + gd_near[0].w))) {
      atomicStore(&gd_busy, 1u);
    }
  }
  workgroupBarrier();
  let busy = atomicLoad(&gd_busy) == 1u;
  for (var k = select(GD_RING * GD_RING, local, busy); k < GD_RING * GD_RING; k += 64u) {
    let ring = vec2u(k % GD_RING, k / GD_RING);
    let c = 8 * vec2i(group.xy) + vec2i(ring) - 1;
    let near = (ring.y + 1u) * GD_NEAR + ring.x + 1u;
    if (gd_near[near].x > 0.0) {
      gd_faces[k] = gd_predict(c, near, gd_near[near]);
    }
  }
  workgroupBarrier();
  for (var k = select(2u * GD_FACES, local, busy); k < 2u * GD_FACES; k += 64u) {
    let along_y = k >= GD_FACES;
    let f = k % GD_FACES;
    let near = select(vec2i(vec2u(f % 9u, f / 9u)), vec2i(vec2u(f % 8u, f / 8u)), along_y);
    let d = select(GD_X, GD_Y, along_y);
    let c = 8 * vec2i(group.xy) + near;
    if (gd_in_range(c) || gd_in_range(c - d)) {
      gd_fluxes[k] = gd_face(c, near + 1, d, along_y);
    }
  }
  workgroupBarrier();
  if (gd_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = gd_node_index(p);
  let own = gd_raw(index);
  let pace = bitcast<f32>(atomicLoad(&haste[1]));
  var next = own;
  if (!gd_is_wall(index)) {
    let in_group = id.xy % 8u;
    let x = in_group.y * 9u + in_group.x;
    let y = GD_FACES + in_group.y * 8u + in_group.x;
    if (busy) {
      next = own + pace * (gd_fluxes[x] - gd_fluxes[x + 1u] + gd_fluxes[y] - gd_fluxes[y + 8u]);
    }
    if (gas.a.w > 0.5 && gas.b.w > 0.5) {
      let last = vec2i(gas.shape.nodes) - 1;
      var edge = min(p.x, last.x - p.x);
      // A wall along the edge keeps its waves.
      if (!gd_is_wall(gd_node_index(vec2i(p.x, 0)))) {
        edge = min(edge, p.y);
      }
      if (!gd_is_wall(gd_node_index(vec2i(p.x, last.y)))) {
        edge = min(edge, last.y - p.y);
      }
      let calm = max(0.0, 1.0 - f32(edge) / (GD_CALM * gas.cells));
      next = mix(next, gd_conserved(gas.b.y, vec2f(gas.b.x, 0.0), gas.b.z), min(1.0, 72.0 / gas.cells) * calm * calm);
    }
    if (gas.cooling > 0.0) {
      let rest = gas.a.z / gas.a.y;
      let excess = gd_pressure(next) - GD_EMBER * rest * next.x;
      next.w -= gas.cooling * max(excess, 0.0) / (GD_GAMMA - 1.0);
    }
    if (gd_sane(next)) {
      atomicMax(&gd_fast, gd_signals(next));
      if (busy && gas.keeps > 0.5) {
        atomicMax(&haste[2u + index], bitcast<u32>(gd_pressure(next)));
      }
    } else if (gd_sane(own)) {
      // A shock born within the slice outran it. The cell waits, and the next slice is half as long.
      next = own;
      atomicMax(&gd_fast, bitcast<u32>(2.0 * GD_COURANT / pace));
    } else {
      atomicOr(&status, 1u);
    }
  }
  let b = 4u * index;
  third[b] = next.x;
  third[b + 1u] = next.y;
  third[b + 2u] = next.z;
  third[b + 3u] = next.w;
}

fn gd_set(index: u32, u: vec4f) {
  gd_watch(u);
  for (var c = 0u; c < 4u; c++) {
    current[index * 4u + c] = u[c];
    previous[index * 4u + c] = u[c];
    third[index * 4u + c] = u[c];
  }
}

// The ambient gas, or the roles' values where their regions are, at Restart, creation and the fill after a resample.
@compute @workgroup_size(8, 8)
fn gas_init(@builtin(global_invocation_id) id: vec3u) {
  if (gd_outside(id)) {
    return;
  }
  let index = id.y * gas.shape.nodes.x + id.x;
  let rho = medium[gd_cells() + index];
  let pressure = medium[2u * gd_cells() + index];
  gd_set(index, gd_conserved(select(gas.a.y, rho, rho > 0.0), vec2f(0.0), select(gas.a.z, pressure, pressure > 0.0)));
}

// How dense a charge is at a place against its mean: it burns in small lumps, which roll up as it bursts. They lie in the
// picture, not round the charge, so that one that goes off elsewhere is another.
fn gd_lump(at: vec2f) -> f32 {
  let q = fract(at * vec2f(0.1031, 0.1137));
  let r = q + dot(q, q.yx + 33.33);
  return fract((r.x + r.y) * r.x * 7.13);
}
fn gd_lumps(at: vec2f) -> f32 {
  let p = 96.0 * at / gas.cells + 50.0;
  let i = floor(p);
  let f = smoothstep(vec2f(0.0), vec2f(1.0), fract(p));
  return 0.45 + 1.1 * mix(
    mix(gd_lump(i), gd_lump(i + vec2f(1.0, 0.0)), f.x), mix(gd_lump(i + vec2f(0.0, 1.0)), gd_lump(i + vec2f(1.0, 1.0)), f.x), f.y,
  );
}

// A bubble: the air at a cell gets this density without a change of pressure or speed, as hot or cold air is.
// `cover` is the share of the cell in it, so its edge is no stair. Its layers are a little warmer and colder in turn, to see
// it roll up.
fn gd_bubble(index: u32, cover: f32, density: f32) {
  let w = gd_primitive(gd_raw(index));
  let layer = 1.0 + 0.015 * sin(288.0 * f32(index / gas.shape.nodes.x) / gas.cells);
  let inside = layer * density * pow(w.w / gas.a.z, 1.0 / GD_GAMMA);
  gd_set(index, gd_conserved(mix(w.x, inside, cover), w.yz, w.w));
}

// The air behind a shock that runs right at `mach` through the wind.
fn gd_behind(mach: f32) -> vec4f {
  let m = mach * mach;
  let c = sqrt(GD_GAMMA * gas.a.z / gas.a.y);
  return gd_conserved(
    gas.a.y * (GD_GAMMA + 1.0) * m / ((GD_GAMMA - 1.0) * m + 2.0),
    vec2f(gas.b.x + 2.0 / (GD_GAMMA + 1.0) * c * (mach - 1.0 / mach), 0.0),
    gas.a.z * (1.0 + 2.0 * GD_GAMMA / (GD_GAMMA + 1.0) * (m - 1.0)),
  );
}

// A charge goes off: its disc is hot gas at rest, at a pressure the speed bound counts on (charge: middle and radius
// in cells, pressure).
@compute @workgroup_size(8, 8)
fn gas_poke(@builtin(global_invocation_id) id: vec3u) {
  if (gd_outside(id)) {
    return;
  }
  let index = id.y * gas.shape.nodes.x + id.x;
  for (var k = 0u; k < pokes.count; k++) {
    let charge = pokes.items[k];
    if (gd_is_wall(index)) {
      continue;
    }
    // Bubbles where the initial density region is.
    if (charge.z == -3.0) {
      var cover = 0.0;
      for (var y = -2; y <= 2; y++) {
        for (var x = -2; x <= 2; x++) {
          let near = clamp(vec2i(id.xy) + vec2i(x, y), vec2i(0), vec2i(gas.shape.nodes) - 1);
          cover += select(0.0, 1.0 / 25.0, medium[gd_cells() + gd_node_index(near)] > 0.0);
        }
      }
      if (cover > 0.0) {
        gd_bubble(index, cover, charge.w);
      }
      continue;
    }
    // A shock from the left: the air up to x is that behind it.
    if (charge.z == -2.0) {
      if (f32(id.x) >= GD_CALM * gas.cells && f32(id.x) < charge.x) {
        gd_set(index, gd_behind(charge.y));
      }
      continue;
    }
    // No radius: the whole gas gets faster by w.
    if (charge.z < 0.0) {
      let u = gd_raw(index);
      gd_set(index, u + vec4f(0.0, u.x * charge.w, 0.0, (u.y + 0.5 * u.x * charge.w) * charge.w));
      continue;
    }
    let away = distance(vec2f(id.xy), charge.xy) - charge.z;
    if (charge.w <= gas.a.z) {
      if (away < 1.0) {
        gd_bubble(index, 1.0 - smoothstep(-1.0, 1.0, away), gas.charge);
      }
    } else if (away < 0.0) {
      gd_set(index, gd_conserved(gas.charge * gd_lumps(vec2f(id.xy)), vec2f(0.0), charge.w));
    }
  }
}

// The published planes at word `offset` of the shared `gridOutputs`, the extent's nodes only: density, velocity as
// (u, v) pairs, pressure, Mach number and schlieren, the previous and current states mixed by the leftover slice
// fraction (the schlieren gradient reads the current state). Where the grid keeps it, a last plane has the highest
// pressure so far, 0 where nothing has happened.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// |∇ρ|h/ρ by central differences of the current density: this scale-free gradient needs no grid-wide maximum, so a
// still picture does not flicker as the strongest shock leaves. A wall beside the cell counts as the cell's own
// density, as in the step, so a wall draws no gradient of its own.

fn gd_schlieren(p: vec2i) -> f32 {
  let own = gd_raw(gd_node_index(p));
  let gradient = 0.5 * vec2f(
    gd_beside(p, GD_X, own).x - gd_beside(p, -GD_X, own).x,
    gd_beside(p, GD_Y, own).x - gd_beside(p, -GD_Y, own).x,
  );
  return length(gradient) / own.x;
}

@compute @workgroup_size(8, 8)
fn gas_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = gas.shape.nodes - vec2u(2u * gas.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let at = (id.y + gas.shape.band) * gas.shape.nodes.x + id.x + gas.shape.band;
  let b = 4u * at;
  let u = mix(
    vec4f(previous[b], previous[b + 1u], previous[b + 2u], previous[b + 3u]),
    vec4f(current[b], current[b + 1u], current[b + 2u], current[b + 3u]),
    output.blend,
  );
  let node = id.y * extent.x + id.x;
  gridOutputs[output.offset + node] = u.x;
  gridOutputs[output.offset + extent.x * extent.y + 2u * node] = u.y / u.x;
  gridOutputs[output.offset + extent.x * extent.y + 2u * node + 1u] = u.z / u.x;
  let cells = extent.x * extent.y;
  let p = gd_pressure(u);
  gridOutputs[output.offset + 3u * cells + node] = p;
  gridOutputs[output.offset + 4u * cells + node] = length(u.yz) / u.x / sqrt(GD_GAMMA * p / u.x);
  gridOutputs[output.offset + 5u * cells + node] = gd_schlieren(vec2i(id.xy + vec2u(gas.shape.band)));
  if (gas.keeps > 0.5) {
    gridOutputs[output.offset + 6u * cells + node] = bitcast<f32>(atomicLoad(&haste[2u + at]));
  }
}
