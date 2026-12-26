// Light strips (model/light-rays.ts) added up in a texture of their own, which the linear frame then takes in one
// read. A strip lies between two edge rays; its brightness is its power over its width, blurred by a pixel so that
// strips sharing an edge add up to one even beam and a focus stays finite.
// In the texture's pixels; `perPixel` frame pixels make one of them.
struct LightView { origin: vec2f, scale: f32, level: f32, size: vec2f, perPixel: f32, }
@group(0) @binding(0) var<uniform> view: LightView;

struct Strip {
  @location(0) start: vec4f,
  @location(1) end: vec4f,
  @location(2) power: vec4f,
}
struct LightVertex {
  @builtin(position) position: vec4f,
  // Distance along the strip and across it, in pixels.
  @location(0) at: vec2f,
  // Each edge as its offset across at along = 0, and its slope: a0, a slope, b0, b slope.
  @location(1) @interpolate(flat) edges: vec4f,
  // The start and end faces as along = x + y * across.
  @location(2) @interpolate(flat) faces: vec4f,
  @location(3) @interpolate(flat) power: vec3f,
}

fn device(world: vec2f) -> vec2f { return view.origin + world * view.scale; }

// A line through two points as value = x + y * key; level where they share a key.
fn through(keyA: f32, a: f32, keyB: f32, b: f32) -> vec2f {
  let span = keyB - keyA;
  if (abs(span) < 1e-4) { return vec2f((a + b) * 0.5, 0.0); }
  let slope = (b - a) / span;
  return vec2f(a - slope * keyA, slope);
}

@vertex
fn light_vertex(strip: Strip, @builtin(vertex_index) id: u32) -> LightVertex {
  let a0 = device(strip.start.xy);
  let b0 = device(strip.start.zw);
  let a1 = device(strip.end.xy);
  let b1 = device(strip.end.zw);
  let origin = (a0 + b0) * 0.5;
  let way = (a1 + b1) * 0.5 - origin;
  let u = way / max(length(way), 1e-6);
  let v = vec2f(-u.y, u.x);
  let pa0 = vec2f(dot(a0 - origin, u), dot(a0 - origin, v));
  let pb0 = vec2f(dot(b0 - origin, u), dot(b0 - origin, v));
  let pa1 = vec2f(dot(a1 - origin, u), dot(a1 - origin, v));
  let pb1 = vec2f(dot(b1 - origin, u), dot(b1 - origin, v));
  let edgeA = through(pa0.x, pa0.y, pa1.x, pa1.y);
  let edgeB = through(pb0.x, pb0.y, pb1.x, pb1.y);
  let along = select(min(pa0.x, pb0.x) - 1.0, max(pa1.x, pb1.x) + 1.0, (id & 2u) != 0u);
  let ya = edgeA.x + edgeA.y * along;
  let yb = edgeB.x + edgeB.y * along;
  // As far as `side` reaches.
  let across = select(min(ya, yb) - 1.5, max(ya, yb) + 1.5, (id & 1u) != 0u);
  let world = origin + along * u + across * v;
  return LightVertex(
    vec4f(world.x / view.size.x * 2.0 - 1.0, 1.0 - world.y / view.size.y * 2.0, 0.0, 1.0),
    vec2f(along, across),
    vec4f(edgeA, edgeB),
    vec4f(through(pa0.y, pa0.x, pb0.y, pb0.x), through(pa1.y, pa1.x, pb1.y, pb1.x)),
    strip.power.rgb,
  );
}

// The share of a one-pixel blur on the near side of an edge `d` pixels away.
fn side(d: f32) -> f32 { return smoothstep(-1.5, 1.5, d); }

@fragment
fn light_fragment(strip: LightVertex) -> @location(0) vec4f {
  let ya = strip.edges.x + strip.edges.y * strip.at.x;
  let yb = strip.edges.z + strip.edges.w * strip.at.x;
  var width = yb - ya;
  // Edges cross at a focus; the ratio stays finite and positive through it.
  if (abs(width) < 0.02) { width = 0.02; }
  let middle = (ya + yb) * 0.5;
  let level = (side(strip.at.y - middle + width * 0.5) - side(strip.at.y - middle - width * 0.5)) / width;
  let start = strip.at.x - strip.faces.x - strip.faces.y * strip.at.y;
  let end = strip.faces.z + strip.faces.w * strip.at.y - strip.at.x;
  let along = clamp(start + 0.5, 0.0, 1.0) * clamp(end + 0.5, 0.0, 1.0);
  return vec4f(strip.power * (level * along * view.scale), 0.0);
}

@group(0) @binding(1) var sum: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;

@vertex
fn overlay_vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(corners[index], 0.0, 1.0);
}

@fragment
fn overlay_fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let place = pixel.xy / (view.perPixel * view.size);
  return vec4f(textureSampleLevel(sum, linear, place, 0.0).rgb * view.level, 0.0);
}
