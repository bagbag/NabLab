struct CahnHilliardParams {
  shape: GridShape,
  a: vec4f, // dt, gamma, reciprocal model spacing, mean
  b: vec4f, // noise amplitude, bound initial composition
  fill: u32,
}

struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}

@group(0) @binding(0) var<uniform> ch: CahnHilliardParams;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;
@group(2) @binding(0) var<storage, read_write> field: array<vec2f>;
@group(2) @binding(1) var<storage, read_write> nonlinear: array<vec2f>;

fn grid_value(index: u32) -> f32 {
  return current[index];
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn ch_node(id: vec2u) -> u32 {
  return id.y * ch.shape.nodes.x + id.x;
}

fn ch_noise(index: u32) -> f32 {
  var h = index * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((h >> 22u) ^ h) * (2.0 / 4294967295.0) - 1.0;
}

fn ch_set(index: u32, value: f32) {
  current[index] = value;
  previous[index] = value;
  third[index] = value;
}

@compute @workgroup_size(8, 8)
fn ch_init(@builtin(global_invocation_id) id: vec3u) {
  let at = ch_node(id.xy);
  let seed = select(ch.b.x * ch_noise(at), medium[at], ch.b.y != 0.0);
  ch_set(at, select(clamp(ch.a.w + seed, -1.25, 1.25), ch.a.w, ch.fill == 1u));
}

@compute @workgroup_size(8, 8)
fn ch_pack(@builtin(global_invocation_id) id: vec3u) {
  let at = ch_node(id.xy);
  let u = current[at];
  field[at] = vec2f(u, 0.0);
  nonlinear[at] = vec2f(u * u * u - u, 0.0);
}

@compute @workgroup_size(8, 8)
fn ch_step(@builtin(global_invocation_id) id: vec3u) {
  let at = ch_node(id.xy);
  let node = vec2i(id.xy);
  let dims = vec2i(ch.shape.nodes);
  let mode = select(node - dims, node, node < dims / 2);
  let k = (6.283185307179586 * ch.a.z) * vec2f(mode) / vec2f(dims);
  let k2 = dot(k, k);
  field[at] = (field[at] - (ch.a.x * k2) * nonlinear[at]) / (1.0 + ch.a.x * ch.a.y * k2 * k2);
}

@compute @workgroup_size(8, 8)
fn ch_unpack(@builtin(global_invocation_id) id: vec3u) {
  let at = ch_node(id.xy);
  let value = field[at].x;
  third[at] = value;
  if (grid_runaway(value)) {
    atomicOr(&status, 1u);
  }
}

fn ch_stir(p: vec2i, item: vec4f) -> f32 {
  let dims = vec2f(ch.shape.nodes);
  var d = vec2f(p) - item.xy;
  d -= dims * round(d / dims);
  let taper = max(0.0, 1.0 - dot(d, d) / (item.w * item.w));
  return clamp(item.z, -1.0, 1.0) * taper * taper * ch_noise(grid_index(ch.shape, p));
}

// The periodic discrete Laplacian of each compact stir potential has zero sum.
@compute @workgroup_size(8, 8)
fn ch_poke(@builtin(global_invocation_id) id: vec3u) {
  let at = ch_node(id.xy);
  let p = vec2i(id.xy);
  var delta = 0.0;
  for (var i = 0u; i < pokes.count; i++) {
    let item = pokes.items[i];
    delta += ch_stir(p + vec2i(1, 0), item) + ch_stir(p - vec2i(1, 0), item)
      + ch_stir(p + vec2i(0, 1), item) + ch_stir(p - vec2i(0, 1), item) - 4.0 * ch_stir(p, item);
  }
  if (delta != 0.0) {
    ch_set(at, current[at] + (0.2 / 8.0) * delta / f32(pokes.count));
  }
}

@compute @workgroup_size(8, 8)
fn ch_output(@builtin(global_invocation_id) id: vec3u) {
  let at = ch_node(id.xy);
  gridOutputs[output.offset + at] = mix(previous[at], current[at], output.blend);
}
