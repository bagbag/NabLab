// The whirlwind over a plain in the evening: under the dark base of its cloud the only light comes through a gap behind it. Lengths are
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
  /** Where the storm stands over the land. */
  place: vec2f,
  /** Where its lowest pressure stands, about 150 m up: the cut goes through it. */
  axis: vec2f,
  /** 0 the storm, 1 a cut through its wind, 2 through its pressure. */
  cut: f32,
  /** 1 once cold air has come down. */
  cold: f32,
  /** The turning of the air around the computed box, as a speed times a distance, and how fast the storm moves over the land. */
  spin: f32,
  moves: vec2f,
  /** 1 while the air has not been set going: then the rotors turn by the clock. */
  rest: f32,
  /** How far apart the tufts of crop before the eye stand. */
  mesh: f32,
  /** Lightning inside the cloud: where, in the storm's own air, and how bright; 0 is none. */
  flash: vec4f,
  /** Scene seconds since the warm air began to rise; 0 before. */
  risen: f32,
  /** The color of what the storm tears up where it stands. */
  dust: vec3f,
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
/** The strongest wind each place has felt: how strong, and which way. */
@group(0) @binding(10) var felts: texture_2d<f32>;
@group(0) @binding(8) var<storage, read> things: array<Thing>;
@group(0) @binding(9) var<storage, read> flights: array<Flight>;
@group(0) @binding(11) var<storage, read> pieces: array<Thing>;
@group(1) @binding(0) var veil: texture_2d<f32>;
@group(1) @binding(1) var veil_far: texture_2d<f32>;
@group(1) @binding(2) var stage: texture_2d<f32>;
@group(1) @binding(3) var stage_far: texture_2d<f32>;
@group(1) @binding(4) var heaven: texture_2d<f32>;
@group(1) @binding(5) var slice: texture_2d<f32>;
@group(1) @binding(6) var done: texture_2d<f32>;

const FAR = 1000.0;
/** With no more than this of what lies behind still to be seen, a ray ends. */
const OPAQUE = 0.03;
/** Steps of the air that a picture is open for, and how much the finest grain shows: on the funnel's wall, and up in the ragged cloud. */
const EXPOSED = vec2f(4.0, 1.0);
/** Steps of the wind that dust is drawn out along, each way. */
const DRAWN = 1.6;
const GRAIN = vec2f(2.4, 0.9);
/** The cloud's base ends along a straight front behind the storm: over there the sky is clear. */
const GAP = vec2f(-0.42, 0.9075);
const GAP_FAR = 1.75;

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

/** The clear sky beyond the storm's cloud, with towers of cloud far off and rain that hangs in it. */
fn clear_sky(way: vec3f) -> vec3f {
  let flat_way = normalize(way.xy);
  let sunward = pow(0.5 + 0.5 * dot(flat_way, normalize(SUN.xy)), 3.0);
  let h = max(way.z, 0.0);
  let turn = atan2(flat_way.x, flat_way.y);
  var color = mix(vec3f(0.46, 0.58, 0.70), mix(vec3f(0.92, 0.90, 0.82), vec3f(1.75, 1.36, 0.88), sunward), exp(-9.0 * h));
  // Two ranks of far cloud, the nearer one larger and darker: each has a level foot and round heads.
  for (var n = 0; n < 2; n += 1) {
    let k = f32(n);
    let q = vec2f(turn * (1.25 - 0.45 * k), h * (3.4 - 1.5 * k));
    let mass = noise_at(vec3f(turn * (0.52 - 0.17 * k) + 0.31 * k, 0.17 + 0.4 * k, 0.2)).x;
    let billow = noise_at(vec3f(q + 0.37 * k, 0.55 + 0.2 * k)).z + 0.55 * noise_at(vec3f(q * 3.1, 0.1 + 0.3 * k)).z;
    let top = 0.030 + 0.045 * k + (0.42 + 0.26 * k) * (mass - 0.40) + (0.10 + 0.05 * k) * (billow - 0.72);
    let cover = smoothstep(-0.006, 0.010, top - h) * smoothstep(0.004, 0.030 + 0.02 * k, h);
    let toward = noise_at(vec3f(q + vec2f(-0.035, 0.03), 0.55 + 0.2 * k)).z + 0.55 * noise_at(vec3f((q + vec2f(-0.018, 0.016)) * 3.1, 0.1 + 0.3 * k)).z;
    let lit = clamp(0.55 + 2.2 * (billow - toward) + 3.0 * (h - top + 0.05), 0.0, 1.0);
    let cloud = mix(vec3f(0.44, 0.49, 0.54), mix(vec3f(0.95, 0.93, 0.88), vec3f(1.55, 1.27, 0.92), sunward), lit * (0.9 - 0.25 * k));
    color = mix(color, cloud, cover * (0.80 - 0.12 * k));
  }
  let disc = max(0.0, dot(way, SUN));
  return color + vec3f(1.0, 0.72, 0.42) * (0.45 * pow(disc, 20.0) + 1.0 * pow(disc, 300.0));
}
/** How much rain falls that way, by the turn from the picture's depth to its right. */
fn rain_at(turn: f32) -> f32 { return smoothstep(0.10, 0.34, turn) * (1.0 - 0.45 * smoothstep(0.50, 0.85, turn)); }
/** What the rain throws up from the ground. */
const RAIN_MIST = vec3f(0.235, 0.270, 0.300);
/** Rain under the storm's far side, to the right: what of the sky behind comes through, and its own grey. */
fn rain(color: vec3f, way: vec3f) -> vec3f {
  let turn = atan2(way.x, way.y);
  let h = max(way.z, 0.0);
  let lean = turn - 0.22 * h;
  let edge = 0.05 * (noise_at(vec3f(lean * 1.9, 0.35 * h, 0.4)).x - 0.5);
  let broad = rain_at(lean + 4.0 * edge);
  let threads = 0.8 * (noise_at(vec3f(lean * 1.3, h * 0.12 + 0.01 * view.time, 0.2)).x - 0.5) + 0.35 * (noise_at(vec3f(lean * 3.7, h * 0.2 + 0.03 * view.time, 0.7)).x - 0.5);
  let far_shaft = 0.5 * smoothstep(0.50, 0.72, noise_at(vec3f(lean * 0.6 + 0.43, 0.52, 0.004 * view.time)).x);
  let thick = clamp(max(broad, far_shaft) * (0.92 + 0.8 * threads), 0.0, 1.0);
  let shaft = mix(color, mix(vec3f(0.120, 0.150, 0.180), color * 0.40, 0.16 + 0.25 * (1.0 - broad)), thick);
  return mix(shaft, RAIN_MIST * (1.0 + 0.5 * threads), 0.70 * thick * exp(-34.0 * h));
}
/** How far a place under the base lies from where the base ends: over 0 it is under the cloud. */
fn under(p: vec2f) -> f32 {
  let along = vec2f(-GAP.y, GAP.x);
  let s = dot(p, along);
  let ragged = 0.75 * (noise_at(vec3f(s * 0.27, 0.1, 0.35)).x - 0.5) + 0.42 * (noise_at(vec3f(p * 0.75, 0.62)).z - 0.45) + 0.12 * (noise_at(vec3f(p * 2.7, 0.2)).z - 0.45);
  return GAP_FAR + 1.08 * ragged - dot(p, GAP);
}
/** What of a flash inside the cloud reaches a place: the cloud scatters it until it seems to come from all of a wide round. */
fn flash_at(p: vec3f) -> f32 {
  if (view.flash.w <= 0.0) { return 0.0; }
  let off = vec3f(p.xy - view.place, p.z) - view.flash.xyz;
  let d = length(off);
  return view.flash.w * exp(-3.0 * d) / (0.22 + d);
}
const FLASH = vec3f(0.74, 0.82, 1.0);
/** How high the deck of cloud hangs over a place: toward the storm it sinks to the wall cloud that the funnel leaves. */
fn deck_high(p: vec2f) -> f32 {
  let off = p - view.place;
  return CLOUD - 0.006 - 0.060 * exp(-6.5 * dot(off, off));
}
/** How far the deck is along a line of sight that rises. Deck and `base_color` are drawn, and stand in for a computed cloud. */
fn deck_far(way: vec3f) -> f32 {
  var t = (CLOUD - 0.006 - view.eye.z) / way.z;
  for (var n = 0; n < 3; n += 1) { t = (deck_high(view.eye.xy + t * way.xy) - view.eye.z) / way.z; }
  return t;
}
/** How many times softer than the funnel's the edge of the computed cloud is: outward and up toward the deck, which it passes into. */
fn softly(p: vec3f) -> f32 {
  return 1.0 + 2.6 * max(smoothstep(0.18, 0.42, length(p.xy - view.place)), smoothstep(-0.15, -0.03, p.z - deck_high(p.xy)));
}
/** How long the deck has gone round, in seconds at its full pace: it sets off with the updraft. */
fn deck_time() -> f32 { return select(view.risen - 3.0, view.risen * view.risen / 12.0, view.risen < 6.0); }
/** Seconds of the scene that the deck is followed on its way round the storm; then it begins anew, while another one is half way. */
const WINDS_UP = 5.0;
/** Where the air of the deck was that long ago: it goes round the axis with the storm's circulation, and is drawn in. */
fn deck_from(off: vec2f, seconds: f32) -> vec2f {
  let r2 = dot(off, off);
  // A scene second is 60 steps.
  let turn = -60.0 * STEP * seconds * view.spin / max(0.12, r2 + 0.05);
  let out = 1.0 + 0.035 * seconds / (0.35 + r2);
  return out * vec2f(off.x * cos(turn) - off.y * sin(turn), off.x * sin(turn) + off.y * cos(turn));
}
/** The underside of the storm's cloud: level, in long bands that wind in to the storm, lit from the gap behind it. */
fn base_color(p: vec2f) -> vec3f {
  let off = p - view.place;
  let r = length(off);
  let a = atan2(off.y, off.x) / 6.2831853;
  let near = 1.0 - smoothstep(0.35, 1.9, r);
  // Seamless round the storm: whole turns of the noise.
  let bands = noise_at(vec3f(2.0 * a - 0.035 * deck_time(), 0.62 * log(r + 0.12) - 2.0 * a, 0.23)).x + 0.35 * noise_at(vec3f(5.0 * a - 0.09 * deck_time(), 1.7 * log(r + 0.12) - 5.0 * a, 0.71)).x - 0.675;
  let close = exp(-0.22 * dot(p - view.eye.xy, p - view.eye.xy));
  let sunny = 0.045 * GAP;
  let turns = fract(deck_time() / WINDS_UP + vec2f(0.0, 0.5));
  let shares = 1.0 - abs(2.0 * turns - 1.0);
  let even = inverseSqrt(dot(shares, shares));
  var big = vec3f(0.0);
  var mid = vec3f(0.0);
  var small_too = 0.0;
  var slope = 0.0;
  for (var n = 0; n < 2; n += 1) {
    // Two moments of the same deck, each on its way since the first or the second began.
    let q = view.place + deck_from(off, WINDS_UP * turns[n]) + 0.37 * f32(n) + 0.0015 * view.time;
    let own = noise_at(vec3f(q * 1.15, 0.13)) - 0.5;
    let own_small = noise_at(vec3f(q * 3.6, 0.52)).z - 0.5;
    let toward = noise_at(vec3f((q + sunny) * 1.15, 0.13)) - 0.5;
    let toward_small = noise_at(vec3f((q + 0.3 * sunny) * 3.6, 0.52)).z - 0.5;
    let share = even * shares[n];
    big += share * (noise_at(vec3f(q * 0.36, 0.44)) - 0.5);
    mid += share * own;
    small_too += share * own_small;
    slope += share * (1.4 * (own.x - toward.x) + 0.8 * (own.z - toward.z) + 0.30 * (own_small - toward_small));
  }
  slope *= 0.12 + close;
  let left = max(0.0, under(p));
  let lit = 0.05 + 0.40 * exp(-1.5 * left) + 0.55 * exp(-6.0 * left);
  // The thickest of the storm stands over the updraft.
  let deep = 1.0 - 0.66 * exp(-2.2 * r * r);
  let shade = max(0.16, deep * (1.0 + 2.2 * near * bands + 1.9 * big.x + 0.6 * big.z + 0.5 * (0.1 + 0.9 * close) * mid.x + 0.12 * close * small_too));
  let cool = vec3f(0.098, 0.124, 0.156) * shade;
  // What hangs lower toward the storm turns its outer side to the gap, or away from it.
  let sinks = 0.55 * r * exp(-6.5 * r * r) * dot(off / max(r, 0.01), GAP);
  let warm = vec3f(0.92, 0.79, 0.60) * lit * clamp(0.34 + 3.4 * slope + 0.9 * bands * near + 0.7 * big.x + 2.0 * sinks, 0.0, 1.3);
  // A flash above it shows where the cloud is thin.
  let glow = flash_at(vec3f(p, CLOUD)) * max(0.15, 0.75 + 2.2 * big.x + 1.2 * mid.z + 1.2 * near * bands);
  return cool + 0.55 * warm + 0.80 * glow * FLASH;
}
/** All that stands behind the storm and the land. */
fn sky(way: vec3f) -> vec3f {
  var color = rain(clear_sky(way), way);
  if (way.z > 0.02) {
    let t = deck_far(way);
    let p = view.eye.xy + t * way.xy;
    let cover = smoothstep(-0.03, 0.16, under(p)) * smoothstep(0.02, 0.05, way.z);
    if (cover > 0.0) {
      let far = 1.0 - exp(-0.085 * t);
      color = mix(color, mix(base_color(p), vec3f(0.27, 0.315, 0.36), far), cover);
    }
  }
  return color;
}
/** Whether the low sun, through the gap, reaches a place under the cloud. */
fn sunny_at(p: vec3f) -> f32 {
  let far = max(0.0, CLOUD - p.z) / SUN.z;
  return smoothstep(-0.95, 0.35, -under(p.xy + far * SUN.xy));
}

/** Far towers of cloud shade most of the plain: the light falls in one long strip. */
fn strip_at(p: vec2f) -> f32 {
  let sweep = noise_at(vec3f(p * vec2f(0.42, 0.75) + 0.0022 * view.time * vec2f(1.0, 0.3), 0.85)).x;
  let narrow = 1.0 - 0.78 * smoothstep(-0.38, -0.12, p.y + 0.10 * p.x) * (1.0 - 0.55 * smoothstep(0.5, 0.62, sweep));
  return 0.04 + 0.96 * narrow * (0.52 + 0.48 * smoothstep(0.40, 0.56, sweep)) * smoothstep(-0.84, -0.66, p.y + 0.10 * p.x + 0.22 * (noise_at(vec3f(p * vec2f(0.5, 0.9), 0.45)).x - 0.5)) * (0.35 + 0.65 * smoothstep(0.36, 0.60, noise_at(vec3f(p.x * 0.10 + 0.52, p.y * 0.24 + 0.33, 0.45)).x + 0.05));
}

struct Air {
  /** How far inside the cloud, in heights: below 0 outside. */
  inside: f32,
  dust: f32,
  /** Whether dust is near, dense or thin. */
  dusty: bool,
  /** The mist in cold air, which lies on the ground. */
  mist: f32,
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
  let own = within(p.xy);
  let pull = here.x * own;
  let off = p.xy - view.place;
  let value = cloudy(vec3f(off, p.z), pull);
  // The value climbs faster where the pressure falls in: near the funnel a step in it is a short way.
  let climb = BUOYANCY + 9.0 * max(0.0, pull);
  var out: Air;
  out.inside = value / climb;
  out.dust = here.y * own;
  out.dusty = out.dust > 0.0012;
  out.sun = mix(0.9, here.z, own);
  out.sides = mix(0.85, here.w, own);
  // The funnel's wall is close to smooth, as in photographs; the damp air above it stands in heaps.
  out.near = smoothstep(0.20, 0.40, p.z);
  let ragged = mix(0.011, 0.070, out.near);
  // Cold air lies on the ground as mist; its edge, which runs ahead, throws up dust.
  let chill = select(0.0, textureSampleLevel(second_swirl, smoothly, at, 0.0).w * own, view.cold > 0.5 && p.z < 0.12);
  var front = 0.0;
  if (chill > 0.02) {
    let puffs = noise_at(vec3f(p.xy * 1.7 + 0.03 * view.time, p.z * 2.4)).z - 0.45;
    let ground = textureSampleLevel(second_swirl, smoothly, vec3f(at.xy, 0.01), 0.0).w;
    let top = 0.016 + 0.05 * puffs + 0.022 * smoothstep(0.3, 0.9, chill);
    out.mist = smoothstep(0.12, 0.7, chill) * (1.0 - smoothstep(0.3 * top, max(0.004, top), p.z)) * (1.0 - smoothstep(0.60, 0.92, length(off)));
    front = clamp(4.0 * ground * (1.0 - ground) - 0.25, 0.0, 1.0) * clamp(0.6 + 2.5 * puffs, 0.0, 1.0) * (1.0 - smoothstep(0.004, 0.028 + 0.04 * puffs, p.z)) * (1.0 - smoothstep(0.60, 0.92, length(off)));
    out.dusty = true;
  }
  if (out.inside > -1.2 * ragged || out.dust > 0.004) {
    out.moved = textureSampleLevel(first_swirl, smoothly, at, 0.0).xyz * own;
    out.moved_too = textureSampleLevel(second_swirl, smoothly, at, 0.0).xyz * own;
    let q = vec3f(off, p.z);
    let big = large(q, out);
    let fine_too = small(q, out);
    out.noise = vec3f(big.x + 0.8 * big.y, fine_too.z + 0.6 * fine_too.x, fine_too.y);
    out.inside += ragged * (0.95 * out.noise.x * out.near + 0.75 * out.noise.y + 0.40 * out.noise.z);
    if (out.dust > 0.004) {
      // Dust rolls in heads, which the wind draws out into streaks round the foot: dense inside, with an edge, and thin between them.
      let along = DRAWN * STEP * textureSampleLevel(winds, smoothly, at, 0.0).xyz;
      let one = small(q + along, out);
      let two = small(q - along, out);
      let streak = (out.noise.y + one.z + 0.6 * one.x + two.z + 0.6 * two.x) / 3.0;
      let fibre = (out.noise.z + one.y + two.y) / 3.0;
      out.noise.y = streak;
      out.noise.z = fibre;
      out.dust = min(1.0, 11.0 * out.dust) * clamp(2.6 * out.dust + 3.4 * (0.35 * out.noise.x + 1.1 * streak + 0.8 * fibre) + 0.02, 0.0, 1.0);
    }
  }
  out.dust = max(out.dust, 0.05 * front);
  return out;
}
/** How much the cloud's own shape turns a place to the sun, -1 to 1. */
fn turned(p: vec3f, air: Air) -> f32 {
  let q = vec3f(p.xy - view.place, p.z);
  let toward = small(q + SUN * 0.010, air);
  let slope = 1.9 * (air.noise.y - toward.z - 0.6 * toward.x) + 1.1 * (air.noise.z - toward.y);
  return clamp(slope * mix(0.8, 1.5, air.near) + 0.5 * air.noise.x * air.near, -1.0, 1.0);
}
/** Which way the funnel's wall faces: out of the low pressure. */
fn wall(p: vec3f) -> vec3f {
  let at = box_at(p);
  let d = vec3f(0.0065, 0.0, 0.0);
  let out = vec3f(
    textureSampleLevel(fine, smoothly, at - d.xyy, 0.0).x - textureSampleLevel(fine, smoothly, at + d.xyy, 0.0).x,
    textureSampleLevel(fine, smoothly, at - d.yxy, 0.0).x - textureSampleLevel(fine, smoothly, at + d.yxy, 0.0).x,
    -2.0 * BUOYANCY * d.x);
  return out / max(1e-5, length(out));
}

@vertex
fn whole_vertex(@builtin(vertex_index) n: u32) -> @builtin(position) vec4f {
  return vec4f(f32(n & 1u) * 4.0 - 1.0, f32(n >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

struct Marched {
  @location(0) color: vec4f,
  /** How far what covers a pixel is, and how much of it is dust. */
  @location(1) far: vec4f,
}
/** Cloud, funnel, dust and mist along the line of sight: only the round of air where the storm has any, up to its base. */
@fragment
fn march_fragment(@builtin(position) at: vec4f) -> Marched {
  let place = at.xy / view.marched * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let way = way_to(place);
  let ground = select(FAR, -view.eye.z / way.z, way.z < -1e-5);
  let off = view.eye.xy - view.place;
  let mid = -dot(off, way.xy) / dot(way.xy, way.xy);
  let beside = length(off + mid * way.xy);
  // Cold air spreads farther than any cloud hangs.
  let reach = select(REACH, 0.95, view.cold > 0.5);
  let half_way = sqrt(max(0.0, reach * reach - beside * beside)) / length(way.xy);
  let end = min(min(ground, mid + half_way), select(FAR, deck_far(vec3f(way.xy, max(way.z, 1e-5))), way.z > 1e-5));
  var t = max(0.0, mid - half_way);
  if (beside > reach) { t = FAR; }
  let grain = hash(at.xy);
  var color = vec3f(0.0);
  var left = 1.0;
  var depth = 0.0;
  var dusty = 0.0;
  /** What was looked at closely enough to have a color: too little of anything takes that of the rest. */
  var lit = 0.0;
  var stride = 0.0;
  let hazy = haze_that(way) * 0.6;
  // Drops and dust send most of the light on: toward the sun they shine.
  let phases = orders(dot(way, SUN));
  let behind = textureLoad(heaven, vec2i(at.xy), 0).xyz;
  var facing = vec3f(0.0);
  var faced = -1.0;
  for (var n = 0; n < 150; n += 1) {
    if (t > end || left < OPAQUE) { break; }
    let p = view.eye + (t + 0.4 * grain * stride) * way;
    let air = air_at(p);
    let cloud = 260.0 * smoothstep(0.0, 0.0065 * softly(p), air.inside) * (1.0 - smoothstep(REACH - 0.16, REACH - 0.02, length(p.xy - view.place)));
    let dust = 150.0 * air.dust;
    let mist = 6.0 * air.mist;
    let thick = cloud + dust + mist;
    stride = clamp(0.62 * abs(air.inside), 0.0032, 0.05);
    if (air.dusty) { stride = min(stride, select(0.0075, 0.020, cloud + air.dust * 150.0 < 0.5)); }
    if (thick > 0.01) {
      let part = 1.0 - exp(-thick * stride);
      if (left * part > 0.010) {
        let bright = turned(p, air);
        if (faced < 0.0 || t - faced > 0.012) { facing = wall(p); faced = t; }
        let sunny = sunny_at(p) * (1.0 - smoothstep(0.17, 0.38, p.z));
        let high = smoothstep(0.30, CLOUD - 0.01, p.z);
        let body = smoothstep(-0.10, 1.15, dot(facing, SUN) + 0.55 * bright);
        let sun = sunny * scattered(phases, air.sun) * SUNLIGHT;
        // Billows look the way the wall does, up where they are lit and down where not.
        let looks = normalize(facing + vec3f(0.9 * bright * GAP, 0.35 * bright));
        let open = (0.07 + 0.93 * air.sides * sqrt(air.sides)) * mix(0.62, 1.0, smoothstep(-0.35, 0.75, dot(facing.xy, GAP)));
        // What the evening plain below throws up again.
        let below = max(0.0, 0.6 - 0.4 * facing.z) * exp(-7.0 * p.z) * strip_at(p.xy) * vec3f(0.20, 0.125, 0.045);
        // Where the line of sight only grazes the wall, the bright sky behind it comes through.
        let graze = 1.0 - abs(dot(facing, way));
        let thin = graze * graze * max(0.0, 0.5 + 1.6 * bright) * smoothstep(0.1, 0.9, dot(facing.xy, normalize(SUN.xy))) * (1.0 - smoothstep(0.16, 0.36, p.z));
        let sides = open * max(0.15, 0.80 + 1.05 * bright) * sky_light(looks) + 0.5 * below + 0.30 * thin * FROM_GAP;
        let white = 0.80 * body * sun + 0.92 * mix(1.0, 0.55, high) * sides;
        let gap = 0.5 + 0.5 * dot(facing.xy, GAP);
        let under_base = base_color(p.xy) * (0.62 + 0.80 * bright + 0.75 * gap * gap);
        let vapour = mix(white, under_base, smoothstep(0.36, CLOUD - 0.012, p.z));
        let soil = view.dust * (0.90 * (0.25 + 0.75 * clamp(0.5 + 1.4 * bright, 0.0, 1.0)) * sun + 1.35 * (0.20 + 0.80 * air.sides) * (0.80 + 1.0 * bright) * sky_light(looks) + below);
        let fog = 0.30 * sun + 1.7 * (0.4 + 0.6 * air.sides) * SKYLIGHT;
        var light = (cloud * vapour + dust * soil + mist * fog) / thick;
        // Outward and upward the storm's own cloud passes into the deck: there it has the deck's light and only its own relief.
        let apart = cloud / thick * max(smoothstep(0.22, 0.46, length(p.xy - view.place)), smoothstep(-0.062, -0.004, p.z - deck_high(p.xy)));
        light = mix(haze(light, way, t), behind * (0.90 + 0.80 * bright), 0.88 * apart) + flash_at(p) * (0.55 + 0.9 * max(0.0, bright)) * (0.25 * cloud + 0.10 * dust) / max(thick, 1.0) * FLASH;
        color += left * part * light;
        depth += left * part * t;
        dusty += left * part * dust / thick;
        lit += left * part;
      }
      left *= 1.0 - part;
    }
    t += stride;
  }
  let cover = 1.0 - left;
  let full = min(1.0, cover / (1.0 - OPAQUE));
  if (lit < 1e-4) { return Marched(vec4f(hazy * full, full), vec4f(max(0.0, mid) * full, 0.0, 0.0, 1.0)); }
  color *= full / lit;
  // Weighed, as the color is, by how much covers the pixel: so all can be read between the pixels.
  return Marched(vec4f(color, full), vec4f(vec2f(depth, dusty) / lit * full, 0.0, 1.0));
}

struct Staged {
  @location(0) color: vec4f,
  /** How far it is; last, 1 where what is drawn softly covers the pixel: a thin edge lies as far off as what is behind it. */
  @location(1) far: vec4f,
}
/** The strongest wind a place on the ground has felt, and which way it blew. */
fn felt_at(p: vec2f) -> vec3f {
  return textureSampleLevel(felts, smoothly, clamp(p, vec2f(-1.0), vec2f(1.0)) * 0.5 + 0.5, 0.0).xyz;
}
/** The wind at a height over the land. Around the computed box the air turns on with the same circulation, slower the farther off. */
fn ground_wind(p: vec2f, high: f32) -> vec3f {
  let off = p - view.place;
  let around = view.spin / max(0.3, dot(off, off)) * vec2f(-off.y, off.x);
  let own = within(p);
  if (own <= 0.0) { return vec3f(around, 0.0); }
  let here = textureSampleLevel(winds, smoothly, box_at(vec3f(p, high)), 0.0).xyz + vec3f(view.moves, 0.0);
  return mix(vec3f(around, 0.0), here, own);
}
/** Seconds of the scene that a gust is followed over the crop; then it begins anew, while another one is half way. */
const GUST = 0.5;
/** Gusts that run over the crop with the wind: how hard they press here, about -1 to 1. */
fn gusts(p: vec2f, wind: vec2f) -> f32 {
  let turns = fract(view.time / GUST + vec2f(0.0, 0.5));
  let shares = 1.0 - abs(2.0 * turns - 1.0);
  // A scene second is 60 steps.
  let way = 60.0 * STEP * GUST * wind;
  let one = noise_at(vec3f((p - turns.x * way) * 2.9, 0.4)).x;
  let two = noise_at(vec3f((p - turns.y * way) * 2.9 + 0.37, 0.7)).x;
  return clamp(3.6 * (shares.x * one + shares.y * two - 0.5) * inverseSqrt(dot(shares, shares)), -1.0, 1.0);
}
/** What is left of a pattern of this many turns a height once a pixel covers `foot` of it. */
fn seen_at(foot: f32, turns: f32) -> f32 { return exp(-2.5 * foot * foot * turns * turns); }
/** The country by the square mile: whose field it is, how it was sown, and what the storm does to it. Last, how high the crop stands, in metres. */
fn land(p: vec2f, foot: vec2f, across: f32) -> vec4f {
  let wind = ground_wind(p, 0.011).xy;
  let speed = length(wind);
  let wide = vec2f(0.62, 0.40);
  let g = (p - vec2f(ROAD, 0.03)) / wide;
  let i = floor(g);
  let f = (g - i) * wide;
  let pick = hash(i + 12.0);
  let longest = max(foot.x, foot.y);
  let skew = vec2f(0.82 * p.x + 0.57 * p.y, 0.82 * p.y - 0.57 * p.x);
  let clods = 0.6 * (noise_at(vec3f(skew * 26.0, 0.5)).y + noise_at(vec3f(p * vec2f(17.3, 21.1), 0.9)).y - 1.0) * seen_at(foot.y, 300.0);
  let tufts = (noise_at(vec3f(p * 6.0, 0.6)).x - 0.5) * seen_at(foot.y, 30.0);
  let broad = noise_at(vec3f(p * vec2f(1.1, 0.8), 0.3)).x - 0.5;
  // Ripening wheat, beans, stubble or turned earth.
  var crop = vec3f(0.192, 0.163, 0.091);
  var high = 0.95;
  var made = vec4f(0.0, 0.0, 0.0, 1.0);
  if (pick < 0.17) { crop = vec3f(0.088, 0.112, 0.052); high = 0.7; made = vec4f(0.0, 0.0, 1.0, 0.0); }
  else if (pick < 0.30) {
    // A meadow in flower.
    crop = vec3f(0.112, 0.128, 0.052) + 0.10 * smoothstep(0.60, 0.70, noise_at(vec3f(p * 31.0, 0.2)).x) * seen_at(foot.y, 200.0) * vec3f(1.0, 0.85, 0.35);
    high = 0.45;
    made = vec4f(0.0, 0.0, 0.8, 0.2);
  } else if (pick < 0.48) { crop = vec3f(0.120, 0.088, 0.062); high = 0.0; made = vec4f(1.0, 0.0, 0.0, 0.0); }
  else if (pick < 0.72) { crop = vec3f(0.150, 0.165, 0.070); high = 0.85; made = vec4f(0.0, 0.0, 0.6, 0.4); }
  // Maize in rows, and a strip of it beside the farm's track.
  if ((pick > 0.60 && pick < 0.66) || (abs(p.x - 0.051) < 0.011 && abs(p.y + 0.793) < 0.038)) {
    crop = vec3f(0.082, 0.108, 0.038) * (1.0 - 0.45 * smoothstep(0.2, 0.5, abs(fract(p.x / 0.00075) - 0.5)) * seen_at(across, 1300.0));
    high = 2.3;
    made = vec4f(0.35, 0.0, 0.65, 0.0);
  }
  // The pairs of tracks the sprayer leaves, 24 m apart: a true size to read the distance by.
  let lane = abs(fract(f.x / 0.024) - 0.5) * 0.024;
  let wheel = 0.00028;
  let track = (1.0 - smoothstep(wheel, wheel + max(0.00012, across), abs(lane - 0.0010))) * min(1.0, 2.0 * wheel / max(across, 2.0 * wheel)) * exp(-pow(across / 0.0022, 2.0));
  var color = crop * (1.0 + 0.9 * clods + 0.55 * tufts + 0.75 * broad);
  // Bent stalks show their pale sides: a gust is a light band that runs over the field.
  let press = gusts(p, wind) * seen_at(foot.y, 28.0) * smoothstep(0.01, 0.10, speed);
  color *= 1.0 + 0.60 * press * min(1.0, high);
  color = mix(color, vec3f(0.115, 0.095, 0.060), 0.62 * track * min(1.0, high));
  made = mix(made, vec4f(1.0, 0.0, 0.0, 0.0), 0.62 * track * min(1.0, high));
  high *= 1.0 - track;
  // Where the wind was strong the crop lies the way it blew, light or dark as it lies to the sun; where it was too strong the soil is open.
  let felt = felt_at(p);
  let rough = 0.30 * (noise_at(vec3f(p * 5.0, 0.9)).x - 0.5) + 0.2 * clods;
  let laid = smoothstep(FLATTENS, FLATTENS + 0.08, felt.x + 0.4 * rough) * min(1.0, high);
  color *= 1.0 + 0.45 * laid * dot(felt.yz, normalize(SUN.xy)) / max(felt.x, 0.01);
  let bare = smoothstep(0.72, 0.98, felt.x + rough);
  color = mix(color, vec3f(0.135, 0.090, 0.058) * (1.0 + 1.2 * clods + tufts), 0.85 * bare);
  made = mix(mix(made, vec4f(0.0, 0.0, 0.0, 1.0), 0.8 * laid), vec4f(1.0, 0.0, 0.0, 0.0), 0.85 * bare);
  high *= (1.0 - 0.8 * laid) * (1.0 - bare);
  // Grass along the fields' edges.
  let rim = min(min(f.x, wide.x - f.x), min(f.y, wide.y - f.y));
  let grass = 1.0 - smoothstep(0.003, 0.003 + max(0.001, longest), rim + 0.002 * tufts);
  color = mix(color, vec3f(0.085, 0.105, 0.045) * (1.0 + 1.1 * clods + tufts), 0.8 * grass);
  made = mix(made, vec4f(0.0, 0.0, 1.0, 0.0), 0.8 * grass);
  high = mix(high, 0.55, grass);
  // Litter under the trees of the wood, with some light on it where the storm has felled them; mown grass between fruit trees and houses.
  let ragged = 0.012 * (noise_at(vec3f(p * 4.0, 0.8)).x - 0.5);
  let soft_edge = 0.002 + longest;
  let wood = smoothstep(0.0, soft_edge, inside_of(p, WOOD) + 0.004 + ragged);
  color = mix(color, mix(vec3f(0.040, 0.044, 0.024), vec3f(0.098, 0.080, 0.054), bare) * (1.0 + 1.2 * clods + tufts), wood);
  let mown = max(smoothstep(0.0, soft_edge, inside_of(p, ORCHARD) + 0.003), smoothstep(0.0, soft_edge, inside_of(p, HAMLET) + ragged));
  color = mix(color, mix(vec3f(0.092, 0.118, 0.046), vec3f(0.120, 0.092, 0.060), 0.8 * bare) * (1.0 + 1.1 * clods + 0.7 * tufts), mown);
  made = mix(mix(made, vec4f(0.5, 0.0, 0.5, 0.0), wood), vec4f(0.8 * bare, 0.0, 1.0 - 0.8 * bare, 0.0), mown);
  high = mix(high * (1.0 - wood), 0.10 * (1.0 - laid), mown);
  // Reeds along the river, mud at its edge, and nothing grows in it.
  let shore = shore_at(p);
  let stand = noise_at(vec3f(p * 4.1, 0.55)).x;
  let reeds = smoothstep(0.0004, 0.0012, shore) * (1.0 - smoothstep(0.0, 0.004 + foot.x, shore - 0.004 - 0.026 * max(0.0, stand - 0.42)));
  color = mix(color, vec3f(0.066, 0.078, 0.034) * (1.0 + 1.6 * clods + 0.5 * press), reeds);
  color = mix(vec3f(0.040, 0.032, 0.024), color, smoothstep(0.0, 0.0016 + foot.x, shore));
  high = mix(high, 1.5 * (1.0 - laid), reeds) * smoothstep(0.0, 0.001, shore);
  // A straight gravel road, 7 m wide, with grass on both sides.
  let road = abs(p.x - ROAD);
  let soft = max(0.0004, foot.x);
  let verge = 1.0 - smoothstep(0.0075, 0.0085 + soft, road + 0.0015 * tufts);
  color = mix(color, vec3f(0.100, 0.122, 0.052) * (1.0 + 1.3 * clods + 0.6 * tufts + 0.3 * press), verge);
  made = mix(made, vec4f(0.0, 0.0, 1.0, 0.0), verge);
  high = mix(high, 0.45, verge);
  let gravel = 1.0 - smoothstep(0.0036 - 0.5 * soft, 0.0036 + soft, road + 0.0005 * tufts);
  let worn = 1.0 - smoothstep(0.0003, 0.0008 + soft, abs(road - 0.0011));
  color = mix(color, vec3f(0.275, 0.245, 0.205) * (0.88 + 0.22 * worn + 0.5 * clods), gravel);
  made = mix(made, vec4f(0.0, 1.0, 0.0, 0.0), gravel);
  high *= smoothstep(0.0042, 0.0056, road);
  // The lane, 5 m wide, on both sides of the road; over the river goes its bridge.
  let off_lane = max(abs(p.y - LANE.x), max(LANE.y - p.x, p.x - LANE.z));
  let on_lane = (1.0 - smoothstep(0.0024, 0.0028 + foot.y, off_lane + 0.0004 * tufts)) * step(0.0, shore);
  color = mix(color, vec3f(0.245, 0.215, 0.175) * (0.90 + 0.5 * clods), on_lane);
  made = mix(made, vec4f(0.0, 1.0, 0.0, 0.0), on_lane);
  high *= smoothstep(0.0026, 0.0040, off_lane);
  // The farm's yard and the track to it, with grass between the wheels.
  let yard = farm_floor(p, foot);
  color = mix(color, vec3f(0.098, 0.122, 0.050) * (1.0 + 1.3 * clods + 0.6 * tufts), yard.lawn);
  made = mix(made, vec4f(0.0, 0.0, 1.0, 0.0), yard.lawn);
  high = mix(high, 0.12, yard.lawn);
  color = mix(color, vec3f(0.215, 0.185, 0.148) * (0.92 + 0.5 * clods - 0.45 * yard.wet), yard.gravel);
  made = mix(made, vec4f(0.0, 1.0, 0.0, 0.0), yard.gravel);
  high *= 1.0 - yard.gravel;
  // From a storm's wind on, soil runs over the ground in streaks, the way the wind draws in.
  let blown = smoothstep(LIFTS - 0.17, LIFTS + 0.12, speed);
  if (blown > 0.0) {
    let turns = fract(view.time / GUST * 2.0 + vec2f(0.0, 0.5));
    let shares = 1.0 - abs(2.0 * turns - 1.0);
    var streak = 0.0;
    for (var n = 0; n < 4; n += 1) {
      let back = p - (30.0 * STEP * GUST * turns.x + (f32(n) - 1.5) * 0.045) * wind;
      let back_too = p - (30.0 * STEP * GUST * turns.y + (f32(n) - 1.5) * 0.045) * wind;
      streak += 0.25 * (shares.x * noise_at(vec3f(back * 5.5, 0.15)).y + shares.y * noise_at(vec3f(back_too * 5.5, 0.65)).y);
    }
    color = mix(color, vec3f(0.215, 0.170, 0.128), blown * (0.30 + 0.45 * smoothstep(0.42, 0.62, streak)));
  }
  made_of = made;
  return vec4f(color, high);
}
/** The sky, soft as it is, at the size the cloud is followed at. */
@fragment
fn sky_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let way = way_to(at.xy / view.marched * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0));
  if (way.z < -0.02) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  return vec4f(sky(vec3f(way.xy, max(way.z, 0.0))), 1.0);
}
@fragment
fn land_fragment(@builtin(position) at: vec4f) -> Staged {
  let place = at.xy / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let way = way_to(place);
  let turn = atan2(way.x, way.y);
  // Woods and shelter belts along the horizon, some kilometres off.
  var line = -1.0;
  if (abs(way.z) < 0.01) {
    line = -0.0004 + 0.0030 * noise_at(vec3f(turn * 1.7, 0.1, 0.6)).x + 0.0016 * noise_at(vec3f(turn * 9.0, 0.4, 0.2)).z + 0.0010 * noise_at(vec3f(turn * 31.0, 0.7, 0.4)).z;
  }
  let woods = 1.0 - smoothstep(line - view.pixel, line + view.pixel, way.z);
  if (way.z > 0.0) {
    let color = mix(textureSampleLevel(heaven, smoothly, at.xy / view.raster, 0.0).xyz, haze(vec3f(0.030, 0.038, 0.034), way, 3.0), woods);
    return Staged(vec4f(color, 1.0), vec4f(FAR, 0.0, 0.0, 1.0));
  }
  let t = -view.eye.z / way.z;
  let p = view.eye.xy + t * way.xy;
  // What a pixel covers on the ground, across and along the line of sight.
  let foot = vec2f(view.pixel * t, view.pixel * t * t / view.eye.z);
  var color = ground_lit(land(p, foot, foot.x + foot.y * abs(way.x / way.y)).xyz, p, foot, way);
  let shore = shore_at(p);
  if (shore < 0.001) { color = mix(water(p, place, way, foot, shore), color, smoothstep(-0.0002 - foot.x, 0.0002, shore)); }
  // Rain has left puddles in the ruts and in the yard.
  let yard = farm_floor(p, foot);
  let pool = yard.gravel * smoothstep(0.52, 0.60, yard.wet);
  if (pool > 0.01) { color = mix(color, water(p, place, way, foot, -0.02), pool); }
  color = haze(color, way, t);
  let distant = mix(haze(vec3f(0.030, 0.038, 0.034), way, 3.0), RAIN_MIST, 0.9 * rain_at(atan2(way.x, way.y)));
  color = mix(color, distant, smoothstep(4.0, 9.0, t));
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
/** Where a place on a frame of the power line is, so far aside and up on it, once the frame leans or lies. */
fn on_frame(frame: i32, aside: f32, up: f32) -> vec3f {
  let fall = flights[frame];
  return pieces[frame].at + vec3f(aside, 0.0, 0.0) + up * vec3f(sin(fall.turned) * fall.at.xy, cos(fall.turned));
}

/** How high a snapped tree still stands, as a share of its height. */
const STUMP = 0.28;
/** How long a tree's shadow is, in heights of the tree; the sun's height would give 9, but it falls on standing crop. */
const SHADOW = 7.0;
/** Upright cards toward the eye: 0 a tree, 1 a frame of the power line, 2 the shadow of a tree, 3 a silo or bin, 4 a wire; of a tree near the farm: 5 leaves, 6 the trunk; 7 the shadow of a building, 8 a rag of low cloud. */
@vertex
fn thing_vertex(@builtin(vertex_index) n: u32, @builtin(instance_index) i: u32) -> Drawn {
  let thing = things[i];
  let c = corner(n);
  let kind = i32(thing.kind);
  let toward = normalize(view.eye.xy - thing.at.xy);
  var side = vec3f(-toward.y, toward.x, 0.0);
  var tall = vec3f(0.0, 0.0, 1.0);
  let high = 0.5 * (c.y + 1.0);
  let felt = felt_at(thing.at.xy);
  // How far a tree has been thrown over: with the strongest wind it felt.
  var fallen = 0.0;
  if (kind == 0 || kind == 2 || kind == 5 || kind == 6) {
    let holds = mix(TREE_HOLDS.x, TREE_HOLDS.y, fract(7.3 * thing.seed));
    fallen = smoothstep(holds, holds + 0.10, felt.x);
  }
  // One that snaps leaves a stump, drawn by the card of its shadow.
  let snapped = kind != 5 && kind != 6 && fallen > 0.0 && snaps(thing.seed) && thing.size.y > 0.0055;
  let stump = snapped && kind == 2 && fallen > 0.5;
  if ((kind == 0 || kind == 6) && fallen > 0.0) {
    let a = 1.45 * fallen;
    tall = vec3f(sin(a) * felt.yz / max(felt.x, 0.01), cos(a));
    // Its card still turns to the eye, about the trunk.
    side = normalize(mix(side, normalize(cross(tall, vec3f(toward, 0.3))), fallen));
  }
  if (kind == 1) {
    let fall = flights[i32(thing.turn)];
    tall = vec3f(sin(fall.turned) * fall.at.xy, cos(fall.turned));
  }
  if (kind == 2 || kind == 7) {
    side = normalize(vec3f(-SUN.y, SUN.x, 0.0));
    tall = vec3f(-SHADOW * (1.0 - fallen) * normalize(SUN.xy), 0.0);
  }
  // A shadow begins a little before the foot.
  /** Of a wire: how bright the arc is that it tears with. */
  var arc = 0.0;
  var p = thing.at + side * c.x * 0.5 * thing.size.x + tall * select(high, high - 0.03, kind == 2 || kind == 7) * thing.size.y;
  if (kind == 0 && snapped) { p.z += STUMP * thing.size.y * (1.0 - high * fallen) * smoothstep(0.0, 0.3, fallen); }
  if (stump) { p = thing.at + vec3f(-toward.y, toward.x, 0.0) * c.x * 0.035 * thing.size.y + vec3f(0.0, 0.0, high * STUMP * thing.size.y); }
  if (kind == 5) { p = leaves_at(thing, c, fallen, felt); }
  if (kind == 8) { p = scud_at(thing, c); }
  if (kind == 0 || kind == 6) {
    // The crown gives way to the wind and swings back, the more and the faster the harder it blows.
    let wind = ground_wind(thing.at.xy, 0.011);
    let speed = length(wind.xy);
    let swing = sin(view.time * (5.0 + 3.0 * thing.seed) + 6.28 * thing.seed) + 0.5 * sin(view.time * 13.7 + 40.0 * thing.seed);
    let lean = 1.0 + (0.22 + 0.20 * min(1.0, 2.0 * speed)) * swing;
    // The thick trunks near by hold straighter than the slim trees of the shelter belts.
    p += (1.0 - fallen) * vec3f(wind.xy, -0.4 * speed) * high * sqrt(high) * thing.size.y * select(1.25, 0.35, kind == 6) * lean;
  }
  if (kind == 1) { p.z = max(p.z, 0.0002); }
  if ((kind == 2 && !stump) || kind == 7) { p.z = 0.0002; }
  if (kind == 4) {
    // A piece of wire between two frames: it goes with them, sags by its length, lies on the ground when they do, and is no thinner than a pixel sees.
    let share = thing.at.z + 0.5 * (c.x + 1.0) * thing.size.x;
    let on = mix(on_frame(i32(thing.turn), thing.size.y, 0.0205), on_frame(i32(thing.seed), thing.size.y, 0.0205), share) - vec3f(0.0, 0.0, 0.0152 * share * (1.0 - share));
    p = vec3f(on.xy, max(on.z, 0.0002)) + vec3f(0.0, 0.0, c.y * 0.5 * max(0.00003, view.pixel * length(on - view.eye)));
    // As a frame goes over, its wires tear in the middle, with an arc.
    let torn = max(flights[i32(thing.turn)].turned, flights[i32(thing.seed)].turned);
    if (thing.at.z == 0.375 && torn > 0.0) {
      let middle = on_frame(i32(thing.turn), thing.size.y, 0.0205) * 0.5 + on_frame(i32(thing.seed), thing.size.y, 0.0205) * 0.5 - vec3f(0.0, 0.0, 0.0038);
      let glow = 1.0 - smoothstep(0.05, 0.6, torn);
      arc = max(0.01, glow);
      p = middle + 0.011 * glow * (c.x * side + c.y * vec3f(0.0, 0.0, 1.0));
    }
  }
  var out: Drawn;
  out.at = project(p);
  out.local = c;
  out.world = p;
  out.what = vec4f(thing.kind, thing.seed, felt.x, thing.size.x / thing.size.y);
  out.facing = vec3f(side.xy, 0.0);
  if (stump) { out.what.w = -1.0; }
  if (kind == 4) { out.what.w = arc; }
  if (kind == 5) { out.facing = normalize(vec3f(thing.size.y * vec2f(cos(thing.turn), sin(thing.turn)), thing.at.z - 0.008) + 0.0008 * vec3f(toward, 0.0)); }
  if (kind == 8) { out.facing = vec3f(scud_age(thing)); }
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
  if (kind == 5) { return leaves(in, shade_sun, way, far); }
  if (kind == 8) { return scud(in, way, far); }
  if (kind == 7) {
    // Softer the farther from the wall that throws it; gone with the house.
    let blur = 0.04 + 0.25 * (in.local.y + 1.0);
    let dark = (1.0 - smoothstep(1.0 - blur, 1.0, abs(in.local.x))) * (1.0 - smoothstep(1.0 - 1.5 * blur, 1.0, in.local.y)) * (1.0 - smoothstep(0.64, 0.80, in.what.z));
    return Staged(vec4f(0.0, 0.0, 0.0, 0.5 * dark * (1.0 - 0.4 * in.local.y)), vec4f(0.0));
  }
  if (kind == 2 && in.what.w < 0.0) {
    // Pale, splintered wood at its end.
    let split = smoothstep(0.55, 0.75, in.local.y + 0.4 * (noise_at(vec3f(in.local.x * 0.9, in.what.y, 0.2)).z - 0.5));
    let round = normalize(in.local.x * in.facing - 0.6 * vec3f(way.xy, 0.0));
    return Staged(vec4f(haze(face_lit(mix(vec3f(0.085, 0.068, 0.052), vec3f(0.36, 0.26, 0.15), split), round, way, in.world, 0.95, 0.8), way, far), 1.0), vec4f(far, 0.0, 0.0, 1.0));
  }
  if (kind == 0 || kind == 2 || kind == 6) {
    let torn = select(1.5 * smoothstep(0.36, 0.66, in.what.z), 9.0, kind == 6);
    let c = crown(in.local, in.what.y, torn);
    let size = max(0.03, view.pixel * far / 0.006);
    let leaves = smoothstep(-size, size, c.x);
    let wood = smoothstep(-0.5 * size, 0.5 * size, c.y);
    cover = max(leaves, wood);
    if (kind == 2) { 
      // It takes the sun's share of the ground's light, and round the foot some of the sky's.
      let sun = 1.05 * wind_sun(in.world) * SUNLIGHT.y;
      let share = sun / (sun + 0.30);
      let foot = in.local * vec2f(0.5, 0.5 * SHADOW) + vec2f(0.0, 0.5 * SHADOW);
      let contact = 0.55 * exp(-6.0 * dot(foot, foot));
      return Staged(vec4f(0.0, 0.0, 0.0, max(contact, 0.75 * share * cover * (1.0 - 0.55 * (0.5 + 0.5 * in.local.y)))), vec4f(0.0));
    }
    let n = noise_at(vec3f(in.local.x * 0.55 + in.what.y * 1.7, 0.5 * (in.local.y + 1.0), 0.3 + in.what.y));
    let leaf = noise_at(vec3f(in.local.x * 1.7 + in.what.y, 1.55 * (in.local.y + 1.0), 0.6 + in.what.y));
    // A round crown: leaves look out of it, up and down as their clumps do.
    let clump = 1.5 * (n.z - 0.5) + 1.3 * (leaf.z - 0.5);
    let round = normalize(0.95 * in.local.x * in.facing - 0.55 * sqrt(max(0.0, 1.0 - in.local.x * in.local.x)) * vec3f(way.xy, 0.0) + vec3f(0.0, 0.0, 0.65 * in.local.y + 1.1 * clump));
    let deep = clamp(0.62 + 0.9 * clump + 0.30 * in.local.y, 0.12, 1.25);
    // Leaves let part of the sun through.
    let sun = shade_sun * deep * (max(0.0, 0.25 + 0.75 * dot(round, SUN)) + 0.30 * pow(max(0.0, dot(way, SUN)), 2.0));
    color = vec3f(0.058, 0.076, 0.030) * (1.25 * sun * SUNLIGHT + deep * (sky_light(round) + thrown_up(in.world, round)));
    let bark = 0.75 + 0.5 * leaf.x;
    color = mix(color, vec3f(0.075, 0.060, 0.046) * bark * (0.8 * shade_sun * max(0.0, 0.3 + in.local.x * right * 6.0) * SUNLIGHT + 0.7 * sky_light(normalize(in.facing * in.local.x * 4.0 - vec3f(way.xy, 0.0)))), wood * (1.0 - leaves));
  } else if (kind == 1) {
    // A wooden H-frame of the power line: two poles, a cross-arm and three strings of insulators.
    let y = 0.5 * (in.local.y + 1.0);
    let x = in.local.x * 0.0052;
    let z = y * 0.024;
    let soft = 0.75 * view.pixel * far;
    let pole = (1.0 - smoothstep(0.00022 - soft, 0.00022 + soft, abs(abs(x) - 0.0021) + 0.00006 * y));
    let arm = 1.0 - smoothstep(0.00018 - soft, 0.00018 + soft, abs(z - 0.0225));
    let brace = (1.0 - smoothstep(0.00009 - soft, 0.00009 + soft, 0.7 * abs(abs(z - 0.0185) - 0.0021 + 0.0 * x - (abs(x) - 0.0021)))) * step(abs(x), 0.0021) * step(abs(z - 0.0185), 0.0022);
    let string = (1.0 - smoothstep(0.00010 - soft, 0.00010 + soft, min(abs(abs(x) - 0.0046), abs(x)))) * step(0.0205, z) * step(z, 0.0225);
    let thin = min(1.0, 0.00030 / soft);
    cover = min(1.0, max(max(pole, arm), max(brace, string)) * (0.35 + 0.65 * thin));
    // Grey, weathered wood; round as a pole is, its left side takes the sun.
    color = vec3f(0.105, 0.091, 0.076) * (0.50 * shade_sun * SUNLIGHT + sky_light(normalize(vec3f(-way.xy, 0.0) + vec3f(0.7 * GAP, 0.0))) + 0.8 * thrown_up(vec3f(in.world.xy, 0.0), vec3f(0.0)));
  } else if (kind == 4 && in.what.w > 0.0) {
    let r = dot(in.local, in.local);
    cover = min(1.0, 1.5 * in.what.w * exp(-3.5 * r)) * (1.0 - smoothstep(0.7, 1.0, r));
    if (cover < 0.02) { discard; }
    return Staged(vec4f(FLASH * (2.5 + 40.0 * exp(-30.0 * r)), cover), vec4f(far, 0.0, 0.0, 0.0));
  } else if (kind == 4) {
    cover = 0.75 * min(1.0, 0.00006 / (view.pixel * far));
    color = vec3f(0.03);
  } else {
    // A silo of ribbed steel with a round head.
    let y = 0.5 * (in.local.y + 1.0);
    let top = 0.86 + 0.14 * sqrt(max(0.0, 1.0 - in.local.x * in.local.x));
    if (y > top) { discard; }
    let round = sqrt(max(0.0, 1.0 - in.local.x * in.local.x));
    // Its rings are 0.9 m high, as rolled sheet comes.
    let head = smoothstep(0.84, 0.88, y);
    let out_of = normalize(in.local.x * in.facing - round * vec3f(way.xy, 0.0) + vec3f(0.0, 0.0, 1.6 * head));
    let ring = fract(y * 9.0);
    let ribs = (1.0 + 0.05 * sin(y * 340.0) * exp(-pow(view.pixel * far / 0.00005, 2.0))) * (1.0 - 0.22 * exp(-pow((ring - 0.5) * 26.0, 2.0)) * (1.0 - head));
    let streak = 0.78 + 0.44 * noise_at(vec3f(in.local.x * 0.9, y * 0.12, 0.5)).y;
    color = face_lit(vec3f(0.40, 0.395, 0.38) * ribs * streak, out_of, way, in.world, 0.42, 0.55 + 0.45 * smoothstep(0.0, 0.25, y));
  }
  if (cover < 0.02) { discard; }
  return Staged(vec4f(haze(color, way, far), cover), vec4f(far, 0.0, 0.0, step(0.8, cover)));
}
/** What of the sun reaches a thing on the ground, through cloud and dust. */
fn wind_sun(p: vec3f) -> f32 {
  return sunny_at(p) * mix(strip_at(p.xy), 1.0, smoothstep(0.02, 0.10, p.z)) * mix(0.85, textureSampleLevel(fine, smoothly, box_at(vec3f(p.xy, max(p.z, 0.008))), 0.0).z, within(p.xy));
}

fn turned_by(p: vec2f, angle: f32) -> vec2f { return vec2f(p.x * cos(angle) - p.y * sin(angle), p.x * sin(angle) + p.y * cos(angle)); }
/** A flat piece: a sheet of the roof (0), a rail (1), a bale seen as a drum (2), straw (3), a board (4), a twig (5), a post (6), a clod of earth or a burst of spray. In the air it tumbles. */
@vertex
fn piece_vertex(@builtin(vertex_index) n: u32, @builtin(instance_index) i: u32) -> Drawn {
  let piece = things[i];
  let flight = flights[i];
  let kind = i32(piece.kind);
  let c = corner(n);
  let speck = kind == CLOD || kind == SPRAY;
  if (kind > 6 && !speck) {
    // The frames of the power line stand among the things, the others are put together from parts.
    return Drawn(vec4f(0.0), c, vec3f(0.0), vec4f(0.0), vec3f(1.0, 0.0, 0.0));
  }
  var along = vec3f(cos(piece.turn), sin(piece.turn), 0.0);
  var over = vec3f(0.0, 0.0, 1.0);
  if (kind == 0) {
    // On its slope: the seed's sign says which of the two.
    let level_way = vec3f(-along.y, along.x, 0.0) * sign(piece.seed);
    over = normalize(level_way * BARN.y + vec3f(0.0, 0.0, -BARN.w));
  }
  var p = piece.at;
  var size = piece.size;
  if (kind == 6) {
    let toward = normalize(view.eye.xy - p.xy);
    along = vec3f(0.0, 0.0, 1.0);
    over = vec3f(-toward.y, toward.x, 0.0);
    p.z = 0.5 * size.x;
  }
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
  if (kind == 2 || kind == 3 || kind == 5 || speck) {
    let toward = normalize(view.eye - p);
    along = normalize(vec3f(-toward.y, toward.x, 0.0));
    over = cross(toward, along);
    if (kind != 2) {
      // Straw waits unseen in the crop, a twig in its tree, a clod in the ground, spray in the river.
      if (flight.state != 1.0) { size = vec2f(0.0); }
      // Fast as it is, the eye sees a streak.
      let across = flight.speed - dot(flight.speed, toward) * toward + 1e-4 * along;
      along = normalize(across);
      over = cross(toward, along);
      size.x += select(0.010, 0.004, speck) * length(across);
      // Right before the eye it would be a bar.
      size *= smoothstep(0.05, select(0.16, 0.45, speck), length(view.eye - p));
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
    let half_size = 1000.0 * vec2f(1.03 * BARN.x / 9.0, 1.06 * length(BARN.yw) / 6.0);
    let foot = 1000.0 * view.pixel * far / max(0.12, -dot(face, way));
    let iron = surface(SHEET, in.local * half_size + 7.0 * vec2f(seed, fract(seed * 3.1)), foot);
    // So small that a pixel holds several runs, only their mean is left.
    let near = exp(-pow(view.pixel * far / 0.00016, 2.0));
    let rust = mix(0.36, smoothstep(0.40, 0.68, noise_at(vec3f(in.local.x * 0.5 + seed, in.local.y * 0.09, seed * 0.7)).x + 0.12 * (tone - 1.0) + 0.10 * (0.5 - iron.height)), near);
    let metal = mix(vec3f(0.36, 0.375, 0.39), vec3f(0.235, 0.105, 0.050), rust) * iron.color;
    // Ribs run down the slope.
    let across = normalize(cross(vec3f(0.0, 0.0, 1.0), face) + vec3f(1e-4, 0.0, 0.0));
    let looks = normalize(face + iron.normal.x * across + 0.4 * iron.normal.y * cross(face, across));
    color = face_lit(metal * mix(1.0, tone, 0.3 + 0.5 * near), looks, way, in.world, mix(iron.rough, 0.85, rust), 1.0);
  } else if (kind == 4) {
    // Red boards side by side, a window in every other piece.
    let half_size = 1000.0 * vec2f(BARN.x / 14.0, 0.5 * BARN.z);
    let wood = surface(BOARDS, (in.local * half_size).yx + 5.0 * seed, 1000.0 * view.pixel * far / max(0.12, -dot(face, way)));
    let worn = noise_at(vec3f(floor(in.local.x * 3.5) * 0.137 + seed, in.local.y * 0.1, 0.7)).x;
    let window = max(abs(in.local.x) - 0.42, abs(in.local.y - 0.1) - 0.16);
    color = barn_red(worn, wood);
    var rough = wood.rough;
    if (fract(seed * 10.0) < 0.5 && window < 0.12) { color = select(vec3f(0.50, 0.47, 0.42) * wood.color, vec3f(0.03, 0.035, 0.04), window < 0.0); rough = select(wood.rough, 0.12, window < 0.0); }
    if (in.what.z < 0.5 && dot(in.facing, way) * sign(seed - 0.5) < 0.0) { color = vec3f(0.05, 0.036, 0.026) * wood.color; }
    let across = normalize(cross(vec3f(0.0, 0.0, 1.0), face) + vec3f(1e-4, 0.0, 0.0));
    let looks = normalize(face + step(0.5, rough) * wood.normal.y * across);
    color = face_lit(color, looks, way, in.world, rough, 0.80 + 0.20 * in.local.y);
  } else if (kind == CLOD || kind == SPRAY) {
    if (length(in.local) > 0.35 + 1.1 * noise_at(vec3f(in.local * 0.22 + seed, seed)).x) { discard; }
    color = select(vec3f(0.105, 0.076, 0.054), vec3f(0.42, 0.44, 0.45), kind == SPRAY) * tone * (0.8 * wind_sun(in.world) * SUNLIGHT + SKYLIGHT);
  } else if (kind == 5) {
    color = vec3f(0.055, 0.072, 0.032) * tone * (0.6 * wind_sun(in.world) * SUNLIGHT + SKYLIGHT);
  } else if (kind == 1 || kind == 6) {
    let grain = noise_at(vec3f(in.local.x * 0.2 + seed, in.local.y * 0.04, 0.3)).y;
    color = select(vec3f(0.27, 0.215, 0.16), vec3f(0.190, 0.165, 0.140), kind == 6) * tone * (0.6 + 0.8 * grain) * (0.8 * sun * SUNLIGHT + sky_light(face) + thrown_up(in.world, face));
  } else if (kind == 2) {
    let r = length(in.local);
    if (r > 1.0) { discard; }
    let spiral = 0.8 + 0.2 * sin(r * 26.0 + atan2(in.local.y, in.local.x));
    let light = clamp(0.5 - 0.5 * in.local.x + 0.3 * in.local.y, 0.0, 1.0);
    color = vec3f(0.47, 0.34, 0.14) * spiral * tone * (0.8 * light * wind_sun(in.world) * SUNLIGHT + (0.7 + 0.3 * in.local.y) * SKYLIGHT);
  } else {
    color = vec3f(0.30, 0.22, 0.11) * tone * (0.5 * wind_sun(in.world) * SUNLIGHT + SKYLIGHT);
  }
  return Staged(vec4f(haze(color, way, far), 1.0), vec4f(far, 0.0, 0.0, 1.0));
}

/** The crop before the eye, standing: tufts on a mesh, so many deep and wide, those farthest off first. They have the color of the land they stand on, and farther off the land alone is seen. */
const TUFTS = vec2i(130, 256);
@vertex
fn tuft_vertex(@builtin(vertex_index) n: u32, @builtin(instance_index) i: u32) -> Drawn {
  let c = corner(n);
  // The mesh lies before the eye and is gone through along the axis nearest to its sight.
  let ahead = normalize(view.ahead.xy);
  // It begins where the lower edge of the picture meets the ground.
  let end = f32(TUFTS.x) * view.mesh + 0.8 * view.eye.z / max(0.1, view.up.z - view.ahead.z);
  let middle = floor((view.eye.xy + (end - f32(TUFTS.x / 2) * view.mesh) * ahead) / view.mesh);
  let q = vec2f(f32(TUFTS.x / 2 - i32(i) / TUFTS.y), f32(i32(i) % TUFTS.y - TUFTS.y / 2));
  let by_y = abs(ahead.y) > abs(ahead.x);
  let cell = middle + select(vec2f(q.x * sign(ahead.x), q.y), vec2f(q.y, q.x * sign(ahead.y)), by_y);
  let seed = vec2f(hash(cell), hash(cell.yx + 31.0));
  let at = (cell + seed) * view.mesh;
  let seen = project(vec3f(at, 0.0));
  if (view.eye.z > 0.08 || seen.w < 0.01 || abs(seen.x) > 1.05 * seen.w || seen.y < -1.1 * seen.w) {
    return Drawn(vec4f(0.0), c, vec3f(0.0), vec4f(0.0), vec3f(0.0));
  }
  let away = length(at - view.eye.xy);
  let ground = land(at, vec2f(0.0003), 0.0003);
  // Lower toward the mesh's far and near end, and none from high up, where they would be seen from above.
  let whole = (1.0 - smoothstep(0.56 * end, 0.95 * end, away)) * (1.0 - smoothstep(0.03, 0.08, view.eye.z));
  // No two alike, and in some places the whole stand is lower.
  let uneven = 0.55 + 0.55 * seed.x + 0.7 * (noise_at(vec3f(at * 13.0, 0.35)).x - 0.5);
  let high = 0.001 * ground.w * mix(uneven, 1.0, 0.7 * smoothstep(1.6, 2.0, ground.w)) * (0.3 + 0.7 * whole);
  let toward = normalize(view.eye.xy - at);
  let wind = ground_wind(at, 0.011).xy;
  let speed = length(wind);
  let bend = wind / max(speed, 0.001) * clamp(1.6 * speed * (1.0 + 0.7 * gusts(at, wind)) + 0.05 * sin(9.0 * view.time + 40.0 * seed.y), 0.0, 0.85);
  let up = 0.5 * (c.y + 1.0);
  let p = vec3f(at, 0.0) + vec3f(-toward.y, toward.x, 0.0) * c.x * 0.7 * view.mesh + up * high * vec3f(bend, sqrt(1.0 - dot(bend, bend)));
  var out: Drawn;
  out.at = select(vec4f(0.0), project(p), high > 0.00022 && whole > 0.0);
  out.local = vec2f(c.x, up);
  out.world = p;
  out.what = vec4f(ground.xyz * daylight(at), seed.y);
  out.facing = vec3f(whole, smoothstep(0.0001, 0.0006, high), ground.w);
  return out;
}
@fragment
fn tuft_fragment(in: Drawn) -> Staged {
  let far = length(in.world - view.eye);
  // Stalks a few centimetres apart, or three of maize, each bent on its own and with an end of its own height.
  let y = in.local.y;
  let maize = in.facing.z > 1.6;
  let many = select(0.016 / view.mesh, 0.00135 / view.mesh, maize);
  let x = (in.local.x + 0.35 * (in.what.w - 0.5) * y * y) * many + 17.0 * in.what.w;
  let own = hash(vec2f(floor(x), floor(61.0 * in.what.w)));
  var end = 0.50 + 0.50 * own;
  // Wheat and barley carry ears.
  let ear = smoothstep(0.78, 0.84, in.facing.z) * (1.0 - smoothstep(1.0, 1.1, in.facing.z)) * smoothstep(end - 0.24, end - 0.19, y);
  let thin = mix(mix(0.36, 0.14, y / end), 0.34, ear);
  let soft = max(0.05, many * view.pixel * far / (0.7 * view.mesh));
  let aside = abs(fract(x) - 0.5);
  var stalk = 1.0 - smoothstep(thin - soft, thin + soft, aside);
  if (maize) {
    // A stem, long leaves that rise from it and hang over.
    end = 0.88 + 0.12 * own;
    let turn = fract(y * 4.5 + own + select(0.0, 0.5, fract(x) > 0.5));
    let leaf = 1.0 - smoothstep(0.10, 0.16 + soft, abs(turn - 0.30 - 1.9 * aside + 4.2 * aside * aside) + 0.12 * aside);
    let stem = 1.0 - smoothstep(0.035, 0.05 + soft, aside + 0.02 * y);
    stalk = max(stem, leaf * step(0.12, y) * step(y, 0.86));
  }
  let cover = stalk * (1.0 - smoothstep(end - 0.12, end, y)) * (1.0 - smoothstep(0.75, 1.0, abs(in.local.x))) * smoothstep(0.0, 0.3, y) * smoothstep(0.0, 0.4, in.facing.x);
  if (cover < 0.05) { discard; }
  // Dark between the stalks, light at their ends.
  let color = in.what.xyz * mix(1.0, (0.40 + 1.05 * y) * (0.70 + 0.6 * own) * (1.0 + 0.45 * ear), in.facing.x * in.facing.y);
  return Staged(vec4f(haze(color, (in.world - view.eye) / far, far), cover), vec4f(far, 0.0, 0.0, step(0.8, cover)));
}

/** The barn under its roof: red boards, a dark door, the frame that is left when the sheets have gone. BARN: half its length and width, how high its walls stand, and how much higher the ridge. */
fn barn_red(worn: f32, wood: Surface) -> vec3f {
  // The paint is gone where the wood stands proud.
  let bare = smoothstep(0.58, 0.80, worn + 0.35 * (wood.height - 0.5));
  return mix(vec3f(0.255, 0.042, 0.028) * (0.75 + 0.5 * worn), vec3f(0.19, 0.165, 0.14), 0.75 * bare) * wood.color;
}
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
  var looks = in.facing * select(-1.0, 1.0, outside);
  var color = vec3f(0.33, 0.052, 0.034);
  if (face >= 4) {
    color = vec3f(0.17, 0.125, 0.085);
  } else {
    let gable = face >= 2;
    if (gable && in.local.y > BARN.z + BARN.w * (1.0 - abs(in.local.x) / BARN.y)) { discard; }
    let wood = surface(BOARDS, 1000.0 * in.local.yx, 1000.0 * view.pixel * far / max(0.12, abs(dot(in.facing, way))));
    let worn = noise_at(vec3f(floor(in.local.x / 0.00055) * 0.137, in.local.y * 9.0, 0.7)).x;
    color = barn_red(worn, wood);
    looks = normalize(looks + wood.normal.y * cross(vec3f(0.0, 0.0, 1.0), looks));
    let door = max(abs(in.local.x) - 0.0030, in.local.y - 0.0065);
    if (gable) {
      if (door < 0.0) { color = vec3f(0.018, 0.013, 0.012); }
      else if (door < 0.00035) { color = vec3f(0.55, 0.52, 0.47); }
      let hatch = max(abs(in.local.x) - 0.0014, abs(in.local.y - BARN.z - 0.0018) - 0.0015);
      if (hatch < 0.0) { color = vec3f(0.018, 0.013, 0.012); } else if (hatch < 0.00025) { color = vec3f(0.55, 0.52, 0.47); }
    } else {
      color = vec3f(0.05, 0.036, 0.026);
    }
    if (!outside) { color = vec3f(0.05, 0.036, 0.026) * wood.color; }
  }
  // Little light gets in, and less of the sky's to the foot of a wall than to its eaves.
  color = face_lit(color, looks, way, in.world, 0.8, select(0.35, 0.45 + 0.55 * smoothstep(0.0, 0.004, in.world.z), outside));
  return Staged(vec4f(haze(color, way, far), 1.0), vec4f(far, 0.0, 0.0, 1.0));
}

/** A picture of the size the cloud is followed at, read smoothly (cubic) at a pixel of the whole. */
fn smooth_of(small: texture_2d<f32>, at: vec2f) -> vec4f {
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
    mix(textureSampleLevel(small, smoothly, h, 0.0), textureSampleLevel(small, smoothly, vec2f(l.x, h.y), 0.0), low.x),
    mix(textureSampleLevel(small, smoothly, vec2f(h.x, l.y), 0.0), textureSampleLevel(small, smoothly, l, 0.0), low.x), low.y);
}
/** Colors of a speed, 0 to 100 m/s, or of a fall in pressure, 0 to 100 hPa: from calm to most. */
fn ramp(x: f32) -> vec3f {
  let y = clamp(x, 0.0, 1.0) * 5.0;
  var stops = array(vec3f(0.012, 0.030, 0.085), vec3f(0.020, 0.135, 0.290), vec3f(0.040, 0.380, 0.390), vec3f(0.870, 0.640, 0.130), vec3f(0.860, 0.235, 0.045), vec3f(0.420, 0.020, 0.030));
  let i = min(i32(floor(y)), 4);
  return mix(stops[i], stops[i + 1], y - f32(i));
}
/** What a volume holds, smooth between its cells and true at each (Catmull-Rom), so that no strongest wind is flattened. */
fn true_at(at: vec3f) -> array<vec4f, 2> {
  let size = vec3f(textureDimensions(winds));
  let p = at * size - 0.5;
  let i = floor(p);
  let f = p - i;
  var weights = array(
    f * (-0.5 + f * (1.0 - 0.5 * f)),
    1.0 + f * f * (1.5 * f - 2.5),
    f * (0.5 + f * (2.0 - 1.5 * f)),
    f * f * (0.5 * f - 0.5));
  var wind = vec3f(0.0);
  var pull = 0.0;
  var chill = 0.0;
  for (var n = 0; n < 64; n += 1) {
    let c = vec3i(n & 3, (n >> 2u) & 3, n >> 4u);
    let w = weights[c.x].x * weights[c.y].y * weights[c.z].z;
    let q = clamp(vec3i(i) + c - 1, vec3i(0), vec3i(size) - 1);
    wind += w * textureLoad(winds, q, 0).xyz;
    pull += w * textureLoad(first_swirl, q, 0).w;
    chill += w * textureLoad(second_swirl, q, 0).w;
  }
  return array(vec4f(wind, pull), vec4f(chill, 0.0, 0.0, 0.0));
}
/** Where a line of sight meets the upright cut through the axis, square to the picture: how far along it, and up. */
struct Met { s: f32, z: f32, t: f32 }
fn cut_at(way: vec3f) -> Met {
  let across = normalize(view.right);
  let through = vec3f(-across.y, across.x, 0.0);
  let t = dot(vec3f(view.axis, 0.0) - view.eye, through) / dot(way, through);
  let p = view.eye + t * way;
  return Met(dot(p.xy - view.axis, across.xy), p.z, t);
}
/** The cut's own values at the size the cloud is followed at: speed (or fall of pressure) in 100 m/s (or hPa), how far past its dew point, and how cold. */
@fragment
fn slice_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let met = cut_at(way_to(at.xy / view.marched * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0)));
  if (abs(met.s) > CUT.x + 0.02 || met.z < -0.02 || met.z > CUT.y + 0.02) { return vec4f(0.0); }
  let across = normalize(view.right);
  let p = vec3f(view.axis + met.s * across.xy, max(met.z, 0.0));
  let own = true_at(box_at(p));
  let value = select(0.01 * SPEED * length(own[0].xyz), 0.01 * PRESSURE * own[0].w, view.cut > 1.5);
  return vec4f(value, cloudy(vec3f(p.xy - view.place, p.z), own[0].w), own[1].x, 1.0);
}
/** How near a value of the cut is to one of its lines, by how fast it changes from pixel to pixel. */
fn line_at(value: f32, slope: f32, wide: f32) -> f32 { return 1.0 - smoothstep(wide - 0.7, wide + 0.7, abs(value) / max(slope, 1e-6)); }
/** Wind or pressure as computed, the edge of the cloud, and arrows for the air's way in the cut. */
fn cut_over(color: vec3f, at: vec2f, way: vec3f) -> vec3f {
  let across = normalize(view.right);
  let met = cut_at(way);
  let here = smooth_of(slice, at);
  // Before any branch: a pixel's neighbours must agree on these.
  let slope = fwidth(here);
  let value = here.x;
  let grey = dot(color, vec3f(0.3, 0.5, 0.2));
  let calm = mix(vec3f(grey), color, 0.6) * 0.50;
  let pixel = view.pixel * met.t;
  let frame = min(CUT.x - abs(met.s), CUT.y - met.z);
  if (min(frame, met.z) < 0.0) { return calm; }
  var shown = ramp(value);
  // A line every 20 m/s or hPa.
  let step_off = (fract(value * 5.0 + 0.5) - 0.5) / 5.0;
  shown = mix(shown, vec3f(0.0), 0.45 * line_at(step_off, slope.x, 0.8) * step(0.1, value));
  // Arrows on a mesh of 50 m, longer in faster air.
  let mesh = 0.05;
  let c = (floor(vec2f(met.s, met.z) / mesh) + 0.5) * mesh;
  let own = textureSampleLevel(winds, smoothly, box_at(vec3f(view.axis + c.x * across.xy, c.y)), 0.0).xyz;
  let flow = vec2f(dot(own.xy, across.xy), own.z);
  let much = length(flow);
  if (much > 0.045) {
    let long = min(0.92 * mesh, mesh * (0.22 + 1.05 * much));
    let to = flow / much;
    let q = vec2f(met.s, met.z) - c;
    let x = dot(q, to) + 0.5 * long;
    let y = abs(dot(q, vec2f(-to.y, to.x)));
    let head = 0.26 * mesh;
    let shaft = max(max(-x, x - long + 0.7 * head), y - 0.0008);
    let tip = max(long - head - x, y - 0.36 * (long - x));
    let far = min(shaft, tip) / pixel;
    shown = mix(shown, vec3f(0.0, 0.01, 0.02), 0.40 * (1.0 - smoothstep(0.6, 2.4, far)));
    shown = mix(shown, vec3f(0.95), 0.92 - 0.92 * smoothstep(-0.7, 0.7, far));
  }
  // The edge of the cold air (half of what came down), and that of cloud and funnel.
  if (view.cold > 0.5) { shown = mix(shown, vec3f(0.45, 0.85, 1.0), line_at(here.z - 0.5, slope.z, 1.6)); }
  shown = mix(shown, vec3f(0.0), 0.5 * line_at(here.y, slope.y, 3.0));
  shown = mix(shown, vec3f(1.0), line_at(here.y, slope.y, 1.7));
  return mix(calm, shown, mix(0.55, 1.0, smoothstep(0.0, 0.05, frame)));
}
/** How much the edge of the cloud covers at a pixel of the whole picture: its air once more, close about where it was met. */
fn edge_at(p: vec3f, way: vec3f) -> f32 {
  let stride = 0.006;
  var thick = 0.0;
  let ends = 0.0095 * softly(p);
  for (var n = 0; n < 5; n += 1) { thick += 200.0 * smoothstep(-0.001, ends, air_at(p + (f32(n) - 2.0) * stride * way).inside); }
  return 1.0 - exp(-thick * stride);
}
/**
 * What the cloud, followed at a part of the picture's size, has lost: its sharp edge, and its finest grain. The wind carries
 * the grain as it does the rest, and in the time between two pictures draws it out along its way, as a camera sees it:
 * without that, grain a few metres wide would only flicker in air that goes ten metres from one picture to the next.
 */
fn etched(cloud: vec4f, dust: f32, lies: f32, p: vec3f, way: vec3f) -> vec4f {
  let at = box_at(p);
  let q = vec3f(p.xy - view.place, p.z);
  let moved = textureSampleLevel(first_swirl, smoothly, at, 0.0).xyz;
  let moved_too = textureSampleLevel(second_swirl, smoothly, at, 0.0).xyz;
  let one = q - moved;
  let two = q - moved_too + vec3f(0.37, 0.61, 0.13);
  // Where the air was folded, grain would be pressed into lines, as in marbled paper.
  let beside = vec3f(0.004, 0.004, 0.008);
  let shares = vec2f(view.first, view.second) * (1.0 - smoothstep(vec2f(0.009), vec2f(0.024), vec2f(
    length(textureSampleLevel(first_swirl, smoothly, at + beside, 0.0).xyz - moved),
    length(textureSampleLevel(second_swirl, smoothly, at + beside, 0.0).xyz - moved_too))));
  let high = smoothstep(0.20, 0.36, p.z);
  let drawn = mix(EXPOSED.x, EXPOSED.y, high) * STEP * textureSampleLevel(winds, smoothly, at, 0.0).xyz;
  let toward = SUN * 0.004;
  var here = vec2f(0.0);
  var there = vec2f(0.0);
  for (var n = 0; n < 4; n += 1) {
    let on = (f32(n) - 1.5) / 4.0 * drawn;
    here += shares.x * (noise_at((one + on) * 7.3).yz - 0.5) + shares.y * (noise_at((two + on) * 7.3).yz - 0.5);
    there += shares.x * (noise_at((one + on + toward) * 7.3).yz - 0.5) + shares.y * (noise_at((two + on + toward) * 7.3).yz - 0.5);
  }
  let even = 0.25 * lies * inverseSqrt(view.first * view.first + view.second * view.second);
  here *= even;
  there *= even;
  let relief = clamp(mix(GRAIN.x, GRAIN.y, high) * (0.9 * (here.y - there.y) + 0.6 * (here.x - there.x)) + 0.25 * here.x, -0.22, 0.24);
  var edge = clamp((cloud.w - 0.5) * 1.35 + 0.5 + 0.9 * here.x * cloud.w * (1.0 - cloud.w), 0.0, 1.0);
  let partly = (1.0 - smoothstep(0.05, 0.4, dust)) * smoothstep(0.08, 0.30, cloud.w) * (1.0 - smoothstep(0.55, 0.92, cloud.w));
  if (partly > 0.0) { edge = mix(edge, edge_at(p, way), partly); }
  return vec4f(cloud.xyz / max(cloud.w, 0.02) * edge * (1.0 + relief), edge);
}
/** Cloud over land, a thing before the cloud before it; the finest grain; film. */
@fragment
fn whole_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let behind = textureLoad(stage, vec2i(at.xy), 0).xyz;
  let far = textureLoad(stage_far, vec2i(at.xy), 0).x;
  let some = textureSampleLevel(veil, smoothly, at.xy / view.raster, 0.0).w;
  var cloud = vec4f(0.0);
  if (some > 0.004) { cloud = smooth_of(veil, at.xy); }
  let way = way_to(at.xy / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0));
  var depth = FAR;
  // Before any branch: a pixel's neighbours must agree on it. From one billow to another behind it the depth leaps, and grain
  // cut along such a leap would show as lines.
  let leap = fwidth(textureSampleLevel(veil_far, smoothly, at.xy / view.raster, 0.0).x / max(0.05, some));
  if (cloud.w > 0.02) {
    let met = smooth_of(veil_far, at.xy).xy / cloud.w;
    depth = met.x;
    cloud = etched(cloud, met.y, 1.0 - smoothstep(2.5, 8.0, leap / (view.pixel * depth)), view.eye + depth * way, way);
  }
  let over = smoothstep(-0.03, 0.03, far - depth);
  var color = behind * (1.0 - cloud.w * over) + cloud.xyz * over;
  let place = at.xy / view.raster - 0.5;
  color *= 1.0 - 0.30 * dot(place, place);
  color = developed(color);
  if (view.cut > 0.5) { color = cut_over(color, at.xy, way_to(at.xy / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0))); }
  return vec4f(color, 1.0);
}
/** The finished picture, as often as the screen asks for it. */
@fragment
fn done_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f { return textureLoad(done, vec2i(at.xy), 0); }
