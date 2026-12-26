// Gas: soft spheres in a box (fx-qbfee, runtime/grid-solvers/gas.ts lists the passes of a slice). Particles are the
// shared machinery's (grid-particles-common.wgsl, bind group 2); lengths are in cells, time in scene seconds, mass 1.
// A pair closer than the contact distance d pushes apart with the acceleration k·(1 − r/d); velocity Verlet moves them.
// A node holds (particles deposited, their mean velocity x, y in cells per second), which the output pass publishes;
// the walls role is medium plane 0 (solid where positive) and the initial density plane 1.
// Composed after grid-common.wgsl, orbital.wgsl, emitter.wgsl and grid-particles-common.wgsl.

struct Gas {
  shape: GridShape,
  a: vec4f, // contact distance, stiffness, slice, speed bound
  b: vec4f, // temperature, cell size in world units
}
// A poke per item: centre in cells, radius in cells, a seed.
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
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

// A poke gathers this fraction of the particles into its disc.
const GAS_POKE = 0.02;

fn grid_value(index: u32) -> f32 { return 0.0; }
fn grid_wall(index: u32) -> bool { return false; }

var<private> gas_state: u32;

fn gas_rand() -> f32 {
  gas_state = gas_state * 747796405u + 2891336453u;
  let w = ((gas_state >> ((gas_state >> 28u) + 4u)) ^ gas_state) * 277803737u;
  return f32(((w >> 22u) ^ w) >> 8u) / 16777216.0;
}

fn gas_seed(i: u32, salt: u32) {
  gas_state = i * 2654435761u + salt;
  gas_rand();
}

fn gas_node(p: vec2f) -> vec2i {
  return clamp(vec2i(round(p)), vec2i(0), vec2i(gp.nodes) - 1);
}

fn gas_plane(plane: u32, p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), vec2i(gp.nodes) - 1);
  return medium[plane * gp_cells() + u32(q.y) * gp.nodes.x + u32(q.x)];
}

fn gas_wall(p: vec2f) -> bool { return gas_plane(0u, gas_node(p)) > 0.0; }

// The outward normal of the wall at p: against the walls plane's gradient, zero where the plane is flat.
fn gas_normal(p: vec2f) -> vec2f {
  let c = gas_node(p);
  let g = vec2f(
    gas_plane(0u, c + vec2i(1, 0)) - gas_plane(0u, c - vec2i(1, 0)),
    gas_plane(0u, c + vec2i(0, 1)) - gas_plane(0u, c - vec2i(0, 1)),
  );
  let l = length(g);
  return select(vec2f(0.0), -g / max(l, 1e-20), l > 1e-6);
}

fn gas_limit(v: vec2f) -> vec2f {
  return v * min(1.0, gas.a.w / max(length(v), 1e-20));
}

fn gas_flag(v: vec2f) {
  if (grid_runaway(v.x) || grid_runaway(v.y)) { atomicOr(&status, 1u); }
}

// A normal draw of spread `gas.b.x` cells per second (Box-Muller), within the speed bound.
fn gas_thermal() -> vec2f {
  let r = sqrt(-2.0 * log(max(gas_rand(), 1e-7)));
  let t = 6.2831853 * gas_rand();
  return gas_limit(gas.b.x * r * vec2f(cos(t), sin(t)));
}

// Restart: each particle takes a random cell, kept with the initial plane's probability (0, an unbound or empty
// plane, is uniform; negative where the bound input has no value), off the walls. The first free cell stands in when
// 256 draws find none.
@compute @workgroup_size(64)
fn gas_init(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  gas_seed(i, 1u);
  let top = vec2f(gp.nodes) - 1.0;
  var at = vec2f(0.0);
  var spare = vec2f(0.0);
  var found = false;
  var spared = false;
  for (var k = 0; k < 256 && !found; k++) {
    let p = top * vec2f(gas_rand(), gas_rand());
    let q = gas_plane(1u, gas_node(p));
    if (gas_wall(p)) { continue; }
    if (!spared) {
      spare = p;
      spared = true;
    }
    let keep = select(select(min(q, 1.0), 0.0, q < 0.0), 1.0, q == 0.0);
    if (gas_rand() < keep) {
      at = p;
      found = true;
    }
  }
  gp_set(i, vec4f(select(spare, at, found), gas_thermal()));
  gp_force_set(i, vec2f(0.0));
}

// A poke gathers a fraction of the particles into its disc at a thermal speed, off the walls.
@compute @workgroup_size(64)
fn gas_poke(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    gas_seed(i, u32(item.w) + k);
    if (gas_rand() >= GAS_POKE) { continue; }
    let t = 6.2831853 * gas_rand();
    let p = clamp(item.xy + item.z * sqrt(gas_rand()) * vec2f(cos(t), sin(t)), vec2f(0.0), vec2f(gp.nodes) - 1.0);
    if (!gas_wall(p)) {
      gp_set(i, vec4f(p, gas_thermal()));
      gp_force_set(i, vec2f(0.0));
    }
  }
}

// Verlet's drift: x += v·dt + a·dt²/2. A step out of the box goes back to where it started on that axis with the
// velocity component reversed, and a step from free space into a wall goes back with the velocity mirrored about the
// wall's normal (against the velocity where the plane is flat). The position never jumps, so the potential energy is
// continuous; the old acceleration is mirrored too, so that the kick after a bounce does no work on an atom that did not
// move and a crowd at a wall does not cool; the speed bound keeps a step under half a cell, so none crosses a one-cell wall. A particle already in a
// wall (a dragged or re-rasterized wall) is not held: it moves on and leaves.
@compute @workgroup_size(64)
fn gas_drift(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  let q = gp_get(i);
  let dt = gas.a.z;
  var v = q.zw;
  var a = gp_force_get(i);
  var x = q.xy + v * dt + 0.5 * a * dt * dt;
  let top = vec2f(gp.nodes) - 1.0;
  let out = (x < vec2f(0.0)) | (x > top);
  v = select(v, -v, out);
  a = select(a, -a, out);
  x = select(x, q.xy, out);
  if (gas_wall(x) && !gas_wall(q.xy)) {
    var n = gas_normal(x);
    if (dot(v, n) >= 0.0) { n = -v / max(length(v), 1e-20); }
    v -= 2.0 * dot(v, n) * n;
    a -= 2.0 * dot(a, n) * n;
    x = q.xy;
  }
  gas_flag(x);
  gp_force_set(i, a);
  gp_set(i, vec4f(x, v));
}

// The new acceleration from the 3x3 cells' particles, then Verlet's kick with the mean of the old and new.
@compute @workgroup_size(64)
fn gas_force(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  let q = gp_get(i);
  let c = vec2i(gp_cell(q.xy));
  let d = gas.a.x;
  var a = vec2f(0.0);
  // What the pushes of its neighbours add to the pressure, in units of kinetic energy.
  var pushed = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let n = c + vec2i(dx, dy);
      if (any(n < vec2i(0)) || any(n >= vec2i(gp.nodes))) { continue; }
      let r = gp_range(gp_cell_index(vec2u(n)));
      for (var s = r.x; s < r.y; s++) {
        let j = gp_sorted(s);
        let sep = q.xy - gp_get(j).xy;
        let l = length(sep);
        if (j != i && l < d && l > 0.0) {
          let push = gas.a.y * (1.0 - l / d);
          a += sep / l * push;
          pushed += 0.25 * l * push;
        }
      }
    }
  }
  let v = gas_limit(q.zw + 0.5 * (gp_force_get(i) + a) * gas.a.z);
  gas_flag(v);
  // The force, then for its readers the kinetic energy and that share of the pushes: over an area, both add up to the
  // pressure (the virial).
  gp_particles[2u * i + 1u] = vec4f(a, 0.5 * dot(v, v), pushed);
  gp_set(i, vec4f(q.xy, v));
}

// The deposit as the node's state: particles per node, mean velocity in cells per second.
@compute @workgroup_size(8, 8)
fn gas_publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= gp.nodes)) { return; }
  let index = id.y * gp.nodes.x + id.x;
  let w = gp_field(3u * index);
  let v = select(vec2f(0.0), vec2f(gp_field(3u * index + 1u), gp_field(3u * index + 2u)) / w, w > 1e-3);
  third[3u * index] = w;
  third[3u * index + 1u] = v.x;
  third[3u * index + 2u] = v.y;
}

// The published outputs at word `offset` of the shared `gridOutputs`, in the row's order (gridOutputPlane in
// model/grid-field.ts): the density, then the velocity interleaved in world units per second. The previous and current
// levels are mixed by the leftover slice fraction, as the wave's are.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn gas_output(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= gas.shape.nodes)) { return; }
  let index = id.y * gas.shape.nodes.x + id.x;
  let at = 3u * index;
  let count = gas.shape.nodes.x * gas.shape.nodes.y;
  let s = vec3f(
    mix(previous[at], current[at], output.blend),
    mix(previous[at + 1u], current[at + 1u], output.blend),
    mix(previous[at + 2u], current[at + 2u], output.blend),
  );
  gridOutputs[output.offset + index] = s.x;
  gridOutputs[output.offset + count + 2u * index] = s.y * gas.b.y;
  gridOutputs[output.offset + count + 2u * index + 1u] = s.z * gas.b.y;
}
