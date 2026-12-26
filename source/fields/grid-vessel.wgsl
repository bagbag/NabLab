// A bowl of liquid seen from above, stirred by a rod on a crank: what the closed mode of grid-lbm.wgsl adds. The flow is
// calculated in the frame that turns with the rod, where the bowl turns the other way: an edge that never moves over the
// nodes is what lets a thick flow run back exactly. The picture and the published outputs are in the room's frame.
// Composed after grid-particles-common.wgsl and grid-lbm.wgsl. The accumulator's planes (`force`) hold the flow as the
// dye reads it, in nodes a step: x and y after this advance, then x and y before it.

// The six drops at rest, from the middle in bowl radii with the rod at (its arm, 0), and their radius.
const VESSEL_DROPS = 6u;
const VESSEL_DROP = 0.1;
var<private> VESSEL_HOMES = array<vec2f, 6>(
  vec2f(0.2, 0.16), vec2f(0.02, 0.74), vec2f(-0.27, -0.02), vec2f(-0.63, 0.34), vec2f(0.05, -0.36), vec2f(-0.35, -0.62),
);

// Drop i mod 6 takes the point; the points of one fill it evenly.
fn vessel_home(id: u32) -> vec2f {
  let drop = id % VESSEL_DROPS;
  let k = f32(id / VESSEL_DROPS);
  let radius = VESSEL_DROP * sqrt((k + 0.5) * f32(VESSEL_DROPS) / f32(gp.count));
  let turn = 6.2831853 * fract(0.618033989 * k);
  return (VESSEL_HOMES[drop] + radius * vec2f(cos(turn), sin(turn))) * lbm.bowl + 0.5 * (vec2f(gp.nodes) - 1.0);
}

// A particle's second vector is how the flow has stretched the dye around it: where a step along x and one along y went.
fn vessel_drop(id: u32) {
  gp_set(id, vec4f(vessel_home(id), 0.0, 0.0));
  gp_particles[2u * id + 1u] = vec4f(1.0, 0.0, 0.0, 1.0);
}

@compute @workgroup_size(64)
fn vessel_init(@builtin(global_invocation_id) id: vec3u) {
  // The levels start at zero, which is rest. A fill after a Refine keeps the points where they are.
  if (id.x < gp.count && lbm.fill == 0u) {
    vessel_drop(id.x);
  }
}

// The velocity at node p in the turning frame; walls carry theirs, so the flow meets them without a gap.
fn vessel_velocity(p: vec2i, crank: f32) -> vec2f {
  let at = vessel_from_middle(vec2f(p));
  if (vessel_depth(at) >= 0.0) {
    return vessel_wall_velocity(at, at, crank);
  }
  return lbm_state(lbm_node(p)).yz;
}

@compute @workgroup_size(8, 8)
fn vessel_flow(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= lbm.shape.nodes) || lbm.steps == 0.0) {
    return;
  }
  let index = lbm_node(vec2i(id.xy));
  let count = lbm.shape.nodes.x * lbm.shape.nodes.y;
  force[index + 2u * count] = force[index];
  force[index + 3u * count] = force[index + count];
  let flow = vessel_velocity(vec2i(id.xy), lbm.speed + lbm.gain * lbm.steps);
  force[index] = flow.x;
  force[index + count] = flow.y;
}

// The flow at a point `share` of the way through this advance, and how it changes along x and along y.
struct VesselFlow { velocity: vec2f, along: vec2f, down: vec2f, }
fn vessel_corner(at: vec2u, share: f32) -> vec2f {
  let index = at.y * lbm.shape.nodes.x + at.x;
  let count = lbm.shape.nodes.x * lbm.shape.nodes.y;
  return mix(
    vec2f(force[index + 2u * count], force[index + 3u * count]), vec2f(force[index], force[index + count]), share,
  );
}
fn vessel_flow_at(at: vec2f, share: f32) -> VesselFlow {
  let p = clamp(at, vec2f(0.0), vec2f(lbm.shape.nodes) - 1.01);
  let corner = vec2u(p);
  let f = fract(p);
  let a = vessel_corner(corner, share);
  let b = vessel_corner(corner + vec2u(1u, 0u), share);
  let c = vessel_corner(corner + vec2u(0u, 1u), share);
  let d = vessel_corner(corner + vec2u(1u, 1u), share);
  return VesselFlow(
    mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(b - a, d - c, f.y), mix(c - a, d - b, f.x),
  );
}

// The dye rides the flow, whole steps of RK4 of at most 20 flow steps each.
@compute @workgroup_size(64)
fn vessel_dye(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count) {
    return;
  }
  if (lbm.fresh > 0.0) {
    vessel_drop(id.x);
  }
  if (lbm.steps == 0.0) {
    return;
  }
  var at = gp_get(id.x).xy;
  var stretch = gp_particles[2u * id.x + 1u];
  let parts = ceil(lbm.steps / 20.0);
  let h = lbm.steps / parts;
  for (var k = 0.0; k < parts; k += 1.0) {
    let a = vessel_flow_at(at, k / parts);
    let b = vessel_flow_at(at + 0.5 * h * a.velocity, (k + 0.5) / parts);
    let c = vessel_flow_at(at + 0.5 * h * b.velocity, (k + 0.5) / parts);
    let d = vessel_flow_at(at + h * c.velocity, (k + 1.0) / parts);
    at += h / 6.0 * (a.velocity + 2.0 * b.velocity + 2.0 * c.velocity + d.velocity);
    // The middle's gradient over the whole step, to second order; the liquid keeps its area.
    let turn = h * mat2x2f(c.along, c.down);
    let next = mat2x2f(stretch.xy, stretch.zw);
    let moved = next + turn * (next + 0.5 * turn * next);
    stretch = vec4f(moved[0], moved[1]) / sqrt(max(determinant(moved), 1e-6));
  }
  gp_set(id.x, vec4f(at, 0.0, 0.0));
  gp_particles[2u * id.x + 1u] = stretch;
}

// (density, velocity) in the room's frame at a point from the middle, as the room sees it.
fn vessel_room(at: vec2f) -> vec3f {
  if (length(at) >= lbm.bowl) {
    return vec3f(1.0, 0.0, 0.0);
  }
  let turn = vec2f(cos(lbm.angle), sin(lbm.angle));
  let there = vec2f(turn.x * at.x + turn.y * at.y, turn.x * at.y - turn.y * at.x);
  let p = there + 0.5 * (vec2f(lbm.shape.nodes) - 1.0);
  let corner = vec2i(floor(p));
  let f = fract(p);
  let crank = lbm.speed + lbm.gain * lbm.steps;
  var state = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let tap = vec2i(k & 1, k >> 1u);
    let weight = mix(1.0 - f.x, f.x, f32(tap.x)) * mix(1.0 - f.y, f.y, f32(tap.y));
    let node = clamp(corner + tap, vec2i(0), vec2i(lbm.shape.nodes) - 1);
    let node_at = vessel_from_middle(vec2f(node));
    var one = vec3f(1.0, vessel_wall_velocity(node_at, node_at, crank));
    if (vessel_depth(node_at) < 0.0) {
      one = lbm_state(lbm_node(node)) + vec3f(1.0, 0.0, 0.0);
    }
    state += weight * one;
  }
  let v = state.yz + crank * vec2f(-there.y, there.x);
  return vec3f(state.x, turn.x * v.x - turn.y * v.y, turn.y * v.x + turn.x * v.y);
}

@compute @workgroup_size(8, 8)
fn vessel_output(@builtin(global_invocation_id) id: vec3u) {
  let nodes = lbm.shape.nodes;
  if (any(id.xy >= nodes)) {
    return;
  }
  let at = vessel_from_middle(vec2f(id.xy));
  let here = vessel_room(at);
  let east = vessel_room(at + vec2f(1.0, 0.0));
  let west = vessel_room(at - vec2f(1.0, 0.0));
  let south = vessel_room(at + vec2f(0.0, 1.0));
  let north = vessel_room(at - vec2f(0.0, 1.0));
  let node = id.y * nodes.x + id.x;
  let count = nodes.x * nodes.y;
  gridOutputs[output.offset + 2u * node] = here.y * lbm.a.w;
  gridOutputs[output.offset + 2u * node + 1u] = here.z * lbm.a.w;
  // Counterclockwise as drawn is positive, like the wind tunnel's.
  gridOutputs[output.offset + 2u * count + node] = 0.5 * ((south.y - north.y) - (east.z - west.z)) * lbm.b.x;
}
