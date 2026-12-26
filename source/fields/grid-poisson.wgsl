// The Poisson grid (fx-tcgex): the solve is fields/poisson-solve.wgsl, composed before this file; this adds what the
// runtime's per-solver contract asks besides it. phi is the state, so nothing moves in time: a drag only changes the
// medium and the next slice's warm start closes the gap.

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn ps_held(i: u32) -> bool {
  let n = ps_n();
  return medium[2u * n + i] > 0.0 || medium[3u * n + i] > 0.0;
}

fn ps_ground(i: u32) -> f32 {
  return 0.0;
}

fn ps_held_value(i: u32) -> f32 {
  return select(0.0, ps.a.y, medium[2u * ps_n() + i] > 0.0);
}

// Nothing to poke: the row has no live inputs.
@compute @workgroup_size(8, 8)
fn poisson_poke(@builtin(global_invocation_id) id: vec3u) {
}

// The published words at `offset` of the shared `gridOutputs`. phi of the last slice is `current` comp 0; `previous` is
// the solve's scratch, so there is no blending between slices.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// Published planes, in the row's order: phi, then Field -grad phi and Flux k·Field, two interleaved components each, per
// world unit with y down like the nodes. A node's component is the mean over its existing faces along the axis of the
// face's drop in phi (so a reflecting edge uses its one face). The face conductances are the last slice's scratch,
// which the output pass sees in `third` (the step's `previous`).
fn poisson_phi(p: vec2i) -> f32 {
  return current[4u * (u32(p.y) * ps.shape.nodes.x + u32(p.x))];
}

// For the face from p in a direction (0 left, 1 right, 2 up, 3 down): (the field along +axis across it times h, the
// face conductance, 1), or zeros where there is no face.
fn poisson_face(p: vec2i, dir: u32) -> vec3f {
  let d = vec2i(ps.shape.nodes);
  var q = p;
  switch (dir) {
    case 0u: { q.x -= 1; }
    case 1u: { q.x += 1; }
    case 2u: { q.y -= 1; }
    default: { q.y += 1; }
  }
  if (q.x < 0 || q.x >= d.x || q.y < 0 || q.y >= d.y) {
    if (ps.shape.edges != 1u) {
      return vec3f(0.0);
    }
    q = (q + d) % d;
  }
  let owner = select(p, q, (dir & 1u) == 0u);
  let c = third[4u * (u32(owner.y) * ps.shape.nodes.x + u32(owner.x)) + select(2u, 1u, dir < 2u)];
  let drop = select(poisson_phi(q) - poisson_phi(p), poisson_phi(p) - poisson_phi(q), (dir & 1u) == 1u);
  return vec3f(drop, c, 1.0);
}

@compute @workgroup_size(8, 8)
fn poisson_output(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= ps.shape.nodes)) {
    return;
  }
  let n = ps.shape.nodes.x * ps.shape.nodes.y;
  let i = id.y * ps.shape.nodes.x + id.x;
  let p = vec2i(id.xy);
  let left = poisson_face(p, 0u);
  let right = poisson_face(p, 1u);
  let up = poisson_face(p, 2u);
  let down = poisson_face(p, 3u);
  let per = inverseSqrt(ps.a.x);
  let faces = vec2f(max(left.z + right.z, 1.0), max(up.z + down.z, 1.0));
  let field = per * vec2f(left.x + right.x, up.x + down.x) / faces;
  let flux = per * vec2f(left.x * left.y + right.x * right.y, up.x * up.y + down.x * down.y) / faces;
  gridOutputs[output.offset + i] = current[4u * i];
  gridOutputs[output.offset + n + 2u * i] = field.x;
  gridOutputs[output.offset + n + 2u * i + 1u] = field.y;
  gridOutputs[output.offset + 3u * n + 2u * i] = flux.x;
  gridOutputs[output.offset + 3u * n + 2u * i + 1u] = flux.y;
}
