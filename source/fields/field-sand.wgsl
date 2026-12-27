// Grains and what holds them (runtime/field-sand.ts), in their own colours, as loaded plastic between crossed filters, or
// by how fast they move. Colours are mixed as the eye sees them and leave through `light_of`, as the picture is linear.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the ground's left end
  shown: f32, fringe: f32, floor: f32, top: f32, // which view, the load over a grain's radius that sets how fast its colours go round, and where the space between the walls begins and ends
}
struct Grain { off: vec2f, vel: vec2f, angle: f32, spin: f32, metre: i32, radius: f32, }
struct Touch { other: u32, slide: f32, roll: f32, push: f32, }
struct Wall { a: vec2f, b: vec2f, vel: vec2f, radius: f32, on: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> grains: array<Grain>;
@group(0) @binding(2) var<storage, read> touches: array<Touch>;
@group(0) @binding(3) var<storage, read> walls: array<Wall>;

const OWN = 0u;
const FORCES = 1u;

fn shows() -> u32 { return u32(view.shown); }
fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn hash(a: f32, b: f32) -> f32 { return fract(sin(a * 12.9898 + b * 78.233) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i.x, i.y), hash(i.x + 1.0, i.y), w.x), mix(hash(i.x, i.y + 1.0), hash(i.x + 1.0, i.y + 1.0), w.x), w.y);
}
fn placed(world: vec2f) -> vec4f {
  let pixel = view.origin + world.x * view.across + world.y * view.up;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
fn pixels() -> f32 { return length(view.across); }
fn covered(c: vec3f, alpha: f32) -> vec4f { return vec4f(light_of(c) * alpha, alpha); }

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let own = shows() == OWN;
  // A dim room with a lamp behind the sand.
  let lamp = exp(-dot((p - vec2f(16.0, 9.0)) / vec2f(17.0, 11.0), (p - vec2f(16.0, 9.0)) / vec2f(17.0, 11.0)));
  var c = select(mix(vec3f(0.040, 0.047, 0.064), vec3f(0.075, 0.087, 0.115), lamp), mix(vec3f(0.115, 0.155, 0.195), vec3f(0.36, 0.44, 0.485), lamp), own);
  let right = max(walls[SLIDE].on * walls[SLIDE].a.x, walls[2].on * walls[2].a.x);
  if (walls[1].on != 0.0 && p.x > walls[1].a.x && p.x < right && p.y > view.floor && p.y < view.top) {
    c = select(c * 0.72, mix(c, vec3f(0.66, 0.74, 0.76), 0.13 + 0.05 * smoothstep(0.02, 0.0, abs(fract((p.x + 0.7 * p.y) / 9.0) - 0.5) - 0.1)), own);
  }
  if (p.y < 0.0) {
    let deep = -p.y;
    let stone = 0.86 + 0.2 * noise(p * vec2f(0.7, 3.0)) + 0.10 * noise(p * 9.0);
    c = select(vec3f(0.085, 0.098, 0.122), vec3f(0.225, 0.215, 0.215), own) * stone * mix(1.0, 0.45, smoothstep(0.0, 3.0, deep));
    c += select(vec3f(0.10, 0.12, 0.15), vec3f(0.20, 0.18, 0.15), own) * smoothstep(0.10, 0.0, deep);
  }
  return vec4f(light_of(c), 1.0);
}

struct Seen {
  @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) @interpolate(flat) turn: vec2f,
  @location(2) @interpolate(flat) id: u32, @location(3) @interpolate(flat) size: vec2f, // its radius in metres; how fast it moves
  // Its touches: which way they are, as long as they push hard.
  @location(4) @interpolate(flat) push01: vec4f, @location(5) @interpolate(flat) push23: vec4f,
  @location(6) @interpolate(flat) push45: vec4f, @location(7) @interpolate(flat) push67: vec4f,
}
fn place(g: Grain) -> vec2f { return vec2f(vec2i((g.metre << 16u) >> 16u, g.metre >> 16u)) + g.off; }
fn quad(k: u32) -> vec2f { return vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0; }
@vertex fn grain_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Seen {
  let g = grains[i];
  var out: Seen;
  out.at = vec4f(2.0, 2.0, 0.0, 1.0);
  if (g.radius <= 0.0) { return out; }
  // A hair more for its soft edge.
  let q = quad(k) * (1.0 + 1.0 / (g.radius * pixels())) * select(1.0, 1.12, shows() != FORCES);
  let at = place(g);
  out.at = placed(at + q * g.radius);
  out.local = q;
  out.turn = vec2f(cos(g.angle), sin(g.angle));
  out.id = i;
  out.size = vec2f(g.radius, length(g.vel));
  if (shows() != FORCES) { return out; }
  var push: array<vec2f, 8>;
  var n = 0u;
  for (var t = i * NEAR; t < (i + 1u) * NEAR && n < 8u; t++) {
    if (touches[t].other == 0xffffffffu) { break; }
    if (touches[t].push < 0.05) { continue; }
    let q = grains[touches[t].other];
    push[n] = normalize(vec2f(vec2i((q.metre << 16u) >> 16u, q.metre >> 16u) - vec2i((g.metre << 16u) >> 16u, g.metre >> 16u)) + q.off - g.off) * touches[t].push;
    n++;
  }
  for (var w = 0u; w < WALLS && n < 8u; w++) {
    let felt = touches[arrayLength(&grains) * NEAR + i * WALLS + w].push;
    if (walls[w].on == 0.0 || felt < 0.05) { continue; }
    let start = at - walls[w].a;
    let way = walls[w].b - walls[w].a;
    push[n] = normalize(way * clamp(dot(start, way) / max(dot(way, way), 1e-9), 0.0, 1.0) - start) * felt;
    n++;
  }
  out.push01 = vec4f(push[0], push[1]);
  out.push23 = vec4f(push[2], push[3]);
  out.push45 = vec4f(push[4], push[5]);
  out.push67 = vec4f(push[6], push[7]);
  return out;
}

/** A disc of clear plastic under the loads at its rim: the stress runs out from each of them (Flamant's solution). */
fn loaded(in: Seen, edge: f32) -> vec3f {
  var pushes = array(in.push01.xy, in.push01.zw, in.push23.xy, in.push23.zw, in.push45.xy, in.push45.zw, in.push67.xy, in.push67.zw);
  let u = in.local;
  var shear = vec2f(0.0);
  var chain = 0.0;
  for (var k = 0u; k < 8u; k++) {
    let l2 = dot(pushes[k], pushes[k]);
    if (l2 == 0.0) { break; }
    let hard = sqrt(l2);
    let n = pushes[k] / hard;
    let v = u - n;
    let r = max(length(v), 0.12);
    let stress = 2.0 * hard * max(0.0, -dot(v, n) / r) / (3.1415927 * r * in.size.x);
    shear += stress / (r * r) * vec2f(v.x * v.x - v.y * v.y, 2.0 * v.x * v.y);
    // The chain from its middle to the touch, as wide as the push is hard.
    let part = min(2.6 * hard / in.size.x / view.fringe, 1.4);
    let off = length(u - n * clamp(dot(u, n), 0.0, 1.0)) / (0.10 + 0.24 * part);
    chain = max(chain, part * (0.8 * exp(-2.0 * off * off) + 0.18 * exp(-off)));
  }
  let rounds = rounds_at(length(shear) / view.fringe);
  let rim = dot(u, u);
  let own = 0.75 + 0.5 * hash(f32(in.id), 1.0);
  let dark = vec3f(0.105, 0.125, 0.155) * own + vec3f(0.060, 0.072, 0.090) * smoothstep(0.55, 1.0, rim);
  return dark + 0.92 * fringes(rounds, fwidth(rounds)) + chain * mix(vec3f(0.22, 0.42, 0.80), vec3f(0.75, 0.62, 0.40), min(chain, 1.0));
}

/** How far a place lies out in a grain with corners: 1 is its edge. */
fn cornered(u: vec2f, id: f32) -> f32 {
  var far = 0.0;
  for (var k = 0.0; k < 7.0; k += 1.0) {
    let a = 0.8975979 * (k + 0.55 * hash(id, k));
    far = max(far, dot(u, vec2f(cos(a), sin(a))) * (0.95 + 0.13 * hash(id, k + 20.0)));
  }
  // The corners are worn.
  return mix(far, length(u), 0.35);
}
fn sand_colour(id: f32) -> vec3f {
  let kind = hash(id, 3.0);
  var c = mix(vec3f(0.80, 0.60, 0.35), vec3f(0.90, 0.75, 0.50), hash(id, 4.0));
  if (kind > 0.62) { c = mix(vec3f(0.66, 0.44, 0.25), vec3f(0.76, 0.52, 0.31), hash(id, 5.0)); }
  if (kind > 0.84) { c = vec3f(0.92, 0.86, 0.74); }
  if (kind > 0.93) { c = vec3f(0.50, 0.36, 0.28); }
  if (kind > 0.97) { c = vec3f(0.55, 0.55, 0.55); }
  return c;
}
@fragment fn grain_fragment(in: Seen) -> @location(0) vec4f {
  let id = f32(in.id);
  // How many of its radii a pixel is.
  let fine = 1.0 / (in.size.x * pixels());
  if (shows() == FORCES) {
    let edge = length(in.local);
    return covered(loaded(in, edge), clamp((1.0 - edge) / fine + 0.5, 0.0, 1.0));
  }
  let u = vec2f(in.turn.x * in.local.x + in.turn.y * in.local.y, in.turn.x * in.local.y - in.turn.y * in.local.x);
  let edge = cornered(u, id);
  let alpha = clamp((1.0 - edge) / fine + 0.5, 0.0, 1.0);
  if (alpha == 0.0) { discard; }
  // Lit from the upper left, round at the rim, with specks that turn along.
  let round = smoothstep(0.35, 1.0, edge);
  let light = 0.86 + round * 0.42 * dot(in.local, vec2f(-0.55, 0.83)) - 0.16 * round * round;
  let speck = 0.90 + 0.20 * noise(u * 3.1 + 17.0 * hash(id, 8.0)) * smoothstep(0.35, 0.12, fine);
  var c = sand_colour(id);
  if (shows() != OWN) {
    let fast = in.size.y / (in.size.y + 0.5);
    c = mix(vec3f(0.36, 0.39, 0.43) * (0.85 + 0.3 * hash(id, 4.0)), mix(vec3f(0.92, 0.46, 0.10), vec3f(1.0, 0.86, 0.45), smoothstep(0.6, 1.0, fast)), smoothstep(0.02, 0.5, fast));
  }
  let shine = 0.16 * exp(-9.0 * dot(in.local - vec2f(-0.35, 0.45), in.local - vec2f(-0.35, 0.45)));
  return covered(c * light * speck + shine, alpha);
}

/** Dark sand behind the grains, so that a heap is solid. */
@vertex fn back_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Seen {
  let g = grains[i];
  var out: Seen;
  out.at = vec4f(2.0, 2.0, 0.0, 1.0);
  // What flies has nothing behind it.
  if (g.radius <= 0.0 || touches[i * NEAR + 2u].other == 0xffffffffu || touches[i * NEAR + 1u].other == 0xffffffffu || touches[i * NEAR].other == 0xffffffffu) { return out; }
  out.at = placed(place(g) + quad(k) * g.radius * 1.5);
  out.local = quad(k);
  return out;
}
@fragment fn back_fragment(in: Seen) -> @location(0) vec4f {
  let c = select(vec3f(0.13, 0.14, 0.16), vec3f(0.30, 0.20, 0.12), shows() == OWN);
  return covered(c, smoothstep(1.0, 0.8, length(in.local)));
}

struct Solid { @builtin(position) at: vec4f, @location(0) world: vec2f, @location(1) @interpolate(flat) id: u32, @location(2) @interpolate(flat) ends: vec4f, @location(3) @interpolate(flat) radius: f32, }
/** The walls but the ground, then the grips on the plate and the wall that move. */
@vertex fn wall_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Solid {
  var out: Solid;
  out.at = vec4f(2.0, 2.0, 0.0, 1.0);
  let grip = i >= WALLS;
  let w = select(i, select(PLATE, SLIDE, i == WALLS + 1u), grip);
  let wall = walls[w];
  if (wall.on == 0.0 || i == 0u) { return out; }
  out.id = i;
  out.ends = vec4f(wall.a, wall.b);
  out.radius = wall.radius;
  if (grip) {
    let at = select(vec2f(0.5 * (wall.a.x + wall.b.x), wall.a.y + 0.36), wall.b + vec2f(0.0, 0.18), w == SLIDE);
    let half = select(vec2f(0.9, 0.0), vec2f(0.0), w == SLIDE);
    out.ends = vec4f(at - half, at + half);
    out.radius = select(0.2, 0.36, w == SLIDE);
  }
  let low = min(out.ends.xy, out.ends.zw) - out.radius - 0.1;
  let high = max(out.ends.xy, out.ends.zw) + out.radius + 0.1;
  out.world = mix(low, high, 0.5 * quad(k) + 0.5);
  out.at = placed(out.world);
  return out;
}
@fragment fn wall_fragment(in: Solid) -> @location(0) vec4f {
  let start = in.world - in.ends.xy;
  let way = in.ends.zw - in.ends.xy;
  let v = start - way * clamp(dot(start, way) / max(dot(way, way), 1e-9), 0.0, 1.0);
  let edge = length(v) / in.radius;
  let alpha = clamp((1.0 - edge) * in.radius * pixels() + 0.5, 0.0, 1.0);
  if (alpha == 0.0) { discard; }
  let light = 0.80 + 0.5 * dot(v / in.radius, vec2f(-0.5, 0.75)) + 0.35 * exp(-12.0 * dot(v / in.radius - vec2f(-0.3, 0.4), v / in.radius - vec2f(-0.3, 0.4)));
  var c = select(vec3f(0.27, 0.32, 0.39), vec3f(0.55, 0.60, 0.63), shows() == OWN);
  if (in.id >= WALLS) { c = vec3f(0.91, 0.63, 0.23); }
  if (in.id == HAND) { c = select(vec3f(0.36, 0.43, 0.53), vec3f(0.60, 0.65, 0.69), shows() == OWN); }
  return covered(c * light, alpha);
}
