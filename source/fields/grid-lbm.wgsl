// D2Q9 lattice Boltzmann (Krüger et al., The Lattice Boltzmann Method, Springer 2017) with a recursive regularised
// collision (Malaspinas, arXiv:1505.06900, 2015), which stays stable at sharp corners where plain BGK blows up, and a Smagorinsky
// eddy viscosity (Hou, Sterling, Chen and Doolen, Fields Inst. Commun. 6, 151, 1996). Everything is in lattice units (one
// node, one step); runtime/grid-solvers/lbm.ts converts from the world.
// State per node: the nine populations as deviations from their weights, f̃ = f − w, so a fluid at rest with density 1 is
// all zeros (the adapter's clear and the resample's outside are rest), ρ = 1 + Σf̃ and the momentum is Σ c f̃. A node holds
// the post-collision populations: the collision conserves mass and momentum, so the moments of the stored state are the moments of
// the collided one.
// A slice reads `current` and writes `third` in one pass, pulling each population from the node it streams from
// (f*_i(x − c_i)), then colliding. A solid neighbour returns the node's own opposite population (halfway bounce-back, the
// wall midway along the link); the slip walls above and below do the same with the population mirrored in y, from the
// neighbour along x. A wall that moves drags the fluid along by 6 w (c · u_wall): the obstacles' surface when it spins, and the
// floor of a road. The left column holds the equilibrium of the inflow, the right column copies the one inside it, and a sponge
// lies in front of each. While the wind starts, every node speeds up with the inflow.
// Composed after grid-common.wgsl, which wants grid_value and grid_wall, and after `const LBM_VESSEL`, `const LBM_AIR` and
// `const LBM_CROWN`: the first is a stirred vessel seen from above (grid-vessel.wgsl), closed and without wind, the second a
// room's air that shares its temperature with the things in it (grid-air.wgsl); neither is the wind tunnel. The third is
// the tunnel over open land with a tree's crown in it (tree-air.wgsl): `medium` holds what slows the air and the wind's speed
// at every height, the lower edge is the ground.

struct Lbm {
  shape: GridShape,
  // Relaxation time before the eddy viscosity, 18·√2·C² of the Smagorinsky constant, the inflow speed and the world speed
  // of one lattice unit (steps / size).
  a: vec4f,
  // The world vorticity of one lattice unit (steps), then in lattice units the speed of the obstacles' surface (positive
  // clockwise as drawn) and of the floor. Round a tree the last is how a leaf's drag area goes with the wind (leafFolds).
  b: vec4f,
  // The vessel's alone (runtime/grid-solvers/vessel.ts). The fill word, then in nodes the bowl's and the rod's radius and how
  // far the rod stands from the middle.
  fill: u32,
  bowl: f32,
  rod: f32,
  arm: f32,
  // The rod's angle in the room after this advance; the crank's speed at its first step and what each step adds, in radians
  // a step; the steps of this advance; 1 to put the drops back.
  angle: f32,
  speed: f32,
  gain: f32,
  steps: f32,
  fresh: f32,
}
// The room's air reads the same words as: a.z how far above the room a source starts to give in; b.y the room's temperature;
// b.z a source's °C per step for one unit of power; b.w the heat a node of a solid holds, in nodes of air; `bowl` and `rod`
// the fan's velocity and `arm` the lift per °C, in lattice units; `angle` how far above the room metal starts.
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

const LBM_TUNNEL = !LBM_VESSEL && !LBM_AIR;
const LBM_Q = 9u;
// The share of the way to the inflow speed the wind moves each step, in the inflow column and in all the air with it.
const LBM_EASE = 0.004;
// Columns of the outflow sponge, or fewer in a short tunnel; the one at the inflow is half as long.
const LBM_SPONGE = 48.0;
// The sideways gust, in inflow speeds, that comes with a wind that is just starting: without it the wake behind a symmetric
// body stays symmetric for many seconds before the rounding noise makes it shed.
const LBM_GUST = 1.2;
var<private> LBM_C = array<vec2i, 9>(
  vec2i(0, 0), vec2i(1, 0), vec2i(0, 1), vec2i(-1, 0), vec2i(0, -1), vec2i(1, 1), vec2i(-1, 1), vec2i(-1, -1), vec2i(1, -1),
);
var<private> LBM_W = array<f32, 9>(
  4.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0,
);
// The population moving the opposite way, and the one with c.y flipped.
var<private> LBM_OPPOSITE = array<u32, 9>(0u, 3u, 4u, 1u, 2u, 7u, 8u, 5u, 6u);
var<private> LBM_MIRROR = array<u32, 9>(0u, 1u, 4u, 3u, 2u, 8u, 7u, 6u, 5u);

// The vessel's shape and turning; grid-vessel.wgsl says why the bowl is the one that turns.
struct VesselSlice { index: u32, pad0: u32, pad1: u32, pad2: u32, }
@group(0) @binding(9) var<uniform> vesselSlice: VesselSlice;

fn vessel_from_middle(at: vec2f) -> vec2f {
  return at - 0.5 * (vec2f(lbm.shape.nodes) - 1.0);
}
// How deep a point (from the middle) lies in the bowl's wall or in the rod, negative in the liquid.
fn vessel_depth(at: vec2f) -> f32 {
  return max(length(at) - lbm.bowl, lbm.rod - length(at - vec2f(lbm.arm, 0.0)));
}
fn vessel_speed() -> f32 {
  return lbm.speed + lbm.gain * (f32(vesselSlice.index) + 0.5);
}
// The velocity of the wall node at `wall` where the link to it crosses its surface: the bowl runs backwards, the rod rests.
fn vessel_wall_velocity(at: vec2f, wall: vec2f, crank: f32) -> vec2f {
  return select(vec2f(0.0), crank * vec2f(at.y, -at.x), length(wall) >= lbm.bowl);
}

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  if (LBM_CROWN) {
    return false;
  }
  if (LBM_VESSEL) {
    return vessel_depth(vessel_from_middle(vec2f(f32(index % lbm.shape.nodes.x), f32(index / lbm.shape.nodes.x)))) >= 0.0;
  }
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

// The velocity of the obstacles' surface at solid node p: along the surface, which runs across the slope of the input.
fn lbm_surface(p: vec2i) -> vec2f {
  if (LBM_AIR || LBM_CROWN || lbm.b.y == 0.0) {
    return vec2f(0.0);
  }
  let n = vec2i(lbm.shape.nodes) - vec2i(1);
  let slope = vec2f(
    medium[lbm_node(vec2i(min(p.x + 1, n.x), p.y))] - medium[lbm_node(vec2i(max(p.x - 1, 0), p.y))],
    medium[lbm_node(vec2i(p.x, min(p.y + 1, n.y)))] - medium[lbm_node(vec2i(p.x, max(p.y - 1, 0)))],
  );
  return lbm.b.y * vec2f(slope.y, -slope.x) / max(length(slope), 1e-9);
}

// What a wall moving at `speed` adds to population i as it leaves the wall.
fn lbm_drag_along(i: u32, speed: vec2f) -> f32 {
  return 6.0 * LBM_W[i] * dot(vec2f(LBM_C[i]), speed);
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

// How hard a fan pushes on each node inside it, over its thickness in world units.
const AIR_PUSH = 150.0;
// The share of its speed the air keeps as it passes the outer edge: a room that gives way to all of it sets itself in motion.
const AIR_EDGE = 0.9;
fn air_rim(p: vec2i) -> bool {
  return any(p == vec2i(0)) || any(p == vec2i(lbm.shape.nodes) - 1);
}
// What a node of air gains in speed in a step: a fan pushes the harder the slower the air comes through, so what stands in
// its way chokes it, and warm air rises. `force` holds the temperature above the room (grid-air.wgsl).
fn air_push(index: u32, u: vec2f) -> vec2f {
  let count = lbm.shape.nodes.x * lbm.shape.nodes.y;
  let fan = vec2f(lbm.bowl, lbm.rod);
  return medium[3u * count + index] * AIR_PUSH * lbm.a.w / lbm.b.x * length(fan) * (fan - u) -
    vec2f(0.0, lbm.arm * force[2u * count + index]);
}

// The planes the temperature reads while it writes the next ones (grid-air.wgsl).
fn air_keep(index: u32) {
  let count = lbm.shape.nodes.x * lbm.shape.nodes.y;
  force[3u * count + index] = force[2u * count + index];
  force[5u * count + index] = force[4u * count + index];
  air_flow(index, vec2f(0.0));
}
fn air_flow(index: u32, u: vec2f) {
  force[index] = u.x;
  force[lbm.shape.nodes.x * lbm.shape.nodes.y + index] = u.y;
}

// The speed the wind is to have in a row.
fn lbm_inflow(y: i32) -> f32 {
  if (LBM_CROWN) {
    return medium[4u * lbm.shape.nodes.x * lbm.shape.nodes.y + u32(y)];
  }
  return lbm.a.z;
}

// Leaves that fold away from a faster wind and bark that does not slow the air by k |u - v| (u - v), v being their own
// speed: what the air's speed changes by in a step, which never turns it round. The planes come from model/tree.ts.
fn lbm_crown(index: u32, u: vec2f) -> vec2f {
  let held = vec4f(medium[4u * index], medium[4u * index + 1u], medium[4u * index + 2u], medium[4u * index + 3u]);
  if (held.x + held.y == 0.0) {
    return vec2f(0.0);
  }
  let passes = u - held.zw / lbm.a.w;
  let speed = length(passes) * lbm.a.w;
  let slows = (held.x * pow(max(speed, 2.0) / 5.0, lbm.b.w) + held.y) * speed / lbm.b.x;
  return -passes * slows / (1.0 + slows);
}

fn lbm_gust(speed: f32) -> f32 {
  if (LBM_CROWN) {
    return 0.0;
  }
  let share = clamp(speed / max(lbm.a.z, 1e-9), 0.0, 1.0);
  return LBM_GUST * lbm.a.z * share * (1.0 - share);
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
  if (LBM_AIR) {
    air_keep(index);
  }
  if (LBM_TUNNEL && p.x == 0) {
    // The inflow's velocity with the density of the node inside it, so the column neither pins the pressure nor reflects it.
    let inside = lbm_state(index + 1u);
    // The speed eases in from the column's own, so a Restart does not start the wind as a shock (carried, below).
    let speed = mix(lbm_state(index).y, lbm_inflow(p.y), LBM_EASE);
    for (var i = 0u; i < LBM_Q; i++) {
      f[i] = lbm_equilibrium(i, inside.x, vec2f(speed, lbm_gust(speed)));
    }
    lbm_store(index, f);
    return;
  }
  if (LBM_TUNNEL && p.x == n.x - 1) {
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
  if (LBM_AIR && air_rim(p)) {
    // Open to a room at rest: its pressure, and the velocity of the node inside.
    let u = AIR_EDGE * lbm_state(lbm_node(clamp(p, vec2i(1), n - 2))).yz;
    for (var i = 0u; i < LBM_Q; i++) {
      f[i] = lbm_equilibrium(i, 0.0, u);
    }
    lbm_store(index, f);
    air_flow(index, u);
    return;
  }
  // Only next to a wall can a population come from one.
  let inside = LBM_VESSEL && vessel_depth(vessel_from_middle(vec2f(p))) < -1.5;
  var sum = 0.0;
  var momentum = vec2f(0.0);
  for (var i = 0u; i < LBM_Q; i++) {
    let c = LBM_C[i];
    let src = p - c;
    var value: f32;
    if (inside) {
      value = current[lbm_node(src) * LBM_Q + i];
    } else if (LBM_VESSEL) {
      let wall = vessel_from_middle(vec2f(src));
      if (vessel_depth(wall) >= 0.0) {
        value = current[index * LBM_Q + LBM_OPPOSITE[i]] +
          lbm_drag_along(i, vessel_wall_velocity(vessel_from_middle(vec2f(p) - 0.5 * vec2f(c)), wall, vessel_speed()));
      } else {
        value = current[lbm_node(src) * LBM_Q + i];
      }
    } else if (src.y >= n.y && lbm.b.z != 0.0) {
      value = current[index * LBM_Q + LBM_OPPOSITE[i]] + lbm_drag_along(i, vec2f(lbm.b.z, 0.0));
    } else if (src.y < 0 || src.y >= n.y) {
      value = current[lbm_node(vec2i(p.x - c.x, p.y)) * LBM_Q + LBM_MIRROR[i]];
    } else if (grid_wall(lbm_node(src))) {
      value = current[index * LBM_Q + LBM_OPPOSITE[i]] + lbm_drag_along(i, lbm_surface(src));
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
  var flux = vec3f(0.0);
  for (var i = 0u; i < LBM_Q; i++) {
    let c = vec2f(LBM_C[i]);
    flux += (f[i] - lbm_equilibrium(i, sum, u)) * vec3f(c.x * c.x, c.y * c.y, c.x * c.y);
  }
  let q = sqrt(flux.x * flux.x + flux.y * flux.y + 2.0 * flux.z * flux.z);
  var rest = lbm.a.x;
  if (LBM_AIR) {
    // Thicker air along the edges lets no swirl return from there.
    let away = min(p, n - 1 - p);
    let edge = max(0.0, 1.0 - f32(min(away.x, away.y)) / 16.0);
    rest += 0.4 * edge * edge;
  }
  let tau = 0.5 * (rest + sqrt(rest * rest + lbm.a.y * q / rho));
  // Only the part of the populations that Π and the velocity explain is kept: Π itself and the third-order moments that follow
  // from both (xxy, then xyy). What else is in them is noise of the lattice, which grows where the flow is sharp.
  let keep = 1.0 - 1.0 / tau;
  let third_order = rho * u.x * u.y * u + keep * (2.0 * flux.z * u + flux.xy * u.yx);
  if (!LBM_TUNNEL) {
    // Seen from the turning rod, a crank that speeds up pushes the liquid the other way round. Its steady turning pushes
    // outwards and sideways to the flow, which the pressure of a closed flat flow takes up.
    let away = vessel_from_middle(vec2f(p));
    var pushed = lbm.gain * vec2f(away.y, -away.x);
    if (LBM_AIR) {
      pushed = air_push(index, u);
      air_flow(index, u + 0.5 * pushed);
    }
    let push = 3.0 * rho * pushed;
    for (var i = 0u; i < LBM_Q; i++) {
      let c = vec2f(LBM_C[i]);
      let h = c * c - vec2f(1.0 / 3.0);
      let second = 4.5 * keep * (dot(h, flux.xy) + 2.0 * c.x * c.y * flux.z);
      f[i] = lbm_equilibrium(i, sum, u) + LBM_W[i] * (second + 13.5 * dot(h * c.yx, third_order) + dot(push, c));
    }
    lbm_store(index, f);
    return;
  }
  // The sponges relax the populations towards density 1 and the inflow's velocity; at the outflow the velocity only deeper in.
  // Relaxing the density alone leaves the velocity half of a pressure wave, which reflects and rings the tunnel at its
  // quarter-wave period (4 L / c_s, 0.89 s at 384 nodes and 3000 steps a second) instead of letting the wake travel.
  let sponge = min(LBM_SPONGE, 0.08 * f32(n.x));
  let outlet = clamp(1.0 - f32(n.x - 1 - p.x) / sponge, 0.0, 1.0);
  let inlet = clamp(1.0 - 2.0 * f32(p.x) / sponge, 0.0, 1.0);
  let absorb = 0.3 * outlet * outlet + 0.1 * inlet * inlet;
  let speed = lbm_state(lbm_node(vec2i(0, p.y))).y;
  var wind = mix(u, vec2f(speed, 0.0), outlet);
  if (inlet > 0.0) {
    wind = vec2f(speed, lbm_gust(speed));
  }
  // A starting wind takes all the air along. Pushed by the inflow alone, the resting air answers with a pressure wave six times
  // as strong as anything around the bodies, which crosses the tunnel for the first second.
  // Added as momentum, not to u: the equilibrium of u is already computed for the flux above, another would cost a few percent.
  var carried = vec2f(3.0 * rho * LBM_EASE * (lbm_inflow(p.y) - speed), 0.0);
  if (LBM_CROWN) {
    carried += 3.0 * rho * lbm_crown(index, u);
  }
  for (var i = 0u; i < LBM_Q; i++) {
    let c = vec2f(LBM_C[i]);
    let h = c * c - vec2f(1.0 / 3.0);
    let second = 4.5 * keep * (dot(h, flux.xy) + 2.0 * c.x * c.y * flux.z);
    let higher = 13.5 * dot(h * c.yx, third_order);
    let collided = lbm_equilibrium(i, sum, u) + LBM_W[i] * (second + higher + dot(carried, c));
    f[i] = mix(collided, lbm_equilibrium(i, 0.0, wind), absorb);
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
// c (2 f + what a moving wall adds) of it (momentum exchange, Krüger section 5.3.4.2), f the deviation from the weights: a gauge force, the rest pressure left out.
// The planes are `force` over the state nodes, of the latest level.
fn lbm_force(p: vec2i) {
  var total = vec2f(0.0);
  let index = lbm_node(p);
  let n = vec2i(lbm.shape.nodes);
  if (!grid_wall(index)) {
    for (var i = 1u; i < LBM_Q; i++) {
      let q = p + LBM_C[i];
      if (all(q >= vec2i(0)) && all(q < n) && grid_wall(lbm_node(q))) {
        total += vec2f(LBM_C[i]) * (2.0 * current[index * LBM_Q + i] + lbm_drag_along(LBM_OPPOSITE[i], lbm_surface(q)));
      }
    }
  }
  force[index] = total.x;
  force[lbm.shape.nodes.x * lbm.shape.nodes.y + index] = total.y;
}
