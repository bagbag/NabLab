// Ising and XY spins by checkerboard Metropolis (runtime/grid-solvers/spins.ts packs their numbers). A state node holds
// (spin or angle, sweeps taken) interleaved: the Ising spin is ±1 and the XY angle is in [−π, π). A slice is one sweep
// of two half-sweeps, one per colour of the checkerboard, so no updated spin has an updated neighbour:
//   *_even  reads `current`, writes `third`: the even nodes take their Metropolis step, the rest are copied
//   *_odd   updates `third` in place: the odd nodes step against the even ones just written
// A node accepts a change ΔE with probability min(1, e^(−ΔE/T)) (J = 1): Ising ΔE = 2 s (Σ neighbours + h), XY
// ΔE = −Σ [cos(θ′ − θj) − cos(θ − θj)] − h (cos θ′ − cos θ) for θ′ = θ + δ, δ uniform in ±step. Each node draws from
// pcg3d of (cell, own sweep count, half, seed) (Jarzynski and Olano, Hash Functions for GPU Rendering, JCGT 9(3), 2020);
// the count is the node's state because a slice has no other memory. Edges wrap; an odd node count leaves one seam
// of same-coloured neighbours. Composed after grid-common.wgsl.

struct Spins {
  shape: GridShape,
  a: vec4f, // T, field h, XY step in radians, seed
  b: vec4f, // unused
  fill: u32, // init entries only: 1 fills resampled-in nodes (a random state), 0 is a first run
}
// A poke per item: centre in cells, amplitude (the Ising poke's sign), radius in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> spins: Spins;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// Planes: 0 the initial state (0 where unbound), 1 the temperature added to T, 2 the field added to h.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const SPINS_PI = 3.14159265358979;
const SPINS_WRAP = 1048576u; // the sweep count wraps here, exact in f32

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn spins_outside(id: vec3u) -> bool {
  return any(id.xy >= spins.shape.nodes);
}

fn spins_node(id: vec3u) -> u32 {
  return id.y * spins.shape.nodes.x + id.x;
}

// pcg3d (Jarzynski and Olano 2020).
fn spins_pcg(v0: vec3u) -> vec3u {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

// Three uniform draws in [0, 1) for node p at its sweep count and a stream (0 even half, 1 odd half, 2 start, 3 poke).
fn spins_draw(p: vec2u, count: u32, stream: u32) -> vec3f {
  let seed = u32(spins.a.w);
  let bits = spins_pcg(vec3u(p, (count * 4u + stream) ^ (seed * 2654435761u)));
  return vec3f(bits >> vec3u(8u)) / 16777216.0;
}

fn spins_count(index: u32) -> u32 {
  return u32(max(third[2u * index + 1u], 0.0));
}

fn spins_temperature(index: u32) -> f32 {
  let cells = spins.shape.nodes.x * spins.shape.nodes.y;
  return max(spins.a.x + medium[cells + index], 0.01);
}

fn spins_field(index: u32) -> f32 {
  let cells = spins.shape.nodes.x * spins.shape.nodes.y;
  return spins.a.y + medium[2u * cells + index];
}

fn spins_sign(x: f32) -> f32 {
  return select(-1.0, 1.0, x >= 0.0);
}

const SPINS_STEPS = array<vec2i, 4>(vec2i(-1, 0), vec2i(1, 0), vec2i(0, -1), vec2i(0, 1));

// The Ising step for node p reading its neighbours from `levels` (current or third): the new spin.
fn ising_step(p: vec2i, index: u32, s: f32, draw: vec3f, use_third: bool) -> f32 {
  var around = 0.0;
  for (var d = 0; d < 4; d++) {
    let at = 2u * grid_index(spins.shape, p + SPINS_STEPS[d]);
    around += spins_sign(select(current[at], third[at], use_third));
  }
  let delta = 2.0 * s * (around + spins_field(index));
  return select(s, -s, draw.x < exp(-delta / spins_temperature(index)));
}

// The XY step for node p: a proposal within ±step, accepted by Metropolis.
fn xy_step(p: vec2i, index: u32, theta: f32, draw: vec3f, use_third: bool) -> f32 {
  var around = vec2f(0.0);
  for (var d = 0; d < 4; d++) {
    let at = 2u * grid_index(spins.shape, p + SPINS_STEPS[d]);
    let t = select(current[at], third[at], use_third);
    around += vec2f(cos(t), sin(t));
  }
  let proposal = theta + (2.0 * draw.y - 1.0) * spins.a.z;
  let h = spins_field(index);
  let delta = -(cos(proposal) * (around.x + h) + sin(proposal) * around.y)
    + (cos(theta) * (around.x + h) + sin(theta) * around.y);
  let wrapped = proposal - 2.0 * SPINS_PI * floor((proposal + SPINS_PI) / (2.0 * SPINS_PI));
  return select(theta, wrapped, draw.x < exp(-delta / spins_temperature(index)));
}

// One half-sweep for the nodes of checkerboard colour `colour`, as the Ising or XY step; the other colour is copied (even
// half) or left alone (odd half, in place). The even half reads `current`, the odd half `third`.
fn spins_half_sweep(id: vec3u, colour: u32, xy: bool) {
  if (spins_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = spins_node(id);
  let own = select(current[2u * index], third[2u * index], colour == 1u);
  let count = u32(max(select(current[2u * index + 1u], third[2u * index + 1u], colour == 1u), 0.0));
  // The odd half works in place: only the nodes it steps write their spin, as their neighbours read it.
  let stepping = ((id.x + id.y) & 1u) == colour;
  var next = select(spins_sign(own), own, xy);
  if (stepping) {
    let draw = spins_draw(id.xy, count, colour);
    if (xy) {
      next = xy_step(p, index, next, draw, colour == 1u);
    } else {
      next = ising_step(p, index, next, draw, colour == 1u);
    }
  }
  if (colour == 0u || stepping) {
    third[2u * index] = next;
  }
  // The count advances once per sweep, after the odd half.
  third[2u * index + 1u] = f32(select(count, (count + 1u) % SPINS_WRAP, colour == 1u));
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

@compute @workgroup_size(8, 8)
fn ising_even(@builtin(global_invocation_id) id: vec3u) {
  spins_half_sweep(id, 0u, false);
}

@compute @workgroup_size(8, 8)
fn ising_odd(@builtin(global_invocation_id) id: vec3u) {
  spins_half_sweep(id, 1u, false);
}

@compute @workgroup_size(8, 8)
fn xy_even(@builtin(global_invocation_id) id: vec3u) {
  spins_half_sweep(id, 0u, true);
}

@compute @workgroup_size(8, 8)
fn xy_odd(@builtin(global_invocation_id) id: vec3u) {
  spins_half_sweep(id, 1u, true);
}

fn spins_set(index: u32, value: f32) {
  current[2u * index] = value;
  previous[2u * index] = value;
  third[2u * index] = value;
  current[2u * index + 1u] = 0.0;
  previous[2u * index + 1u] = 0.0;
  third[2u * index + 1u] = 0.0;
}

// The start: the initial plane's spin or angle where it is bound, else a random one; on a fill, random.
@compute @workgroup_size(8, 8)
fn ising_init(@builtin(global_invocation_id) id: vec3u) {
  if (spins_outside(id)) {
    return;
  }
  let index = spins_node(id);
  let start = select(medium[index], 0.0, spins.fill == 1u);
  let random = spins_draw(id.xy, 0u, 2u).x;
  spins_set(index, select(spins_sign(start), select(-1.0, 1.0, random < 0.5), start == 0.0));
}

// The initial angle plane is in (0, 2π], 0 meaning unbound.
@compute @workgroup_size(8, 8)
fn xy_init(@builtin(global_invocation_id) id: vec3u) {
  if (spins_outside(id)) {
    return;
  }
  let index = spins_node(id);
  let start = select(medium[index], 0.0, spins.fill == 1u);
  let random = spins_draw(id.xy, 0u, 2u).x;
  spins_set(index, select(start - SPINS_PI, (2.0 * random - 1.0) * SPINS_PI, start == 0.0));
}

fn spins_distance(p: vec2u, centre: vec2f) -> vec2f {
  var d = vec2f(p) - centre;
  let n = vec2f(spins.shape.nodes);
  d -= n * round(d / n);
  return d;
}

// Ising: the disc takes the sign of the poke's amplitude. XY: the disc is randomized. Written to every level.
@compute @workgroup_size(8, 8)
fn ising_poke(@builtin(global_invocation_id) id: vec3u) {
  if (spins_outside(id)) {
    return;
  }
  let index = spins_node(id);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    let d = spins_distance(id.xy, item.xy);
    if (dot(d, d) <= item.w * item.w) {
      let value = spins_sign(item.z);
      current[2u * index] = value;
      previous[2u * index] = value;
      third[2u * index] = value;
    }
  }
}

@compute @workgroup_size(8, 8)
fn xy_poke(@builtin(global_invocation_id) id: vec3u) {
  if (spins_outside(id)) {
    return;
  }
  let index = spins_node(id);
  let count = u32(max(current[2u * index + 1u], 0.0));
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    let d = spins_distance(id.xy, item.xy);
    if (dot(d, d) <= item.w * item.w) {
      let value = (2.0 * spins_draw(id.xy, count + k, 3u).x - 1.0) * SPINS_PI;
      current[2u * index] = value;
      previous[2u * index] = value;
      third[2u * index] = value;
    }
  }
}

// The published state at word `offset` of the shared `gridOutputs`, the extent's nodes only: the Ising spin; the XY
// angle as (cos θ, sin θ) for its phase view, then again as a Flow. The latest level holds the picture, with no blend.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn ising_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = spins.shape.nodes - vec2u(2u * spins.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let index = (id.y + spins.shape.band) * spins.shape.nodes.x + id.x + spins.shape.band;
  gridOutputs[output.offset + id.y * extent.x + id.x] = spins_sign(current[2u * index]);
}

@compute @workgroup_size(8, 8)
fn xy_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = spins.shape.nodes - vec2u(2u * spins.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let index = (id.y + spins.shape.band) * spins.shape.nodes.x + id.x + spins.shape.band;
  let theta = current[2u * index];
  let pair = 2u * (id.y * extent.x + id.x);
  let nodes = extent.x * extent.y;
  gridOutputs[output.offset + pair] = cos(theta);
  gridOutputs[output.offset + pair + 1u] = sin(theta);
  gridOutputs[output.offset + 2u * nodes + pair] = cos(theta);
  gridOutputs[output.offset + 2u * nodes + pair + 1u] = sin(theta);
}
