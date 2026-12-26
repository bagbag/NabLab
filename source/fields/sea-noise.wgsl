// The repeating noise real water is drawn with (field-art-sea.wgsl), drawn once: a texture read there stands for a dozen
// hashes a pixel. Red is smooth noise over NODES points a side, green and blue its slope along x and y (0.5 is level,
// 3.2 the whole range), and alpha three finer and finer layers of it.
const NODES = 32;
const TEXELS = 512.0;

@vertex
fn sea_noise_vertex(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((id << 1u) & 2u), f32(id & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

fn lattice(node: vec2i, nodes: i32) -> f32 {
  var h = vec2u((node % nodes) + nodes) * vec2u(1597334673u, 3812015801u);
  h.x = (h.x ^ h.y) * 1597334673u;
  h.x ^= h.x >> 15u;
  return f32((h.x * 2246822519u) >> 8u) / 16777216.0;
}
fn noise(at: vec2f, nodes: i32) -> vec3f {
  let node = vec2i(floor(at));
  let f = fract(at);
  let u = f * f * (3.0 - 2.0 * f);
  let a = lattice(node, nodes);
  let b = lattice(node + vec2i(1, 0), nodes) - a;
  let c = lattice(node + vec2i(0, 1), nodes) - a;
  let k = lattice(node + vec2i(1, 1), nodes) - a - b - c;
  return vec3f(a + b * u.x + c * u.y + k * u.x * u.y, 6.0 * f * (1.0 - f) * vec2f(b + k * u.y, c + k * u.x));
}

@fragment
fn sea_noise_fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = pixel.xy / TEXELS * f32(NODES);
  let first = noise(at, NODES);
  let sum = (4.0 * first.x + 2.0 * noise(2.0 * at, 2 * NODES).x + noise(4.0 * at, 4 * NODES).x) / 7.0;
  return vec4f(first.x, 0.5 + first.yz / 3.2, sum);
}
