// The plant's parts where they stand (model/plant-parts.ts), and what its core gives: shared by all that is drawn.
struct Plant {
  time: f32, // s
  power: f32, // the core's, 1 at full power
  level: f32, // m, where the water in the vessel ends
  hall: f32, // 0 before the open core, 1 over the whole plant
  spin: f32, // the shaft's angle
  steam: f32, // 1 where water boils in the core
  wanted: f32, // the town's lamps: the share that is wanted, and that of its districts that have current
  fed: f32,
  drawn: vec4f, // m that each group of rods is drawn out
  water_run: f32, // s of full flow so far, round the loop and of steam
  steam_run: f32,
  steam_much: f32, // to the turbine, 1 at full power
  boilers: f32, // the share of its water that the steam generator holds
  boiling: f32, // how much of it turns to steam, also that which passes the turbine
}
@group(0) @binding(0) var<uniform> plant: Plant;
@group(0) @binding(1) var<storage, read> spots: array<vec4f>;
/** Each assembly and height: blue light, the cladding's °C / 1000, steam, damage. */
@group(0) @binding(2) var near_core: texture_3d<f32>;
/** Round the core: blue light close to it, that farther off, light of what is hot, steam. */
@group(0) @binding(3) var round_core: texture_3d<f32>;
@group(0) @binding(4) var smooth_: sampler;
/** What stands still, how far off: nearer is more. */
@group(0) @binding(5) var still_deep: texture_depth_2d;

struct Corner { @location(0) at: vec3f, @location(1) normal: vec4f, @location(2) word: u32 }
struct Seen { @builtin(position) @invariant at: vec4f, @location(0) world: vec3f, @location(1) own: vec3f, @location(2) n: vec3f, @location(3) @interpolate(flat) word: u32 }
struct Part { p: vec3f, n: vec3f }
fn turned_by(p: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(p.x * c + p.z * s, p.y, p.z * c - p.x * s); }
fn part_of(corner: Corner, copy: u32) -> Part {
  let group = (corner.word >> 8u) & 255u;
  if (group == BY_SPINS) {
    let c = cos(plant.spin);
    let s = sin(plant.spin);
    let p = corner.at - SHAFT_AT;
    let n = corner.normal.xyz;
    return Part(SHAFT_AT + vec3f(p.x, p.y * c - p.z * s, p.y * s + p.z * c), vec3f(n.x, n.y * c - n.z * s, n.y * s + n.z * c));
  }
  var from_ = SPOTS_FROM;
  let spot = spots[from_[group] + copy];
  let rods = group == BY_CLUSTERS;
  let turn_ = select(spot.w, ASKEW, rods);
  var p = turned_by(corner.at, turn_) + spot.xyz;
  if (rods) { p.y += plant.drawn[u32(spot.w)]; }
  return Part(p, turned_by(corner.normal.xyz, turn_));
}
@vertex fn solid_vertex(corner: Corner, @builtin(instance_index) copy: u32) -> Seen {
  let part = part_of(corner, copy);
  return Seen(shown_at(part.p), part.p, corner.at, part.n, corner.word);
}
@vertex fn shadow_vertex(corner: Corner, @builtin(instance_index) copy: u32) -> @builtin(position) vec4f {
  return vec4f(shadow_at(part_of(corner, copy).p), 1.0);
}

// ---- The core
/** A place among the assemblies: which one along both sides, and how high in the fuel. */
fn in_core(p: vec3f) -> vec3f {
  let q = turned_by(p, -ASKEW);
  return vec3f(q.x / PITCH + 7.0, (p.y - FUEL_FROM) / (FUEL_TO - FUEL_FROM) * HEIGHTS, q.z / PITCH + 7.0);
}
/** One assembly's own, smooth along its height. */
fn of_assembly(p: vec3f) -> vec4f {
  let at = in_core(p);
  let size = vec3f(textureDimensions(near_core));
  return textureSampleLevel(near_core, smooth_, vec3f(floor(at.x + 0.5) + 1.5, at.y + 1.0, floor(at.z + 0.5) + 1.5) / size, 0.0);
}
fn round_at(p: vec3f) -> vec4f {
  return textureSampleLevel(round_core, smooth_, vec3f(0.5 + 0.5 * p.x / FIELD_ACROSS, (p.y - FIELD_LOW) / (FIELD_HIGH - FIELD_LOW), 0.5 + 0.5 * p.z / FIELD_ACROSS), 0.0);
}
const BLUE = vec3f(0.045, 0.34, 1.0);
const DEEP_BLUE = vec3f(0.006, 0.085, 0.62);
const HOT = vec3f(1.0, 0.30, 0.055);
/** The core's light at a place: in its water by what is around, beyond it by how far the vessel's opening is. */
fn corelight(p: vec3f) -> vec3f {
  let r = length(p.xz);
  let inside = p * vec3f(min(1.0, 2.1 / max(r, 0.01)), 1.0, min(1.0, 2.1 / max(r, 0.01)));
  let at = round_at(vec3f(inside.x, mix(inside.y, clamp(inside.y, 3.4, 6.6), smoothstep(2.1, 4.0, r)), inside.z));
  let beyond = max(0.0, r - 2.1);
  let up = max(0.0, max(p.y - 7.5, 2.5 - p.y));
  let fade = 1.0 / (1.0 + 0.55 * beyond + 0.10 * beyond * beyond) / (1.0 + 0.22 * up * up * step(2.1, r));
  return fade * (BLUE * (1.1 * at.x + 0.9 * at.y) + DEEP_BLUE * 1.6 * at.y + HOT * 11.0 * at.z);
}
/** What a red-hot thing gives, by its temperature in 1000 °C. */
fn glowing(t: f32) -> vec3f {
  // An eye that has got used to it: past 1200 degrees it grows little brighter.
  let k = max(0.0, min(t, 1.2) + 0.28 * (1.0 - exp(-max(0.0, t - 1.2))) - 0.52);
  return vec3f(1.0, 0.03, 0.0) * 1.1 * k * k + vec3f(1.0, 0.34, 0.03) * 1.5 * k * k * k + vec3f(0.8, 0.75, 0.45) * 0.55 * k * k * k * k * k;
}
/** The vessel is round below. */
fn in_vessel(p: vec3f) -> f32 { return smoothstep(0.02, -0.02, length(vec3f(p.x, min(0.0, p.y - 2.36) + max(0.0, p.y - 10.75) / 0.85, p.z)) - WATER_ACROSS); }
/** Where a way through the vessel's water begins and ends, in the way's own lengths. */
fn wet_way(from_: vec3f, way: vec3f, most: f32) -> vec2f {
  let a = dot(way.xz, way.xz);
  let b = dot(from_.xz, way.xz);
  let h = b * b - a * (dot(from_.xz, from_.xz) - WATER_ACROSS * WATER_ACROSS);
  if (h <= 0.0) { return vec2f(0.0); }
  var t = vec2f(-b - sqrt(h), -b + sqrt(h)) / a;
  let high = (plant.level - from_.y) / way.y;
  // The eye is over the water or beside it; its way may go up or down.
  if (way.y < 0.0) { t.x = max(t.x, high); } else { t.y = min(t.y, high); }
  // Down to the vessel's lowest place.
  if (way.y < 0.0) { t.y = min(t.y, (0.18 - from_.y) / way.y); }
  t.y = min(t.y, most);
  if (t.y <= t.x) { return vec2f(0.0); }
  return t;
}
/** What is left of a light behind the water, and what the water adds. `steps` as fine as it is seen. */
fn through_water(behind: vec3f, from_: vec3f, way: vec3f, most: f32, steps: i32) -> vec3f {
  let t = wet_way(from_, way, most);
  if (t.y <= t.x) { return behind; }
  let long = length(way);
  let step_ = (t.y - t.x) / f32(steps);
  let each = step_ * long;
  var left = vec3f(1.0);
  var added = vec3f(0.0);
  for (var k = 0; k < steps; k++) {
    let p = from_ + way * (t.x + (f32(k) + 0.5) * step_);
    let at = round_at(p);
    var thick = vec3f(0.30, 0.075, 0.042);
    var light = BLUE * (0.20 * at.x + 0.13 * at.y) + DEEP_BLUE * 0.75 * at.y + vec3f(0.0035, 0.012, 0.016) * (0.8 + 0.2 * plant.hall);
    if (plant.steam > 0.0) {
      let foam = 0.7 * at.w * plant.steam;
      thick += vec3f(2.4 * foam);
      light += foam * (vec3f(0.30, 0.34, 0.36) + 5.0 * HOT * at.z + BLUE * 2.0 * at.y);
      light += HOT * 0.35 * at.z;
    }
    let there = in_vessel(p);
    let passes = exp(-thick * each * there);
    added += left * light * each * there;
    left *= passes;
  }
  return behind * left + added;
}
