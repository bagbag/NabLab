// The window with single drops in the beam: the radar's wave in blue, what of the drops' waves runs back to it in orange, the drops themselves
// three times as large as they are, and below what the radar would read from their echo alone. After rain-near's constants and
// the map's colours.

struct Window {
  // Left, top, width and height in pixels of the window, the picture and the trace.
  panel: vec4f,
  picture: vec4f,
  trace: vec4f,
  // Picture's width and height, pixels of a CSS pixel.
  size: vec4f,
  // As in rain-near.wgsl.
  wave: vec4f,
}
const ALL = NODES + 2 * RIM;
const TAU = 6.283185307;
@group(0) @binding(0) var<uniform> view: Window;
@group(0) @binding(1) var<storage, read> now_: array<f32>;
@group(0) @binding(2) var<storage, read> last: array<f32>;
@group(0) @binding(3) var<storage, read> drops: array<vec4f>;
@group(0) @binding(4) var<storage, read> heard: array<f32>;

@vertex
fn near_vertex(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  let at = (view.panel.xy + view.panel.zw * vec2f(f32(k & 1u), f32(k >> 1u))) / view.size.xy;
  return vec4f(2.0 * at.x - 1.0, 1.0 - 2.0 * at.y, 0.0, 1.0);
}
// How high the wave is that runs back to the antenna on the left: such a wave rises in time as it does to the right, one
// that runs on does the opposite and drops out.
fn back(at: vec2i) -> f32 {
  let k = at.y * ALL.x + at.x;
  let right = mix(last[k + 1] - last[k - 1], now_[k + 1] - now_[k - 1], view.wave.w);
  return (now_[k] - last[k] + 0.25 * right) / (TAU * view.wave.y);
}
fn inside(at: vec2f, box: vec4f) -> bool {
  return all(at >= box.xy) && all(at < box.xy + box.zw);
}

@fragment
fn near_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let css = view.size.z;
  let corner = abs(at.xy - view.panel.xy - 0.5 * view.panel.zw) - 0.5 * view.panel.zw + 14.0 * css;
  let edge = length(max(corner, vec2f(0.0))) + min(max(corner.x, corner.y), 0.0) - 14.0 * css;
  let shown = clamp(0.5 - edge, 0.0, 1.0);
  var colour = vec3f(0.003, 0.0062, 0.0105) + vec3f(0.05, 0.07, 0.085) * clamp(1.5 + edge / css, 0.0, 1.0);
  if (inside(at.xy, view.picture)) {
    let mark = f32(NODES.x) / view.picture.z;
    let p = (at.xy - view.picture.xy) * mark - 0.5;
    let i = vec2i(floor(p));
    let f = p - floor(p);
    let c = i + RIM;
    let sent = mix(mix(back(c), back(c + vec2i(1, 0)), f.x), mix(back(c + vec2i(0, 1)), back(c + vec2i(1, 1)), f.x), f.y);
    colour = vec3f(0.005, 0.0095, 0.016);
    let turn = TAU * fract((heard[0] - 1.0 + view.wave.w) * view.wave.x - p.x * view.wave.y);
    let crest = 0.5 + 0.5 * cos(turn);
    colour += vec3f(0.012, 0.042, 0.095) * crest * crest;
    let high = tanh(6.0 * sent);
    colour += vec3f(1.0, 0.42, 0.1) * (max(high, 0.0) + 0.12 * max(-high, 0.0));
    for (var k = 0u; k < u32(view.wave.z); k++) {
      let one = drops[k];
      let wide = max(1.5 * one.z / CELL, 1.1 * css * mark);
      let d = (p - one.xy) / wide;
      let far = dot(d, d);
      if (far < 1.6) {
        let on = clamp((1.0 - sqrt(far)) * wide / mark + 0.5, 0.0, 1.0) * one.w;
        let light = 0.45 + 0.55 * clamp(1.0 - length(d + vec2f(0.35, 0.35)), 0.0, 1.0);
        colour = mix(colour, vec3f(0.62, 0.82, 1.0) * light, on);
      }
    }
  } else if (inside(at.xy, view.trace)) {
    let p = (at.xy - view.trace.xy) / view.trace.zw;
    // The newest on the right.
    let newest = floor(heard[0] / f32(EVERY));
    let k = newest - floor((1.0 - p.x) * f32(KEPT - 1u));
    colour = vec3f(0.0055, 0.0105, 0.017);
    if (k > 0.0) {
      let mm = pow(heard[4u + u32(k) % KEPT] / 200.0, 0.625);
      // From 0.1 to 300 mm an hour.
      let up = clamp((log2(max(mm, 1e-6)) + 3.32) / 11.55, 0.0, 1.0);
      if (1.0 - p.y < up) {
        colour = mix(vec3f(0.05, 0.07, 0.085), rain_colour(mm).rgb, rain_colour(mm).a);
      }
    }
  }
  return vec4f(colour * shown, shown);
}
