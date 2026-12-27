// The land by itself: fields, woods, the ridge with its snow, water and the road in the evening sun, without clouds. Drawn once
// and again only when the view changes; `a` keeps how high it is at each pixel. After rain.wgsl and storm-view.wgsl.
@group(0) @binding(1) var<uniform> view: View;
@group(0) @binding(4) var land: texture_2d<f32>;
@group(0) @binding(5) var smooth_: sampler;

fn ground_at(p: vec2f) -> vec4f { return textureSampleLevel(land, smooth_, p / LAND + 0.5, 0.0); }
// The shore, evened out over the sheet's texels.
fn wet_at(p: vec2f) -> f32 {
  var sum = 0.0;
  for (var k = 0; k < 9; k++) { sum += ground_at(p + 0.17 * vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0)).z; }
  return smoothstep(0.30, 0.55, sum / 9.0);
}
// Stretched km over the plain, which is drawn flat.
fn high_at(p: vec2f) -> f32 {
  let g = ground_at(p).x;
  return TALL * max(g - 60.0, 0.0) * 1e-3 * smoothstep(110.0, 420.0, g) * (1.0 + 0.34 * smoothstep(350.0, 900.0, g) * (rain_rough(p * 0.6, 71u) - 0.35)) * (1.0 - smoothstep(42.0, 50.0, abs(p.y))) * (1.0 - smoothstep(16.0, 24.0, p.x));
}
fn line_far(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ab = b - a;
  return length(p - a - ab * clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0));
}
// One road: from the radar through the town and on out of the picture.
fn road_at(p: vec2f) -> f32 {
  let bent = p + 1.6 * (vec2f(rain_noise(p / 7.0, 81u), rain_noise(p / 7.0, 82u)) - 0.5);
  let town = view.town.xy;
  let far = min(line_far(bent, vec2f(1.6, -1.0), vec2f(17.0, -8.0)), line_far(bent, vec2f(17.0, -8.0), town));
  return min(far, line_far(bent, town, vec2f(36.0, -90.0)));
}
fn woods_at(p: vec2f, g: vec4f) -> f32 {
  let w = 0.2 * g.w + 0.8 * rain_rough(p / 24.0, 92u) + 0.30 * smoothstep(170.0, 380.0, g.x) - 0.5 * smoothstep(560.0, 760.0, g.x);
  return smoothstep(0.605, 0.635, w) * (1.0 - g.z);
}
fn cover(p: vec2f, g0: vec4f) -> vec3f {
  var g = g0;
  g.x = mix(g.x, 100.0, smoothstep(62.0, 72.0, length(p)));
  // Fields in patches about the town and the lake, quiet beside the map.
  let warp = p + 0.8 * (vec2f(rain_noise(p / 5.0, 61u), rain_noise(p / 5.0, 62u)) - 0.5);
  let q = mat2x2f(0.92, 0.39, -0.39, 0.92) * warp;
  let row = floor(q.y / 3.4);
  let shift = rain_part(rain_hash(u32(i32(row) + 900), 3u, 9u, 1u));
  let long = 3.4 + 3.0 * shift;
  let col = floor(q.x / long + shift * 7.0);
  let crop = rain_part(rain_hash(u32(i32(row) + 900), u32(i32(col) + 900), 5u, 2u));
  let inside = vec2f(fract(q.x / long + shift * 7.0), fract(q.y / 3.4));
  var c = mix(vec3f(0.115, 0.185, 0.075), vec3f(0.165, 0.215, 0.085), crop);
  if (crop > 0.74) { c = vec3f(0.250, 0.225, 0.110); }
  let hedge = min(min(inside.x, 1.0 - inside.x) * long, min(inside.y, 1.0 - inside.y) * 3.4);
  c *= 0.80 + 0.20 * smoothstep(0.04, 0.16, hedge);
  let meadow = mix(vec3f(0.110, 0.180, 0.085), vec3f(0.128, 0.200, 0.095), rain_rough(p / 7.0, 63u));
  let near = min(length((p - view.town.xy) / vec2f(17.0, 24.0)), length((p - vec2f(24.0, 14.0)) / vec2f(16.0, 20.0)));
  c = mix(meadow, c, 1.0 - smoothstep(0.72, 0.95, near + 0.6 * (rain_rough(p / 6.0 + 3.0, 64u) - 0.5) + 0.8 * smoothstep(170.0, 300.0, g.x)));
  // Rock and snow of the ridge.
  let rough = rain_rough(p * 2.2, 65u);
  c = mix(c, mix(vec3f(0.17, 0.145, 0.135), vec3f(0.30, 0.26, 0.24), rough), smoothstep(400.0, 640.0, g.x + 160.0 * (rough - 0.5)));
  return mix(c, vec3f(0.84, 0.88, 0.95), smoothstep(700.0, 800.0, g.x + 260.0 * (rough - 0.5)));
}
// Round crowns of single trees: how high within its crown, and its own shade.
fn crowns(p: vec2f, each: f32) -> vec2f {
  let i = floor(p / each);
  var best = vec2f(0.0, 0.5);
  for (var k = 0; k < 9; k++) {
    let c = i + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
    let h = rain_hash(u32(i32(c.x) + 9000), u32(i32(c.y) + 9000), 17u, 6u);
    let at = (c + vec2f(rain_part(h), rain_part(rain_next(h)))) * each;
    let d = (p - at) / (0.72 * each);
    let v = 1.0 - dot(d, d);
    if (v > best.x) { best = vec2f(v, rain_part(rain_next(h + 1u))); }
  }
  return best;
}

@fragment
fn land_fragment(@builtin(position) spot: vec4f) -> @location(0) vec4f {
  // `more.w` is how many pixels of the picture one here is.
  let flat = flat_at(spot.xy * view.more.w);
  if (flat.x < -92.0) { return vec4f(0.0); }
  let lift = COS / SIN;
  // Down along the way of sight until the land is met. Only near the ridge and the hills is there anything to meet.
  var over = 0.0;
  var under = 0.0;
  if (abs(flat.y) < 50.0 && flat.x < 24.0) {
    over = 13.0;
    for (var s = 0; s < 60; s++) {
      let h = 13.0 * (1.0 - (f32(s) + 1.0) / 60.0);
      if (high_at(vec2f(flat.x + h * lift, flat.y)) >= h) { under = h; break; }
      over = h;
    }
    for (var s = 0; s < 6; s++) {
      let h = 0.5 * (over + under);
      if (high_at(vec2f(flat.x + h * lift, flat.y)) >= h) { under = h; } else { over = h; }
    }
  }
  let high = under;
  let p = vec2f(flat.x + high * lift, flat.y);
  var g = ground_at(p);
  g.z = wet_at(p);
  let e = 0.16;
  let slope = vec2f(high_at(p + vec2f(e, 0.0)) - high_at(p - vec2f(e, 0.0)), high_at(p + vec2f(0.0, e)) - high_at(p - vec2f(0.0, e))) / (2.0 * e);
  let woods = woods_at(p, g);
  var c = cover(p, g);
  var shade = 1.0;
  if (woods > 0.0) {
    let tree = crowns(p, 0.62);
    let toward = crowns(p + 0.16 * normalize(SUN.xy), 0.62);
    c = mix(c, mix(vec3f(0.050, 0.098, 0.052), vec3f(0.072, 0.122, 0.058), tree.y) * (0.7 + 0.5 * tree.x), woods);
    shade = mix(1.0, clamp(0.9 + 0.5 * (tree.x - toward.x), 0.4, 1.3), woods);
  }
  let n = normalize(vec3f(-slope, 1.0));
  let facing = max(dot(n, SUN), 0.0) / SUN.z;
  var open = 1.0;
  for (var k = 1; k <= 14; k++) {
    let far = 0.9 * f32(k);
    open = min(open, 1.0 - smoothstep(-0.25, 0.25, high_at(p + normalize(SUN.xy) * far) - high - far * SUN.z / length(SUN.xy)));
  }
  c = mix(c, vec3f(0.34, 0.31, 0.27), (1.0 - smoothstep(0.12, 0.22, road_at(p))) * (1.0 - g.z));
  var lit = c * (SKYLIGHT * (0.75 + 0.25 * n.z) * 1.45 + SUNLIGHT * min(facing, 2.6) * open * shade * 0.20);
  // Water holds the evening sky; the river lies lower and is bluer.
  if (g.z > 0.0) {
    let ripple = rain_rough(vec2f(p.x * 3.4, p.y * 0.8), 33u) - 0.5;
    let wide = smoothstep(13.0, 19.0, p.x);
    let gleam = clamp(mix(0.30, 0.68 - p.x / 120.0, wide) + ripple * mix(0.2, 0.7, wide), 0.0, 1.0);
    lit = mix(lit, mix(mix(vec3f(0.055, 0.130, 0.225), vec3f(0.030, 0.085, 0.155), wide), vec3f(0.56, 0.34, 0.24), gleam * gleam), g.z);
  }
  return vec4f(lit, high);
}
