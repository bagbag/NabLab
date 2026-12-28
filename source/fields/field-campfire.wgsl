// After field-air.wgsl and countryside.wgsl: a campfire on the shore of a lake at dusk, seen by someone who sits 4 m from it.
// A world unit is 2 m. What stands still (campfire_backdrop) is drawn once and kept; alpha says how much light of the fire it
// sends back. The flames are the solver's heat, air.words.x its first word: 1 is 900 K above the evening air. How brightly the
// fire lights the shore follows from all the heat there is (campfire_soft).
// things[0] to [2]: the logs, their middle, turn and half their thickness, 0 without one. things[3]: half their lengths.

const CAMP_EYE = 0.80; // metres that the eye is over the ground
const CAMP_BACK = 4.0; // to the fire
const CAMP_FIRE = vec3f(1.0, 0.40, 0.12);
const CAMP_USUAL = 0.037; // all the heat of the fire as the scene opens, as in model/fire-sound.ts
const CAMP_SHORE = 15.0; // metres to the water, and to the far shore
const CAMP_FAR = 170.0;

fn camp_at(world: vec2f) -> vec2f {
  return 2.0 * vec2f(world.x - 0.5, air.ground - world.y);
}
// The afterglow low at the left, a clear sky that is already dark above it. `up` is over the horizon.
fn camp_sky(x: f32, up: f32) -> vec3f {
  let side = 0.40 + 0.60 * exp(-pow((x + 0.85) / 1.0, 2.0));
  var colour = mix(vec3f(0.075, 0.125, 0.205), vec3f(0.012, 0.027, 0.070), smoothstep(0.0, 1.5, up));
  colour += side * (vec3f(0.52, 0.190, 0.060) * exp(-up / 0.30) + vec3f(0.135, 0.078, 0.055) * exp(-up / 0.50));
  let thin = country_octaves(vec2f(x / 0.9 + 0.5 * up, up / 0.055));
  return mix(colour, 0.55 * colour + side * vec3f(0.150, 0.062, 0.050) * exp(-up / 0.5), 0.75 * smoothstep(0.52, 0.72, thin) * smoothstep(0.05, 0.25, up));
}
// The far shore: two ridges and a dark wood, whose tops stand against the sky.
fn camp_far(x: f32, up: f32, soft: f32) -> vec3f {
  var colour = camp_sky(x, up);
  for (var k = 0; k < 2; k++) {
    let near = f32(k);
    let tall = vec2f(0.17, 0.10)[k] + vec2f(0.30, 0.19)[k] * country_octaves(vec2f(x / vec2f(1.5, 0.9)[k] + 5.0 + 4.0 * near, 3.0)) + 0.008 * country_octaves(vec2f(x / 0.018, 8.0));
    colour = mix(colour, mix(vec3f(0.050, 0.066, 0.088), vec3f(0.028, 0.042, 0.056), near) + vec3f(0.050, 0.020, 0.012) * exp(-up / 0.10) * exp(-pow((x + 1.1) / 1.0, 2.0)), smoothstep(-soft, soft, tall - up));
  }
  // Firs of some 15 m: each a spire of its own.
  let lane = x / 0.052;
  var wood = 0.0;
  for (var k = -1.0; k < 2.0; k += 1.0) {
    let tree = floor(lane) + k;
    let high = 0.17 + 0.17 * country_hash(vec2f(tree, 4.0)) + 0.07 * country_noise(vec2f(tree / 9.0, 2.0));
    let off = abs(lane - tree - 0.5 - 0.5 * (country_hash(vec2f(tree, 9.0)) - 0.5));
    let bough = 0.72 + 0.28 * abs(fract(up / 0.021 + country_hash(vec2f(tree, 2.0))) - 0.5) * 2.0;
    wood = max(wood, smoothstep(-soft, soft, (high - up) - off * 0.26 / bough));
  }
  wood = max(wood, smoothstep(-soft, soft, 0.10 + 0.05 * country_noise(vec2f(x / 0.11, 5.0)) - up));
  // Mist lies on the water before it.
  return mix(mix(colour, vec3f(0.0095, 0.0150, 0.0175) + 0.010 * country_octaves(vec2f(x, up) / 0.03), wood), vec3f(0.095, 0.082, 0.088), 0.55 * exp(-up / 0.030));
}
// How much of the fire's light gets to a place: to the right, up and back from it in metres, and how it is turned to it.
fn camp_reach(place: vec3f, lean: vec3f) -> f32 {
  let way = vec3f(0.0, 0.42, 0.0) - place;
  let far2 = dot(way, way);
  return max(0.0, dot(lean, way) / sqrt(far2)) / (0.22 + 0.42 * far2);
}

struct Lit { colour: vec3f, fire: f32 }
fn camp_put(under: Lit, what: Stand, place: vec3f) -> Lit {
  let lean = vec3f(what.lean, -sqrt(max(0.0, 1.0 - dot(what.lean, what.lean))));
  let dusk = what.colour * (vec3f(0.105, 0.150, 0.235) * (0.75 + 0.45 * what.lean.y) + vec3f(0.30, 0.12, 0.05) * max(0.0, dot(lean, vec3f(-0.80, 0.18, 0.57))));
  let fire = dot(what.colour, vec3f(0.55, 0.38, 0.07)) * (camp_reach(place, lean) + 0.10 / (1.0 + dot(place, place)));
  return Lit(mix(under.colour, dusk, what.cover), mix(under.fire, fire, what.cover));
}
// The shore: gravel round the fire, grass further off and at the sides.
fn camp_ground(p: vec2f, dot_: f32) -> Lit {
  let s = (CAMP_EYE - p.y) / CAMP_EYE;
  let at = vec2f(p.x / s, CAMP_BACK / s); // to the right, and from the eye
  let off = vec2f(at.x, at.y - CAMP_BACK);
  let bare = 1.0 - smoothstep(-0.25, 0.35, length(off * vec2f(0.62, 0.55)) - 1.25 - 0.9 * (country_noise(at / 0.55) - 0.5));
  var what = stand_over(stand_none(), mix(vec3f(0.085, 0.080, 0.036), vec3f(0.155, 0.128, 0.100), bare) * (0.55 + 0.9 * mix(country_octaves(at / vec2f(0.045, 0.11)), country_octaves(at / vec2f(0.45, 1.3)), smoothstep(0.010, 0.05, dot_ / (s * s)))), vec2f(0.0, 0.97), 0.0, 1.0);
  // Ash and soot under the logs.
  let burnt = exp(-dot(off * vec2f(1.0, 1.25), off * vec2f(1.0, 1.25)) / 0.30);
  what.colour = mix(what.colour, vec3f(0.075, 0.070, 0.068) * (0.5 + 0.9 * country_octaves(at / vec2f(0.02, 0.05))), burnt);
  // Pebbles in two sizes, half in the ground.
  for (var k = 0; k < 2; k++) {
    let size = vec2f(0.15, 0.062)[k];
    let q = vec2f(at.x / size, at.y / size);
    let id = floor(q);
    let own = country_hash(id + 31.0 * f32(k));
    let d = (q - id - 0.5 - 0.35 * (vec2f(country_hash(id + 5.0), country_hash(id + 8.0)) - 0.5)) / (0.17 + 0.25 * own);
    let there = step(own, mix(0.10, vec2f(0.55, 0.36)[k], bare)) * (1.0 - burnt);
    let round_ = clamp(vec2f(d.x, -d.y), vec2f(-0.68), vec2f(0.68));
    what = stand_over(what, mix(vec3f(0.17, 0.165, 0.160), vec3f(0.235, 0.195, 0.150), country_hash(id + 12.0)) * (0.6 + 0.7 * country_noise(at / 0.012)), vec2f(round_.x, 0.62 + 0.25 * round_.y), 0.0, there * smoothstep(1.0 + 3.0 * dot_ / (s * size), 1.0 - 3.0 * dot_ / (s * size), dot(d, d)));
  }
  // Blades of grass stand up in tufts, darker at their feet.
  for (var k = 0; k < 5; k++) {
    // Rows of tufts a fifth of the way further each, and none of them straight.
    let row = floor(log(at.y) / 0.055) + 2.0 - f32(k);
    let z = exp((row + 0.5) * 0.055) * (1.0 + 0.045 * (country_noise(vec2f(at.x / 0.4, row)) - 0.5));
    let t = CAMP_BACK / z;
    let stem = vec2f(p.x, p.y - CAMP_EYE * (1.0 - t)) / t;
    let tuft = smoothstep(0.42, 0.75, country_noise(vec2f(stem.x / 0.33, 3.0 * row))) * smoothstep(0.9, 1.5, length(vec2f(0.62 * stem.x, 0.55 * (z - CAMP_BACK))) + 0.4 * (country_noise(vec2f(stem.x, z) / 0.55) - 0.5));
    let bent = stem.x + 0.9 * stem.y * (country_noise(vec2f(stem.x / 0.09, row)) - 0.5);
    let blade = tuft * 0.21 * (0.25 + country_noise(vec2f(bent / 0.013, row))) * (1.0 - 1.5 * abs(fract(bent / 0.012) - 0.5));
    if (stem.y < blade && stem.y > 0.0) {
      what = stand_over(what, mix(vec3f(0.050, 0.056, 0.020), vec3f(0.200, 0.190, 0.082), clamp(stem.y / 0.13, 0.0, 1.0)), vec2f(-0.35 * sign(stem.x), 0.4), 0.0, smoothstep(0.0, 1.4 * dot_ / t, blade - stem.y) * smoothstep(12.0, 8.0, z));
    }
  }
  return camp_put(Lit(vec3f(0.0), 0.0), what, vec3f(off.x, 0.0, off.y));
}
// A pine by itself: `at` is from its foot.
fn camp_pine(at: vec2f, high: f32, seed: f32, dot_: f32) -> Stand {
  let v = at.y / high;
  if (v > 1.0 || abs(at.x) > 0.26 * high || v < -0.01) {
    return stand_none();
  }
  let bark = country_octaves(at * vec2f(9.0, 2.2) + seed);
  let trunk = 0.017 * high * (1.0 - 0.9 * v) + 0.01 * high * exp(-v / 0.015);
  var tree = stand_over(stand_none(), vec3f(0.115, 0.080, 0.060) * (0.4 + 1.1 * bark), vec2f(clamp(at.x / trunk, -0.9, 0.9), 0.0), 0.0, country_cover(abs(at.x) - trunk, dot_));
  // Boughs in tiers that hang a little, with needles at their ends.
  for (var k = 0; k < 2; k++) {
    let tier = floor(v * 17.0 + 0.5 * f32(k)) - 0.5 * f32(k);
    let w = v * 17.0 - tier;
    let side = step(0.0, at.x);
    let own = country_hash(vec2f(tier * 2.0 + side, seed));
    let reach = 0.215 * high * pow(max(1.0 - (tier + 0.4) / 17.0, 0.0), 0.85) * (0.55 + 0.6 * own) * smoothstep(0.10, 0.24, v + 0.05 * own);
    let along = abs(at.x) / max(reach, 0.01);
    let hang = w - 0.62 + 0.34 * along * along;
    let needles = country_octaves(vec2f(at.x * 11.0, at.y * 17.0) + seed) - 0.42;
    let depth = 0.25 * (1.0 - along) + 0.07 - 1.4 * max(along - 0.8, 0.0) - abs(hang) + 0.66 * needles;
    let cover = smoothstep(-0.05, 0.10, depth) * smoothstep(0.0, 0.15, w) * smoothstep(1.0, 0.85, w) * smoothstep(0.002, 0.025, reach / high);
    tree = stand_over(tree, vec3f(0.036, 0.056, 0.027) * (0.35 + 1.5 * smoothstep(0.0, 0.4, depth)), vec2f(clamp(0.7 * sign(at.x) * along, -0.7, 0.7), clamp(-0.9 * hang, -0.5, 0.6)), 0.0, cover);
  }
  return tree;
}
// A ridge tent of 1.35 m, its door towards the fire. `at` is from the middle of its foot.
fn camp_tent(at: vec2f, dot_: f32) -> Stand {
  var tent = stand_none();
  if (abs(at.x - 0.3) > 1.9 || at.y > 1.5 || at.y < -0.05) {
    return tent;
  }
  let weave = 0.88 + 0.24 * country_octaves(at / vec2f(0.11, 0.35));
  let canvas = vec3f(0.36, 0.315, 0.215) * weave;
  // The front is an even triangle at the left; the long side runs back from it to the right.
  let v = clamp(at.y / 1.35, 0.0, 1.0);
  let sag = 0.045 * sin(3.14159 * clamp((at.x + 0.35) / 1.75, 0.0, 1.0));
  let fold = 0.10 * sin(9.0 * at.x + 3.0 * v) * (1.0 - v);
  let wall = max(max(-(at.x + 0.35), at.x - mix(1.72, 1.38, v)), at.y - 1.35 + sag + 0.10 * clamp((at.x + 0.35) / 1.75, 0.0, 1.0));
  tent = stand_over(tent, canvas * 0.82, vec2f(0.30 + fold, 0.62), 0.0, country_cover(wall, dot_));
  let q = at.x + 0.35;
  let front = (abs(q) - 0.80 * (1.0 - v) - 0.012 * sin(6.0 * v)) * 0.86;
  tent = stand_over(tent, canvas, vec2f(-0.55 + 0.35 * fold, 0.10), 0.0, country_cover(max(front, at.y - 1.35), dot_));
  // One flap is tied back.
  let open = (abs(q + 0.03) - 0.40 * (1.0 - at.y / 1.16)) * 0.9;
  tent = stand_over(tent, vec3f(0.022, 0.018, 0.015), vec2f(0.0), 0.0, country_cover(max(open, at.y - 1.16), dot_));
  tent = stand_over(tent, canvas * 1.12, vec2f(-0.70, 0.15), 0.0, country_cover(max(abs(q + 0.36 - 0.30 * v) - 0.075 * (1.05 - v), max(at.y - 1.1, front)), dot_));
  tent = stand_over(tent, vec3f(0.19, 0.155, 0.10), vec2f(0.0, 0.3), 0.0, country_cover(max(abs(front + 0.012) - 0.010, at.y - 1.35), dot_));
  tent.cover *= smoothstep(-dot_, dot_, at.y - 0.012 * country_noise(vec2f(at.x / 0.06, 1.0)));
  return tent;
}
fn camp_stone(p: vec2f, half_: vec2f, seed: f32, dot_: f32) -> Stand {
  let q = p / half_;
  let bumps = 0.22 * (country_noise(1.7 * q + seed) - 0.5) + 0.06 * (country_octaves(5.0 * q + seed) - 0.5);
  let grain = country_octaves(p / 0.012 + seed);
  let depth = 1.0 - length(q * vec2f(1.0, select(1.35, 1.0, q.y > 0.0))) + bumps;
  let lean = clamp(q * 0.85 + 0.9 * (country_noise(2.6 * q + seed + 3.0) - 0.5), vec2f(-0.68), vec2f(0.68));
  return Stand(mix(vec3f(0.155, 0.150, 0.148), vec3f(0.205, 0.175, 0.145), fract(3.7 * seed)) * (0.5 + 1.0 * grain), lean, 0.0, smoothstep(-dot_ / half_.y, dot_ / half_.y, depth));
}

@fragment
fn campfire_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.shrink);
  let dot_ = 1.5 * length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.shrink) - world);
  let p = camp_at(world);
  let up = p.y - CAMP_EYE;
  var seen = Lit(vec3f(0.0), 0.0);
  if (up >= 0.0) {
    seen.colour = camp_far(p.x, up, dot_);
    // The first stars.
    let q = p / 0.075;
    let id = floor(q);
    let star = length(q - id - 0.2 - 0.6 * vec2f(country_hash(id), country_hash(id + 7.0))) * 0.075;
    seen.colour += vec3f(0.36, 0.39, 0.44) * step(0.90, country_hash(id + 3.0)) * country_hash(id + 15.0) * smoothstep(0.5, 1.1, up) * exp(-star * star / max(2.5e-6, 0.3 * dot_ * dot_));
  } else {
    let s = -up / CAMP_EYE;
    let away = CAMP_BACK / s;
    let bay = CAMP_SHORE + 1.6 * (country_noise(vec2f(p.x / s / 5.0, 2.0)) - 0.5);
    if (away > bay) {
      // The lake is still: it holds the far shore and the sky, broken by a breath of wind.
      let calm = country_octaves(vec2f(p.x / s / 2.6, away / 1.1));
      let breeze = smoothstep(0.55, 0.75, country_noise(vec2f(p.x / s / 26.0, away / 9.0)));
      let deep = max(-up - 0.8 * CAMP_BACK / CAMP_FAR, 0.0);
      let mirrored = camp_far(p.x + 0.010 * (calm - 0.5), deep * 1.02 + (0.040 + 0.10 * breeze) * (calm - 0.42) * smoothstep(0.0, 0.05, deep), dot_ + 0.004);
      seen.colour = mix(mirrored * vec3f(0.74, 0.80, 0.84), vec3f(0.060, 0.075, 0.105), 0.30 * breeze);
      seen.colour = mix(seen.colour, vec3f(0.095, 0.082, 0.088), 0.40 * exp(-deep / 0.012));
      // The fire's light runs towards the eye on it.
      seen.fire = 0.030 * exp(-pow(p.x / 0.16, 2.0)) * smoothstep(0.45, 0.75, calm);
    } else {
      seen = camp_ground(p, dot_);
      let wet = smoothstep(bay - 0.9, bay, away);
      seen.colour = mix(seen.colour, 0.30 * camp_sky(p.x, 0.12), 0.4 * wet);
      seen.fire *= 1.0 - 0.7 * wet;
    }
  }
  // Pines at the shore on both sides, then the tent.
  for (var k = 0; k < 5; k++) {
    let tree = array<vec4f, 5>(vec4f(-5.9, 13.4, 9.5, 1.0), vec4f(5.4, 12.8, 8.0, 5.0), vec4f(-4.6, 11.0, 7.4, 2.0), vec4f(6.3, 11.2, 9.5, 3.0), vec4f(-4.95, 8.6, 9.0, 4.0))[k];
    let s = CAMP_BACK / tree.y;
    let at = vec2f(p.x / s - tree.x, (p.y - CAMP_EYE * (1.0 - s)) / s);
    let what = camp_pine(at, tree.z, 13.0 * tree.w, dot_ / s);
    if (what.cover > 0.0) {
      seen = camp_put(seen, what, vec3f(tree.x + at.x, at.y, tree.y - CAMP_BACK));
    }
  }
  let s = CAMP_BACK / 7.6;
  let at = vec2f(p.x / s - 2.95, (p.y - CAMP_EYE * (1.0 - s)) / s);
  if (at.y > -0.25 && at.y < 0.0 && abs(at.x - 0.4) < 1.6) {
    seen.colour *= 1.0 - 0.45 * smoothstep(-0.25, 0.0, at.y);
  }
  seen = camp_put(seen, camp_tent(at, dot_ / s), vec3f(2.95 + at.x, at.y, 3.6));
  // Stones in a ring round the fire, from the back to the front.
  for (var k = 0; k < 15; k++) {
    let turn = 1.5708 + 3.14159 * (f32(k) + 0.5) / 15.0 * select(1.0, -1.0, k % 2 == 1);
    let own = country_hash(vec2f(f32(k), 3.0));
    let place = vec2f((0.70 + 0.05 * own) * cos(turn), 0.52 * sin(turn));
    let t = CAMP_BACK / (CAMP_BACK + place.y);
    let half_ = vec2f(0.085 + 0.045 * own, 0.060 + 0.022 * country_hash(vec2f(f32(k), 8.0)));
    let q = p / t - vec2f(place.x, CAMP_EYE * (1.0 / t - 1.0) + 0.6 * half_.y);
    if (abs(q.x) < 1.5 * half_.x && abs(q.y) < 1.6 * half_.y) {
      seen = camp_put(seen, camp_stone(q, half_, f32(k) + 0.37, dot_ / t), vec3f(place.x + q.x, q.y + 0.05, place.y));
    }
  }
  return vec4f(max(seen.colour, vec3f(0.0)), seen.fire);
}

@fragment
fn campfire_gather(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = vec2u(pixel.xy);
  return vec4f(airWords[air.words.x + at.y * u32(air.x.w) + at.x], 0.0, 0.0, 1.0);
}
// How hot the air is on average, texel by texel.
@fragment
fn campfire_light(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  var sum = 0.0;
  for (var k = 0; k < 64; k++) {
    let at = vec2i(floor(pixel.xy)) * 32 + 4 * vec2i(k % 8, k / 8) + 2;
    if (at.x < i32(air.x.w) && at.y < i32(air.y.w)) { sum += max(textureLoad(airState, at, 0).x, 0.0); }
  }
  return vec4f(sum / 64.0, 0.0, 0.0, 1.0);
}
// That, spread as the glow round the flames; alpha is all the heat over that of the fire as it opens.
@fragment
fn campfire_soft(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(airState));
  let own = vec2i(pixel.xy);
  var glow = 0.0;
  var all_ = 0.0;
  for (var k = 0; k < size.x * size.y; k++) {
    let at = vec2i(k % size.x, k / size.x);
    let heat = textureLoad(airState, at, 0).x;
    let off = vec2f(at - own);
    all_ += heat;
    glow += heat * 0.06 * exp(-dot(off, off) / 5.0);
  }
  let texel = 32.0 / length(air.x.xy);
  return vec4f(glow, 0.0, 0.0, all_ * texel * texel / CAMP_USUAL);
}

// A log with its bark, burnt where the fire sits. `at` is from its middle, along it and up.
fn camp_log(at: vec2f, half_: vec2f, seed: f32, dot_: f32) -> Stand {
  let v = clamp(at.y / half_.y, -0.98, 0.98);
  let bark = country_octaves(vec2f(at.x / 0.050, asin(v) * 1.9) + seed);
  let ridge = country_octaves(vec2f(at.x / 0.050, asin(v) * 1.9 + 0.35) + seed);
  let burnt = smoothstep(0.92, 0.45, abs(at.x) / half_.x + 0.35 * (country_noise(at / 0.05 + seed) - 0.5));
  let edge = 0.10 * half_.y * (country_noise(vec2f(at.x / 0.03, sign(at.y) + seed)) - 0.5);
  var log = stand_over(stand_none(), mix(vec3f(0.185, 0.125, 0.082), vec3f(0.034, 0.031, 0.031), burnt) * (0.35 + 1.25 * bark), vec2f(0.0, clamp(0.95 * v + 1.6 * (bark - ridge), -0.95, 0.95)), 0.0,
    country_cover(max(abs(at.x) - half_.x, abs(at.y) - half_.y + edge), dot_));
  // Its sawn end.
  let end = vec2f((at.x - half_.x) / (0.42 * half_.y), at.y / half_.y);
  let rings = 0.80 + 0.20 * sin(24.0 * length(end + 0.08) + 2.0 * country_noise(at / 0.02));
  log = stand_over(log, vec3f(0.40, 0.285, 0.165) * rings * (0.7 + 0.5 * country_octaves(at / 0.012)), vec2f(0.55, 0.12), 0.0, country_cover((length(end) - 0.97) * 0.5 * half_.y, dot_));
  return log;
}

// Hot gas and its soot shine by their heat: thin and red at the edge of a flame, yellow within.
fn camp_flame(heat: f32) -> vec3f {
  let a = smoothstep(0.03, 0.42, heat);
  let b = smoothstep(0.20, 0.80, heat);
  let c = smoothstep(0.50, 1.05, heat);
  return vec3f(1.15, 0.26, 0.030) * pow(a, 1.5) + vec3f(0.62, 0.66, 0.10) * b * b + vec3f(0.12, 0.34, 0.34) * c * c;
}

@fragment
fn campfire_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = 1.5 * length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let p = camp_at(world);
  let cell = air_cell(world);
  let inside_ = all(cell > vec2f(-0.5)) && cell.x < air.x.w && cell.y < air.y.w;
  var heat = 0.0;
  var bend = vec2f(0.0);
  if (inside_ && abs(p.x) < 1.9) {
    let own = air_smooth(airState, cell).x;
    heat = max(own, 0.0);
    // Hot air bends what one sees through it.
    if (own > -0.45) {
      bend = vec2f(air_smooth(airState, cell + vec2f(1.5, 0.0)).x, air_smooth(airState, cell + vec2f(0.0, 1.5)).x) - own;
    }
  }
  let light = textureSampleLevel(airLight, airLinear, (cell + 0.5) / (32.0 * vec2f(textureDimensions(airLight))), 0.0);
  let fire = pow(max(light.a, 0.0), 0.8);
  let kept = textureSampleLevel(airBackdrop, airLinear, (pixel.xy + 0.010 * bend / dot_) / view.transform1.yz, 0.0);
  let own = mix(vec3f(1.0), kept.rgb / max(dot(kept.rgb, vec3f(0.3, 0.5, 0.2)), 1e-4), 0.35);
  var colour = kept.rgb + 2.1 * kept.a * fire * CAMP_FIRE * own;
  var over = 1.0;
  for (var k = 0; k < 3; k++) {
    let log = air.things[k];
    let half_ = 2.0 * vec2f(air.things[3][k], log.w);
    let off = 2.0 * (world - log.xy);
    let c = cos(log.z);
    let s = sin(log.z);
    let at = vec2f(c * off.x + s * off.y, s * off.x - c * off.y);
    if (log.w <= 0.0 || abs(at.x) > half_.x + half_.y || abs(at.y) > 1.2 * half_.y) {
      continue;
    }
    let what = camp_log(at, half_, 7.0 * f32(k) + 1.0, dot_);
    let lean = vec2f(c * what.lean.x - s * what.lean.y, c * what.lean.y + s * what.lean.x);
    let near = exp(-dot(p - vec2f(0.0, 0.2), p - vec2f(0.0, 0.2)) / 0.45);
    // Embers in the cracks of what burns, brighter where the solver's heat is, and breathing slowly.
    let crack = country_octaves(at / vec2f(0.030, 0.017) + 9.0 * f32(k));
    let ember = smoothstep(0.50, 0.30, crack) * smoothstep(0.05, 0.45, heat) * (0.75 + 0.25 * sin(1.7 * air.time + 40.0 * country_noise(at / 0.09)));
    let shown = what.colour * (vec3f(0.105, 0.150, 0.235) * (0.8 + 0.4 * lean.y) + 2.6 * fire * CAMP_FIRE * near * (0.18 + max(0.0, 0.25 + 0.85 * lean.y))) + vec3f(1.45, 0.30, 0.035) * ember;
    colour = mix(colour, shown, what.cover);
    over = mix(over, 0.42, what.cover);
  }
  let t = smoothstep(0.05, 0.5, heat) * over;
  colour = colour * (1.0 - 0.55 * t) + camp_flame(heat) * over + vec3f(0.62, 0.22, 0.055) * light.x;
  // A few sparks fly up from the logs; they are only drawn.
  for (var k = 0; k < 9; k++) {
    let n = f32(k);
    let life = 2.1 + 1.7 * country_hash(vec2f(n, 1.0));
    let beat = air.time / life + country_hash(vec2f(n, 2.0));
    let turn = floor(beat);
    let age = fract(beat) * life;
    let from_ = vec2f(0.75 * (country_hash(vec2f(n, 5.0 + turn)) - 0.5), 0.16);
    let way = from_ + vec2f(0.16 * age * (country_hash(vec2f(n, 9.0 + turn)) - 0.4) + 0.030 * sin(4.0 * age + n), 0.72 * age - 0.055 * age * age);
    let gap = p - way;
    let along = vec2f(gap.x, gap.y * 0.35);
    colour += vec3f(1.5, 0.52, 0.12) * min(fire, 1.4) * step(0.35, country_hash(vec2f(n, 13.0 + turn))) * exp(-dot(along, along) / max(3.0e-6, 0.6 * dot_ * dot_)) * smoothstep(0.0, 0.1, age) * smoothstep(0.75 * life, 0.35 * life, age);
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
