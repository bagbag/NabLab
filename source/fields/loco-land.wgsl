// The valley the train climbs out of, at dusk. All of it is only drawn. Sky, the three slopes beyond the
// fields, trees and grass are pictures made once at the start (fields/loco-bake.wgsl); each picture frame only stands them
// up at their distance, so that they pass at their own speed.
@group(0) @binding(6) var grown: texture_2d_array<f32>; // color times cover, cover; layers as `growthKinds`
@group(0) @binding(7) var grown_shape: texture_2d_array<f32>; // which way a leaf looks, how open it lies to the sky
@group(0) @binding(8) var slopes: texture_2d_array<f32>; // lit, a layer each
@group(0) @binding(9) var sky: texture_2d<f32>;
@group(0) @binding(10) var endless: sampler; // goes on sideways, ends above and below
@group(0) @binding(11) var framed: sampler;

/** Each slope: where it stands, its lowest and highest line, metres until it repeats. */
const SLOPES = array<vec4f, 3>(vec4f(-150.0, -13.0, 8.0, 150.0), vec4f(-640.0, -26.0, 42.0, 540.0), vec4f(-3300.0, -90.0, 270.0, 2800.0));
const SKY_WIDE = 1.45; // radians to either side of straight across
const SKY_HIGH = 0.72;
const LIT_MOST = 2.5; // light that the pictures can hold

/**
 * Where x of the engine lies on the round, counted as on the first lap: all that is scenery looks the same there on every
 * lap. It follows the train's place, as the rock and the buildings do. Only the grain of photographs and the sleepers go on
 * with `gone`, where a jump would show and a repeat does not.
 */
fn rolled() -> f32 { return machine.place - LINE_START; }
fn plain_at(x: f32) -> f32 { let q = x + rolled(); return q - LINE_LONG * floor(q / LINE_LONG); }
/** Smooth chance along the round that closes without a step. */
fn lap_noise(q: vec2f, fine: vec2f) -> f32 {
  let here = noise(q * fine);
  if (q.x < LINE_LONG - 40.0) { return here; }
  return mix(here, noise((q - vec2f(LINE_LONG, 0.0)) * fine), smoothstep(LINE_LONG - 40.0, LINE_LONG, q.x));
}
/** Which of the places along the round, so far apart, a count since the start is: its number in the lap and the lap's start. */
fn lap_slot(slot: f32, apart: f32) -> vec2f {
  let in_lap = ceil(LINE_LONG / apart);
  let lap = floor(slot / in_lap);
  return vec2f(slot - in_lap * lap, lap * LINE_LONG);
}
fn slot_at(metres: f32, apart: f32) -> f32 {
  let lap = floor(metres / LINE_LONG);
  return lap * ceil(LINE_LONG / apart) + floor((metres - lap * LINE_LONG) / apart);
}
/** The rail climbs, the valley stays: how far it has sunk. */
fn sunk() -> f32 { return 0.85 * machine.height; }
fn bank_at(p: vec2f) -> f32 { return places[LEAN].at.x * (p.x - PIVOT) - 0.66 - max(0.0, abs(p.y) - 2.3) * 0.42; }
fn land_high(p: vec2f) -> f32 {
  let away = max(0.0, -p.y);
  let q = vec2f(plain_at(p.x), p.y);
  let floor_ = -2.6 - 6.2 * smoothstep(14.0, 120.0, away) + 1.1 * (lap_noise(q, vec2f(0.032)) - 0.5) - sunk();
  let bank_ = bank_at(p) - 0.10 * lap_noise(q, vec2f(0.7, 0.9));
  let k = clamp(0.5 + 0.5 * (bank_ - floor_) / 0.9, 0.0, 1.0);
  let banked = mix(floor_, bank_, k) + 0.45 * k * (1.0 - k);
  // No bank under the bridge: the valley goes through.
  let open_ = mix(banked, floor_, gorge(p.x));
  // Behind the rock of the cutting the hill stands as high as its wall.
  let rim = hill_rim(p.x) * smoothstep(-4.6, -5.9, p.y) * smoothstep(-46.0, -24.0, p.y);
  return mix(open_, -1.5 + rim + 0.5 * lap_noise(q, vec2f(0.3)), step(0.01, rim) * smoothstep(-4.6, -5.0, p.y) * smoothstep(-52.0, -30.0, p.y));
}
const DUSK_AIR = vec3f(0.080, 0.110, 0.190); // the air in between, at dusk
const MIST = vec3f(0.095, 0.140, 0.230); // and what lies low in it beyond the line
fn hazed(c: vec3f, p: vec3f) -> vec3f {
  let far = distance(p, eye.at.xyz);
  if (far < 30.0) { return c; }
  // Some of the pale mist lies on what stands beyond the line too, more the farther it is.
  let misted = mix(c, MIST, (1.0 - exp(-(far - 30.0) * 0.011)) * smoothstep(9.0, 0.0, p.y + sunk()) * smoothstep(-20.0, -90.0, p.z) * 0.45);
  if (far < 34.0) { return misted; }
  let low = clamp((2.0 - sunk() - p.y) / 11.0, 0.0, 1.0);
  return mix(misted, DUSK_AIR, (1.0 - exp(-(far - 34.0) * 0.0022)) + 0.26 * low * smoothstep(85.0, 200.0, far));
}
/** Sun and sky on leaves and grass. */
fn leaf_light(c: vec3f, n: vec3f, open: f32, way: vec3f, thin: f32) -> vec3f {
  let direct = max(0.0, 0.18 + 0.82 * dot(n, eye.sun.xyz)) * open;
  let through = thin * pow(max(0.0, 0.5 + 0.5 * dot(way, eye.sun.xyz)), 3.0) * open;
  return c * (SUNLIGHT * 0.52 * (direct + 0.6 * through) + 1.15 * around(n, 1.0) * (0.25 + 0.75 * open));
}

struct Sheet { @builtin(position) at: vec4f }
@vertex fn heavens_vertex(@builtin(vertex_index) i: u32) -> Sheet { return Sheet(vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0)); }
@fragment fn heavens_fragment(in: Sheet) -> @location(0) vec4f {
  let long = sight(in.at.xy);
  let way = normalize(long);
  let pixel = 1.0 / eye.right.w;
  let at = vec2f(0.5 + 0.5 * atan2(way.x, -way.z) / SKY_WIDE, 1.0 - max(way.y, 0.001) / SKY_HIGH);
  var c = LIT_MOST * textureSampleGrad(sky, endless, at, vec2f(0.5 * pixel / SKY_WIDE, 0.0), vec2f(0.0, pixel / SKY_HIGH)).rgb;
  var lines = SLOPES;
  for (var k = 2; k >= 0; k--) {
    let s = lines[k];
    let t = (s.x - eye.at.z) / min(long.z, -0.05);
    let p = eye.at.xyz + long * t;
    // Behind the station the hills open: seen from the start, the smoke rises there before the sky.
    let away = 40.0 - s.x;
    let off = (plain_at(p.x - 9.1 - 0.085 * away + 0.5 * LINE_LONG) - 0.5 * LINE_LONG) / (0.115 * away);
    let y = p.y + sunk() + 0.034 * away * exp(-off * off);
    if (y > s.z) { continue; }
    let one = t * pixel;
    let along_ = p.x / s.w + round(max(LINE_LONG / s.w, 1.0)) * fract(rolled() / LINE_LONG);
    let found = textureSampleGrad(slopes, endless, vec2f(along_, (s.z - y) / (s.z - s.y)), k, vec2f(one / s.w, 0.0), vec2f(0.0, one / (s.z - s.y)));
    // Air between, and morning mist on the low ground.
    let mist = 0.42 * exp(-max(0.0, y - s.y) / (0.26 * (s.z - s.y))) + select(select(0.52, 0.22, k == 1), 0.07, k == 0);
    // The wood behind the line stands pale in the evening's mist, and the engine's dark outline before it.
    let air = select(DUSK_AIR, MIST, k == 0);
    c = mix(c, vec3f(0.0), found.a) + mix(LIT_MOST * found.rgb, air * found.a, min(0.92, mist + select(0.0, 0.40, k == 0)));
  }
  return vec4f(exposed(c), 1.0);
}

struct Field { color: vec3f, layer: i32, edge: f32 }
/** Which field a place is in, what grows there and how many metres its edge is off. */
fn field_at(p: vec2f) -> Field {
  let q = p / vec2f(75.0, 46.0) + vec2f(0.0, 0.33);
  let cell = vec2f(floor(q.x + 0.31 * floor(q.y)), floor(q.y));
  let f = vec2f(fract(q.x + 0.31 * floor(q.y)), fract(q.y));
  let edge = min(min(f.x, 1.0 - f.x) * 75.0, min(f.y, 1.0 - f.y) * 46.0);
  let kind = hash(cell + 17.0);
  let tone = 0.88 + 0.24 * hash(cell + 3.0);
  if (kind < 0.68) { return Field(vec3f(0.088, 0.118, 0.036) * tone, GRASS, edge); }
  if (kind < 0.86) { return Field(vec3f(0.150, 0.104, 0.034) * tone, STRAW, edge); }
  return Field(vec3f(0.098, 0.062, 0.038) * tone, SOIL, edge);
}
const LAND_ACROSS = 96u;
const LAND_ROWS = 84u;
struct Land { @builtin(position) at: vec4f, @location(0) p: vec3f, @location(1) n: vec3f }
@vertex fn land3_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) row: u32) -> Land {
  // Rows closer together near the eye, from before the lower edge, wherever that meets the lowest ground, to the first slope.
  let t = f32(row + (i & 1u)) / f32(LAND_ROWS);
  let falls = max(0.05, (eye.middle.w - eye.middle.y) / eye.right.w);
  let z = mix(clamp(eye.at.z - (eye.at.y - 2.0) / falls, 16.0, eye.at.z - 1.0), -151.0, t * (0.22 + 0.78 * t));
  let d = eye.at.z - z;
  let side = array<f32, 2>(-eye.middle.x, eye.middle.z - eye.middle.x);
  let left = eye.ahead.xz + eye.right.xz * side[0] / eye.right.w;
  let right = eye.ahead.xz + eye.right.xz * side[1] / eye.right.w;
  let x = eye.at.x + d * mix(left.x / max(0.1, -left.y), right.x / max(0.1, -right.y), -0.03 + 1.06 * f32(i >> 1u) / f32(LAND_ACROSS));
  let p = vec2f(x, z);
  let h = land_high(p);
  let e = 0.15 + 0.012 * d;
  let world = vec3f(p.x, h, p.y);
  return Land(shown_at(world), world, vec3f(h - land_high(p + vec2f(e, 0.0)), e, h - land_high(p + vec2f(0.0, e))));
}
@fragment fn land3_fragment(in: Land) -> @location(0) vec4f {
  let p = in.p;
  let at = vec2f(p.x + machine.gone, p.z);
  let bank_ = smoothstep(24.0, 12.0, abs(p.z));
  let field = field_at(vec2f(plain_at(p.x), p.z));
  // No plough on the valley floor, nor on the heights beside the cutting.
  let meadow = max(gorge(p.x), smoothstep(0.0, 0.8, hill_rim(p.x)) * smoothstep(-60.0, -40.0, p.z));
  let layer = select(field.layer, GRASS, bank_ > 0.5 || meadow > 0.3);
  let one = dpdx(at);
  let other = dpdy(at);
  let grows = material(layer, at, one, other);
  let wide = material(COUNTRY, at, one, other);
  // Its marks are soft: the ground stays behind the engine.
  var c = mix(field.color, vec3f(0.092, 0.108, 0.038), max(bank_, meadow)) * mix(vec3f(0.92), grows.color * (0.45 + 0.55 * wide.color) * (0.50 + 0.85 * grows.height), 0.45);
  // Rows of the plough and the drill, a path along each field.
  if (bank_ < 0.5 && meadow < 0.3) {
    let rows = 0.5 + 0.5 * sin(at.x * 5.2 + 0.6 * sin(at.y * 0.05));
    c *= 1.0 - 0.30 * rows * clamp(1.0 - 2.0 * length(vec2f(one.x, other.x)), 0.0, 1.0) * select(0.0, select(0.45, 1.0, field.layer == SOIL), field.layer != GRASS);
    c = mix(c, vec3f(0.052, 0.060, 0.024), smoothstep(2.6, 0.8, field.edge));
  }
  let n = normalize(normalize(in.n) + 0.45 * vec3f(grows.normal.x, 0.0, grows.normal.y));
  // Shadows farther off would not show, nor those that the calm ground before the line covers.
  var sun = 1.0;
  if (p.z > -14.0 && p.z < 5.0) { sun = sunny(p, vec3f(0.0, 1.0, 0.0)); }
  var light = c * (SUNLIGHT * 0.80 * (max(0.0, dot(n, eye.sun.xyz)) + 0.03) * sun + 0.85 * around(n, 1.0) * mix(0.45, 1.0, grows.height));
  light = mix(light, vec3f(dot(light, vec3f(0.3, 0.55, 0.15))) * vec3f(0.85, 0.98, 1.3), 0.35);
  // Before the line it is of the tufts' own tone, which stand no farther than the picture near by is wide.
  var calm = vec3f(0.068, 0.074, 0.062) * (0.45 + 1.1 * grows.height);
  if (p.z > 14.0) {
    // Farther before it, seen from far off: fields of a few near tones with their edges, a cart track, and long shadows of
    // trees that stand behind the eye.
    let q = vec2f(plain_at(p.x), p.z);
    let tone = mix(vec3f(1.0), field.color / vec3f(0.092, 0.108, 0.038), 0.55) * (0.80 + 0.40 * lap_noise(q, vec2f(0.045, 0.07)));
    let shade = smoothstep(0.52, 0.66, lap_noise(vec2f(plain_at(p.x - 1.43 * p.z), p.z), vec2f(0.13, 0.016)));
    let ruts = abs(abs(p.z - 17.5 - 9.0 * lap_noise(q, vec2f(0.018))) - 0.75);
    let lies = tone * (1.0 - 0.38 * shade) * mix(0.62, 1.0, smoothstep(0.6, 2.4, field.edge));
    calm *= mix(vec3f(1.0), mix(vec3f(1.35, 1.18, 1.05), lies, smoothstep(0.12, 0.42, ruts)), smoothstep(14.0, 19.0, p.z));
  }
  light = mix(light, calm, 0.85 * smoothstep(3.0, 5.0, p.z));
  light += c * hearth(p, n) * (1.0 - view.heat);
  let wet = river_at(p.xz);
  if (wet > -6.0) {
    // Gravel along the water, and the water itself mirrors the evening sky.
    light = mix(light, vec3f(0.050, 0.052, 0.070) * (0.6 + 0.8 * noise(at * 1.3)), smoothstep(-6.0, -1.0, wet));
    let ripple = vec3f(noise(at * vec2f(0.5, 1.4) + vec2f(view.time * 0.7, 0.0)) - 0.5, 0.0, noise(at * vec2f(1.4, 0.6) + 7.0) - 0.5);
    let mirrored = reflect(normalize(p - eye.at.xyz), normalize(vec3f(0.0, 1.0, 0.0) + 0.14 * ripple));
    let shine = vec3f(0.015, 0.032, 0.034) + 0.42 * around(mirrored, 0.05) + SUNLIGHT * 0.16 * smoothstep(0.72, 0.95, noise(at * vec2f(1.1, 3.1) + 3.0)) * smoothstep(0.0, 2.0, wet);
    light = mix(light, shine, smoothstep(-0.8, 0.8, wet));
  }
  return vec4f(exposed(hazed(light, p)), 1.0);
}

// ---- Pictures of trees and grass, stood up
struct Card { @builtin(position) at: vec4f, @location(0) world: vec3f, @location(1) uv: vec2f, @location(2) @interpolate(flat) own: vec3f }
/** One of the few trees near by: its foot, height, kind and whether it is turned about. */
struct Tree { foot: vec3f, tall: f32, kind: f32, turned: f32, chance: f32 }
const TREE_ROW = 14u;
fn tree_of(k: u32) -> Tree {
  let row = f32(k / TREE_ROW);
  let z = -30.0 - 15.5 * row;
  let apart = 23.0;
  let middle_ = eye.at.x + eye.ahead.x / max(0.3, -eye.ahead.z) * (eye.at.z - z);
  let slot = lap_slot(slot_at(rolled() + middle_, apart) - 0.5 * f32(TREE_ROW) + f32(k % TREE_ROW), apart);
  let cell = vec2f(slot.x, row);
  let r = vec4f(hash(cell + 0.5), hash(cell + 31.7), hash(cell + 77.1), hash(cell + 113.9));
  let along_ = (slot.x + r.x) * apart;
  let p = vec2f(along_ + slot.y - rolled(), z - 12.0 * r.y);
  // Along a hedge they stand closer than in the open field.
  let edge = field_at(vec2f(plain_at(p.x), p.y)).edge;
  let stands = along_ < LINE_LONG && r.z < mix(select(0.12, 0.50, edge < 6.0), 0.55, gorge(p.x)) && river_at(p) < -5.0;
  let kind = floor(fract(r.w * 7.0) * 3.0) + step(0.88, r.w);
  return Tree(vec3f(p.x, land_high(p) - 0.15, p.y), select(0.0, mix(7.0, 12.5, r.w), stands), kind, step(0.5, fract(r.z * 37.0)), r.x);
}
fn card_corner(i: u32) -> vec2f { return vec2f(f32(i == 1u || i == 2u || i == 4u), f32(i == 2u || i == 4u || i == 5u)); }
@vertex fn tree_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Card {
  // From the front to the back, so that what is hidden is not drawn.
  let tree = tree_of(k);
  let c = card_corner(i);
  let sway = 0.006 * tree.tall * c.y * c.y * sin(0.9 * view.time + 40.0 * tree.chance);
  let world = tree.foot + eye.right.xyz * ((c.x - 0.5) * tree.tall + sway) + vec3f(0.0, c.y * tree.tall, 0.0);
  return Card(shown_at(world), world, vec2f(mix(c.x, 1.0 - c.x, tree.turned), 1.0 - c.y), vec3f(tree.kind, tree.chance, 1.0 - 2.0 * tree.turned));
}
fn grown_at(uv: vec2f, layer: i32, one: vec2f, other: vec2f) -> vec4f { return textureSampleGrad(grown, framed, uv, layer, one, other); }
/** The light on a picture of leaves; what is no leaf is left out before any light is worked out. */
fn card_look(in: Card, tint: vec3f, thin: f32) -> vec3f {
  let one = dpdx(in.uv);
  let other = dpdy(in.uv);
  let layer = i32(in.own.x + 0.5);
  let c = grown_at(in.uv, layer, one, other);
  if (c.a < 0.30) { discard; }
  let shape = textureSampleGrad(grown_shape, framed, in.uv, layer, one, other);
  let m = normalize(2.0 * shape.xyz - 1.0 + vec3f(0.0, 0.0, 1e-3));
  let n = normalize(eye.right.xyz * m.x * in.own.z + vec3f(0.0, m.y, 0.0) - eye.ahead.xyz * m.z);
  let light = leaf_light(c.rgb / max(c.a, 0.02) * tint, n, shape.a, normalize(in.world - eye.at.xyz), thin);
  return exposed(hazed(light, in.world));
}
@fragment fn tree_fragment(in: Card) -> @location(0) vec4f {
  return vec4f(card_look(in, mix(vec3f(0.90, 0.98, 0.90), vec3f(1.22, 1.04, 0.86), in.own.y), 1.0), 1.0);
}
/** A tree's shadow, long over the field. */
const SHADE_STEPS = 10u;
@vertex fn shade_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Card {
  let tree = tree_of(k);
  let c = vec2f(f32((0x1au >> (i % 6u)) & 1u), (f32(i / 6u) + f32((0x34u >> (i % 6u)) & 1u)) / f32(SHADE_STEPS));
  let flat_ = length(eye.sun.xz);
  let way = -eye.sun.xz / flat_;
  let p = tree.foot.xz + way * (c.y * tree.tall * flat_ / eye.sun.y) + vec2f(-way.y, way.x) * (c.x - 0.5) * tree.tall;
  let world = vec3f(p.x, land_high(p) + 0.06 + 0.003 * (eye.at.z - p.y), p.y);
  return Card(shown_at(world), world, vec2f(c.x, 1.0 - c.y), vec3f(tree.kind, tree.chance, 1.0));
}
@fragment fn shade_fragment(in: Card) -> @location(0) vec4f {
  // Softer the farther from the tree.
  let blur = 0.010 + 0.030 * (1.0 - in.uv.y);
  let c = grown_at(in.uv, i32(in.own.x + 0.5), vec2f(blur, 0.0), vec2f(0.0, blur));
  return vec4f(0.0, 0.0, 0.0, 0.52 * smoothstep(0.1, 0.8, c.a));
}
/** Tufts of grass on both sides of the track. */
override BEYOND: bool = false;
const TUFT_ROW = 72u;
@vertex fn tuft_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Card {
  let row = f32(k / TUFT_ROW);
  let z0 = select(15.6 - 0.30 * row, -2.9 - 0.42 * row, BEYOND);
  // So many a lap, so that the round closes.
  let in_lap = select(2950.0, 1903.0, BEYOND);
  let apart = LINE_LONG / in_lap;
  let middle_ = eye.at.x + eye.ahead.x / max(0.3, -eye.ahead.z) * (eye.at.z - z0);
  let slot = floor((rolled() + middle_) / apart) - 0.5 * f32(TUFT_ROW) + f32(k % TUFT_ROW);
  let cell = vec2f(slot - in_lap * floor(slot / in_lap), row + select(0.0, 200.0, BEYOND));
  let r = vec4f(hash(cell + 0.5), hash(cell + 31.7), hash(cell + 77.1), hash(cell + 13.9));
  let p = vec2f((slot + r.x) * apart - rolled(), z0 + 0.3 * (r.y - 0.5));
  let at = vec2f((cell.x + r.x) * apart, p.y);
  let lush = noise(at * vec2f(0.55, 0.8));
  let edge = smoothstep(2.7, 3.7, abs(p.y) + 0.7 * noise(at * 1.7));
  // Lower toward both ends of the rows: beyond them the ground alone is seen.
  // From so far off that they do not fill the picture, none.
  let ends = smoothstep(0.5, 0.36, abs((slot + r.x) * apart - rolled() - middle_) / (f32(TUFT_ROW) * apart))
    * smoothstep(1.3, 0.95, eye.middle.z / eye.right.w * (eye.at.z - z0) / (f32(TUFT_ROW) * apart));
  let tall = (0.55 + 0.50 * r.z + 0.45 * lush) * edge * ends * step(0.12, r.w * edge);
  // Many are none: nothing more is worked out for them.
  if (tall < 0.2) { return Card(vec4f(0.0, 0.0, -1.0, 1.0), vec3f(0.0), vec2f(0.0), vec3f(0.0)); }
  let c = card_corner(i);
  let sway = 0.05 * tall * c.y * c.y * (sin(1.5 * view.time + 0.8 * at.x + 0.6 * at.y) + 0.4 * sin(3.7 * view.time + 2.3 * at.x));
  let world = vec3f(p.x, land_high(p) - 0.03, p.y) + eye.right.xyz * ((c.x - 0.5) * 1.15 * tall + sway) + vec3f(0.0, 0.62 * c.y * tall, 0.0);
  let turned = step(0.5, fract(r.x * 53.0));
  return Card(shown_at(world), world, vec2f(mix(c.x, 1.0 - c.x, turned), 1.0 - 0.62 * c.y), vec3f(4.0 + step(0.66, fract(r.w * 9.0 + 0.6 * lush)), lush, 1.0 - 2.0 * turned));
}
@fragment fn tuft_fragment(in: Card) -> @location(0) vec4f {
  let c = card_look(in, mix(vec3f(0.98, 0.86, 0.66), vec3f(0.74, 0.84, 0.78), in.own.y), 0.75);
  let sun = sunny(in.world + vec3f(0.0, 0.05, 0.0), vec3f(0.0, 1.0, 0.0));
  // Low tufts, all of about one tone, so that the ground before the engine is calm; the fire's light lies on those near it.
  let warm = vec3f(0.050, 0.036, 0.016) * hearth(in.world, vec3f(0.0, 1.0, 0.0)) * (1.0 - view.heat);
  let grey = vec3f(dot(c, vec3f(0.3, 0.55, 0.15))) * vec3f(0.80, 0.98, 1.35);
  return vec4f(mix(mix(c, grey, 0.55), vec3f(0.35, 0.375, 0.345), 0.55) * mix(0.62, 0.86, sun) + 0.5 * exposed(warm), 1.0);
}

// ---- The places along the line (model/loco-places.ts): their bodies, and what grows beside the track.
/** The track's metre that lies at x of the engine, and the other way round, the nearest one of the lap. */
fn metre_at(x: f32) -> f32 { return machine.place + x - FRONT_AT; }
fn x_of(metre: f32) -> f32 { let past = metre - machine.place; return past - LINE_LONG * round(past / LINE_LONG) + FRONT_AT; }
fn lap_at(x: f32) -> f32 { let m = metre_at(x); return m - LINE_LONG * floor((m + 40.0) / LINE_LONG); }
fn within_span(x: f32, span: vec2f, margin: f32) -> bool { let m = lap_at(x); return m > span.x - margin && m < span.y + margin; }
/** 1 where the valley is open under the bridge. */
fn gorge(x: f32) -> f32 {
  let m = lap_at(x);
  return smoothstep(BRIDGE_SPAN.x - 12.0, BRIDGE_SPAN.x + 3.0, m) * (1.0 - smoothstep(BRIDGE_SPAN.y - 3.0, BRIDGE_SPAN.y + 12.0, m));
}
/** How high the hill behind the cutting stands over the foot of its wall. */
fn hill_rim(x: f32) -> f32 {
  let m = lap_at(x);
  return max(0.0, min(1.0, min(m - CUTTING_SPAN.x, CUTTING_SPAN.y - m) / 14.0)) * (4.9 + 0.45 * sin(m / 4.3) + 0.3 * sin(m / 1.7));
}
/** m inside the river, below 0 outside; far off where there is none. */
fn river_at(p: vec2f) -> f32 {
  let m = lap_at(p.x);
  let close = smoothstep(440.0, 500.0, m) * (1.0 - smoothstep(690.0, 750.0, m));
  if (close == 0.0) { return -99.0; }
  let middle_ = -104.0 + 19.0 * sin(m / 31.0) + 7.0 * sin(m / 11.0 + 1.0);
  return mix(-99.0, 10.0 - abs(p.y - middle_) + 3.0 * (noise(vec2f(m, p.y) * 0.09) - 0.5), close);
}
/** The bed and stones of the track end at the abutments (`part_of`): each stretch of them toward the abutment on its side. */
fn on_bank(x: f32, stuff: u32, stretch: f32) -> f32 {
  if ((stuff != OF_BED && stuff != OF_STONE) || !within_span(x, BRIDGE_SPAN, 0.0)) { return x; }
  let m = lap_at(x);
  return x + select(BRIDGE_SPAN.y - m, BRIDGE_SPAN.x - m, lap_at(stretch) < 0.5 * (BRIDGE_SPAN.x + BRIDGE_SPAN.y));
}
/** A telegraph pole does not stand in a house, in rock or in the air. */
fn pole_clear(x: f32) -> bool { return !within_span(x, STATION_SPAN, 2.0) && !within_span(x, CUTTING_SPAN, 0.0) && !within_span(x, BRIDGE_SPAN, 4.0); }
/** Nor does its wire, which reaches to the next one. */
fn pole_stands(x: f32) -> bool { return pole_clear(x) && pole_clear(x + POLE_LAP); }
/** So many poles a lap stand a little farther apart than their wire was made: `part_of` stretches it. */
const POLE_LAP = LINE_LONG / 28.0;

/** Where a corner of the places is (`part_of`): x counts metres of the track; the fence repeats along the open line. */
fn built_part(corner: Corner, copy: f32) -> Part {
  let p = corner.at;
  if (((corner.word >> 8u) & 255u) == BY_BUILT) { return Part(vec3f(x_of(p.x), p.yz), corner.normal.xyz); }
  let start = (floor((machine.place - 30.0) / FENCE_LONG) + copy) * FENCE_LONG;
  let x = start + p.x - machine.place + FRONT_AT;
  let middle_ = x - p.x + 0.5 * FENCE_LONG;
  if (within_span(middle_, STATION_SPAN, 9.0) || within_span(middle_, CUTTING_SPAN, -6.0) || within_span(middle_, BRIDGE_SPAN, 9.0)) { return Part(vec3f(0.0, -100.0, 0.0), corner.normal.xyz); }
  return Part(vec3f(x, p.yz), corner.normal.xyz);
}
struct Built { @builtin(position) at: vec4f, @location(0) world: vec3f, @location(1) own: vec3f, @location(2) n: vec3f, @location(3) @interpolate(flat) word: u32 }
@vertex fn place_vertex(corner: Corner, @builtin(instance_index) copy: u32) -> Built {
  let part = built_part(corner, f32(copy));
  let t = places[LEAN].at.x;
  let world = leaned(part.q, t);
  // What the fragments read of their place stays with the piece: a fence's stretches all look alike.
  return Built(shown_at(world), world, corner.at, leaned(part.n + vec3f(PIVOT, 0.0, 0.0), t) - vec3f(PIVOT, 0.0, 0.0), corner.word);
}
/** Where water comes out of the cutting's wall: the track's metre and the height. */
const SEEPS = array<vec2f, 8>(vec2f(318.0, 2.9), vec2f(329.0, 2.3), vec2f(340.6, 3.1), vec2f(343.9, 2.6), vec2f(352.0, 3.2), vec2f(362.0, 2.4), vec2f(371.0, 3.0), vec2f(380.0, 2.0));
/** A photograph on a face, along the two ways in which the face lies. */
fn skinned(layer: i32, own: vec3f, n: vec3f) -> Surface {
  var at = own.xy;
  if (abs(n.y) > 0.6) { at = own.xz; } else if (abs(n.x) > 0.6) { at = own.zy; }
  return material(layer, at, dpdx(at), dpdy(at));
}
@fragment fn place_fragment(in: Built) -> @location(0) vec4f {
  let way = normalize(in.world - eye.at.xyz);
  var n = normalize(in.n);
  if (dot(n, way) > 0.0) { n = -n; }
  let own = in.own;
  let stuff = in.word & 255u;
  let chance = f32((in.word >> 16u) & 255u) / 255.0;
  let broad = noise3(own * 1.7);
  let small = noise3(own * 9.0);
  var look = Look(vec3f(0.1), 0.0, 0.85, n, vec3f(0.0));
  var open = 1.0;
  switch stuff {
    case ST_SIDING: {
      // Painted boards that lap over each other, weathered to the wood in places; the lower ones stand upright.
      let lap = fract(own.y / 0.13);
      let near = clamp(1.6 - 14.0 * length(fwidth(own.xy)), 0.0, 1.0) * step(1.25, own.y) * step(abs(n.y), 0.5);
      let boards = skinned(BOARDS, own, n);
      let worn = smoothstep(0.50, 0.80, 0.55 * noise3(own * vec3f(0.8, 5.0, 0.8)) + 0.45 * small + 0.12 * smoothstep(1.3, 0.4, own.y));
      look.color = mix(vec3f(0.200, 0.158, 0.082), vec3f(0.100, 0.090, 0.076), 0.75 * worn) * (0.7 + 0.45 * boards.height) * (0.85 + 0.3 * broad) * (1.0 - 0.55 * near * smoothstep(0.80, 0.98, lap));
      look.n = normalize(n - vec3f(0.0, 0.12 * near, 0.0));
      look.rough = 0.65;
    }
    case ST_SHINGLE: {
      // Split shingles in courses, each half a one on from the one below; their lower edges throw a fine line.
      let course = own.y / 0.075;
      let across_ = (own.x + 0.7 * own.z * step(own.x, 30.0)) / 0.16 + 0.5 * floor(course) + 0.12 * hash(vec2f(floor(course), 1.0));
      let soft_ = clamp(1.6 - 24.0 * length(fwidth(own.xy)), 0.0, 1.0);
      let edge = soft_ * (1.0 - smoothstep(0.04, 0.18, fract(course)));
      let joint = soft_ * (1.0 - smoothstep(0.02, 0.07, abs(fract(across_ + 0.5) - 0.5)));
      look.color = mix(vec3f(0.060, 0.052, 0.046), vec3f(0.098, 0.088, 0.078), hash(vec2f(floor(across_) + 7.0, floor(course)))) * (0.75 + 0.5 * broad) * (1.0 - 0.6 * max(edge, joint));
      look.color = mix(look.color, vec3f(0.050, 0.060, 0.028), 0.5 * smoothstep(0.62, 0.8, broad));
    }
    case ST_TRIM: { look.color = vec3f(0.046, 0.058, 0.044) * (0.8 + 0.4 * broad); look.rough = 0.5; }
    case ST_GLASS: {
      // Somebody is at work: lamps burn behind the depot's windows.
      look = Look(vec3f(0.018, 0.024, 0.030), 0.0, 0.05, n, vec3f(0.62, 0.29, 0.075) * (0.75 + 0.35 * broad));
    }
    case ST_STONE: { look.color = vec3f(0.200, 0.178, 0.150) * (0.72 + 0.45 * chance + 0.3 * (broad - 0.5)) * (0.85 + 0.3 * small); look.n = dented(touch_at(own, n, chance, 0.0), 0.006 * small + 0.02 * broad); }
    case ST_IRON: {
      let rust = 0.7 * smoothstep(0.62, 0.86, noise3(own * vec3f(2.3, 0.7, 2.3)) * 0.7 + small * 0.3);
      look = Look(mix(vec3f(0.062, 0.080, 0.078), vec3f(0.105, 0.058, 0.032), rust) * (0.85 + 0.3 * broad), 0.25 * (1.0 - rust), 0.45 + 0.4 * rust, n, vec3f(0.0));
    }
    case ST_CINDER: {
      let stones = skinned(BALLAST, own, n);
      look.color = stones.color * vec3f(0.340, 0.255, 0.185) * (0.5 + 0.7 * stones.height) * (0.7 + 0.6 * broad);
      look.color = mix(look.color, vec3f(0.115, 0.105, 0.050), 0.7 * smoothstep(0.45, 0.70, 0.6 * broad + 0.4 * small) * smoothstep(-3.0, -7.0, own.z));
    }
    case ST_SACK: { look.color = vec3f(0.185, 0.145, 0.095) * (0.7 + 0.5 * chance) * (0.8 + 0.3 * small); }
    case ST_LAMP: { look = Look(vec3f(0.40, 0.38, 0.32), 0.0, 0.08, n, vec3f(1.0, 0.52, 0.16)); }
    case ST_TIMBER: { let boards = skinned(BOARDS, vec3f(own.y, own.x + own.z, 0.0), vec3f(0.0, 0.0, 1.0)); look.color = vec3f(0.105, 0.080, 0.058) * (0.55 + 0.9 * boards.height) * (0.75 + 0.5 * chance); }
    case ST_EARTH: { look.color = mix(vec3f(0.095, 0.062, 0.036), vec3f(0.070, 0.095, 0.030), smoothstep(0.2, 0.8, n.y)) * (0.6 + 0.8 * small); }
    case ST_ROCK: {
      // Beds of different stone along their dip, weathered in patches; moss on the ledges.
      let dip = bed_of(own.x, own.y);
      let kind = noise(vec2f(dip * 1.7, floor(own.x / 37.0) * 5.0)) + 0.35 * (noise(vec2f(dip * 6.0, 3.0)) - 0.5);
      var c = mix(vec3f(0.074, 0.064, 0.052), vec3f(0.108, 0.074, 0.045), smoothstep(0.45, 0.68, kind));
      c = mix(c, vec3f(0.038, 0.041, 0.042), smoothstep(0.42, 0.28, kind));
      let layered = noise3(vec3f(own.x * 1.4, dip * 19.0, own.z * 1.4));
      c *= (0.72 + 0.56 * layered) * (0.62 + 0.76 * noise3(own * 1.3)) * (0.80 + 0.4 * noise3(own * 5.5));
      c = mix(c, vec3f(0.125, 0.122, 0.100), 0.45 * smoothstep(0.66, 0.84, noise3(own * 3.3 + 11.0) * 0.7 + 0.3 * small));
      c = mix(c, vec3f(0.038, 0.058, 0.014), smoothstep(0.40, 0.85, n.y) * smoothstep(0.35, 0.65, broad) + 0.6 * smoothstep(0.70, 0.86, noise3(own * vec3f(0.6, 1.3, 1.0) + 5.0)));
      // Water comes out of cracks and creeps down the stone as a thin dark film: it runs a way along each ledge before it
      // drops to the next, spreads below it, and has moss beside it.
      var wet = 0.0;
      var core = 0.0;
      var moss = 0.0;
      let ragged = 0.34 * (noise(vec2f(own.x * 2.6, own.y * 2.2)) - 0.5) + 0.16 * (noise(vec2f(own.x * 9.0, own.y * 7.0)) - 0.5);
      var springs = SEEPS;
      for (var k = 0; k < 8; k++) {
        let at = springs[k];
        if (abs(own.x - at.x - 0.5) > 2.6) { continue; }
        let below = smoothstep(at.y + 0.05, at.y - 0.2, own.y);
        let beds_down = max(0.0, (bed_of(at.x, at.y) - dip) / 0.55 + 0.5 * ragged);
        let along_ledge = smoothstep(0.62, 1.0, fract(beds_down));
        // The beds dip toward +x, and so the water goes.
        let off = abs(own.x - at.x - 0.17 * (floor(beds_down) + along_ledge) + ragged);
        let under = 1.0 - smoothstep(0.0, 0.55, fract(beds_down));
        let wide = (0.07 + 0.05 * min(beds_down, 4.0)) * (1.0 + 1.3 * under + 0.9 * along_ledge);
        wet = max(wet, smoothstep(wide * 1.5, wide * 0.5, off) * below);
        core = max(core, smoothstep(0.09, 0.0, off) * below);
        moss = max(moss, smoothstep(wide * 0.8, wide * 1.3, off) * smoothstep(wide * 3.0, wide * 1.6, off) * below);
      }
      c = mix(c, vec3f(0.030, 0.052, 0.012), moss * smoothstep(0.42, 0.66, noise3(own * 6.0 + 3.0)));
      // A few short glints where the sun meets the film, coming and going.
      let glint = core * smoothstep(0.74, 0.90, noise(vec2f(own.x * 34.0, own.y * 11.0 + view.time * 2.5))) * smoothstep(0.45, 0.7, noise(vec2f(own.x * 5.0, own.y * 4.0)));
      c *= mix(vec3f(1.0), vec3f(0.24, 0.28, 0.27), wet);
      look.color = c;
      look.rough = mix(0.92, 0.38, wet);
      look.glows = glint * vec3f(0.14, 0.16, 0.18);
      look.n = dented(touch_at(own, n, chance, 0.0), (0.05 * noise3(own * vec3f(3.0, 6.0, 3.0)) + 0.02 * noise3(own * vec3f(9.0, 15.0, 9.0)) + 0.007 * noise3(own * 26.0)) * (1.0 - 0.35 * wet));
      // What lies back in the face sees little sky.
      let back = own.z + 3.95 + 0.09 * (own.y + 1.0);
      open = mix(0.30, 1.0, smoothstep(-0.55, 0.12, back)) * mix(0.55, 1.0, smoothstep(-1.1, 0.3, own.y));
      // The other side of the cutting, behind the eye, still shades the foot from the low sun.
      let shaded = smoothstep(1.9, 1.2, own.y - 1.1 * (noise(vec2f(own.x * 0.17, 2.0)) - 0.5) - 0.5 * (noise(vec2f(own.x * 0.9, 5.0)) - 0.5));
      look.color *= mix(0.7, 1.0, open) * mix(1.0, 0.48, shaded);
    }
    default: {}
  }
  // Under the depot's wide roof it is shady.
  if (stuff != ST_ROCK && within_span(in.world.x, STATION_SPAN, 0.0) && own.x > 40.0 && own.x < 52.0 && own.z < -5.3 && own.y < 3.3) { open *= mix(0.75, 0.35, smoothstep(1.2, 2.9, own.y)); }
  // The lamp on the platform (`lamp` in model/loco-places.ts) and the light out of the agent's bay; `own.x` counts the track's metres.
  var lamps_ = vec3f(0.0);
  for (var k = 0; k < 2; k++) {
    let to = select(vec3f(50.92, 3.2, -3.3), vec3f(45.65, 2.0, -5.2), k == 1) - own;
    let d2 = dot(to, to);
    lamps_ += vec3f(1.0, 0.56, 0.22) * select(9.0, 2.5, k == 1) * (0.25 + 0.75 * max(0.0, dot(n, to) / sqrt(d2))) / (1.2 + d2);
  }
  var c = lit(look, in.world, way, lamps_, open);
  // Heavy walls keep their depth: less of the morning lies over them.
  // At dusk more of the air lies between: what stands there stays behind the engine.
  let veil = select(select(0.30, 0.22, stuff == ST_ROCK), 0.08, stuff == ST_CINDER) * select(1.0, 0.0, stuff == ST_GLASS || stuff == ST_LAMP);
  // Calmer and paler than the engine.
  c = mix(mix(c, vec3f(dot(c, vec3f(0.3, 0.55, 0.15))), 0.14), DUSK_AIR, veil);
  return vec4f(exposed(hazed(c, in.world)), 1.0);
}

/** The beds dip along the line, as `dipped` in model/loco-places.ts. */
fn bed_of(m: f32, y: f32) -> f32 { return y + 0.24 * m + 0.35 * sin(m / 3.1) + 0.2 * sin(m / 1.27 + 1.0); }
/** What grows close beyond the track and passes: the valley's woods under the bridge, low bushes along the open line, and
 * on the rock of the cutting ferns in its ledges and grass over its edge (`FERN_AT`, from model/loco-places.ts). */
const WOODS = 56u;
const BUSHES = 16u;
const WOODS_APART = LINE_LONG / 621.0;
const BUSHES_APART = LINE_LONG / 393.0;
@vertex fn beside_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Card {
  let c = card_corner(i);
  var foot: vec3f;
  var tall: f32;
  var kind: f32;
  var chance_ = 0.5;
  var turned = 0.0;
  var stands: bool;
  if (k < WOODS) {
    let slot = floor((machine.place - 60.0) / WOODS_APART) + f32(k);
    let cell = slot - 621.0 * floor(slot / 621.0);
    let r = vec4f(hash(vec2f(cell, 3.1)), hash(vec2f(cell, 17.3)), hash(vec2f(cell, 41.9)), hash(vec2f(cell, 77.7)));
    let x = (slot + r.x) * WOODS_APART - machine.place + FRONT_AT;
    let deep_ = -46.0 - 44.0 * r.y;
    foot = vec3f(x, land_high(vec2f(x, deep_)) - 0.3, deep_);
    kind = floor(fract(r.w * 13.0) * 4.0);
    tall = 6.5 + 5.0 * r.z;
    chance_ = r.y;
    turned = step(0.5, r.x);
    stands = gorge(x) > 0.9 && r.z + r.x > 1.2 && river_at(vec2f(x, deep_)) < -4.0;
  } else if (k < WOODS + BUSHES) {
    let slot = floor((machine.place - 30.0) / BUSHES_APART) + f32(k - WOODS);
    let cell = slot - 393.0 * floor(slot / 393.0);
    let r = vec4f(hash(vec2f(cell, 503.1)), hash(vec2f(cell, 517.3)), hash(vec2f(cell, 541.9)), hash(vec2f(cell, 577.7)));
    let x = (slot + r.x) * BUSHES_APART - machine.place + FRONT_AT;
    let young = r.w > 0.93;
    let z = select(-3.2 - 1.2 * r.y, -6.0 - 2.0 * r.y, young);
    tall = select(1.5 + 1.2 * r.z, 3.5 + 1.5 * r.z, young);
    // Sunk into the slope, so that a crown alone shows.
    foot = vec3f(x, land_high(vec2f(x, z)) - select(0.36, 0.05, young) * tall, z);
    kind = floor(fract(r.w * 7.0) * 3.0);
    chance_ = r.y;
    turned = step(0.5, fract(r.x * 9.0));
    stands = (young || fract(r.x * 17.0) > 0.3) && !within_span(x, STATION_SPAN, 9.0) && !within_span(x, CUTTING_SPAN, -3.0) && !within_span(x, BRIDGE_SPAN, 3.0);
  } else {
    var all = FERN_AT;
    let one = all[k - WOODS - BUSHES];
    let x = x_of(one.x);
    foot = vec3f(x, one.y, one.z);
    tall = abs(one.w);
    chance_ = hash(one.xy);
    turned = step(0.5, fract(one.x * 3.7));
    kind = select(6.0, select(4.0, 5.0, chance_ > 0.7), one.w < 0.0);
    stands = abs(x - PIVOT) < 34.0;
  }
  let world = leaned(foot + vec3f((c.x - 0.5) * tall, c.y * tall, 0.0), places[LEAN].at.x);
  var out = Card(shown_at(world), world, vec2f(mix(c.x, 1.0 - c.x, turned), 1.0 - c.y), vec3f(kind, chance_, 1.0 - 2.0 * turned));
  if (!stands) { out.at = vec4f(0.0, 0.0, -1.0, 1.0); }
  return out;
}
