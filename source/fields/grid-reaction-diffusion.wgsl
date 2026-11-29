// Heat, Barkley and Gray-Scott: forward-Euler reaction-diffusion with the 5-point Laplacian, three solvers on one
// step shape (runtime/grid-solvers/reaction-diffusion.ts packs their numbers). Each slice reads `current` and writes
// `third`; `previous` is the state one slice before, which the output pass blends with `current`. Edges reflect (no
// flux) or wrap through grid_index. Rest is zero for all three: heat's T, Barkley's (u, v) and Gray-Scott in (s, V)
// with s = 1 − U. Two-component states interleave their components per node.
// Composed after grid-common.wgsl, which wants grid_value and grid_wall: no wall nodes here, heat's insulator is a
// conductivity of 0.

struct Rd {
  shape: GridShape,
  a: vec4f,
  b: vec4f,
  fill: u32, // init entries only: 1 fills resampled-in nodes (rest, zero), 0 is a first run
}
// A poke per item: centre in cells, amplitude, radius or σ in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> rd: Rd;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// The medium pass's mapped inputs, one plane per role of the row (0 where unbound), in the row's order.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const RD_STEPS = array<vec2i, 4>(vec2i(-1, 0), vec2i(1, 0), vec2i(0, -1), vec2i(0, 1));

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn rd_node(id: vec3u) -> u32 {
  return id.y * rd.shape.nodes.x + id.x;
}

fn rd_outside(id: vec3u) -> bool {
  return any(id.xy >= rd.shape.nodes);
}

// The face conductivity between two cells: the harmonic mean, so a cell of 0 blocks the face whatever its neighbour.
fn heat_face(a: f32, b: f32) -> f32 {
  return select(0.0, 2.0 * a * b / (a + b), a + b > 0.0);
}

// Σ over the four neighbours of (u − u_centre), for the component `c` of a state with `stride` components.
fn rd_laplacian(buffer_index: u32, p: vec2i, stride: u32, c: u32) -> f32 {
  var sum = -4.0 * current[buffer_index * stride + c];
  for (var d = 0; d < 4; d++) {
    sum += current[grid_index(rd.shape, p + RD_STEPS[d]) * stride + c];
  }
  return sum;
}

// Wrapped or plain distance in cells from node p to a poke's centre.
fn rd_distance(p: vec2u, centre: vec2f) -> vec2f {
  var d = vec2f(p) - centre;
  if (rd.shape.edges == 1u) {
    let n = vec2f(rd.shape.nodes);
    d -= n * round(d / n);
  }
  return d;
}

fn heat_count() -> u32 {
  return rd.shape.nodes.x * rd.shape.nodes.y;
}

fn heat_held_value(index: u32) -> f32 {
  return medium[2u * heat_count() + index];
}

fn heat_is_held(index: u32) -> bool {
  return rd.b.w != 0.0 && heat_held_value(index) > rd.b.x;
}

// Heat's a = (D dt / h², dt, D/h, ambient temperature), b = (Held level, Held scale, extended step, has Held).
// Apply the started interval's thermostat before any stencil reads its neighbors.
@compute @workgroup_size(8, 8)
fn heat_constrain(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let index = rd_node(id);
  if (heat_is_held(index)) {
    let temperature = rd.b.y * heat_held_value(index);
    rd_set(index, 1u, 0u, temperature);
    if (grid_runaway(temperature)) {
      atomicOr(&status, 1u);
    }
  }
}
@compute @workgroup_size(8, 8)
fn heat_step(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = rd_node(id);
  let k = 1.0 + medium[index];
  let t = current[index];
  if (heat_is_held(index)) {
    third[index] = t;
    return;
  }
  var flux = 0.0;
  for (var d = 0; d < 4; d++) {
    let at = grid_index(rd.shape, p + RD_STEPS[d]);
    flux += heat_face(k, 1.0 + medium[at]) * (current[at] - t);
  }
  var next = t + rd.a.x * flux;
  if (rd.b.z != 0.0) {
    let n = heat_count();
    let capacity = 1.0 + medium[3u * n + index];
    let cooling = medium[4u * n + index];
    next = t + (rd.a.x * flux - rd.a.y * cooling * (t - rd.a.w)) / capacity;
  }
  third[index] = next;
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

// Barkley: u_t = u(1 − u)(u − (v + b) / a) / ε + D∇²u, v_t = (u − v) / τ; a = (dt / ε, D dt / h², dt / τ), b = (a, b).
@compute @workgroup_size(8, 8)
fn barkley_step(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = rd_node(id);
  let u = current[2u * index];
  let v = current[2u * index + 1u];
  let lap = rd_laplacian(index, p, 2u, 0u);
  let nu = u + rd.a.y * lap + rd.a.x * u * (1.0 - u) * (u - (v + rd.b.y) / rd.b.x);
  let nv = v + rd.a.z * (u - v);
  third[2u * index] = nu;
  third[2u * index + 1u] = nv;
  if (grid_runaway(nu) || grid_runaway(nv)) {
    atomicOr(&status, 1u);
  }
}

// Gray-Scott in (s, V), s = 1 − U: s_t = Du∇²s + R(1 − s)V² − F s, V_t = Dv∇²V + R(1 − s)V² − (F + k)V;
// a = (R dt, Du dt / h², Dv dt / h²), b = (F dt, (F + k) dt).
@compute @workgroup_size(8, 8)
fn gray_scott_step(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = rd_node(id);
  let s = current[2u * index];
  let v = current[2u * index + 1u];
  let reaction = rd.a.x * (1.0 - s) * v * v;
  let ns = s + rd.a.y * rd_laplacian(index, p, 2u, 0u) + reaction - rd.b.x * s;
  let nv = v + rd.a.z * rd_laplacian(index, p, 2u, 1u) + reaction - rd.b.y * v;
  third[2u * index] = ns;
  third[2u * index + 1u] = nv;
  if (grid_runaway(ns) || grid_runaway(nv)) {
    atomicOr(&status, 1u);
  }
}

// Initial states at Restart (and creation), written to all three levels so the first picture is at rest.
fn rd_set(index: u32, stride: u32, c: u32, value: f32) {
  let at = index * stride + c;
  current[at] = value;
  previous[at] = value;
  third[at] = value;
}

fn rd_hash(x: u32) -> f32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((h >> 22u) ^ h) / 4294967295.0;
}

// An initial role's value for an init entry: the seed at creation and Restart, rest (0) on a fill.
fn rd_initial(plane: u32, index: u32) -> f32 {
  return select(medium[plane * rd.shape.nodes.x * rd.shape.nodes.y + index], 0.0, rd.fill == 1u);
}

@compute @workgroup_size(8, 8)
fn heat_init(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let index = rd_node(id);
  rd_set(index, 1u, 0u, rd_initial(1u, index));
}

@compute @workgroup_size(8, 8)
fn barkley_init(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let index = rd_node(id);
  rd_set(index, 2u, 0u, rd_initial(0u, index));
  rd_set(index, 2u, 1u, rd_initial(1u, index));
}

// Pearson's seed U = 0.5, V = 0.25 where the input is 1, with 2% noise so patterns do not keep the grid's symmetry.
@compute @workgroup_size(8, 8)
fn gray_scott_init(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let index = rd_node(id);
  let seed = rd_initial(0u, index) * (1.0 + 0.02 * (rd_hash(index) - 0.5));
  rd_set(index, 2u, 0u, 0.5 * seed);
  rd_set(index, 2u, 1u, 0.25 * seed);
}

// Live inputs, added to every level.
@compute @workgroup_size(8, 8)
fn heat_poke(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let index = rd_node(id);
  if (heat_is_held(index)) {
    return;
  }
  var add = 0.0;
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    let d = rd_distance(id.xy, item.xy);
    add += item.z * exp(-dot(d, d) / (2.0 * item.w * item.w));
  }
  current[index] += add;
  previous[index] += add;
  third[index] += add;
}

// A wipe resets the disc to rest, whatever the amplitude.
@compute @workgroup_size(8, 8)
fn barkley_poke(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let index = rd_node(id);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    let d = rd_distance(id.xy, item.xy);
    if (dot(d, d) <= item.w * item.w) {
      rd_set(index, 2u, 0u, 0.0);
      rd_set(index, 2u, 1u, 0.0);
    }
  }
}

// A seed raises the disc to at least Pearson's seed, scaled by the amplitude clamped to 0..1.
@compute @workgroup_size(8, 8)
fn gray_scott_poke(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let index = rd_node(id);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    let d = rd_distance(id.xy, item.xy);
    if (dot(d, d) <= item.w * item.w) {
      let seed = clamp(item.z, 0.0, 1.0);
      rd_set(index, 2u, 0u, max(current[2u * index], 0.5 * seed));
      rd_set(index, 2u, 1u, max(current[2u * index + 1u], 0.25 * seed));
    }
  }
}

// The published value at word `offset` of the shared `gridOutputs`: the previous and current states mixed by the
// leftover slice fraction, so the picture lands on scene time one slice behind grid time.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

fn rd_output(id: vec3u, stride: u32, c: u32) {
  let extent = rd.shape.nodes - vec2u(2u * rd.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let at = ((id.y + rd.shape.band) * rd.shape.nodes.x + id.x + rd.shape.band) * stride + c;
  gridOutputs[output.offset + id.y * extent.x + id.x] = mix(previous[at], current[at], output.blend);
}

fn heat_display(index: u32) -> f32 {
  return mix(previous[index], current[index], output.blend);
}

@compute @workgroup_size(8, 8)
fn heat_output(@builtin(global_invocation_id) id: vec3u) {
  if (rd_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = rd_node(id);
  let k = 1.0 + medium[index];
  let t = heat_display(index);
  var faces: vec4f;
  for (var d = 0; d < 4; d++) {
    // At a reflecting edge the tap is this node, giving a zero exterior flux.
    let at = grid_index(rd.shape, p + RD_STEPS[d]);
    faces[d] = heat_face(k, 1.0 + medium[at]) * (t - heat_display(at));
  }
  let flux = (0.5 * rd.a.z) * (faces.yw - faces.xz);
  gridOutputs[output.offset + index] = t;
  let fluxWord = output.offset + heat_count() + 2u * index;
  gridOutputs[fluxWord] = flux.x;
  gridOutputs[fluxWord + 1u] = flux.y;
}

@compute @workgroup_size(8, 8)
fn barkley_output(@builtin(global_invocation_id) id: vec3u) {
  rd_output(id, 2u, 0u);
}

@compute @workgroup_size(8, 8)
fn gray_scott_output(@builtin(global_invocation_id) id: vec3u) {
  rd_output(id, 2u, 1u);
}
