// After field-blast.wgsl, countryside.wgsl and surfaces.wgsl: where the charge of Blast wave goes off, in true proportions,
// seen in one-point perspective. The air is computed in one upright plane. The eye looks straight at that plane, so what lies
// in it is where the view has it, and the house and the wall begin in it and run back from it. Lengths are metres: right of
// the eye, over the ground, behind the plane. things[0] and [1] are the wall and the house, things[3] the charge's place and
// 1 while it waits.
//
// From model/gas-blast-scene.ts come PLACE_METRES in a world unit, PLACE_EYE (the world's x, metres over the ground and before
// the plane) and how far the house and the wall run back, PLACE_HOUSE_LONG and PLACE_WALL_LONG.
//
// Drawn once for a view, before any light of the blast: rgb is the light, alpha is 4 times the kind of face plus how
// brightly it is lit, from which `place_fire` works out what the fire adds.

const PLACE_SUN = normalize(vec3f(0.70, 0.40, -0.66)); // low on the right behind the eye
const PLACE_SUNLIGHT = vec3f(2.75, 1.80, 0.98);
// Kinds of faces, by which their place is found again.
const PLACE_GROUND = 1.0;
const PLACE_FRONT = 2.0;
const PLACE_HOUSE_SIDE = 3.0;
const PLACE_WALL_SIDE = 4.0;
const PLACE_ROOF = 5.0;

fn place_at(world: vec2f) -> vec2f { return vec2f(world.x - PLACE_EYE.x, air.ground - world.y) * PLACE_METRES; }
fn place_eye() -> vec3f { return vec3f(0.0, PLACE_EYE.y, -PLACE_EYE.z); }
/** The middle of a box's foot, its half width and its height. */
fn place_box(thing: vec4f) -> vec3f { return vec3f((thing.x - PLACE_EYE.x) * PLACE_METRES, thing.z * PLACE_METRES, (air.ground - thing.y + thing.w) * PLACE_METRES); }

/** A picture's tone: shade keeps its steps, and what is bright runs out softly under white. */
fn place_tone(light: vec3f) -> vec3f {
  let x = 1.12 * max(light, vec3f(0.0));
  let y = x * (x + 0.012) / (x + 0.032);
  let bright = dot(y, vec3f(0.30, 0.59, 0.11));
  let pale = mix(y, vec3f(bright), 0.30 * smoothstep(1.2, 5.0, bright));
  return pale * (1.0 + pale / 14.0) / (1.0 + 0.62 * pale);
}

fn place_sky_light(n: vec3f) -> vec3f {
  let up = 0.5 + 0.5 * n.y;
  let back = max(0.0, 0.5 + 0.5 * dot(n, normalize(vec3f(0.6, 0.15, -0.75))));
  return vec3f(0.20, 0.26, 0.37) * (0.25 + 0.75 * up) + vec3f(0.40, 0.31, 0.24) * back * back + vec3f(0.085, 0.066, 0.034) * (1.0 - up);
}

// The boxes that stand there: middle, half sizes, turn about the line of sight.
struct Hit { t: f32, n: vec3f, own: vec3f, half_: vec3f, id: i32 }
var<private> place_hit: Hit;
fn place_try(eye: vec3f, way: vec3f, middle: vec3f, half_: vec3f, turn: f32, id: i32) {
  let c = cos(turn);
  let s = sin(turn);
  let from_ = eye - middle;
  let o = vec3f(c * from_.x + s * from_.y, c * from_.y - s * from_.x, from_.z);
  let e = vec3f(c * way.x + s * way.y, c * way.y - s * way.x, way.z);
  let d = select(e, vec3f(1e-6), abs(e) < vec3f(1e-6));
  let a = (-half_ - o) / d;
  let b = (half_ - o) / d;
  let near = min(a, b);
  let far = max(a, b);
  let enters = max(near.x, max(near.y, near.z));
  let leaves = min(far.x, min(far.y, far.z));
  if (enters > leaves || enters < 0.0 || enters >= place_hit.t) { return; }
  var n = vec3f(0.0, 0.0, -sign(d.z));
  if (near.x == enters) { n = vec3f(-sign(d.x), 0.0, 0.0); }
  else if (near.y == enters) { n = vec3f(0.0, -sign(d.y), 0.0); }
  place_hit = Hit(enters, vec3f(c * n.x - s * n.y, s * n.x + c * n.y, n.z), o + enters * d, half_, id);
}
const HOUSE = 1;
const GABLE = 2;
const ROOF = 3;
const CHIMNEY = 4;
const PLINTH = 5;
const WALL = 6;
const COPING = 7;
const FOOTING = 8;
const VERGE = 9;
const GUTTER = 10;
fn place_solids(eye: vec3f, way: vec3f) {
  let house = place_box(air.things[1]);
  if (house.y > 0.0) {
    let deep = 0.5 * PLACE_HOUSE_LONG;
    place_try(eye, way, vec3f(house.x, 0.5 * house.z, deep), vec3f(house.y, 0.5 * house.z, deep), 0.0, HOUSE);
    place_try(eye, way, vec3f(house.x, 0.26, deep), vec3f(house.y + 0.09, 0.26, deep + 0.09), 0.0, PLINTH);
    place_try(eye, way, vec3f(house.x, 0.08, -0.55), vec3f(0.95, 0.08, 0.55), 0.0, PLINTH);
    // The gable's triangle, in the plane.
    let t = -eye.z / way.z;
    let p = eye + t * way;
    if (t > 0.0 && t < place_hit.t && p.y > house.z && p.y - house.z < house.y - abs(p.x - house.x)) {
      place_hit = Hit(t, vec3f(0.0, 0.0, -1.0), vec3f(p.x - house.x, p.y - 0.5 * house.z, -deep), vec3f(house.y, 0.5 * house.z, deep), GABLE);
    }
    // Two slabs of rafters and tiles at 45 degrees, which reach past the walls, with a board along their edge.
    let long = 0.7071 * house.y + 0.34;
    for (var k = -1.0; k < 2.0; k += 2.0) {
      let middle = vec3f(house.x + k * (0.5 * house.y + 0.13), house.z + 0.5 * house.y + 0.05, deep);
      place_try(eye, way, middle + vec3f(0.0, 0.10, 0.0), vec3f(long, 0.075, deep + 0.36), -k * 0.785398, ROOF);
      place_try(eye, way, middle - vec3f(0.0, 0.06, 0.0), vec3f(long - 0.05, 0.10, deep + 0.30), -k * 0.785398, VERGE);
    }
    place_try(eye, way, vec3f(house.x - 1.4, house.z + house.y + 0.35, 7.6), vec3f(0.42, 1.25, 0.55), 0.0, CHIMNEY);
    place_try(eye, way, vec3f(house.x - 1.4, house.z + house.y + 1.62, 7.6), vec3f(0.52, 0.07, 0.65), 0.0, COPING);
    // A gutter along the eaves and its pipe at the corner.
    place_try(eye, way, vec3f(house.x - house.y - 0.47, house.z - 0.36, deep), vec3f(0.07, 0.06, deep + 0.3), 0.0, GUTTER);
    place_try(eye, way, vec3f(house.x - house.y - 0.08, 0.5 * house.z, 0.35), vec3f(0.05, 0.5 * house.z - 0.2, 0.05), 0.0, GUTTER);
  }
  let wall = place_box(air.things[0]);
  if (wall.y > 0.0) {
    let deep = 0.5 * PLACE_WALL_LONG;
    place_try(eye, way, vec3f(wall.x, 0.5 * wall.z, deep), vec3f(wall.y, 0.5 * wall.z, deep), 0.0, WALL);
    place_try(eye, way, vec3f(wall.x, wall.z - 0.12, deep), vec3f(wall.y + 0.10, 0.14, deep + 0.10), 0.0, COPING);
    place_try(eye, way, vec3f(wall.x, 0.2, deep), vec3f(wall.y + 0.55, 0.22, deep + 0.3), 0.0, FOOTING);
    for (var k = 0.0; k < 5.0; k += 1.0) {
      place_try(eye, way, vec3f(wall.x + wall.y + 0.45, 2.1, 4.5 + 5.0 * k), vec3f(0.5, 2.1, 0.22), 0.0, FOOTING);
    }
  }
}
fn place_blocked(p: vec3f, way: vec3f) -> bool {
  let kept = place_hit;
  place_hit = Hit(500.0, vec3f(0.0), vec3f(0.0), vec3f(1.0), 0);
  place_solids(p, way);
  let found = place_hit.id != 0;
  place_hit = kept;
  return found;
}

// Trees: where they stand, how high they are and which one it is, the nearest first.
const PLACE_TREES = array<vec4f, 8>(
  vec4f(56.0, 24.0, 14.5, 1.0), vec4f(-46.0, 50.0, 17.5, 3.0), vec4f(68.0, 52.0, 11.0, 2.0), vec4f(-39.0, 74.0, 8.0, 4.0),
  vec4f(40.0, 92.0, 18.5, 6.0), vec4f(17.0, 116.0, 12.0, 5.0), vec4f(26.0, 124.0, 17.0, 8.0), vec4f(-23.0, 142.0, 20.0, 7.0),
);
/** A crown's half width, half height and middle over the foot, in heights of the tree: broad, round, or narrow like a poplar's. */
fn place_crown(seed: f32) -> vec3f {
  let kind = array<vec3f, 4>(vec3f(0.43, 0.36, 0.62), vec3f(0.15, 0.44, 0.55), vec3f(0.36, 0.40, 0.60), vec3f(0.29, 0.42, 0.57))[u32(seed) % 4u];
  return kind * vec3f(0.92 + 0.16 * country_hash(vec2f(seed, 2.0)), 1.0, 1.0);
}
fn place_noise3(p: vec3f) -> f32 {
  let i = floor(p.z);
  let f = p.z - i;
  return mix(country_noise(p.xy + 37.0 * i), country_noise(p.xy + 37.0 * (i + 1.0)), f * f * (3.0 - 2.0 * f));
}
/** How full of leaves a place in a crown is; `p` over its foot, in heights. */
fn place_leaves(p: vec3f, seed: f32) -> f32 {
  let crown = place_crown(seed);
  let q = (p - vec3f(0.0, crown.z, 0.0)) / crown.xyx;
  var r = dot(q, q);
  if (r > 3.0) { return -1.0; }
  // Boughs that reach out by themselves, with the sky between them.
  r = 1.25 * r + 0.10;
  for (var k = 0.0; k < 4.0; k += 1.0) {
    let turn = 2.4 * k + 1.7 * seed;
    let high = country_hash(vec2f(seed, 3.0 + k)) - 0.45;
    let bough = q - vec3f(0.62 * cos(turn), high, 0.62 * sin(turn)) * (0.75 + 0.35 * country_hash(vec2f(seed, 9.0 + k)));
    r = min(r, 3.6 * dot(bough, bough));
  }
  let clump = place_noise3(5.2 * p + 11.0 * seed);
  return 0.52 - 0.80 * r + 1.9 * (clump - 0.5) + 0.75 * (place_noise3(15.0 * p + seed) - 0.5);
}
/** A tree over what is behind it. */
fn place_tree(behind: vec3f, eye: vec3f, way: vec3f, tree: vec4f) -> vec3f {
  let foot = vec3f(tree.x, 0.0, tree.y);
  let high = tree.z;
  // The ray in the tree's own heights.
  let o = (eye - foot) / high;
  let near = -dot(o.xz, way.xz) / dot(way.xz, way.xz);
  let at = o + near * way;
  if (abs(at.x) > 0.56 || at.y > 1.16 || at.y < 0.0) { return behind; }
  let far = near * high;
  for (var k = 0; k < 34; k++) {
    let p = at + (f32(k) - 17.0 + country_noise(at.xy * 200.0)) * 0.028 * way;
    var full = place_leaves(p, tree.w);
    if (full < -0.35) { continue; }
    let leaf = place_noise3(34.0 * p + tree.w);
    full += 1.1 * (leaf - 0.5) + 1.5 * (place_noise3(85.0 * p) - 0.5);
    if (full > 0.0) {
      let sunward = place_leaves(p + 0.06 * PLACE_SUN, tree.w) + 0.8 * place_leaves(p + 0.15 * PLACE_SUN, tree.w);
      let crown = place_crown(tree.w);
      let round = dot((p - vec3f(0.0, crown.z, 0.0)) / crown.xyx, PLACE_SUN);
      let fine = place_noise3(130.0 * p);
      let sun = exp(-3.4 * max(0.0, sunward + 0.30)) * clamp(0.55 + 0.6 * round, 0.08, 1.1) * (0.35 + 1.3 * fine);
      let open = clamp(0.10 + 0.85 * p.y - 0.5 * full, 0.08, 1.0) * (0.5 + fine);
      let own = mix(vec3f(0.026, 0.042, 0.011), vec3f(0.072, 0.092, 0.022), clamp(leaf * 1.4 - 0.2, 0.0, 1.0)) *
        mix(vec3f(0.80, 0.98, 1.05), vec3f(1.35, 1.12, 0.80), country_hash(vec2f(tree.w, 14.0)));
      return place_far(own * (PLACE_SUNLIGHT * sun * (0.55 + 0.7 * leaf) + 0.85 * open * vec3f(0.28, 0.34, 0.44)), way, far);
    }
  }
  // Trunk and two boughs.
  let thick = 0.020 + 0.016 * exp(-at.y / 0.04);
  let bough = min(abs(at.x) - thick * (1.0 - 0.8 * at.y), max(abs(abs(at.x) - 0.35 * (at.y - 0.28)) - 0.007, abs(at.x) - 0.45 * place_crown(tree.w).x));
  if (at.y < 0.7 && bough < 0.0) {
    let round = clamp(at.x / thick, -1.0, 1.0);
    let bark = surface(BARK, vec2f(at.x, at.y) * high, 0.03);
    return place_far(vec3f(0.115, 0.088, 0.066) * bark.color * (PLACE_SUNLIGHT * max(0.0, 0.62 * round + 0.35) * 0.7 + vec3f(0.24, 0.28, 0.34)), way, far);
  }
  return behind;
}
/** What of the sun reaches the ground, 0 to 1. */
fn place_sun(p: vec3f) -> f32 {
  if (place_blocked(p, PLACE_SUN)) { return 0.0; }
  var sun = 1.0;
  var trees = PLACE_TREES;
  for (var k = 0; k < 8; k++) {
    let tree = trees[k];
    let crown = place_crown(tree.w);
    let o = (p - vec3f(tree.x, 0.0, tree.y)) / tree.z - vec3f(0.0, crown.z, 0.0);
    let t = -dot(o, PLACE_SUN);
    if (t < 0.0) { continue; }
    let q = (o + t * PLACE_SUN) / crown.xyx;
    sun *= 1.0 - 0.9 * (1.0 - smoothstep(0.65, 1.0, length(q) + 0.55 * (country_octaves(p.xz * 0.9) - 0.5)));
  }
  // The charge and its mast, an open lattice.
  let charge = air.things[3];
  let hangs = vec3f(place_at(charge.xy), 0.0);
  let away = hangs - p;
  let along = dot(away, PLACE_SUN);
  if (along > 0.0) {
    sun *= 1.0 - 0.85 * charge.w * (1.0 - smoothstep(0.35, 0.75, length(away - along * PLACE_SUN)));
    let to = normalize(PLACE_SUN.xz);
    let far = dot(away.xz, to);
    let high = p.y + far * PLACE_SUN.y / length(PLACE_SUN.xz);
    sun *= 1.0 - 0.5 * step(0.0, far) * step(high, hangs.y - 0.6) * (1.0 - smoothstep(0.2, 0.45 + 0.004 * far, abs(dot(away.xz, vec2f(-to.y, to.x)))));
  }
  return sun;
}

fn place_haze(way: vec3f) -> vec3f {
  return mix(vec3f(0.60, 0.50, 0.42), vec3f(0.42, 0.44, 0.48), smoothstep(-0.45, 0.35, way.x));
}
fn place_far(color: vec3f, way: vec3f, far: f32) -> vec3f { return mix(place_haze(way), color, exp(-far / 2600.0)); }

/** An evening after rain: heaps of cloud, lit from behind the eye, with clear sky between and under them. */
fn place_sky(way: vec3f) -> vec3f {
  let up = max(way.y, 0.0);
  var sky = mix(vec3f(0.33, 0.43, 0.55), vec3f(0.070, 0.150, 0.300), smoothstep(0.02, 0.36, up));
  sky = mix(sky, place_haze(way) * 1.15, exp(-up / 0.05));
  // Heaps in rows that run back to the horizon: each is cut at several heights, from its flat dark base up.
  let flat_ = way.xz / (up + 0.10);
  var through = 1.0;
  var light = vec3f(0.0);
  let low = smoothstep(0.40, 0.05, up);
  for (var k = 0; k < 8; k++) {
    let deep = f32(k) / 7.0;
    let at = flat_ * (1.0 + 0.24 * deep) * vec2f(0.95, 0.80) + vec2f(5.9, 3.4);
    let wide = country_octaves(0.60 * at + 3.0);
    let lumps = country_octaves(2.6 * at + 1.7 * deep);
    let fine = country_octaves(11.0 * at + 3.0 * deep);
    let full = 1.5 * (wide - 0.47) + 0.80 * (lumps - 0.5) + 0.34 * (fine - 0.5) - 0.20 * deep;
    let much = 0.55 * smoothstep(0.0, 0.10, full);
    if (much > 0.003) {
      let toward = country_octaves(2.6 * (at + vec2f(0.10, -0.10)) + 1.7 * deep);
      let edge = clamp(0.20 + 0.75 * deep + 2.6 * (lumps - toward) + 0.9 * (fine - 0.5) - 0.8 * full, 0.0, 1.0);
      light += through * much * mix(vec3f(0.105, 0.130, 0.185), mix(vec3f(0.95, 0.78, 0.66), vec3f(1.30, 0.86, 0.55), low), edge);
      through *= 1.0 - much;
    }
  }
  return mix(sky, sky * through + light, smoothstep(0.015, 0.075, up));
}

/** Hills and woods far off. */
fn place_hills(behind: vec3f, way: vec3f, soft: f32) -> vec3f {
  var color = behind;
  for (var k = 0; k < 4; k++) {
    let seed = f32(k);
    let far = vec4f(9000.0, 5200.0, 2700.0, 1300.0)[k];
    let x = way.x / way.z * far;
    let top = vec4f(170.0, 95.0, 34.0, 8.0)[k] + vec4f(520.0, 250.0, 95.0, 34.0)[k] * (country_octaves(vec2f(x / vec4f(2600.0, 1500.0, 800.0, 420.0)[k] + 5.0 * seed, 2.0)) - 0.25)
      + 11.0 * country_octaves(vec2f(x / 26.0, 7.0 + seed)) * smoothstep(0.45, 0.6, country_noise(vec2f(x / 310.0, 4.0 + seed)));
    let deep = top - way.y / way.z * far;
    let there = smoothstep(-soft * far, soft * far, deep);
    if (there <= 0.0) { continue; }
    let at = vec2f(x, 5.0 * deep) / vec4f(430.0, 330.0, 210.0, 140.0)[k] + 3.0 * seed;
    let fold = country_octaves(at);
    let sunward = country_octaves(at + vec2f(0.22, -0.16));
    let wooded = smoothstep(0.47, 0.55, country_octaves(0.8 * at + 9.0) + 0.05 * (country_noise(vec2f(x, 3.0 * deep) / 9.0) - 0.5));
    let own = mix(country_fields(vec2f(x, 14.0 * deep), vec2f(2.0, 9.0)), vec3f(0.052, 0.068, 0.026) * (0.55 + 0.9 * country_noise(vec2f(x / 11.0, deep / 5.0))), wooded);
    let sun = clamp(0.62 + 4.2 * (fold - sunward), 0.05, 1.4) * (0.18 + 0.82 * smoothstep(0.36, 0.56, country_octaves(vec2f(x / 900.0, 0.004 * deep + 2.0 * seed))));
    color = mix(color, place_far(own * (PLACE_SUNLIGHT * sun * 0.8 + vec3f(0.26, 0.31, 0.40)), way, far), there);
  }
  return color;
}
/**
 * The edge of a wood across the plain, `far` metres behind the plane: crowns of every width grown into each other over a dark
 * undergrowth, here and there a spruce, and clearings.
 */
fn place_wood(behind: vec3f, eye: vec3f, way: vec3f, far: f32, tall: f32, seed: f32, soft: f32) -> vec3f {
  let t = (far - eye.z) / way.z;
  let p = eye + t * way;
  if (p.y > 1.35 * tall || p.y < 0.0) { return behind; }
  let foot = soft * t;
  let rough = 0.16 * (country_octaves(p.xy / (0.13 * tall) + seed) - 0.5) + 0.12 * (country_noise(p.xy / (0.035 * tall) + seed) - 0.5);
  let leaf = country_octaves(p.xy / (0.06 * tall) + seed);
  var color = behind;
  for (var row = 0; row < 3; row++) {
    let deep = f32(row);
    // The nearer rows are lower, and the wood thins out to its ends.
    let wood = country_noise(vec2f(p.x / (7.0 * tall), seed + 6.0)) - 0.36 - 0.09 * deep;
    let grown = tall * (1.0 - 0.26 * deep) * (0.55 + 0.75 * country_octaves(vec2f(p.x / (5.5 * tall), seed + 2.0 * deep))) * smoothstep(-0.03, 0.10, wood);
    if (p.y > 1.3 * grown) { continue; }
    let apart = (0.46 - 0.07 * deep) * tall;
    let k = floor(p.x / apart);
    var best = 0.8 * (0.42 * grown - p.y) / tall + rough;
    var sun = 0.12;
    for (var d = -2.0; d < 3.0; d += 1.0) {
      let id = vec2f(k + d, seed + 3.0 * deep);
      let own = country_hash(id);
      let other = country_hash(id + vec2f(0.0, 31.0));
      let high = grown * (0.60 + 0.55 * own);
      let x = (p.x - (k + d + 0.15 + 0.7 * other) * apart) / tall;
      var inside_: f32;
      var lean: vec2f;
      if (own > 0.86) {
        // A spruce, in tiers.
        let down = (1.12 * high - p.y) / tall;
        inside_ = 0.24 * down * (0.80 + 0.28 * fract(7.0 * down)) - abs(x) + 0.5 * rough;
        lean = vec2f(x / 0.12, 0.15);
      } else {
        let wide = 0.20 + 0.26 * other * other + 0.10 * own;
        let round = vec2f(x / wide, (p.y - 0.60 * high) / (0.42 * high));
        inside_ = wide * (1.0 - length(vec2f(round.x, max(round.y, 0.35 * round.y)))) + rough;
        lean = round;
      }
      if (inside_ > best) {
        best = inside_;
        sun = 0.34 + 0.34 * lean.x + 0.34 * lean.y;
      }
    }
    let cover = smoothstep(-foot / tall, foot / tall, best);
    if (cover <= 0.0) { continue; }
    let lit = clamp(sun + 2.2 * rough + 1.3 * (leaf - 0.5), 0.02, 1.1) * smoothstep(0.0, 0.5, p.y / max(grown, 1.0));
    let own = mix(vec3f(0.030, 0.047, 0.015), vec3f(0.090, 0.098, 0.028), clamp(leaf + 0.5 * (country_noise(vec2f(p.x / (0.6 * tall), seed + deep)) - 0.5), 0.0, 1.0));
    color = mix(color, place_far(own * (PLACE_SUNLIGHT * lit + (0.30 + 0.65 * p.y / tall) * vec3f(0.24, 0.30, 0.40)), way, t), cover);
  }
  return color;
}

/** Metres from the middle of the track that comes from below the picture to the mast and turns off to the house. */
fn place_track(q: vec2f) -> f32 {
  let mast = place_at(air.things[3].xy).x;
  let house = place_box(air.things[1]).x;
  let one = abs(q.x - mix(mast + 1.0, 8.0, smoothstep(-2.0, -48.0, q.y)) - 1.4 * sin(q.y * 0.09)) + 50.0 * step(0.0, q.y);
  let two = abs(q.y + 7.0 + 9.0 * smoothstep(house - 4.0, 4.0, q.x)) + 50.0 * step(q.x, 4.0) + 50.0 * step(house + 1.5, q.x);
  return min(one, two);
}
/** How bare the ground is: a pad of gravel round the mast, and the two wheels of the track. */
fn place_bare(q: vec2f) -> f32 {
  let mast = place_at(air.things[3].xy).x;
  let rough = 1.6 * (country_octaves(q * 0.55) - 0.5) + 0.8 * (country_noise(q * 2.9) - 0.5);
  let pad = 6.4 - length((q - vec2f(mast, 0.0)) * vec2f(1.0, 0.85));
  let wheels = 0.60 - abs(place_track(q) - 0.95);
  return smoothstep(-0.35, 0.45, max(pad, 1.3 * wheels) + 0.6 * rough);
}
struct Lit { color: vec3f, bright: f32 }
fn place_bright(light: vec3f) -> f32 { return clamp(dot(light, vec3f(0.30, 0.59, 0.11)), 0.12, 3.9); }
fn place_grass(q: vec2f) -> f32 {
  return (0.62 * country_noise(q * vec2f(15.0, 11.0)) + 0.38 * country_noise(q * 4.3 + 9.0)) * (0.45 + 0.85 * country_octaves(q * 0.16));
}
/** How much of the sky the ground sees beside the wall and the house. */
fn place_open(q: vec2f) -> f32 {
  var open = 1.0;
  let house = place_box(air.things[1]);
  let wall = place_box(air.things[0]);
  if (house.y > 0.0) {
    open *= 1.0 - 0.62 * exp(-length(max(vec2f(abs(q.x - house.x) - house.y, max(-q.y, q.y - PLACE_HOUSE_LONG)), vec2f(0.0))) / 0.9);
  }
  if (wall.y > 0.0) {
    open *= 1.0 - 0.62 * exp(-length(max(vec2f(abs(q.x - wall.x) - wall.y - 0.5, max(-q.y, q.y - PLACE_WALL_LONG)), vec2f(0.0))) / 1.1);
  }
  return open;
}
fn place_ground(eye: vec3f, way: vec3f, angle: f32) -> Lit {
  let t = -eye.y / way.y;
  var p = eye + t * way;
  let across = angle * t;
  let along = across * t / eye.y;
  let near = 1.0 - smoothstep(120.0, 230.0, t);
  let bare = place_bare(p.xz) * near;
  let dry = smoothstep(0.35, 0.68, country_octaves(p.xz * vec2f(0.05, 0.07) + 3.0));
  var own = mix(vec3f(0.066, 0.102, 0.022), vec3f(0.165, 0.150, 0.056), 0.75 * dry);
  var deep = 0.65;
  if (near > 0.0 && bare < 0.95) {
    // Blades up to 45 cm: the ray goes down between them.
    let tall = 0.45 * (1.0 - bare);
    let start = (eye.y - tall) / -way.y;
    for (var k = 0; k <= 30; k++) {
      let at = eye + mix(start, t, (f32(k) + 0.5 * country_noise(p.xz * 40.0)) / 30.0) * way;
      if (at.y < tall * place_grass(at.xz)) {
        p = at;
        break;
      }
    }
    deep = mix(0.65, clamp(p.y / max(tall, 0.02) * 2.3 - 0.18, 0.0, 1.4), near);
  }
  let photo = material(GRASS, p.xz, vec2f(across, 0.0), vec2f(0.0, along));
  own *= mix(vec3f(1.0), photo.color, 0.55) * (0.72 + 0.56 * country_octaves(p.xz * 0.4));
  let stones = material(GRAVEL, p.xz, vec2f(across, 0.0), vec2f(0.0, along));
  let wet = smoothstep(0.55, 0.75, country_octaves(p.xz * vec2f(0.32, 0.6) + 7.0));
  own = mix(own, vec3f(0.215, 0.175, 0.130) * stones.color * (1.0 - 0.45 * wet), bare);
  if (near < 1.0) { own = mix(country_fields(p.xz + vec2f(140.0, 60.0), vec2f(across, along)), own, near); }
  let sloped = mix(0.42 + 0.95 * deep, clamp(dot(stones.normal.xzy, PLACE_SUN) / 0.40, 0.0, 1.8), bare);
  // A cloud's shadow lies over the nearest ground.
  let first = 0.30 + 0.70 * smoothstep(38.0, 58.0, t + 26.0 * (country_octaves(p.xz * 0.045 + 2.0) - 0.5));
  let cloud = first * mix(1.0, 0.25 + 0.75 * smoothstep(0.36, 0.56, country_octaves(p.xz / 260.0 + 4.0)), smoothstep(170.0, 420.0, t));
  let light = PLACE_SUNLIGHT * (0.62 * place_sun(vec3f(p.x, 0.02, p.z)) * sloped * cloud) + place_open(p.xz) * mix(0.35 + 0.65 * deep, 1.0, bare) * vec3f(0.27, 0.32, 0.41);
  return Lit(place_far(own * light, way, t), place_bright(light));
}

/** Light on a face, by its color, the way it looks and how open it is. */
fn place_face(own: vec3f, n: vec3f, sun: f32, open: f32) -> Lit {
  let light = PLACE_SUNLIGHT * sun * max(0.0, dot(n, PLACE_SUN)) + open * place_sky_light(n);
  return Lit(own * light, place_bright(light));
}
/** Panes and their frame in a hole 0.17 m deep. `at` from the middle of the hole, `way` along the face, up it and into it. */
fn place_window(at: vec2f, half_: vec2f, way: vec3f, n: vec3f, sun: f32, back: vec3f, brick: vec3f, door: bool, pane: u32) -> Lit {
  let q = at + way.xy / way.z * 0.17;
  let shade = smoothstep(0.0, 0.10, half_.y - at.y);
  if (any(abs(q) > half_)) {
    // The side, the head or the sill of the hole.
    let below = q.y < -half_.y;
    return place_face(select(brick * 0.9, vec3f(0.36, 0.33, 0.28), below), select(n, vec3f(0.0, 1.0, 0.0), below), 0.5 * sun, 0.45);
  }
  if (door) {
    let panel = step(0.09, abs(q.x)) * step(abs(q.x), half_.x - 0.10) * step(0.10, abs(abs(q.y + 0.1) - 0.45));
    if (q.y > half_.y - 0.42) { return place_face(vec3f(0.05), n, 0.0, 0.8); }
    return place_face(vec3f(0.050, 0.085, 0.075) * (0.75 + 0.35 * panel), n, sun * shade, 0.75);
  }
  let bars = min(min(half_.x - abs(q.x), half_.y - abs(q.y)) - 0.065, min(abs(q.x), abs(q.y - 0.28 * half_.y)) - 0.028);
  let broken = house_window(pane).x >= 0.0;
  // A blast takes some of the glazing bars along, never the frame.
  let edge = min(half_.x - abs(q.x), half_.y - abs(q.y)) - 0.065;
  if (bars < 0.0 && (!broken || edge < 0.0 || country_noise(q * 2.6 + 7.0 * f32(pane)) > 0.52)) { return place_face(vec3f(0.62, 0.60, 0.55), n, sun * shade, 0.8); }
  if (broken) {
    let hole = house_hole(q, half_, back, f32(pane));
    return Lit(hole.rgb, hole.a);
  }
  // A dim room, curtains at its sides, and what the glass mirrors.
  let curtain = smoothstep(0.44, 0.60, abs(q.x) / half_.x + 0.05 * sin(q.y * 9.0)) * (0.8 + 0.2 * sin(q.x * 70.0));
  let room = mix(vec3f(0.012, 0.013, 0.015), vec3f(0.17, 0.155, 0.13), curtain * 0.8);
  let mirrored = mix(vec3f(0.095, 0.092, 0.060), mix(vec3f(0.85, 0.58, 0.36), vec3f(0.24, 0.31, 0.42), smoothstep(0.0, 0.5, back.y)), smoothstep(-0.02, 0.05, back.y + 0.03 * sin(back.x * 31.0)));
  return Lit(room * 0.45 + mirrored * (0.10 + 0.75 * pow(1.0 - min(1.0, way.z), 4.0)), 0.8);
}
fn place_paint(at: vec3f, way: vec3f, angle: f32) -> vec4f {
  let hit = place_hit;
  let n = hit.n;
  let foot = angle * hit.t;
  let up = at.y;
  let sun = select(0.0, 1.0, dot(n, PLACE_SUN) > 0.0 && !place_blocked(at + 0.02 * n, PLACE_SUN));
  let id = hit.id;
  let side = abs(n.x) > 0.5 && abs(n.y) < 0.3;
  // Along the face.
  let u = select(hit.own.x, hit.own.z + hit.half_.z, side);
  let one = vec2f(foot / max(0.05, abs(dot(n, way))), 0.0);
  let other = vec2f(0.0, foot);
  var lit: Lit;
  var kind = PLACE_FRONT;
  if (id == HOUSE || id == GABLE) {
    let house = place_box(air.things[1]);
    let brick = material(BRICK, vec2f(u, -up) / 0.55, one / 0.55, other / 0.55);
    var own = vec3f(0.262, 0.132, 0.086) * mix(vec3f(1.0), brick.color, 0.9);
    // Rain has washed soot and soil down it.
    own *= (0.80 + 0.36 * country_octaves(vec2f(u * 0.9, up * 0.35) + 5.0)) * (0.72 + 0.28 * smoothstep(0.4, 1.6, up));
    let attic = id == GABLE;
    let door = !side && !attic && abs(u) < 1.4 && up < 3.1;
    var middle = vec2f(select(2.95 * clamp(round(u / 2.95), -1.0, 1.0), 3.0 * (clamp(floor(u / 3.0), 0.0, 3.0) + 0.5), side), select(1.62, 4.55, up > 3.1));
    var half_ = vec2f(0.52, 0.70);
    if (door) { middle = vec2f(0.0, 1.36); half_ = vec2f(0.55, 1.20); }
    if (attic) { middle = vec2f(0.0, 7.75); half_ = vec2f(0.45, 0.60); }
    let q = vec2f(u, up) - middle;
    if (all(abs(q) < half_)) {
      lit = place_window(q, half_, vec3f(select(way.x, way.z, side), way.y, abs(dot(n, way))), n, sun, reflect(way, n), own, door,
        house_pane(select(0, i32(sign(n.x)), side), up > 3.1, select(round(middle.x / 2.95), floor(u / 3.0), side), attic));
    } else {
      // Lintels and sills of pale stone.
      let lintel = abs(q.x) < half_.x + 0.16 && q.y > half_.y && q.y < half_.y + 0.24;
      let sill = !door && abs(q.x) < half_.x + 0.10 && q.y < -half_.y && q.y > -half_.y - 0.11;
      let under = !door && abs(q.x) < half_.x + 0.10 && q.y < -half_.y - 0.11 && q.y > -half_.y - 0.24;
      if (lintel || sill) { own = vec3f(0.42, 0.375, 0.30) * (0.8 + 0.4 * country_octaves(vec2f(u, up) * 6.0)); }
      // Under the eaves and at the foot it sees less of the sky.
      let eaves = select(0.7071 * (house.z + house.y - abs(at.x - house.x) - up), house.z - up, side);
      let open = (1.0 - 0.42 * exp(-max(0.0, eaves) / 0.5)) * (0.6 + 0.4 * smoothstep(0.0, 1.4, up));
      let bent = normalize(n + 0.55 * select(vec3f(brick.normal.x, -brick.normal.y, 0.0), vec3f(0.0, -brick.normal.y, brick.normal.x), side));
      lit = place_face(own, bent, select(sun, 0.0, under), open);
    }
    if (side) { kind = PLACE_HOUSE_SIDE; }
  } else if (id == ROOF) {
    let down = hit.own.x * sign(n.x);
    let tiled = material(TILED, vec2f(at.z, down), vec2f(2.5 * foot, 0.0), vec2f(0.0, 1.5 * foot));
    var own = vec3f(0.185, 0.082, 0.050) * tiled.color * (0.75 + 0.5 * country_octaves(vec2f(at.z, down) * 0.8));
    // Lichen.
    own = mix(own, vec3f(0.17, 0.16, 0.09), 0.35 * smoothstep(0.52, 0.70, country_octaves(vec2f(at.z, down) * 1.7 + 4.0)));
    lit = place_face(own * (0.45 + 0.9 * tiled.height), normalize(n + 0.5 * vec3f(tiled.normal.y * sign(n.x), -tiled.normal.y, tiled.normal.x)), sun, 1.0);
    if (abs(n.z) < 0.5) {
      kind = PLACE_ROOF;
      let from_ = down + hit.half_.x;
      if (n.y > 0.5 && house_bare(n.x > 0.0, hit.own.z + hit.half_.z, from_, 2.0 * hit.half_.x, 2.0 * hit.half_.z)) {
        lit = house_battens(at.z, from_, n, sun, foot);
      }
    }
  } else if (id == VERGE) {
    lit = place_face(vec3f(0.40, 0.37, 0.31), n, sun, 0.8);
  } else if (id == CHIMNEY) {
    lit = place_face(vec3f(0.25, 0.125, 0.082) * material(BRICK, vec2f(u, -up) / 0.55, one / 0.55, other / 0.55).color, n, sun, 1.0);
  } else if (id == PLINTH) {
    lit = place_face(vec3f(0.27, 0.25, 0.21) * mix(vec3f(1.0), material(GRAVEL, 0.6 * vec2f(u, up), one, other).color, 0.5), n, sun, 0.5 + 0.5 * smoothstep(0.0, 0.5, up));
    if (side) { kind = PLACE_HOUSE_SIDE; }
  } else if (id == GUTTER) {
    lit = place_face(vec3f(0.20, 0.205, 0.21), n, sun, 0.8);
  } else {
    // Concrete, cast in panels 3 m wide and lifts of 2.7 m, with the holes of its ties and what rain has washed down it.
    let q = vec2f(select(u + hit.half_.x, u, side), up);
    let grit = material(GRAVEL, 0.35 * q, one, other);
    var own = vec3f(0.335, 0.320, 0.290) * (1.0 + 0.16 * (grit.color - 1.0)) * (0.74 + 0.52 * country_octaves(q * vec2f(0.55, 0.42) + 11.0));
    own *= 1.0 - 0.42 * smoothstep(0.42, 0.75, country_octaves(vec2f(q.x * 3.1, 0.22 * q.y))) * smoothstep(0.0, 7.0, up);
    own = mix(own, vec3f(0.105, 0.108, 0.060), 0.6 * smoothstep(1.3, 0.1, up + 1.3 * (country_octaves(q * 1.3) - 0.5)));
    if (id == WALL && side) {
      let joint = abs(fract(q.x / 3.0 + 0.5) - 0.5) * 3.0;
      let lift = abs(fract(q.y / 2.72 + 0.5) - 0.5) * 2.72;
      own *= 0.94 + 0.12 * country_hash(floor(vec2f(q.x / 3.0, q.y / 2.72)) + 2.0);
      own *= 1.0 - 0.62 * (1.0 - smoothstep(0.012, 0.03 + 0.7 * one.x, joint)) - 0.34 * (1.0 - smoothstep(0.010, 0.025 + 0.7 * foot, lift));
      own *= 1.0 - 0.6 * (1.0 - smoothstep(0.035, 0.055 + 0.5 * foot, length(vec2f(abs(fract(q.x / 1.5) - 0.5) * 1.5, abs(fract(q.y / 1.36) - 0.5) * 1.36))));
    }
    lit = place_face(own, n, sun, 0.45 + 0.55 * smoothstep(0.0, 2.2, up));
    if (side && id != COPING) { kind = PLACE_WALL_SIDE; }
  }
  return vec4f(place_far(lit.color, way, hit.t), 4.0 * kind + lit.bright);
}

/** The mast and the charge on it, over what is behind: a plain steel drum on an open lattice, held by three ropes. */
fn place_mast(behind: vec4f, eye: vec3f, way: vec3f, angle: f32) -> vec4f {
  let charge = air.things[3];
  let top = place_at(charge.xy);
  let t = -eye.z / way.z;
  let p = eye + t * way;
  let q = p.xy - vec2f(top.x, 0.0);
  if (abs(q.x) > 10.0 || q.y > top.y + 1.2) { return behind; }
  var out = behind;
  let foot = 0.6 * angle * t;
  let light = PLACE_SUNLIGHT * 0.62 + vec3f(0.26, 0.29, 0.34);
  let steel = vec3f(0.29, 0.30, 0.31) * light;
  let alpha = 4.0 * PLACE_FRONT + 1.2;
  let high = top.y - 0.75;
  for (var k = 0; k < 3; k++) {
    let end = vec3f(-8.5, 8.0, 1.5)[k];
    let line = abs(q.x - end * clamp(1.0 - q.y / high, 0.0, 1.0)) / sqrt(1.0 + pow(end / high, 2.0));
    if (q.y < high && q.y > 0.0) { out = mix(out, vec4f(0.75 * steel, out.a), 0.75 * (1.0 - smoothstep(0.012, 0.022 + foot, line)) * min(1.0, 0.035 / foot)); }
  }
  if (abs(q.x) < 0.55 && q.y < high && q.y > 0.0) {
    // Two sides of the lattice, the farther one darker.
    for (var k = 1; k >= 0; k--) {
      let s = eye + (0.7 * f32(k) - 0.35 - eye.z) / way.z * way;
      let x = s.x - top.x;
      let leg = abs(abs(x) - 0.33) - 0.045;
      let bay = s.y / 0.95;
      let zig = abs(x - 0.66 * (abs(fract(0.5 * bay) * 2.0 - 1.0) - 0.5)) * 0.82 - 0.022;
      let rung = abs(fract(bay + 0.5) - 0.5) * 0.95 - 0.022;
      let bar = min(leg, max(min(zig, rung), abs(x) - 0.33));
      out = mix(out, vec4f(steel * select(0.8, 1.0 + 0.5 * sign(x), leg < 0.0) * select(1.0, 0.42, k == 1), alpha), 1.0 - smoothstep(-foot, foot, bar));
    }
  }
  out = mix(out, vec4f(0.9 * steel, alpha), 1.0 - smoothstep(-foot, foot, country_box(q - vec2f(0.0, high + 0.02), vec2f(0.75, 0.05))));
  if (charge.w > 0.0) {
    let r = q - vec2f(0.0, top.y + 0.02);
    let round = clamp(r.x / 0.6, -1.0, 1.0);
    let n = vec3f(round, 0.0, -sqrt(1.0 - round * round));
    let ribs = 1.0 - 0.35 * smoothstep(0.05, 0.02, abs(abs(r.y) - 0.24)) + 0.35 * smoothstep(0.04, 0.015, abs(abs(r.y) - 0.20));
    let own = mix(vec3f(0.44, 0.45, 0.45), vec3f(0.60, 0.20, 0.035), step(abs(r.y), 0.13));
    let glint = pow(max(0.0, dot(n, normalize(PLACE_SUN - way))), 40.0);
    let lit = own * ribs * (PLACE_SUNLIGHT * max(0.0, dot(n, PLACE_SUN)) + place_sky_light(n)) + 0.5 * glint * PLACE_SUNLIGHT;
    out = mix(out, vec4f(lit, alpha), 1.0 - smoothstep(-foot, foot, country_box(r, vec2f(0.55, 0.63)) - 0.05));
  }
  return out;
}

fn place_seen(world: vec2f, soft: f32) -> vec4f {
  let eye = place_eye();
  let way = normalize(vec3f(place_at(world), 0.0) - eye);
  let angle = soft * PLACE_METRES / PLACE_EYE.z;
  place_hit = Hit(1e5, vec3f(0.0), vec3f(0.0), vec3f(1.0), 0);
  place_solids(eye, way);
  var out: vec4f;
  if (place_hit.id != 0 && (way.y >= 0.0 || place_hit.t < -eye.y / way.y)) {
    out = place_paint(eye + place_hit.t * way, way, angle);
  } else {
    if (way.y > -0.0012) {
      out = vec4f(place_hills(place_sky(way), way, angle), 0.0);
    } else {
      let ground = place_ground(eye, way, angle);
      out = vec4f(ground.color, 4.0 * PLACE_GROUND + ground.bright);
    }
    var color = place_wood(out.rgb, eye, way, 900.0, 15.0, 3.0, angle);
    color = place_wood(color, eye, way, 520.0, 13.0, 8.0, angle);
    color = place_wood(color, eye, way, 290.0, 12.0, 21.0, angle);
    var trees = PLACE_TREES;
    for (var k = 7; k >= 0; k--) { color = place_tree(color, eye, way, trees[k]); }
    out = vec4f(color, select(out.a, 0.0, any(color != out.rgb)));
  }
  return place_mast(out, eye, way, angle);
}
/** The place at rest. What stands near has straight edges, so a pixel there looks four times more. */
@fragment
fn blast_place(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let wide = air.still.w;
  let world = v_world(pixel.xy * wide);
  let soft = length(v_world((pixel.xy + vec2f(1.0, 0.0)) * wide) - world);
  let first = place_seen(world, soft);
  let house = air.things[1];
  let wall = air.things[0];
  if (wide > 1.0 || world.y < air.ground - 0.24 || world.y > air.ground + 0.02 ||
    (abs(world.x - house.x + 0.04) > house.z + 0.09 && abs(world.x - wall.x + 0.06) > wall.z + 0.11)) { return first; }
  var sum = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let at = pixel.xy + vec2f(vec4f(-0.375, 0.125, 0.375, -0.125)[k], vec4f(-0.125, -0.375, 0.125, 0.375)[k]);
    sum += 0.25 * place_seen(v_world(at), soft).rgb;
  }
  return vec4f(sum, first.a);
}

// ---- The air in front of it, every frame.

/** Where a pixel of the view is in the place as it was last drawn, from 0 to 1 across the texture, turned back at its edges. */
fn place_kept(pixel: vec2f) -> vec2f {
  let uv = (pixel * air.still.x + air.still.yz) / view.transform1.yz;
  return clamp(1.0 - abs(1.0 - abs(uv)), vec2f(0.0), vec2f(1.0) - 1.0 / view.transform1.yz) / air.still.w;
}
/** The kind of the face there and its light at rest. */
fn place_code(pixel: vec2f) -> f32 {
  return textureLoad(airBackdrop, vec2u(place_kept(pixel) * view.transform1.yz), 0).a;
}

/** The fire as one glowing ball: its middle and size in metres, and its light times its area. */
struct Fire { @builtin(position) at: vec4f, @location(0) @interpolate(flat) ball: vec3f, @location(1) @interpolate(flat) light: vec3f }
@vertex
fn blast_fire(@builtin(vertex_index) index: u32) -> Fire {
  let size = textureDimensions(airLight);
  let cell = 32.0 / length(air.x.xy) * PLACE_METRES;
  var sum = vec3f(0.0);
  var middle = vec2f(0.0);
  var wide = 0.0;
  var all_ = 1e-6;
  for (var y = 0u; y < size.y; y++) {
    for (var x = 0u; x < size.x; x++) {
      let light = textureLoad(airLight, vec2u(x, y), 0).rgb;
      let much = dot(light, vec3f(0.30, 0.59, 0.11));
      // From cells back to the world: the grid stands upright.
      let c = 32.0 * (vec2f(vec2u(x, y)) + 0.5) - 0.5;
      let p = place_at(vec2f((c.x - air.x.z) / air.x.x, (c.y - air.y.z) / air.y.y));
      sum += light * cell * cell;
      middle += much * p;
      wide += much * dot(p, p);
      all_ += much;
    }
  }
  middle /= all_;
  let corner = vec2f(f32(index & 1u) * 4.0 - 1.0, f32(index >> 1u) * 4.0 - 1.0);
  return Fire(vec4f(corner, 0.0, 1.0), vec3f(middle, sqrt(max(4.0, wide / all_ - dot(middle, middle)))), sum);
}
/** Where a ray meets a face of this kind, and the way that faces. */
fn place_face_at(kind: f32, eye: vec3f, way: vec3f) -> array<vec3f, 2> {
  let house = place_box(air.things[1]);
  let wall = place_box(air.things[0]);
  if (kind == PLACE_GROUND) { return array(eye - eye.y / way.y * way, vec3f(0.0, 1.0, 0.0)); }
  if (kind == PLACE_HOUSE_SIDE || kind == PLACE_WALL_SIDE) {
    let box = select(house, wall, kind == PLACE_WALL_SIDE);
    let turn = sign(-box.x);
    return array(eye + (box.x + turn * box.y) / way.x * way, vec3f(turn, 0.0, 0.0));
  }
  if (kind == PLACE_ROOF) {
    let n = vec3f(0.7071 * sign(-house.x), 0.7071, 0.0);
    return array(eye + dot(vec3f(house.x, house.z + house.y, 0.0) - eye, n) / dot(way, n) * way, n);
  }
  return array(eye - eye.z / way.z * way, vec3f(0.0, 0.0, -1.0));
}
/** What of the fire's light passes over and beside the wall, or the house. */
fn place_past(p: vec3f, ball: vec3f, box: vec3f, tall: f32, long: f32) -> f32 {
  let share = (box.x - p.x) / (ball.x - p.x);
  if (box.y <= 0.0 || share <= 0.02 || share >= 0.98) { return 1.0; }
  let at = mix(p, vec3f(ball.xy, 0.0), share);
  let soft = 0.3 + ball.z * share;
  return 1.0 - (1.0 - smoothstep(tall - soft, tall + soft, at.y)) * smoothstep(-soft, soft, at.z + 0.3) * (1.0 - smoothstep(long - soft, long + soft, at.z));
}
/** What the fire adds to a face, for a color that reflects all. */
fn place_fire(kind: f32, eye: vec3f, way: vec3f, fire: Fire) -> vec3f {
  let face = place_face_at(kind, eye, way);
  let p = face[0];
  let to = vec3f(fire.ball.xy, -0.5 * fire.ball.z) - p;
  let far = dot(to, to);
  // A ball so large also lights what looks a little away from its middle.
  let r = fire.ball.z / sqrt(far + 1.0);
  let faces = max(0.0, (dot(face[1], normalize(to)) + 0.6 * min(r, 1.0)) / (1.0 + 0.6 * min(r, 1.0)));
  let wall = place_box(air.things[0]);
  let house = place_box(air.things[1]);
  var past = place_past(p, fire.ball, wall, wall.z, PLACE_WALL_LONG);
  if (kind == PLACE_WALL_SIDE) { past = 1.0; }
  if (kind == PLACE_GROUND || kind == PLACE_WALL_SIDE) { past *= place_past(p, fire.ball, house, house.z + 0.5 * house.y, PLACE_HOUSE_LONG); }
  return dot(fire.light, vec3f(0.5, 0.4, 0.1)) * vec3f(1.45, 0.68, 0.20) * faces * past / (0.45 * (far + fire.ball.z * fire.ball.z));
}
/** Within the wall or the house, as the air has them. */
fn place_solid(world: vec2f) -> f32 {
  let wall = air.things[0];
  let house = air.things[1];
  var off = 1e3;
  if (wall.z > 0.0) { off = air_box(world - wall.xy, wall.zw); }
  if (house.z > 0.0) {
    let at = world - house.xy;
    off = min(off, min(air_box(at, house.zw), max((abs(at.x) - at.y - house.w - house.z) * 0.7071, at.y + house.w)));
  }
  return off;
}
/** Hot gas by its temperature: soot, then a dull red, orange and yellow, as glowing soot has them. */
fn place_glow(temperature: f32) -> vec3f {
  return vec3f(0.62, 0.060, 0.008) * smoothstep(1.7, 2.9, temperature) + vec3f(2.6, 0.72, 0.075) * smoothstep(2.5, 4.4, temperature) +
    vec3f(4.0, 4.4, 2.6) * smoothstep(3.8, 6.8, temperature);
}

@fragment
fn blast_air(fire: Fire) -> @location(0) vec4f {
  let pixel = fire.at.xy * air.shrink;
  let world = v_world(pixel);
  let dot_ = length(v_world(pixel + vec2f(1.0, 0.0)) - world);
  let up = air.ground - world.y;
  let raster = view.transform1.yz;
  let cell = air_cell(world);
  let gas = air_at(cell);
  if (air.knife > 0.5) {
    if (up < 0.0) { return vec4f(air_solid(), 1.0); }
    return vec4f(air_bare(gas, pixel), 1.0);
  }
  let eye = place_eye();
  let flat_ = place_at(world);
  let way = normalize(vec3f(flat_, 0.0) - eye);
  let outside = smoothstep(-dot_, 2.0 * dot_, place_solid(world)) * smoothstep(-dot_, dot_, up);
  // Weak fronts count for more than they would, so they stay in sight as they run out.
  let bend = outside * gas.xy / (0.05 + length(gas.xy));
  // Light turned in the plane of the air is off the more, the farther behind it things are: the land far off shifts, the
  // house and the wall, which begin in it, hardly do.
  let own_kind = floor(place_code(pixel) / 4.0);
  var shifts = 1.0;
  if (own_kind == PLACE_GROUND) { shifts = 0.7 * clamp(up / 0.06, 0.0, 1.0); }
  else if (own_kind == PLACE_FRONT) { shifts = 0.0; }
  else if (own_kind > PLACE_FRONT) { shifts = 0.08; }
  var seen = clamp(pixel + 0.007 / dot_ * shifts * bend, vec2f(0.5), raster - 0.5);
  var code = place_code(seen);
  if (own_kind < PLACE_FRONT && code >= 4.0 * PLACE_FRONT) {
    seen = pixel;
    code = place_code(seen);
  }
  var color = textureSampleLevel(airBackdrop, airLinear, place_kept(seen), 0.0).rgb;
  let kind = floor(code / 4.0);
  var changed = dot(bend, bend);
  let glare = blast_lit(world) * vec3f(1.0, 0.75, 0.42);
  if (kind > 0.0) {
    let bright = code - 4.0 * kind;
    // The fire's light, by how much of the light at rest the face sends on.
    let there = normalize(vec3f(place_at(v_world(seen)), 0.0) - eye);
    let lit = place_fire(kind, eye, there, fire);
    var sunny = 1.0;
    if (kind == PLACE_GROUND) {
      // The sun through the plane of the air on its way to the ground: smoke and fog take it, a front bends it into a bright and a dark line.
      let p = eye - eye.y / there.y * there;
      let t = p.z / -PLACE_SUN.z;
      if (t > 0.0 && p.z < 90.0) {
        let q = p.xy + t * PLACE_SUN.xy;
        let through = air_cell(vec2f(q.x / PLACE_METRES + PLACE_EYE.x, air.ground - q.y / PLACE_METRES));
        let other = air_at(through);
        let slope = other.xy / (0.10 + length(other.xy));
        let fog = textureSampleLevel(airFog, airLinear, (through + 0.5) / vec2f(air.x.w, air.y.w), 0.0).x;
        let dark = (1.0 - 0.80 * smoothstep(1.35, 1.8, other.w)) * (1.0 - 0.6 * fog_cover(fog, 7.0));
        sunny = mix(1.0, dark * (1.0 + 0.65 * dot(slope, vec2f(-0.86, 0.5))), smoothstep(0.5, 1.1, bright) * smoothstep(90.0, 45.0, p.z));
      }
    }
    color *= sunny + lit / bright;
    changed += abs(sunny - 1.0) + 4.0 * dot(lit, vec3f(0.3)) / bright;
  }
  // The slope of the density towards the light brightens, away from it darkens.
  color *= clamp(1.0 + 0.85 * dot(bend, vec2f(-0.86, 0.5)), 0.25, 2.0);
  color += vec3f(0.62, 0.64, 0.68) * 0.22 * dot(bend, bend);
  // Behind the front the air swings below its rest pressure and cools: a cloud, golden in the sun and grey-blue in its own shade.
  let fog = air_fog(cell, 7.0 * vec2f(0.87, -0.49));
  // House and wall run back from this plane: only the part of the cloud before them hides them.
  let hidden = outside * fog_cover(fog.x, 0.3) * select(1.0, 0.15, kind >= PLACE_FRONT);
  color = mix(color, vec3f(0.20, 0.24, 0.31) + vec3f(1.05, 0.72, 0.44) * exp(-0.35 * fog.y) + 0.8 * glare, hidden);
  // Dust that the front has beaten out of the soil: it stays low, thins and rises a little.
  let raised = min(1.0, textureSampleLevel(airFog, airLinear, (vec2f(cell.x, air_cell(vec2f(world.x, air.ground - 0.018)).y) + 0.5) / vec2f(air.x.w, air.y.w), 0.0).a);
  let high = flat_.y;
  if (raised > 0.01 && high > -1.6 && high < 9.0) {
    let billow = air_octaves(vec2f(flat_.x * 0.42, high * 0.55 - 0.5 * air.time)) + 0.4 * (air_octaves(flat_ * 1.9 - vec2f(0.0, 1.1 * air.time)) - 0.5);
    let reach = (1.8 + 7.0 * billow * (1.15 - 0.45 * raised)) * smoothstep(0.0, 0.6, raised);
    let much = raised * smoothstep(1.0, 0.10, max(high, 0.0) / max(reach, 0.1)) * smoothstep(-1.6, 0.3, high) * (0.6 + 0.4 * smoothstep(0.30, 0.62, billow));
    // Its lumps are lit from the upper right and shade each other.
    let toward = air_octaves(vec2f((flat_.x + 0.9) * 0.42, (high + 0.7) * 0.55 - 0.5 * air.time));
    let sunlit = clamp(0.55 + 0.07 * high + 3.0 * (billow - toward), 0.12, 1.5);
    let own = vec3f(0.29, 0.235, 0.175);
    color = mix(color, own * (PLACE_SUNLIGHT * 0.55 * sunlit + vec3f(0.30, 0.34, 0.42)) + own * 1.6 * glare, 0.93 * min(1.0, 1.25 * much) * smoothstep(-dot_, 3.0 * dot_, place_solid(world)));
    changed += much;
  }
  // The fire: finer folds than the grid has, drawn in by its own heat, then soot whose sides catch the low sun.
  let hot = gas.w * outside + 1.0 - outside;
  if (hot > 1.4) {
    let curl = vec2f(air_octaves(flat_ * 0.55 + 3.0), air_octaves(flat_ * 0.55 + 17.0)) - 0.5;
    let fine = air_octaves(flat_ * 0.9 + 3.4 * curl - vec2f(0.0, 1.5 * air.time)) + 0.45 * (air_octaves(flat_ * 3.1 + 5.0 * curl) - 0.5);
    let own = 1.0 + (hot - 1.0) * (0.55 + 0.95 * fine);
    let side = dot(bend, vec2f(0.87, -0.49));
    let soot = vec3f(0.020, 0.018, 0.019) * (0.6 + 0.9 * fine) + vec3f(0.17, 0.105, 0.058) * max(0.0, side) * fine;
    // Its rim frays into thin smoke that the sun shines through, before the soot closes.
    let ragged = own + 0.55 * (air_octaves(flat_ * 1.3 + 2.2 * curl + 9.0) - 0.5) + 0.35 * (fine - 0.6);
    let cover = 0.96 * smoothstep(1.28, 1.95, ragged);
    let thin = vec3f(0.17, 0.125, 0.095) * (0.7 + 0.9 * fine) + 0.25 * glare;
    color = mix(color, mix(thin, soot, smoothstep(0.35, 0.9, cover)), cover) + place_glow(own) * (0.45 + 1.1 * fine);
  }
  color += 0.35 * glare * outside;
  changed += 40.0 * hidden + 40.0 * max(0.0, hot - 1.02) + 40.0 * dot(glare, vec3f(0.3));
  return vec4f(place_tone(color), clamp(changed * 60.0, 0.0, 1.0));
}

/** What the air's pass keeps for later ones: fog as in every such picture, and in alpha the push at the ground that raises dust. */
@fragment
fn blast_condense(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let gas = air_at(pixel.xy - 0.5);
  return vec4f(fog_grams(gas.z, gas.w, air.things[2].x), 0.0, 0.0, 14.0 * clamp(gas.z - 1.06, 0.0, 1.0));
}

/** Where the air is at rest the place is drawn in every pixel of the view, however coarse the air's pass is. */
@fragment
fn blast_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let raster = view.transform1.yz;
  let drawn = textureSampleLevel(airBackdrop, airLinear, pixel.xy / raster, 0.0);
  if (air.knife > 0.5) {
    // Everything solid is a shadow.
    let world = v_world(pixel.xy);
    let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
    return vec4f(mix(drawn.rgb, air_solid(), air_cover(place_solid(world), dot_)), 1.0);
  }
  return vec4f(mix(place_tone(textureSampleLevel(airAhead, airLinear, place_kept(pixel.xy), 0.0).rgb), drawn.rgb, drawn.a), 1.0);
}
