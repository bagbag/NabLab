// Compressible gas dynamics (fx-0maku, ruling fx-k7fy1): the Euler equations for an ideal gas, γ = 1.4, on the grid's
// cells. A node holds the conserved state (ρ, ρu, ρv, E) in world units and scene seconds, y down. A slice is one
// dimensionally unsplit MUSCL-Hancock step with the HLLC flux (Toro, Riemann Solvers and Numerical Methods for Fluid
// Dynamics, 3rd ed., 2009, ch. 13 and 10): each cell reconstructs its primitives to its four faces with the minmod
// limiter, advances those face states half a step by its own x and y flux differences, and every face then takes one
// Riemann flux from the two cells it joins. A face whose predicted state on either side has ρ <= 0 or p <= 0 takes the
// first-order Rusanov flux of the two cell states instead. The decision is the face's, made from its two cells alone, so
// both cells sharing it get the same flux and mass, momentum and energy stay conserved.
// Walls (the medium's plane 0, solid where positive) reflect: a wall beside a cell is that cell's own state with the
// normal momentum reversed, and wall cells never change. Reflect edges mirror the same way, wrap edges are periodic and
// open edges copy the edge cell (zero gradient), except that an authored inflow state fills the ghost cells left of the
// grid. Planes 1 and 2 are the initial density and pressure (the value where the input exceeds the level, else 0 for the
// ambient parameters).
// Composed after grid-common.wgsl, which wants grid_value and grid_wall: the state is not read through them here.

struct Gas {
  shape: GridShape,
  a: vec4f, // dt/h in scene seconds per world unit, ambient density, ambient pressure, 1 for open edges
  b: vec4f, // inflow speed, density, pressure, 1 where open edges inflow at the left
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
// Sticky: nonzero once a value ran away or left the physical range; the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const GD_GAMMA = 1.4;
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

// The state a fluid cell c sees at its neighbour c + d: a wall is c's own state with the momentum along d reversed.
fn gd_beside(c: vec2i, d: vec2i, own: vec4f) -> vec4f {
  if (gd_wall_at(c + d)) {
    var u = own;
    if (d.x != 0) {
      u.y = -u.y;
    } else {
      u.z = -u.z;
    }
    return u;
  }
  return gd_state(c + d);
}

fn gd_minmod(a: vec4f, b: vec4f) -> vec4f {
  return select(vec4f(0.0), select(max(a, b), min(a, b), a > vec4f(0.0)), a * b > vec4f(0.0));
}

// The half-step face states of cell c in the order west, east, south, north (conserved). The primitives (ρ, u, v, p)
// are limited slopes of the cell's own two neighbours along each axis.
fn gd_predict(c: vec2i, own: vec4f) -> array<vec4f, 4> {
  let w = gd_primitive(own);
  let dx = gd_minmod(w - gd_primitive(gd_beside(c, -GD_X, own)), gd_primitive(gd_beside(c, GD_X, own)) - w);
  let dy = gd_minmod(w - gd_primitive(gd_beside(c, -GD_Y, own)), gd_primitive(gd_beside(c, GD_Y, own)) - w);
  let uw = gd_from_primitive(w - 0.5 * dx);
  let ue = gd_from_primitive(w + 0.5 * dx);
  let us = gd_from_primitive(w - 0.5 * dy);
  let un = gd_from_primitive(w + 0.5 * dy);
  // The cell's own flux difference over half a step, both axes, added to every face state.
  let evolve = 0.5 * gas.a.x * (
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

fn gd_reverse(u: vec4f, along_y: bool) -> vec4f {
  return select(vec4f(u.x, -u.y, u.z, u.w), vec4f(u.x, u.y, -u.z, u.w), along_y);
}

@compute @workgroup_size(8, 8)
fn gas_step(@builtin(global_invocation_id) id: vec3u) {
  if (gd_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = gd_node_index(p);
  let own = gd_raw(index);
  var next = own;
  if (!gd_is_wall(index)) {
    var here = gd_predict(p, own);
    // West, east, south and north faces. A solid neighbour is this cell's own state reversed, so its face is a mirror.
    var flux: array<vec4f, 4>;
    for (var k = 0; k < 4; k++) {
      let d = select(select(GD_X, GD_Y, k >= 2), select(-GD_X, -GD_Y, k >= 2), (k & 1) == 0);
      let along_y = k >= 2;
      let wall = gd_wall_at(p + d);
      let other = gd_beside(p, d, own);
      var far = gd_reverse(here[k], along_y);
      if (!wall) {
        // The neighbour's face that meets this one: east of a west neighbour, west of an east neighbour.
        var theirs = gd_predict(p + d, other);
        far = theirs[select(select(0, 2, along_y), select(1, 3, along_y), (k & 1) == 0)];
      }
      // Always the lower cell on the left, so both cells sharing the face evaluate the same call.
      flux[k] = select(
        gd_flux(here[k], far, own, other, along_y),
        gd_flux(far, here[k], other, own, along_y),
        (k & 1) == 0,
      );
    }
    next = own + gas.a.x * (flux[0] - flux[1] + flux[2] - flux[3]);
    if (!gd_valid(next) || grid_runaway(next.x) || grid_runaway(next.y) || grid_runaway(next.z) || grid_runaway(next.w)) {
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

// Nothing to poke: a drop of pressure would exceed the speed bound the authored values set.
@compute @workgroup_size(8, 8)
fn gas_poke(@builtin(global_invocation_id) id: vec3u) {
}

// The published planes at word `offset` of the shared `gridOutputs`, the extent's nodes only: density, velocity as
// (u, v) pairs, pressure, Mach number and schlieren, the previous and current states mixed by the leftover slice
// fraction (the schlieren gradient reads the current state).
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// exp(-K·|∇ρ|h/ρ) by central differences of the current density: the gradient per cell relative to the density needs
// no grid-wide maximum, so a still picture does not flicker as the strongest shock leaves. A wall beside the cell counts
// as the cell's own density, as in the step, so a wall draws no gradient of its own.
const GD_SCHLIEREN_SHARPNESS = 8.0;

fn gd_schlieren(p: vec2i) -> f32 {
  let own = gd_raw(gd_node_index(p));
  let gradient = 0.5 * vec2f(
    gd_beside(p, GD_X, own).x - gd_beside(p, -GD_X, own).x,
    gd_beside(p, GD_Y, own).x - gd_beside(p, -GD_Y, own).x,
  );
  return exp(-GD_SCHLIEREN_SHARPNESS * length(gradient) / own.x);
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
}
