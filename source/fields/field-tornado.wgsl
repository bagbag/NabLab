// The whirlwind over a plain on a summer evening: the sun stands low on the left, under the edge of the cloud. Lengths are
// heights of the computed air (1 km), x to the right, y away and z up of the first view.

struct View {
  eye: vec3f,
  time: f32,
  /** To the right edge of the picture, to its upper edge, and to its middle. */
  right: vec3f,
  first: f32,
  up: vec3f,
  second: f32,
  ahead: vec3f,
  /** What one pixel covers a unit away. */
  pixel: f32,
  raster: vec2f,
  marched: vec2f,
  /** Rough ground: middle and radius. */
  rough: vec4f,
  /** Where the storm stands over the land. */
  place: vec2f,
}
struct Thing {
  at: vec3f,
  kind: f32,
  size: vec2f,
  turn: f32,
  seed: f32,
}
struct Flight {
  at: vec3f,
  state: f32,
  speed: vec3f,
  turned: f32,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var smoothly: sampler;
@group(0) @binding(2) var again: sampler;
@group(0) @binding(3) var fine: texture_3d<f32>;
@group(0) @binding(4) var first_swirl: texture_3d<f32>;
@group(0) @binding(5) var second_swirl: texture_3d<f32>;
@group(0) @binding(6) var winds: texture_3d<f32>;
@group(0) @binding(7) var noises: texture_3d<f32>;
@group(0) @binding(10) var felts: texture_2d<f32>;
@group(0) @binding(8) var<storage, read> things: array<Thing>;
@group(0) @binding(9) var<storage, read> flights: array<Flight>;
@group(1) @binding(0) var veil: texture_2d<f32>;
@group(1) @binding(1) var veil_far: texture_2d<f32>;
@group(1) @binding(2) var stage: texture_2d<f32>;
@group(1) @binding(3) var stage_far: texture_2d<f32>;

const M = 0.001;
const FAR = 1000.0;
/** With no more than this of what lies behind still to be seen, a ray ends. */
const OPAQUE = 0.06;
/** Colors of the light: the low sun's, the sky's between the clouds, and the haze's in the distance. */
const SUNLIGHT = vec3f(1.75, 1.08, 0.52);
const SKYLIGHT = vec3f(0.30, 0.36, 0.42);

fn noise_at(p: vec3f) -> vec3f { return textureSampleLevel(noises, again, p, 0.0).xyz; }
/** A place over the land, in the computed air. */
fn box_at(p: vec3f) -> vec3f { return vec3f((p.xy - view.place) * 0.5 + 0.5, p.z); }
/** 1 in the computed air, 0 where it ends. */
fn within(p: vec2f) -> f32 { return 1.0 - smoothstep(0.78, 0.98, max(abs(p.x - view.place.x), abs(p.y - view.place.y))); }
fn hash(p: vec2f) -> f32 {
  let q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  let r = q + dot(q, q.yzx + 33.33);
  return fract((r.x + r.y) * r.z);
}
fn way_to(at: vec2f) -> vec3f { return normalize(view.ahead + at.x * view.right + at.y * view.up); }

/** The sky under and behind the cloud: a bright gap over the horizon, warm toward the sun, and rain that hangs in it. */
fn sky(way: vec3f) -> vec3f {
  let flat_way = normalize(way.xy);
  let sunward = dot(flat_way, normalize(SUN.xy));
  let warm = pow(0.5 + 0.5 * sunward, 2.5);
  let h = max(way.z, 0.0);
  let turn = atan2(flat_way.x, flat_way.y);
  let glow = mix(vec3f(0.36, 0.42, 0.44), vec3f(1.55, 0.93, 0.42), warm);
  let high = mix(vec3f(0.12, 0.155, 0.20), vec3f(0.34, 0.27, 0.22), warm);
  var color = mix(high, glow, exp(-6.0 * h));
  // Thin banks of cloud far off, seen from the side.
  let bank = noise_at(vec3f(turn * 0.55, h * 3.2 - 0.004 * view.time, 0.31)).x + 0.5 * noise_at(vec3f(turn * 1.4, h * 9.0, 0.77)).y;
  color = mix(color, high * 0.72, 0.75 * smoothstep(0.66, 0.92, bank + 0.35 * h));
  let disc = max(0.0, dot(way, SUN));
  color += vec3f(1.0, 0.62, 0.28) * (0.5 * pow(disc, 24.0) + 1.2 * pow(disc, 400.0));
  // Rain: grey curtains that lean with the wind and thin out sideways.
  let lean = turn + 0.35 * h;
  let shaft = smoothstep(0.46, 0.64, noise_at(vec3f(lean * 0.42 + 0.13, 0.52, 0.004 * view.time)).x);
  let threads = noise_at(vec3f(lean * 5.0, h * 0.35 + 0.05 * view.time, 0.2)).y;
  color = mix(color, mix(vec3f(0.12, 0.15, 0.18), glow * 0.45, 0.35 * warm), shaft * (0.72 + 0.5 * (threads - 0.5)));
  return color;
}
/** The haze that way over the plain, which distance mixes in. */
fn haze_that(way: vec3f) -> vec3f { return 0.8 * sky(vec3f(way.xy, 0.012)); }
fn haze(color: vec3f, way: vec3f, far: f32) -> vec3f { return mix(haze_that(way), color, exp(-0.16 * far)); }

struct Air {
  /** How far inside the cloud, in heights: below 0 outside. */
  inside: f32,
  dust: f32,
  /** Whether dust is near, dense or thin. */
  dusty: bool,
  sun: f32,
  sides: f32,
  /** 1 in the cloud's own height, 0 at the ground. */
  near: f32,
  /** How far its air was carried since the first and the second swirl began, and the noise it has. */
  moved: vec3f,
  moved_too: vec3f,
  noise: vec3f,
}
/** What the wind has carried: the noise of the cloud, where its air was one or two moments ago. */
fn large(p: vec3f, air: Air) -> vec2f {
  let one = noise_at((p - air.moved) * 0.95).xz - 0.5;
  let two = noise_at((p - air.moved_too + vec3f(0.37, 0.61, 0.13)) * 0.95).xz - 0.5;
  return (view.first * one + view.second * two) / sqrt(view.first * view.first + view.second * view.second);
}
fn small(p: vec3f, air: Air) -> vec3f {
  let one = noise_at((p - air.moved) * 3.7) - 0.5;
  let two = noise_at((p - air.moved_too + vec3f(0.37, 0.61, 0.13)) * 3.7) - 0.5;
  return (view.first * one + view.second * two) / sqrt(view.first * view.first + view.second * view.second);
}
fn air_at(p: vec3f) -> Air {
  let at = box_at(p);
  let here = textureSampleLevel(fine, smoothly, at, 0.0);
  // Beyond the computed air its cloud goes on, level.
  let own = within(p.xy);
  let pull = here.x * own;
  let value = BUOYANCY * (p.z - CLOUD) + pull;
  // The value climbs faster where the pressure falls in: near the funnel a step in it is a short way.
  let climb = BUOYANCY + 9.0 * max(0.0, pull);
  var out: Air;
  out.inside = value / climb;
  out.dust = here.y * own;
  out.dusty = out.dust > 0.0012;
  out.sun = mix(0.9, here.z, own);
  out.sides = mix(0.85, here.w, own);
  out.near = 1.0 - smoothstep(0.02, 0.30, CLOUD - p.z);
  let ragged = mix(0.028, 0.13, out.near);
  if (out.inside > -1.1 * ragged || out.dust > 0.004) {
    out.moved = textureSampleLevel(first_swirl, smoothly, at, 0.0).xyz * own;
    out.moved_too = textureSampleLevel(second_swirl, smoothly, at, 0.0).xyz * own;
    let q = vec3f(p.xy - view.place, p.z);
    let big = large(q, out);
    let fine_too = small(q, out);
    out.noise = vec3f(big.x + 0.7 * big.y, fine_too.x + 0.8 * fine_too.z, fine_too.y);
    out.inside += ragged * (out.noise.x + mix(0.95, 0.42, out.near) * out.noise.y + 0.2 * out.noise.z);
    // Dust rolls in heads: dense inside, with an edge.
    out.dust = min(1.0, 7.0 * out.dust) * clamp(1.9 * out.dust + 2.1 * (0.6 * out.noise.x + out.noise.y) - 0.20, 0.0, 1.0);
  }
  return out;
}
/** How much the cloud's own shape turns a place to the sun, -1 to 1; round the funnel streaks wind, light and dark. */
fn turned(p: vec3f, air: Air) -> f32 {
  let toward = large(vec3f(p.xy - view.place, p.z) + SUN * 0.028, air);
  let slope = 2.0 * (air.noise.x - toward.x - 0.7 * toward.y) + 0.9 * air.noise.y;
  return clamp(clamp(slope, -1.0, 1.0) + (1.0 - air.near) * (2.2 * air.noise.y + 0.9 * air.noise.x), -1.0, 1.0);
}

@vertex
fn whole_vertex(@builtin(vertex_index) n: u32) -> @builtin(position) vec4f {
  return vec4f(f32(n & 1u) * 4.0 - 1.0, f32(n >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

struct Marched {
  @location(0) color: vec4f,
  @location(1) far: vec4f,
}
/** Cloud, funnel and dust along the line of sight, over what lies behind them. */
@fragment
fn march_fragment(@builtin(position) at: vec4f) -> Marched {
  let place = at.xy / view.marched * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let way = way_to(place);
  let ground = select(FAR, -view.eye.z / way.z, way.z < -1e-5);
  // Under the cloud only the funnel and the dust, round the middle, can meet the eye.
  let off = view.eye.xy - view.place;
  let mid = -dot(off, way.xy) / dot(way.xy, way.xy);
  let beside = length(off + mid * way.xy);
  let half_way = sqrt(max(0.0, 1.0 - beside * beside)) / length(way.xy);
  let in = max(0.0, mid - half_way);
  let out = mid + half_way;
  let deck = select(FAR, max(0.0, (DECK - view.eye.z) / way.z), way.z > 1e-4);
  var t = min(in, deck);
  if (beside > 1.0) { t = deck; }
  let grain = hash(at.xy);
  var color = vec3f(0.0);
  var left = 1.0;
  var depth = 0.0;
  // The edge of the storm, ragged and not equally far everywhere.
  let end = min(ground, 5.0 + 9.0 * noise_at(vec3f(atan2(way.x, way.y) * 0.6 + 0.2, 0.35, 0.9)).x);
  var stride = 0.0;
  let sunward = dot(way, SUN);
  // Drops send most of the light on: toward the sun the thin edges shine.
  let mist = haze_that(way);
  let through = 0.75 + 1.7 * pow(max(0.0, 0.5 + 0.5 * sunward), 5.0);
  for (var n = 0; n < 190; n += 1) {
    if (t > end || left < OPAQUE) { break; }
    if (t > out && t < deck) { t = deck; }
    let p = view.eye + (t + 0.5 * grain * stride) * way;
    if (t > end || p.z > 0.96) { break; }
    let air = air_at(p);
    let cloud = 62.0 * smoothstep(-0.002, 0.016, air.inside) * (1.0 + 1.5 * clamp(air.inside * 6.0, 0.0, 1.0)) * smoothstep(0.0, 3.0, end - t);
    let dust = 120.0 * air.dust;
    let thick = cloud + dust;
    // Long strides in clear air, short ones near an edge and in dust.
    stride = clamp(0.55 * abs(air.inside), 0.0055, min(0.045, 0.012 + 0.1 * t)) * max(1.0, 0.75 * t);
    if (air.dusty || air.inside > -0.004) { stride = min(stride, (0.003 + 0.016 * min(t, 0.5)) * max(1.0, 0.75 * t)); }
    if (thick > 0.01) {
      let part = 1.0 - exp(-thick * stride);
      // A step that adds next to nothing needs no shading of its own.
      var bright = 0.0;
      if (left * part > 0.012) { bright = turned(p, air); }
      let deep = clamp((p.z - CLOUD + 0.17) / 0.15, 0.0, 1.0);
      // Under a cloud a kilometre thick no light comes from above: only from the sides.
      let above = mix(1.0, 0.16, smoothstep(0.0, 1.0, deep));
      let sides = above * (0.22 + 0.78 * air.sides) * (0.80 + 0.62 * bright);
      let sun = air.sun * (0.42 + 0.58 * clamp(0.5 + 1.1 * bright, 0.0, 1.0)) * exp(-22.0 * max(0.0, air.inside)) * (1.0 - 0.90 * deep);
      let white = 0.72 * through * sun * SUNLIGHT + 1.02 * sides * SKYLIGHT;
      let earth = vec3f(0.33, 0.27, 0.215) * (0.55 * through * air.sun * (0.45 + 0.55 * clamp(0.5 + bright, 0.0, 1.0)) * SUNLIGHT + 1.15 * (0.25 + 0.75 * air.sides) * (0.9 + 0.5 * bright) * SKYLIGHT);
      var light = (cloud * white + dust * earth) / thick;
      light = mix(mist, light, exp(-0.072 * t));
      color += left * part * light;
      depth += left * part * t;
      left *= 1.0 - part;
    }
    t += stride;
  }
  let cover = 1.0 - left;
  // What a ray would still meet is more of the same cloud: stretched so that where it ends counts as covered in full.
  let full = min(1.0, cover / (1.0 - OPAQUE));
  color *= full / max(cover, 1e-4);
  return Marched(vec4f(color, full), vec4f(select(FAR, depth / max(cover, 1e-4), cover > 0.004), 0.0, 0.0, 1.0));
}

struct Staged {
  @location(0) color: vec4f,
  @location(1) far: vec4f,
}
/** The strongest wind a place on the ground has felt. */
fn felt_at(p: vec2f) -> f32 {
  return textureSampleLevel(felts, smoothly, clamp(p, vec2f(-1.0), vec2f(1.0)) * 0.5 + 0.5, 0.0).x;
}
fn wheat(p: vec2f, foot: f32, seen: vec2f, wind: vec3f, felt: f32, shift: vec2f) -> vec3f {
  let speed = length(wind.xy);
  // Rows, tufts and single ears, each while the eye can part them.
  let ears = noise_at(vec3f(p * 24.0, 0.2)).y - 0.5;
  let tufts = noise_at(vec3f(p * vec2f(5.0, 7.0), 0.6)).x - 0.5;
  let sharp = exp(-foot * 900.0);
  // Gusts run over the field: where the ears lie down they shine.
  let run = noise_at(vec3f((p - shift) * 3.1, 0.4)).x - 0.5 + 0.6 * (noise_at(vec3f((p - shift) * 9.0, 0.7)).y - 0.5);
  let bent = smoothstep(0.03, 0.4, speed);
  var color = mix(vec3f(0.30, 0.20, 0.075), vec3f(0.48, 0.345, 0.145), clamp(0.5 + 1.3 * tufts, 0.0, 1.0));
  color *= 1.0 + 1.6 * sharp * ears;
  // Close by the stalks stand up before the eye, and lean.
  if (seen.y < 0.8) {
    let stalks = noise_at(vec3f(seen.x * 9.0 + 0.4 * run * bent, seen.y * 42.0, 0.15)).y - 0.5 + 0.7 * (noise_at(vec3f(seen.x * 3.1, seen.y * 17.0, 0.85)).y - 0.5);
    color *= 1.0 + 2.6 * stalks * exp(-9.0 * seen.y);
  }
  color *= 1.0 + (0.35 + 1.5 * bent) * run;
  // Where the wind was too strong the crop is flat and the soil open.
  let bare = smoothstep(0.42, 0.62, felt + 0.35 * (noise_at(vec3f(p * 5.0, 0.9)).x - 0.5) + 0.2 * ears);
  return mix(color, vec3f(0.17, 0.105, 0.062) * (1.0 + 1.5 * ears + tufts), 0.85 * bare);
}
/** The country by the square: whose field it is. */
fn land(p: vec2f, foot: f32, seen: vec2f) -> vec3f {
  let own = within(p);
  let at = box_at(vec3f(p, 0.012));
  let air = textureSampleLevel(winds, smoothly, at, 0.0);
  let low = textureSampleLevel(first_swirl, smoothly, at, 0.0).xy;
  let low_too = textureSampleLevel(second_swirl, smoothly, at, 0.0).xy;
  let shift = own * (view.first * low + view.second * low_too) / (view.first + view.second);
  let q = vec2f(p.x * 0.97 + p.y * 0.24, p.y * 0.97 - p.x * 0.24) + 0.012 * (noise_at(vec3f(p * 0.6, 0.1)).xy - 0.5);
  let wide = vec2f(1.30, 0.56);
  let g = q / wide + vec2f(0.5, 0.45);
  let i = floor(g);
  let f = (g - i) * wide;
  let pick = hash(i + 17.0);
  let grain = noise_at(vec3f(p * 8.0, 0.5)).y - 0.5;
  let broad = noise_at(vec3f(p * 0.9, 0.3)).x - 0.5;
  var color = wheat(p, foot, seen, air.xyz * own, felt_at(p), shift);
  let first_field = abs(i.x) < 0.5 && i.y < 0.5 && i.y > -3.5;
  if (!first_field) {
    if (pick < 0.34) { color = vec3f(0.10, 0.155, 0.045) * (1.0 + 0.9 * grain + broad); }
    else if (pick < 0.52) {
      let rows = 0.5 + 0.5 * sin(f.x * 900.0);
      color = vec3f(0.15, 0.095, 0.06) * (1.0 + 0.7 * grain) * mix(1.0, 0.75 + 0.5 * rows, exp(-foot * 700.0));
    } else if (pick < 0.72) { color = vec3f(0.33, 0.27, 0.12) * (1.0 + 0.6 * grain + broad); }
  }
  // Hedges and grass between the fields.
  let rim = min(min(f.x, wide.x - f.x), min(f.y, wide.y - f.y));
  let bank = 1.0 - smoothstep(0.0012, 0.0012 + max(0.0015, foot), rim + 0.003 * grain);
  color = mix(color, vec3f(0.055, 0.085, 0.028) * (1.0 + 1.6 * grain), 0.65 * bank);
  // A dirt road, two tracks and grass between them.
  let road = p.x - ROAD.x - ROAD.y * (p.y + 1.0) - 0.006 * sin(9.0 * p.y);
  let soft = max(0.0008, foot);
  let track = 1.0 - smoothstep(0.0024 - soft, 0.0024 + soft, abs(road) + 0.0012 * grain);
  let ruts = 1.0 - smoothstep(0.0004, 0.0004 + soft, abs(abs(road) - 0.0011) - 0.0004);
  let verge = 1.0 - smoothstep(0.004, 0.0055 + soft, abs(road) + 0.003 * grain);
  color = mix(color, vec3f(0.085, 0.115, 0.04) * (1.0 + 1.3 * grain), verge);
  color = mix(color, vec3f(0.36, 0.26, 0.17) * (1.0 + 0.5 * grain) * mix(0.8, 1.15, ruts), track);
  // Rough ground: a wood of young trees.
  if (view.rough.w > 0.5) {
    let away = length(p - view.rough.xy) + 0.05 * (noise_at(vec3f(p * 2.5, 0.8)).x - 0.5);
    let clumps = noise_at(vec3f(p * 11.0, 0.33)).z;
    let wood = 1.0 - smoothstep(view.rough.z - 0.01, view.rough.z + 0.01, away);
    color = mix(color, vec3f(0.035, 0.062, 0.022) * (0.4 + 1.8 * clumps), 0.93 * wood);
  }
  return color;
}

@fragment
fn land_fragment(@builtin(position) at: vec4f) -> Staged {
  let place = at.xy / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let way = way_to(place);
  let line = 0.0016 + 0.0022 * noise_at(vec3f(atan2(way.x, way.y) * 1.7, 0.1, 0.6)).x + 0.0012 * noise_at(vec3f(atan2(way.x, way.y) * 21.0, 0.4, 0.2)).y;
  if (way.z > 0.0) {
    // High over the horizon, where nothing on the land stands, the cloud hides the sky for the most part.
    if (way.z > 0.12 && smooth_veil(at.xy).w > 0.999) { return Staged(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(FAR, 0.0, 0.0, 1.0)); }
    var color = sky(way);
    // Woods along the horizon.
    let woods = 1.0 - smoothstep(line - view.pixel, line + view.pixel, way.z);
    if (woods > 0.0) { color = mix(color, sky(vec3f(way.xy, 0.012)) * 0.34, woods); }
    return Staged(vec4f(color, 1.0), vec4f(FAR, 0.0, 0.0, 1.0));
  }
  let t = -view.eye.z / way.z;
  let p = view.eye.xy + t * way.xy;
  // What a pixel covers on the ground, in the long way of it.
  let foot = view.pixel * t * sqrt(t / view.eye.z);
  var color = land(p, foot, vec2f(atan2(way.x, way.y), t));
  var sun = 1.0;
  var sides = 1.0;
  let own = within(p);
  if (own > 0.0) {
    let light = textureSampleLevel(fine, smoothly, box_at(vec3f(p, 0.012)), 0.0);
    sun = mix(1.0, light.z, own);
    sides = mix(1.0, light.w, own);
  }
  // Holes in the cloud toward the sun leave bright bands on the plain.
  let bands = 0.16 + 1.0 * smoothstep(0.42, 0.6, noise_at(vec3f(p.x * 0.35 + 0.2, p.y * 0.8, 0.45)).x);
  color *= 0.42 * bands * sun * SUNLIGHT + (0.35 + 0.65 * sides) * 1.05 * SKYLIGHT;
  // The sky low over that way, once for the haze and for the woods far off.
  let low = sky(vec3f(way.xy, 0.012));
  color = mix(0.8 * low, color, exp(-0.16 * t));
  color = mix(color, low * 0.34, smoothstep(7.0, 16.0, t) * 0.8);
  // The cloud was followed no farther than the ground, so all of it lies before the land.
  return Staged(vec4f(color, 1.0), vec4f(FAR, 0.0, 0.0, 1.0));
}

struct Drawn {
  @builtin(position) at: vec4f,
  @location(0) local: vec2f,
  @location(1) world: vec3f,
  @location(2) @interpolate(flat) what: vec4f,
  @location(3) @interpolate(flat) facing: vec3f,
}
fn project(p: vec3f) -> vec4f {
  let q = p - view.eye;
  // A slid picture is slanted to its line of sight.
  let far = dot(q, normalize(cross(view.up, view.right)));
  let aside = q - far * view.ahead;
  return vec4f(dot(aside, view.right) / dot(view.right, view.right), dot(aside, view.up) / dot(view.up, view.up), far - 0.002, far);
}
const CORNERS = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
fn corner(n: u32) -> vec2f {
  var all = CORNERS;
  return all[n];
}
fn wind_near(p: vec2f) -> vec3f { return within(p) * textureSampleLevel(winds, smoothly, box_at(vec3f(p, 0.011)), 0.0).xyz; }

/** Trees, posts, hedges: upright cards toward the eye (0 a tree, 1 a post, 2 the shadow of a tree, 3 a silo). */
@vertex
fn thing_vertex(@builtin(vertex_index) n: u32, @builtin(instance_index) i: u32) -> Drawn {
  let thing = things[i];
  let c = corner(n);
  let kind = i32(thing.kind);
  let toward = normalize(view.eye.xy - thing.at.xy);
  var side = vec3f(-toward.y, toward.x, 0.0);
  var tall = vec3f(0.0, 0.0, 1.0);
  let wind = wind_near(thing.at.xy);
  if (kind == 2) {
    side = normalize(vec3f(-SUN.y, SUN.x, 0.0));
    tall = vec3f(-2.6 * normalize(SUN.xy), 0.0);
  }
  let high = 0.5 * (c.y + 1.0);
  var p = thing.at + side * c.x * 0.5 * thing.size.x + tall * high * thing.size.y;
  if (kind == 0) {
    // The crown gives way, and shakes the harder it blows.
    let speed = length(wind.xy);
    let shake = 1.0 + 0.25 * sin(9.0 * view.time + 6.28 * thing.seed) * min(1.0, 2.0 * speed);
    p += vec3f(wind.xy, -0.4 * speed) * high * sqrt(high) * thing.size.y * 1.25 * shake;
  }
  if (kind == 2) { p.z = 0.0002; }
  var out: Drawn;
  out.at = project(p);
  out.local = c;
  out.world = p;
  out.what = vec4f(thing.kind, thing.seed, felt_at(thing.at.xy), thing.size.x / thing.size.y);
  out.facing = vec3f(side.xy, 0.0);
  return out;
}
/** How much of a tree covers a place in its card, and how thick the crown is there. */
fn crown(p: vec2f, seed: f32, torn: f32) -> vec2f {
  let y = 0.5 * (p.y + 1.0);
  let n = noise_at(vec3f(p.x * 0.15 + seed * 3.1, y * 0.28, seed));
  let small = noise_at(vec3f(p.x * 0.55 + seed * 1.7, y * 1.0, 0.3 + seed));
  let leaf = noise_at(vec3f(p.x * 1.7 + seed, y * 3.1, 0.6 + seed));
  let wide = 0.80 * pow(clamp((y - 0.12) / 0.45, 0.0, 1.0), 0.5) * pow(clamp((0.98 - y) / 0.6, 0.0, 1.0), 0.6);
  let leaves = wide - abs(p.x) + 1.5 * (n.z - 0.5) + 0.8 * (small.z - 0.5) + 0.9 * (leaf.z - 0.48) - torn;
  let trunk = 0.045 * (1.4 - y) - abs(p.x + 0.05 * sin(5.0 * y + seed * 6.0));
  let bough = 0.022 - abs(abs(p.x) - 0.55 * (y - 0.28)) * 0.7 - 0.5 * max(0.0, y - 0.8) - max(0.0, 0.28 - y);
  return vec2f(leaves, max(trunk - max(0.0, y - 0.75), bough));
}
@fragment
fn thing_fragment(in: Drawn) -> Staged {
  let kind = i32(in.what.x);
  let far = length(in.world - view.eye);
  let way = (in.world - view.eye) / far;
  // The side of a round thing that the sun reaches.
  let right = dot(normalize(SUN.xy), in.facing.xy);
  let shade_sun = wind_sun(in.world);
  var color = vec3f(0.0);
  var cover = 1.0;
  if (kind == 0 || kind == 2) {
    let torn = 1.5 * smoothstep(0.45, 0.75, in.what.z);
    let c = crown(in.local, in.what.y, torn);
    let size = max(0.03, view.pixel * far / 0.006);
    let leaves = smoothstep(-size, size, c.x);
    let wood = smoothstep(-0.5 * size, 0.5 * size, c.y);
    cover = max(leaves, wood);
    if (kind == 2) { return Staged(vec4f(0.0, 0.0, 0.0, 0.5 * cover * (1.0 - 0.4 * in.local.y)), vec4f(FAR, 0.0, 0.0, 1.0)); }
    let n = noise_at(vec3f(in.local.x * 0.55 + in.what.y * 1.7, 0.5 * (in.local.y + 1.0), 0.3 + in.what.y));
    let leaf = noise_at(vec3f(in.local.x * 1.7 + in.what.y, 1.55 * (in.local.y + 1.0), 0.6 + in.what.y));
    let lit = clamp(0.45 + 0.75 * in.local.x * right + 0.25 * in.local.y + 1.2 * (n.z - 0.5) + 1.1 * (leaf.z - 0.5), 0.0, 1.0);
    color = vec3f(0.065, 0.095, 0.028) * (0.9 * lit * lit * shade_sun * SUNLIGHT + (0.45 + 0.6 * lit) * SKYLIGHT);
    color = mix(color, vec3f(0.06, 0.045, 0.033) * (0.8 * shade_sun * max(0.0, 0.5 + in.local.x * right * 6.0) * SUNLIGHT + SKYLIGHT), wood * (1.0 - leaves));
  } else if (kind == 1) {
    let lit = clamp(0.5 + 0.5 * in.local.x * right, 0.0, 1.0);
    let grain = noise_at(vec3f(in.local.x * 0.3, in.local.y * 0.05, in.what.y)).y;
    color = vec3f(0.24, 0.19, 0.145) * (0.6 + 0.8 * grain) * (0.7 * lit * shade_sun * SUNLIGHT + SKYLIGHT);
  } else {
    // A silo of ribbed steel with a round head.
    let y = 0.5 * (in.local.y + 1.0);
    let top = 0.86 + 0.14 * sqrt(max(0.0, 1.0 - in.local.x * in.local.x));
    if (y > top) { discard; }
    let round = sqrt(max(0.0, 1.0 - in.local.x * in.local.x));
    let face = max(0.0, in.local.x * right + round * sqrt(max(0.0, 1.0 - right * right)) * 0.35);
    let ribs = 0.88 + 0.12 * sin(y * 150.0);
    let streak = 0.75 + 0.5 * noise_at(vec3f(in.local.x * 0.9, y * 0.12, 0.5)).y;
    color = vec3f(0.40, 0.39, 0.37) * ribs * streak * (0.85 * face * shade_sun * SUNLIGHT + (0.4 + 0.5 * round) * SKYLIGHT);
    if (y > 0.86) { color *= 0.8 + 1.4 * (y - 0.86) * 3.0; }
  }
  if (cover < 0.02) { discard; }
  return Staged(vec4f(haze(color, way, far), cover), vec4f(far, 0.0, 0.0, 1.0));
}
/** What of the sun reaches a thing on the ground, through cloud and dust. */
fn wind_sun(p: vec3f) -> f32 {
  return mix(0.85, textureSampleLevel(fine, smoothly, box_at(vec3f(p.xy, max(p.z, 0.008))), 0.0).z, within(p.xy));
}

fn turned_by(p: vec2f, angle: f32) -> vec2f { return vec2f(p.x * cos(angle) - p.y * sin(angle), p.x * sin(angle) + p.y * cos(angle)); }
/** A flat piece: a sheet of the roof (0), a rail (1), a bale seen as a drum (2), straw (3). In the air it tumbles. */
@vertex
fn piece_vertex(@builtin(vertex_index) n: u32, @builtin(instance_index) i: u32) -> Drawn {
  let piece = things[i];
  let flight = flights[i];
  let kind = i32(piece.kind);
  let c = corner(n);
  var along = vec3f(cos(piece.turn), sin(piece.turn), 0.0);
  var over = vec3f(0.0, 0.0, 1.0);
  if (kind == 0) {
    // On its slope: the seed's sign says which of the two.
    let level_way = vec3f(-along.y, along.x, 0.0) * sign(piece.seed);
    over = normalize(level_way * BARN.y + vec3f(0.0, 0.0, -BARN.w));
  }
  var p = piece.at;
  var size = piece.size;
  if (flight.state > 0.5) {
    p = flight.at;
    let a = flight.turned + 6.28 * piece.seed;
    let b = 0.7 * flight.turned + 11.0 * piece.seed;
    along = vec3f(cos(a) * cos(b), sin(a) * cos(b), sin(b));
    over = normalize(cross(along, vec3f(sin(b), cos(a), 0.4)));
    if (flight.state > 1.5) {
      along = vec3f(cos(a), sin(a), 0.0);
      over = vec3f(-sin(a), cos(a), 0.15);
    }
  }
  if (kind == 2 || kind == 3) {
    let toward = normalize(view.eye - p);
    along = normalize(vec3f(-toward.y, toward.x, 0.0));
    over = cross(toward, along);
    if (kind == 3) {
      // Straw waits unseen in the crop.
      if (flight.state != 1.0) { size = vec2f(0.0); }
      // Fast as it is, the eye sees a streak.
      let across = flight.speed - dot(flight.speed, toward) * toward + 1e-4 * along;
      along = normalize(across);
      over = cross(toward, along);
      size.x += 0.010 * length(across);
      // Right before the eye it would be a bar.
      size *= smoothstep(0.05, 0.16, length(view.eye - p));
    }
  }
  p += 0.5 * (c.x * size.x * along + c.y * size.y * over);
  var out: Drawn;
  out.at = project(p);
  out.local = c;
  out.world = p;
  out.what = vec4f(piece.kind, piece.seed, flight.state, 0.0);
  out.facing = normalize(cross(along, over));
  return out;
}
@fragment
fn piece_fragment(in: Drawn) -> Staged {
  let kind = i32(in.what.x);
  let far = length(in.world - view.eye);
  let way = (in.world - view.eye) / far;
  let face = in.facing * -sign(dot(in.facing, way));
  let sun = wind_sun(in.world) * max(0.0, dot(face, SUN));
  let seed = in.what.y;
  let tone = 0.75 + 0.5 * fract(abs(seed) * 37.7);
  var color = vec3f(0.0);
  if (kind == 0) {
    // Corrugated iron, rusted in runs from the ridge down.
    let ribs = 0.84 + 0.16 * sin(in.local.x * 26.0);
    let rust = smoothstep(0.42, 0.66, noise_at(vec3f(in.local.x * 0.5 + seed, in.local.y * 0.09, seed * 0.7)).x + 0.12 * (tone - 1.0));
    let metal = mix(vec3f(0.40, 0.42, 0.44), vec3f(0.27, 0.115, 0.05), rust);
    let glance = pow(max(0.0, dot(reflect(way, face), SUN)), 14.0) * wind_sun(in.world) * (1.0 - rust);
    color = metal * ribs * tone * (sun * SUNLIGHT + (0.55 + 0.45 * abs(face.z)) * SKYLIGHT * 1.2) + glance * SUNLIGHT;
  } else if (kind == 4) {
    // Red boards side by side, a window in every other piece.
    let board = fract(in.local.x * 3.5);
    let worn = noise_at(vec3f(floor(in.local.x * 3.5) * 0.137 + seed, in.local.y * 0.1, 0.7)).x;
    let window = max(abs(in.local.x) - 0.42, abs(in.local.y - 0.1) - 0.16);
    color = vec3f(0.33, 0.052, 0.034) * (0.65 + 0.7 * worn) * (0.72 + 0.28 * smoothstep(0.0, 0.2, board));
    if (fract(seed * 10.0) < 0.5 && window < 0.12) { color = select(vec3f(0.55, 0.52, 0.47), vec3f(0.03, 0.035, 0.04), window < 0.0); }
    if (in.what.z < 0.5 && dot(in.facing, way) * sign(seed - 0.5) < 0.0) { color = vec3f(0.05, 0.036, 0.026) * (0.7 + 0.6 * board); }
    color *= 0.95 * sun * SUNLIGHT + (0.75 + 0.25 * in.local.y) * SKYLIGHT;
  } else if (kind == 1) {
    let grain = noise_at(vec3f(in.local.x * 0.2 + seed, in.local.y * 0.04, 0.3)).y;
    color = vec3f(0.27, 0.215, 0.16) * tone * (0.6 + 0.8 * grain) * (0.8 * sun * SUNLIGHT + SKYLIGHT);
  } else if (kind == 2) {
    let r = length(in.local);
    if (r > 1.0) { discard; }
    let spiral = 0.8 + 0.2 * sin(r * 26.0 + atan2(in.local.y, in.local.x));
    let light = clamp(0.5 - 0.5 * in.local.x + 0.3 * in.local.y, 0.0, 1.0);
    color = vec3f(0.47, 0.34, 0.14) * spiral * tone * (0.8 * light * wind_sun(in.world) * SUNLIGHT + (0.6 + 0.3 * in.local.y) * SKYLIGHT);
  } else {
    color = vec3f(0.30, 0.22, 0.11) * tone * (0.5 * wind_sun(in.world) * SUNLIGHT + SKYLIGHT);
  }
  return Staged(vec4f(haze(color, way, far), 1.0), vec4f(far, 0.0, 0.0, 1.0));
}

/** The barn under its roof: red boards, a dark door, the frame that is left when the sheets have gone. BARN: half its length and width, how high its walls stand, and how much higher the ridge. */
fn barn_way(p: vec3f) -> vec3f { return vec3f(turned_by(p.xy, BARN_AT.z), p.z); }
@vertex
fn barn_vertex(@builtin(vertex_index) n: u32) -> Drawn {
  let face = i32(n / 6u);
  let c = corner(n % 6u);
  let h = 0.5 * (c.y + 1.0);
  var p = vec3f(0.0);
  var facing = vec3f(0.0);
  var local = vec2f(0.0);
  if (face < 2) {
    // Posts and beams stand where the boards go: the dark floor between them.
    p = vec3f(c.x * BARN.x, c.y * BARN.y, 0.0001);
    facing = vec3f(0.0, 0.0, 1.0);
    local = vec2f(p.x, p.y);
  } else if (face < 4) {
    let s = f32(face) * 2.0 - 5.0;
    p = vec3f(s * BARN.x, c.x * BARN.y, h * (BARN.z + BARN.w));
    facing = vec3f(s, 0.0, 0.0);
    local = vec2f(p.y, p.z);
  } else {
    // Rafters, in pairs along the ridge, and the posts under them.
    let k = face - 4;
    let s = f32(k & 1) * 2.0 - 1.0;
    let x = (f32((k % 20) >> 1u) / 9.0 * 2.0 - 1.0) * BARN.x * 0.97;
    let a = vec3f(x, s * BARN.y, BARN.z - 0.0003);
    let b = vec3f(x, 0.0, BARN.z + BARN.w - 0.0003);
    p = mix(a, b, h) + vec3f(c.x * 0.0003, 0.0, 0.0);
    if (k >= 20) { p = mix(vec3f(a.xy, 0.0), a, h) + vec3f(c.x * 0.0003, 0.0, 0.0); }
    facing = vec3f(0.0, s, 0.5);
    local = vec2f(c.x, h);
  }
  let world = barn_way(p) + vec3f(BARN_AT.xy, 0.0);
  var out: Drawn;
  out.at = project(world);
  out.local = local;
  out.world = world;
  out.what = vec4f(f32(face), 0.0, 0.0, 0.0);
  out.facing = normalize(barn_way(facing));
  return out;
}
@fragment
fn barn_fragment(in: Drawn) -> Staged {
  let face = i32(in.what.x);
  let far = length(in.world - view.eye);
  let way = (in.world - view.eye) / far;
  let outside = dot(in.facing, way) < 0.0;
  let sun = wind_sun(in.world) * max(0.0, dot(in.facing, SUN)) * select(0.0, 1.0, outside);
  var color = vec3f(0.33, 0.052, 0.034);
  if (face >= 4) {
    color = vec3f(0.17, 0.125, 0.085);
  } else {
    let gable = face >= 2;
    if (gable && in.local.y > BARN.z + BARN.w * (1.0 - abs(in.local.x) / BARN.y)) { discard; }
    let board = fract(in.local.x / 0.00055);
    let gap = smoothstep(0.0, 0.12 + 600.0 * view.pixel * far, board);
    let worn = noise_at(vec3f(floor(in.local.x / 0.00055) * 0.137, in.local.y * 9.0, 0.7)).x;
    color *= (0.65 + 0.7 * worn) * (0.72 + 0.28 * gap);
    let door = max(abs(in.local.x) - 0.0030, in.local.y - 0.0065);
    if (gable) {
      if (door < 0.0) { color = vec3f(0.018, 0.013, 0.012); }
      else if (door < 0.00035) { color = vec3f(0.55, 0.52, 0.47); }
      let hatch = max(abs(in.local.x) - 0.0014, abs(in.local.y - BARN.z - 0.0018) - 0.0015);
      if (hatch < 0.0) { color = vec3f(0.018, 0.013, 0.012); } else if (hatch < 0.00025) { color = vec3f(0.55, 0.52, 0.47); }
    } else {
      color = vec3f(0.05, 0.036, 0.026);
    }
    if (!outside) { color = vec3f(0.05, 0.036, 0.026) * (0.6 + 0.6 * gap); }
  }
  color *= 0.95 * sun * SUNLIGHT + (0.6 + 0.4 * smoothstep(0.0, 0.004, in.world.z)) * SKYLIGHT;
  return Staged(vec4f(haze(color, way, far), 1.0), vec4f(far, 0.0, 0.0, 1.0));
}

/** The cloud, marched at a part of the picture's size, over the land; a thing before it stays before it. */
fn smooth_veil(at: vec2f) -> vec4f {
  let p = at / view.raster * view.marched - 0.5;
  let i = floor(p);
  let f = p - i;
  let g = 1.0 - f;
  let a = g * g * g / 6.0;
  let b = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
  let d = f * f * f / 6.0;
  let c = 1.0 - a - b - d;
  let low = a + b;
  let high = c + d;
  let l = (i - 0.5 + b / low) / view.marched;
  let h = (i + 1.5 + d / high) / view.marched;
  return mix(
    mix(textureSampleLevel(veil, smoothly, h, 0.0), textureSampleLevel(veil, smoothly, vec2f(l.x, h.y), 0.0), low.x),
    mix(textureSampleLevel(veil, smoothly, vec2f(h.x, l.y), 0.0), textureSampleLevel(veil, smoothly, l, 0.0), low.x), low.y);
}
@fragment
fn whole_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let behind = textureLoad(stage, vec2i(at.xy), 0).xyz;
  let far = textureLoad(stage_far, vec2i(at.xy), 0).x;
  let cloud = smooth_veil(at.xy);
  let depth = textureLoad(veil_far, vec2i(at.xy / view.raster * view.marched), 0).x;
  let over = smoothstep(-0.03, 0.03, far - depth);
  var color = behind * (1.0 - cloud.w * over) + cloud.xyz * over;
  let place = at.xy / view.raster - 0.5;
  color *= 1.0 - 0.55 * dot(place, place);
  // Deeper shadows and a soft shoulder, as film has them.
  color = color * (color + 0.055) / (color + 0.115) * 1.16;
  color = color / (1.0 + 0.16 * color);
  return vec4f(color, 1.0);
}
