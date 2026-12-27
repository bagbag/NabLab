// A sheet of heavy nuclei with neutrons in it (runtime/field-chain.ts). runtime/chain-reaction.ts gives where each
// flight starts and ends and when each nucleus split; everything that moves is worked out here from the time. Lengths
// are the sheet's own; colours are linear and have their cover multiplied in, light has a cover of 0.

struct Chain {
  bounds: vec4f, // left, top, right, bottom of the sheet
  corner: vec2f, // pixels
  view: vec2f,
  ux: vec2f, // pixels a unit along x and y
  uy: vec2f,
  nodes: vec2f,
  size: f32, // nodes a unit
  time: f32,
  radius: f32,
  dense: f32, // device pixels a CSS pixel
  word: u32,
}
struct Nucleus {
  at: vec2f,
  split: f32, // 1e9 while whole
  dir: f32,
  appeared: f32,
  absorber: f32,
  hit: f32, // when a neutron last bounced off or stuck
  first: f32, // 1 if the reaction started here
}
struct Neutron {
  at: vec2f,
  velocity: vec2f,
  starts: f32,
  ends: f32,
  left: f32, // 1 once it left the sheet
  pad: f32,
}
@group(0) @binding(0) var<uniform> chain: Chain;
@group(0) @binding(1) var<storage, read> nuclei: array<Nucleus>;
@group(0) @binding(2) var<storage, read> neutrons: array<Neutron>;
@group(0) @binding(3) var<storage, read> gridOutputs: array<f32>;

const WHOLE = 1e8;
const FLASH = 0.45; // seconds

fn chain_clip(at: vec2f) -> vec4f {
  let px = chain.corner + at.x * chain.ux + at.y * chain.uy;
  return vec4f(2.0 * px.x / chain.view.x - 1.0, 1.0 - 2.0 * px.y / chain.view.y, 0.0, 1.0);
}
fn chain_hash(n: f32) -> f32 {
  return fract(sin(n * 12.9898) * 43758.547);
}
fn chain_square(x: f32) -> f32 {
  return x * x;
}
fn chain_quad(id: u32) -> vec2f {
  return vec2f(f32(id & 1u), f32(id >> 1u)) * 2.0 - 1.0;
}

// ---- The sheet and its heat.

@vertex
fn chain_cover(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((id << 1u) & 2u), f32(id & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}
fn chain_heat_at(p: vec2i) -> f32 {
  let q = vec2u(clamp(p, vec2i(0), vec2i(chain.nodes) - 1));
  return gridOutputs[chain.word + q.y * u32(chain.nodes.x) + q.x];
}
// A quadratic B-spline through the nodes: bilinear would show its cells.
fn chain_heat(at: vec2f) -> f32 {
  let p = at * chain.size - 0.5;
  let c = round(p);
  let f = p - c;
  let w = array<vec2f, 3>(0.5 * (0.5 - f) * (0.5 - f), 0.75 - f * f, 0.5 * (0.5 + f) * (0.5 + f));
  var sum = 0.0;
  for (var j = 0; j < 3; j++) {
    for (var i = 0; i < 3; i++) {
      sum += w[i].x * w[j].y * chain_heat_at(vec2i(c) + vec2i(i, j) - 1);
    }
  }
  return sum;
}
// How a body glows as it gets hotter: dark red, orange, yellow, nearly white.
fn chain_glow(heat: f32) -> vec3f {
  let t = 1.0 - exp(-3.2 * heat);
  return vec3f(0.95 * pow(t, 1.3), 0.62 * pow(t, 2.4), 0.4 * pow(t, 4.5));
}
@fragment
fn chain_sheet(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let d = position.xy - chain.corner;
  let unit = dot(chain.ux, chain.ux);
  let at = vec2f(dot(d, chain.ux), dot(d, chain.uy)) / unit;
  let middle = 0.5 * (chain.bounds.xy + chain.bounds.zw);
  let half = 0.5 * (chain.bounds.zw - chain.bounds.xy);
  let round = 0.018;
  let q = abs(at - middle) - half + round;
  let away = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - round;
  let px = 1.0 / sqrt(unit);
  let far = length((at - middle) / vec2f(1.1, 0.8));
  var color = vec3f(0.0035, 0.0045, 0.0075) * (1.0 - 0.5 * smoothstep(0.2, 1.2, far));
  // A thin slab: a dim face lit from above, a bright upper rim, light spilling around it.
  let inside = 1.0 - smoothstep(-px, px, away);
  let face = mix(vec3f(0.0125, 0.0155, 0.024), vec3f(0.0065, 0.008, 0.0135), (at.y - chain.bounds.y) / (2.0 * half.y));
  color = mix(color, face, inside);
  let rim = exp(-chain_square(away / (1.3 * chain.dense * px)));
  color += rim * mix(vec3f(0.07, 0.095, 0.14), vec3f(0.02, 0.028, 0.045), smoothstep(-half.y, half.y, at.y - middle.y));
  color += (1.0 - inside) * vec3f(0.006, 0.009, 0.016) * exp(-max(away, 0.0) * 22.0);
  if (all(at > vec2f(0.0)) && all(at * chain.size < chain.nodes)) {
    let heat = chain_heat(at);
    if (heat > 0.002) {
      let margin = min(at, chain.nodes / chain.size - at);
      color += chain_glow(heat) * mix(0.35, 0.8, inside) * smoothstep(0.0, 0.05, min(margin.x, margin.y));
    }
  }
  return vec4f(color, 0.0);
}

// ---- Nuclei: a ball of nucleons, or the two parts one split into.

struct NucleusVertex {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f, // in nucleus radii, x along the fragments' line
  @location(1) @interpolate(flat) id: u32,
  @location(2) @interpolate(flat) apart: f32,
  @location(3) @interpolate(flat) grown: f32,
}
fn chain_since(n: Nucleus) -> f32 {
  return select(chain.time - n.split, -1.0, n.split > WHOLE);
}
fn chain_apart(since: f32) -> f32 {
  return select(0.0, 0.35 + 1.25 * (1.0 - exp(-since / 0.09)), since >= 0.0);
}
fn chain_turned(p: vec2f, angle: f32) -> vec2f {
  let c = cos(angle);
  let s = sin(angle);
  return vec2f(c * p.x - s * p.y, s * p.x + c * p.y);
}
@vertex
fn chain_nucleus(@builtin(vertex_index) id: u32, @builtin(instance_index) k: u32) -> NucleusVertex {
  let n = nuclei[k];
  let since = chain_since(n);
  let apart = chain_apart(since);
  let age = clamp((chain.time - n.appeared) / 0.35, 0.0, 1.0);
  // Swells a little past its size as it comes in.
  let grown = age * (1.0 + 0.6 * (1.0 - age));
  let quad = chain_quad(id) * vec2f(apart + 1.12, 1.12) * max(grown, 0.001);
  var out: NucleusVertex;
  out.position = chain_clip(n.at + chain.radius * chain_turned(quad, n.dir));
  out.at = quad;
  out.id = k;
  out.apart = apart;
  out.grown = grown;
  return out;
}
// The nucleon under p of a ball of radius r in nucleus radii: colour and cover.
fn chain_ball(p: vec2f, r: f32, middle: vec2f, seed: f32, soft: f32, cool: vec3f, warm: vec3f) -> vec4f {
  let pitch = 0.37;
  let q = chain_turned(p, 6.2832 * chain_hash(seed)) / pitch + middle;
  // The nearest point of a triangular lattice, of the two rows it can lie in.
  let row = 0.8660254;
  let a = vec2f(round(q.x), 2.0 * row * round(q.y / (2.0 * row)));
  let b = vec2f(floor(q.x) + 0.5, row * (2.0 * floor(q.y / (2.0 * row)) + 1.0));
  let c = select(b, a, dot(q - a, q - a) < dot(q - b, q - b));
  let offset = (q - c) * pitch;
  let size = 0.215;
  if (length(c - middle) * pitch > r - 0.8 * size) {
    return vec4f(0.0);
  }
  let reach = length(offset) / size;
  let cover = 1.0 - smoothstep(1.0 - soft / size, 1.0 + 0.5 * soft / size, reach);
  let up = sqrt(max(0.0, 1.0 - reach * reach));
  // The balls near the rim lie deeper.
  let depth = 1.0 - 0.5 * pow(length(c - middle) * pitch / r, 2.0);
  let light = chain_turned(vec2f(-0.45, -0.6), 6.2832 * chain_hash(seed));
  let lit = max(0.0, dot(vec3f(offset / size, up), normalize(vec3f(light, 0.75))));
  let base = select(cool, warm, chain_hash(seed + 7.0 * c.x + 31.0 * c.y) < 0.42);
  return vec4f(base * depth * (0.18 + 0.95 * lit) + 0.25 * pow(lit, 18.0) * depth, 1.0) * cover;
}
@fragment
fn chain_nucleus_paint(in: NucleusVertex) -> @location(0) vec4f {
  let n = nuclei[in.id];
  let seed = f32(in.id % 4096u) + 0.5;
  let soft = 1.0 / (chain.radius * length(chain.ux));
  let since = chain_since(n);
  if (in.grown <= 0.001) {
    discard;
  }
  let hit = exp(-max(chain.time - n.hit, 0.0) / 0.12);
  if (n.absorber > 0.5) {
    // An absorber: one smooth ball, dark green, that lights up as it swallows a neutron.
    let p = in.at / in.grown;
    let reach = length(p) / 0.95;
    let cover = 1.0 - smoothstep(1.0 - 1.5 * soft, 1.0, reach);
    let up = sqrt(max(0.0, 1.0 - reach * reach));
    let light = normalize(vec3f(chain_turned(vec2f(-0.45, -0.6), -n.dir), 0.75));
    let lit = max(0.0, dot(vec3f(p, up), light));
    let color = vec3f(0.015, 0.13, 0.055) * (0.25 + 1.1 * lit) + 0.3 * pow(lit, 30.0) + vec3f(0.012, 0.14, 0.06) * pow(1.0 - up, 3.0)
      + hit * vec3f(0.12, 1.0, 0.4);
    return vec4f(color, 1.0) * cover;
  }
  if (since < 0.0) {
    let ball = chain_ball(in.at / in.grown, 1.0, vec2f(0.0), seed, soft, vec3f(0.27, 0.3, 0.36), vec3f(0.62, 0.24, 0.085));
    return ball + vec4f(ball.rgb * hit * 1.5, 0.0);
  }
  // One part is as a rule larger than the other. They glow, then lie there dark.
  let side = select(-1.0, 1.0, in.at.x > 0.0);
  let r = select(0.62, 0.76, side > 0.0);
  // Seven nucleons round one, or twelve round the gap between three.
  let middle = select(vec2f(0.0), vec2f(0.5, 0.2886751), side > 0.0);
  let ball = chain_ball(in.at - vec2f(side * in.apart, 0.0), r, middle, seed + side, soft, vec3f(0.27, 0.3, 0.36), vec3f(0.45, 0.24, 0.14));
  let hot = exp(-since / 0.55);
  let spent = mix(0.16, 1.0, exp(-since / 0.5));
  return vec4f(ball.rgb * spent + ball.a * hot * vec3f(1.3, 0.42, 0.08), ball.a * mix(0.75, 1.0, hot));
}

// ---- The flash of a split, light only.

struct FlashVertex {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) since: f32,
  @location(2) @interpolate(flat) first: f32,
}
@vertex
fn chain_flash(@builtin(vertex_index) id: u32, @builtin(instance_index) k: u32) -> FlashVertex {
  let n = nuclei[k];
  var out: FlashVertex;
  out.since = chain_since(n);
  out.at = chain_quad(id);
  out.first = n.first;
  let shown = out.since >= 0.0 && out.since < FLASH;
  out.position = select(vec4f(2.0, 2.0, 0.0, 1.0), chain_clip(n.at + mix(5.0, 11.0, n.first) * chain.radius * out.at), shown);
  return out;
}
@fragment
fn chain_flash_paint(in: FlashVertex) -> @location(0) vec4f {
  let r = length(in.at);
  let fade = in.since / FLASH;
  let glow = exp(-r * r * 9.0) * pow(1.0 - fade, 3.0);
  let ring = exp(-chain_square((r - 0.9 * sqrt(fade)) / 0.05)) * (1.0 - fade) * (1.0 - fade);
  let edge = 1.0 - smoothstep(0.85, 1.0, r);
  if (in.first > 0.5) {
    // Where a click or the scene itself started it: a wide ring in the neutrons' blue.
    let blue = exp(-chain_square((r - 0.9 * sqrt(fade)) / 0.03)) * (1.0 - fade);
    return vec4f(edge * (exp(-r * r * 40.0) * pow(1.0 - fade, 3.0) * vec3f(1.5, 0.75, 0.28) + blue * vec3f(0.15, 0.55, 0.9)), 0.0);
  }
  return vec4f(edge * (glow * vec3f(1.5, 0.75, 0.28) + ring * vec3f(0.3, 0.12, 0.035)), 0.0);
}

// ---- Neutrons: a bright head and the last stretch of the way it came.

struct NeutronVertex {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f, // CSS pixels: along from the head backwards, across
  @location(1) @interpolate(flat) tail: f32,
  @location(2) @interpolate(flat) bright: f32,
}
@vertex
fn chain_neutron(@builtin(vertex_index) id: u32, @builtin(instance_index) k: u32) -> NeutronVertex {
  let n = neutrons[k];
  let age = clamp(chain.time - n.starts, 0.0, n.ends - n.starts);
  let css = chain.dense / length(chain.ux);
  let speed = length(n.velocity);
  let dir = n.velocity / speed;
  let tail = min(age, 0.11) * speed / css;
  let reach = 5.0;
  let quad = chain_quad(id);
  let along = select(-reach, tail + reach, quad.x > 0.0);
  let head = n.at + n.velocity * age;
  var out: NeutronVertex;
  out.position = chain_clip(head + css * (-along * dir + reach * quad.y * vec2f(-dir.y, dir.x)));
  out.at = vec2f(along, reach * quad.y);
  out.tail = tail;
  out.bright = select(1.0, 0.75 * (1.0 - age / (n.ends - n.starts)), n.left > 0.5);
  return out;
}
@fragment
fn chain_neutron_paint(in: NeutronVertex) -> @location(0) vec4f {
  let head = exp(-dot(in.at, in.at) / 3.2);
  let along = in.at.x / max(in.tail, 0.001);
  let line = exp(-in.at.y * in.at.y / 0.8) * step(0.0, in.at.x) * max(0.0, 1.0 - along);
  let color = head * vec3f(1.0, 1.3, 1.5) + line * line * vec3f(0.08, 0.42, 0.75);
  return vec4f(color * in.bright, 0.0);
}
