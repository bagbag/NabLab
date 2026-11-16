// D2Q9 lattice Boltzmann (Krüger et al., The Lattice Boltzmann Method, Springer 2017) with BGK collision and a Smagorinsky
// eddy viscosity (Hou, Sterling, Chen and Doolen, Fields Inst. Commun. 6, 151, 1996). Everything is in lattice units (one
// node, one step); runtime/grid-solvers/lbm.ts converts from the world.
// State per node: the nine populations as deviations from their weights, f̃ = f − w, so a fluid at rest with density 1 is
// all zeros (the adapter's clear and the resample's outside are rest), ρ = 1 + Σf̃ and the momentum is Σ c f̃. A node holds
// the post-collision populations: BGK conserves mass and momentum, so the moments of the stored state are the moments of
// the collided one.
// A slice reads `current` and writes `third` in one pass, pulling each population from the node it streams from
// (f*_i(x − c_i)), then colliding. A solid neighbour returns the node's own opposite population (halfway bounce-back, the
// wall midway along the link); the slip walls above and below do the same with the population mirrored in y, from the
// neighbour along x. The left column holds the equilibrium of the inflow, the right column copies the one inside it behind a sponge.
// Composed after grid-common.wgsl, which wants grid_value and grid_wall.

struct Lbm {
  shape: GridShape,
  // Relaxation time before the eddy viscosity, 18·√2·C² of the Smagorinsky constant, the inflow speed and the world speed
  // of one lattice unit (steps / size).
  a: vec4f,
  // The world vorticity of one lattice unit (steps).
  b: vec4f,
}
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> lbm: Lbm;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// The obstacles input minus its level, solid where positive.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// The force the fluid puts on the obstacles, per node (lbm_output): the x plane, then the y plane.
@group(0) @binding(6) var<storage, read_write> force: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const LBM_Q = 9u;
// The share of the way to the inflow speed the inflow column moves each step.
const LBM_EASE = 0.004;
// Columns of the outflow sponge.
const LBM_SPONGE = 32;
var<private> LBM_C = array<vec2i, 9>(
  vec2i(0, 0), vec2i(1, 0), vec2i(0, 1), vec2i(-1, 0), vec2i(0, -1), vec2i(1, 1), vec2i(-1, 1), vec2i(-1, -1), vec2i(1, -1),
);
var<private> LBM_W = array<f32, 9>(
  4.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0,
);
// The population moving the opposite way, and the one with c.y flipped.
var<private> LBM_OPPOSITE = array<u32, 9>(0u, 3u, 4u, 1u, 2u, 7u, 8u, 5u, 6u);
var<private> LBM_MIRROR = array<u32, 9>(0u, 1u, 4u, 3u, 2u, 8u, 7u, 6u, 5u);

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return medium[index] > 0.0;
}

fn lbm_node(p: vec2i) -> u32 {
  return u32(p.y) * lbm.shape.nodes.x + u32(p.x);
}

// The equilibrium population i less its weight, for density 1 + delta and velocity u.
fn lbm_equilibrium(i: u32, delta: f32, u: vec2f) -> f32 {
  let cu = dot(vec2f(LBM_C[i]), u);
  let t = 3.0 * cu + 4.5 * cu * cu - 1.5 * dot(u, u);
  return LBM_W[i] * (delta * (1.0 + t) + t);
}

// (density − 1, velocity) of the stored populations of a node, in lattice units.
fn lbm_state(index: u32) -> vec3f {
  var sum = 0.0;
  var momentum = vec2f(0.0);
  for (var i = 0u; i < LBM_Q; i++) {
    sum += current[index * LBM_Q + i];
    momentum += vec2f(LBM_C[i]) * current[index * LBM_Q + i];
  }
  return vec3f(sum, momentum / (1.0 + sum));
}

fn lbm_store(index: u32, f: array<f32, 9>) {
  var bad = false;
  for (var i = 0u; i < LBM_Q; i++) {
    third[index * LBM_Q + i] = f[i];
    bad = bad || grid_runaway(f[i]);
  }
  if (bad) {
    atomicOr(&status, 1u);
  }
}

@compute @workgroup_size(8, 8)
fn lbm_step(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= lbm.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let n = vec2i(lbm.shape.nodes);
  let index = lbm_node(p);
  var f = array<f32, 9>();
  if (p.x == 0) {
    // The inflow's velocity with the density of the node inside it, so the column neither pins the pressure nor reflects it.
    let inside = lbm_state(index + 1u);
    // The speed eases in from the column's own, so a Restart does not start the wind as a shock.
    let speed = mix(lbm_state(index).y, lbm.a.z, LBM_EASE);
    for (var i = 0u; i < LBM_Q; i++) {
      f[i] = lbm_equilibrium(i, inside.x, vec2f(speed, 0.0));
    }
    lbm_store(index, f);
    return;
  }
  if (p.x == n.x - 1) {
    // The outflow copies the node inside it; the sponge in front of it takes the pressure waves and the wake.
    for (var i = 0u; i < LBM_Q; i++) {
      f[i] = current[(index - 1u) * LBM_Q + i];
    }
    lbm_store(index, f);
    return;
  }
  if (grid_wall(index)) {
    lbm_store(index, f);
    return;
  }
  var sum = 0.0;
  var momentum = vec2f(0.0);
  for (var i = 0u; i < LBM_Q; i++) {
    let c = LBM_C[i];
    let src = p - c;
    var value: f32;
    if (src.y < 0 || src.y >= n.y) {
      value = current[lbm_node(vec2i(p.x - c.x, p.y)) * LBM_Q + LBM_MIRROR[i]];
    } else if (grid_wall(lbm_node(src))) {
      value = current[index * LBM_Q + LBM_OPPOSITE[i]];
    } else {
      value = current[lbm_node(src) * LBM_Q + i];
    }
    f[i] = value;
    sum += value;
    momentum += vec2f(c) * value;
  }
  let rho = 1.0 + sum;
  let u = momentum / rho;
  // The non-equilibrium momentum flux Π = Σ c c (f − f_eq), whose norm sets the strain rate: ν_t = C²·|S| with
  // |S| = √2·|Π| / (2 ρ c_s² τ). Solving τ = τ0 + 3 ν_t for the relaxation time gives the closed form below.
  var neq = array<f32, 9>();
  var flux = vec3f(0.0);
  for (var i = 0u; i < LBM_Q; i++) {
    neq[i] = f[i] - lbm_equilibrium(i, sum, u);
    let c = vec2f(LBM_C[i]);
    flux += neq[i] * vec3f(c.x * c.x, c.y * c.y, c.x * c.y);
  }
  let q = sqrt(flux.x * flux.x + flux.y * flux.y + 2.0 * flux.z * flux.z);
  let tau = 0.5 * (lbm.a.x + sqrt(lbm.a.x * lbm.a.x + lbm.a.y * q / rho));
  // The sponge: the last columns relax the populations towards the equilibrium at density 1 and, deeper in, the inflow
  // velocity. Relaxing the density alone leaves the velocity half of a pressure wave, which reflects and rings the tunnel
  // at its quarter-wave period (4 L / c_s, 0.89 s at 384 nodes and 3000 steps a second) instead of letting the wake travel.
  let depth = clamp((f32(p.x) - f32(n.x - 1 - LBM_SPONGE)) / f32(LBM_SPONGE), 0.0, 1.0);
  let absorb = 0.3 * depth * depth;
  for (var i = 0u; i < LBM_Q; i++) {
    let collided = f[i] - neq[i] / tau;
    f[i] = mix(collided, lbm_equilibrium(i, 0.0, mix(u, vec2f(lbm.a.z, 0.0), depth)), absorb);
  }
  lbm_store(index, f);
  // Past the speed of sound the scheme has already failed, long before the populations overflow.
  if (dot(u, u) > 1.0) {
    atomicOr(&status, 1u);
  }
}

// The poke has no meaning for a flow: a grid takes none (the row's poke lists no items).
@compute @workgroup_size(8, 8)
fn lbm_poke(@builtin(global_invocation_id) id: vec3u) {
}

// The published outputs at word `offset` of the shared `gridOutputs`, in the row's order (gridOutputPlane in
// model/grid-field.ts): the velocity interleaved, then the vorticity, the density and the pressure. The previous and current
// levels are mixed by the leftover slice fraction, as the wave's are.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// (density, velocity) in lattice units of the blended levels at node p, clamped to the nodes. Solid nodes hold zeros: rest.
fn lbm_moments(p: vec2i) -> vec3f {
  let index = lbm_node(clamp(p, vec2i(0), vec2i(lbm.shape.nodes) - vec2i(1)));
  var before = vec3f(0.0);
  var after = vec3f(0.0);
  for (var i = 0u; i < LBM_Q; i++) {
    let c = vec2f(LBM_C[i]);
    before += vec3f(1.0, c) * previous[index * LBM_Q + i];
    after += vec3f(1.0, c) * current[index * LBM_Q + i];
  }
  let m = mix(before, after, output.blend);
  let rho = 1.0 + m.x;
  return vec3f(rho, m.yz / rho);
}

@compute @workgroup_size(8, 8)
fn lbm_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = lbm.shape.nodes - vec2u(2u * lbm.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let p = vec2i(id.xy) + vec2i(i32(lbm.shape.band));
  let here = lbm_moments(p);
  let east = lbm_moments(p + vec2i(1, 0));
  let west = lbm_moments(p - vec2i(1, 0));
  let south = lbm_moments(p + vec2i(0, 1));
  let north = lbm_moments(p - vec2i(0, 1));
  // ∂u/∂y − ∂v/∂x with y down: counterclockwise as drawn is positive.
  let curl = 0.5 * ((south.y - north.y) - (east.z - west.z));
  let node = id.y * extent.x + id.x;
  let count = extent.x * extent.y;
  gridOutputs[output.offset + 2u * node] = here.y * lbm.a.w;
  gridOutputs[output.offset + 2u * node + 1u] = here.z * lbm.a.w;
  gridOutputs[output.offset + 2u * count + node] = curl * lbm.b.x;
  gridOutputs[output.offset + 3u * count + node] = here.x;
  // The pressure p = c_s² (ρ − 1) with c_s² = 1/3, in lattice units.
  gridOutputs[output.offset + 4u * count + node] = (here.x - 1.0) / 3.0;
  lbm_force(p);
}

// The force of the fluid at node p on the solid nodes around it, in lattice units of momentum per step, +x downstream and +y
// down as drawn (lift is -y). Each link into a solid neighbour bounces its population back at the next step, so the wall takes
// 2 c f of it (momentum exchange, Krüger section 5.3.4.2), f the deviation from the weights: a gauge force, the rest pressure left out.
// The planes are `force` over the state nodes, of the latest level.
fn lbm_force(p: vec2i) {
  var total = vec2f(0.0);
  let index = lbm_node(p);
  let n = vec2i(lbm.shape.nodes);
  if (!grid_wall(index)) {
    for (var i = 1u; i < LBM_Q; i++) {
      let q = p + LBM_C[i];
      if (all(q >= vec2i(0)) && all(q < n) && grid_wall(lbm_node(q))) {
        total += 2.0 * vec2f(LBM_C[i]) * current[index * LBM_Q + i];
      }
    }
  }
  force[index] = total.x;
  force[lbm.shape.nodes.x * lbm.shape.nodes.y + index] = total.y;
}
