// Lenia (Chan, Complex Systems 28(3), 2019), the original single-ring rule: occupancy A in [0, 1], its neighbourhood
// U = K * A over the quartic shell K = (4r(1 − r))^4 on 0 < r < 1, and A' = clamp(A + dt·G(U), 0, 1) with the quartic
// growth G = 2·max(0, 1 − (U − μ)²/(9σ²))^4 − 1. Two additions, both absent at their zero: Crowding lowers growth where
// a wide disc's mean occupancy passes a limit, so a collision cannot fill the pool with a maze, and a wall holds
// A at 0 while U feels it faintly, which turns a glider away.
//
// Both convolutions share one FFT round trip: K and the disc are even, so their spectra are real and travel as one
// complex kernel, and the inverse transform returns U in the real part and the disc's mean in the imaginary one.
// Edges wrap. Composed after grid-common.wgsl and the Orbium table of runtime/grid-solvers/lenia.ts.

struct Lenia {
  shape: GridShape,
  a: vec4f, // R in cells, dt, growth centre μ, growth width σ
  b: vec4f, // crowding, crowd limit, wall touch, creatures at Restart
  fill: u32, // init entry only: 1 fills resampled-in nodes (empty), 0 is a first run
  seed: f32,
}
// A poke per item: centre in cells, amplitude, rotation.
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

@group(0) @binding(0) var<uniform> lenia: Lenia;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// Plane 0: walls (0 where unbound).
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;
@group(2) @binding(0) var<storage, read_write> field: array<vec2f>;
@group(2) @binding(1) var<storage, read_write> kernel: array<vec2f>;

// The crowd disc's radius in kernel radii: a lone Orbium's own mean stays under any useful limit.
const CROWD_RADII = 4.5;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn lenia_node(id: vec3u) -> u32 {
  return id.y * lenia.shape.nodes.x + id.x;
}

fn lenia_blocked(index: u32) -> bool {
  return medium[index] > 0.0;
}

// Unnormalized: the step divides by the spectrum's zero mode, which is each kernel's sum.
@compute @workgroup_size(8, 8)
fn lenia_kernel(@builtin(global_invocation_id) id: vec3u) {
  let r = length(vec2f(min(id.xy, lenia.shape.nodes - id.xy))) / lenia.a.x;
  let shell = 4.0 * r * max(1.0 - r, 0.0);
  let q = r / CROWD_RADII;
  let disc = max(1.0 - q * q, 0.0);
  kernel[lenia_node(id)] = vec2f(shell * shell * shell * shell, disc * disc);
}

@compute @workgroup_size(8, 8)
fn lenia_pack(@builtin(global_invocation_id) id: vec3u) {
  let index = lenia_node(id);
  field[index] = vec2f(select(current[index], lenia.b.z, lenia_blocked(index)), 0.0);
}

@compute @workgroup_size(8, 8)
fn lenia_step(@builtin(global_invocation_id) id: vec3u) {
  let index = lenia_node(id);
  let a = field[index];
  let k = kernel[index] / kernel[0];
  field[index] = vec2f(a.x * k.x - a.y * k.y, a.x * k.y + a.y * k.x);
}

@compute @workgroup_size(8, 8)
fn lenia_unpack(@builtin(global_invocation_id) id: vec3u) {
  let index = lenia_node(id);
  let near = field[index];
  let d = (near.x - lenia.a.z) / (3.0 * lenia.a.w);
  let bell = max(1.0 - d * d, 0.0);
  let growth = 2.0 * bell * bell * bell * bell - 1.0 - lenia.b.x * max(near.y - lenia.b.y, 0.0);
  third[index] = select(clamp(current[index] + lenia.a.y * growth, 0.0, 1.0), 0.0, lenia_blocked(index));
}

fn lenia_set(index: u32, value: f32) {
  current[index] = value;
  previous[index] = value;
  third[index] = value;
}

fn lenia_orbium(p: vec2i) -> f32 {
  if (any(p < vec2i(0)) || any(p >= vec2i(ORBIUM_CELLS))) {
    return 0.0;
  }
  return ORBIUM[p.y * ORBIUM_CELLS + p.x];
}

// The occupancy at a node of an Orbium centred at `centre` (cells), scaled to the kernel radius and rotated.
fn lenia_stamp(id: vec3u, centre: vec2f, rotation: f32) -> f32 {
  let n = vec2f(lenia.shape.nodes);
  var d = vec2f(id.xy) - centre;
  d = (d - n * round(d / n)) * ORBIUM_RADIUS / lenia.a.x;
  let c = cos(rotation);
  let s = sin(rotation);
  let p = vec2f(c * d.x + s * d.y, c * d.y - s * d.x) + 0.5 * f32(ORBIUM_CELLS - 1);
  let corner = vec2i(floor(p));
  let t = fract(p);
  return mix(
    mix(lenia_orbium(corner), lenia_orbium(corner + vec2i(1, 0)), t.x),
    mix(lenia_orbium(corner + vec2i(0, 1)), lenia_orbium(corner + vec2i(1, 1)), t.x),
    t.y,
  );
}

fn lenia_hash(x: u32) -> f32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((h >> 22u) ^ h) / 4294967295.0;
}

// Restart scatters the creatures along the R2 sequence, which keeps them apart, each heading its own way.
@compute @workgroup_size(8, 8)
fn lenia_init(@builtin(global_invocation_id) id: vec3u) {
  let index = lenia_node(id);
  var value = 0.0;
  if (lenia.fill == 0u && !lenia_blocked(index)) {
    let seed = u32(lenia.seed) * 128u;
    let start = vec2f(lenia_hash(seed), lenia_hash(seed + 1u));
    for (var k = 0u; k < u32(lenia.b.w); k++) {
      let centre = fract(start + f32(k) * vec2f(0.7548777, 0.5698403)) * vec2f(lenia.shape.nodes);
      value = max(value, lenia_stamp(id, centre, 6.2831853 * lenia_hash(seed + 2u + k)));
    }
  }
  lenia_set(index, value);
}

// A poke sets an Orbium down over what is there.
@compute @workgroup_size(8, 8)
fn lenia_poke(@builtin(global_invocation_id) id: vec3u) {
  let index = lenia_node(id);
  if (lenia_blocked(index)) {
    return;
  }
  var value = current[index];
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    value = max(value, clamp(item.z, 0.0, 1.0) * lenia_stamp(id, item.xy, item.w));
  }
  lenia_set(index, value);
}

// The published value: the previous and current states mixed by the leftover slice fraction, one slice behind grid
// time. A change of step rate extrapolates `previous`, so the mix is clamped. A 1-2-1 blur, which keeps the total,
// hides the stairs of fronts one cell wide; the state itself stays unblurred.
@compute @workgroup_size(8, 8)
fn lenia_output(@builtin(global_invocation_id) id: vec3u) {
  let n = lenia.shape.nodes;
  var sum = 0.0;
  for (var k = 0u; k < 9u; k++) {
    let step = vec2u(k % 3u, k / 3u);
    let weight = f32((1u + (step.x & 1u)) * (1u + (step.y & 1u))) / 16.0;
    let at = lenia_node(vec3u((id.xy + n + step - 1u) % n, 0u));
    sum += weight * clamp(mix(previous[at], current[at], output.blend), 0.0, 1.0);
  }
  gridOutputs[output.offset + lenia_node(id)] = sum;
}
