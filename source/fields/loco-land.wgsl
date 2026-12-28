// The valley the train climbs out of, early on a clear morning. All of it is only drawn. Sky, the three slopes beyond the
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

fn plain_at(x: f32) -> f32 { return x + machine.gone; }
/** The rail climbs, the valley stays: how far it has sunk. */
fn sunk() -> f32 { return 0.85 * machine.height; }
fn bank_at(p: vec2f) -> f32 { return places[LEAN].at.x * (p.x - PIVOT) - 0.66 - max(0.0, abs(p.y) - 2.3) * 0.42; }
fn land_high(p: vec2f) -> f32 {
  let away = max(0.0, -p.y);
  let q = vec2f(plain_at(p.x), p.y);
  let floor_ = -2.6 - 6.2 * smoothstep(14.0, 120.0, away) + 1.1 * (noise(q * 0.032) - 0.5) - sunk();
  let bank_ = bank_at(p) - 0.10 * noise(q * vec2f(0.7, 0.9));
  let k = clamp(0.5 + 0.5 * (bank_ - floor_) / 0.9, 0.0, 1.0);
  return mix(floor_, bank_, k) + 0.45 * k * (1.0 - k);
}
const MORNING = vec3f(0.66, 0.63, 0.62); // the air in between
fn hazed(c: vec3f, p: vec3f) -> vec3f {
  let far = distance(p, eye.at.xyz);
  if (far < 34.0) { return c; }
  let low = clamp((2.0 - sunk() - p.y) / 11.0, 0.0, 1.0);
  return mix(c, MORNING, (1.0 - exp(-(far - 34.0) * 0.0012)) + 0.26 * low * smoothstep(85.0, 200.0, far));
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
    let y = p.y + sunk();
    if (y > s.z) { continue; }
    let one = t * pixel;
    let found = textureSampleGrad(slopes, endless, vec2f(plain_at(p.x) / s.w, (s.z - y) / (s.z - s.y)), k, vec2f(one / s.w, 0.0), vec2f(0.0, one / (s.z - s.y)));
    // Air between, and morning mist on the low ground.
    let mist = 0.42 * exp(-max(0.0, y - s.y) / (0.26 * (s.z - s.y))) + select(select(0.52, 0.22, k == 1), 0.07, k == 0);
    c = mix(c, vec3f(0.0), found.a) + mix(LIT_MOST * found.rgb, MORNING * found.a, min(0.92, mist));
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
  // Rows closer together near the eye, from before the lower edge to where the first slope stands.
  let t = f32(row + (i & 1u)) / f32(LAND_ROWS);
  let z = mix(16.0, -151.0, t * (0.22 + 0.78 * t));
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
  let at = vec2f(plain_at(p.x), p.z);
  let bank_ = smoothstep(24.0, 12.0, abs(p.z));
  let field = field_at(at);
  let layer = select(field.layer, GRASS, bank_ > 0.5);
  let one = dpdx(at);
  let other = dpdy(at);
  let grows = material(layer, at, one, other);
  let wide = material(COUNTRY, at, one, other);
  var c = mix(field.color, vec3f(0.092, 0.108, 0.038), bank_) * grows.color * (0.45 + 0.55 * wide.color) * (0.50 + 0.85 * grows.height);
  // Rows of the plough and the drill, a path along each field.
  if (bank_ < 0.5) {
    let rows = 0.5 + 0.5 * sin(at.x * 5.2 + 0.6 * sin(at.y * 0.05));
    c *= 1.0 - 0.30 * rows * clamp(1.0 - 2.0 * length(vec2f(one.x, other.x)), 0.0, 1.0) * select(0.0, select(0.45, 1.0, field.layer == SOIL), field.layer != GRASS);
    c = mix(c, vec3f(0.052, 0.060, 0.024), smoothstep(2.6, 0.8, field.edge));
  }
  let n = normalize(normalize(in.n) + vec3f(grows.normal.x, 0.0, grows.normal.y));
  let sun = select(1.0, sunny(p, vec3f(0.0, 1.0, 0.0)), p.z > -14.0);
  let light = c * (SUNLIGHT * 0.80 * (max(0.0, dot(n, eye.sun.xyz)) + 0.03) * sun + 0.85 * around(n, 1.0) * mix(0.45, 1.0, grows.height));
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
  let cell = vec2f(floor((machine.gone + middle_) / apart) - 0.5 * f32(TREE_ROW) + f32(k % TREE_ROW), row);
  let r = vec4f(hash(cell + 0.5), hash(cell + 31.7), hash(cell + 77.1), hash(cell + 113.9));
  let p = vec2f((cell.x + r.x) * apart - machine.gone, z - 12.0 * r.y);
  // Along a hedge they stand closer than in the open field.
  let edge = field_at(vec2f(plain_at(p.x), p.y)).edge;
  let stands = r.z < select(0.12, 0.50, edge < 6.0);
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
fn card_look(in: Card, tint: vec3f, thin: f32) -> vec4f {
  let one = dpdx(in.uv);
  let other = dpdy(in.uv);
  let layer = i32(in.own.x + 0.5);
  let c = grown_at(in.uv, layer, one, other);
  let shape = textureSampleGrad(grown_shape, framed, in.uv, layer, one, other);
  let m = normalize(2.0 * shape.xyz - 1.0 + vec3f(0.0, 0.0, 1e-3));
  let n = normalize(eye.right.xyz * m.x * in.own.z + vec3f(0.0, m.y, 0.0) - eye.ahead.xyz * m.z);
  let light = leaf_light(c.rgb / max(c.a, 0.02) * tint, n, shape.a, normalize(in.world - eye.at.xyz), thin);
  return vec4f(exposed(hazed(light, in.world)), clamp((c.a - 0.30) / max(0.25, fwidth(c.a)) + 0.5, 0.0, 1.0));
}
@fragment fn tree_fragment(in: Card) -> @location(0) vec4f {
  let c = card_look(in, mix(vec3f(0.90, 0.98, 0.90), vec3f(1.22, 1.04, 0.86), in.own.y), 1.0);
  if (c.a < 0.5) { discard; }
  return c;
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
const TUFT_ROW = 46u;
@vertex fn tuft_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Card {
  let row = f32(k / TUFT_ROW);
  let z0 = select(15.6 - 0.30 * row, -2.9 - 0.42 * row, BEYOND);
  let apart = select(0.40, 0.62, BEYOND);
  let middle_ = eye.at.x + eye.ahead.x / max(0.3, -eye.ahead.z) * (eye.at.z - z0);
  let cell = vec2f(floor((machine.gone + middle_) / apart) - 0.5 * f32(TUFT_ROW) + f32(k % TUFT_ROW), row + select(0.0, 200.0, BEYOND));
  let r = vec4f(hash(cell + 0.5), hash(cell + 31.7), hash(cell + 77.1), hash(cell + 13.9));
  let p = vec2f((cell.x + r.x) * apart - machine.gone, z0 + 0.3 * (r.y - 0.5));
  let at = vec2f(plain_at(p.x), p.y);
  let lush = noise(at * vec2f(0.55, 0.8));
  let edge = smoothstep(2.7, 3.7, abs(p.y) + 0.7 * noise(at * 1.7));
  let tall = (0.55 + 0.50 * r.z + 0.45 * lush) * edge * step(0.12, r.w * edge);
  let c = card_corner(i);
  let sway = 0.05 * tall * c.y * c.y * (sin(1.5 * view.time + 0.8 * at.x + 0.6 * at.y) + 0.4 * sin(3.7 * view.time + 2.3 * at.x));
  let world = vec3f(p.x, land_high(p) - 0.03, p.y) + eye.right.xyz * ((c.x - 0.5) * 1.15 * tall + sway) + vec3f(0.0, 0.62 * c.y * tall, 0.0);
  let turned = step(0.5, fract(r.x * 53.0));
  var out = Card(shown_at(world), world, vec2f(mix(c.x, 1.0 - c.x, turned), 1.0 - 0.62 * c.y), vec3f(4.0 + step(0.66, fract(r.w * 9.0 + 0.6 * lush)), lush, 1.0 - 2.0 * turned));
  if (tall < 0.2) { out.at = vec4f(0.0, 0.0, -1.0, 1.0); }
  return out;
}
@fragment fn tuft_fragment(in: Card) -> @location(0) vec4f {
  var c = card_look(in, mix(vec3f(0.98, 0.86, 0.66), vec3f(0.74, 0.84, 0.78), in.own.y), 0.75);
  if (c.a < 0.5) { discard; }
  let sun = sunny(in.world + vec3f(0.0, 0.05, 0.0), vec3f(0.0, 1.0, 0.0));
  return vec4f(c.rgb * mix(0.50, 1.0, sun), c.a);
}
