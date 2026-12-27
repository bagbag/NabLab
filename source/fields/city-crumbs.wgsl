// Crumbs and sparks that fly where joints break, and how warm fire leaves each piece. They are only drawn: nothing in the
// city feels them. Each joint has its
// own few, which rest until it goes (runtime/city-crumbs.ts).
struct City { stiffness: f32, dt: f32, gravity: f32, damping: f32, holds: vec4f, pad: f32, side: f32, count: u32, time: f32, pulse: vec4f, }
struct Piece { off: vec2f, vel: vec2f, angle: f32, spin: f32, metre: i32, info: u32, }
struct Bond { stretch: f32, bend: f32, worn: f32, alive: f32, }
struct Fixture { links: vec4i, cell: vec4f, home: vec2f, tough: vec2f, pane: vec4f, }
struct Crumb { at: vec2f, vel: vec2f, age: f32, heat: f32, pad: vec2f, }
@group(0) @binding(0) var<uniform> city: City;
@group(0) @binding(1) var<uniform> step: f32;
@group(0) @binding(2) var<storage, read> pieces: array<Piece>;
@group(0) @binding(3) var<storage, read> fixtures: array<Fixture>;
@group(0) @binding(4) var<storage, read> bonds: array<Bond>;
@group(0) @binding(5) var<storage, read_write> crumbs: array<Crumb>;
@group(0) @binding(6) var air: texture_2d<f32>;
@group(0) @binding(7) var heap: texture_2d<f32>;
@group(0) @binding(8) var smooth_clamp: sampler;
// Per piece: 0 is the evening's air, 1 a fire.
@group(0) @binding(9) var<storage, read_write> warmth: array<f32>;

fn dust_cells() -> vec2i { return vec2i(textureDimensions(air)); }
/** Three chances of a crumb's own. */
fn chances(i: u32) -> vec3f {
  var v = vec3u(i, i ^ 0x9e3779b9u, i + 77u) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}
fn place(p: Piece) -> vec2f { return vec2f(vec2i((p.metre << 16u) >> 16u, p.metre >> 16u)) + p.off; }
fn seen(map: texture_2d<f32>, p: vec2f) -> vec3f {
  return textureSampleLevel(map, smooth_clamp, (p - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells())), 0.0).xyz;
}
/** How much rubble or soil fills a place. */
fn filled(p: vec2f) -> f32 { let there = seen(heap, p); return there.x + there.z; }

/** Fire at its sides and the light of a charge warm a piece, and so does bending steel; then it cools slowly. */
fn warmed(i: u32) -> f32 {
  let p = place(pieces[i]);
  var hot = 0.0;
  var light = 0.0;
  for (var k = 0; k < 4; k++) {
    let way = select(vec2f(0.4, 0.0), vec2f(0.0, 0.4), (k & 1) == 1) * select(1.0, -1.0, k > 1);
    let here = textureSampleLevel(air, smooth_clamp, (p + way - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells())), 0.0);
    hot = max(hot, here.z);
    light = max(light, here.w);
  }
  let was = warmth[i];
  let taken = max(hot - was, 0.0) * 2.5 + 0.12 * light;
  let bent = select(0.0, 0.5 * max(bonds[2u * i].worn, bonds[2u * i + 1u].worn), (pieces[i].info & 7u) == 1u);
  return max(min(was + taken * step, 1.0) * exp(-0.12 * step), min(bent, 0.2));
}

@compute @workgroup_size(64)
fn crumbs_fly(@builtin(global_invocation_id) id: vec3u) {
  let b = id.x / CRUMBS;
  if (b >= 2u * city.count) { return; }
  if (id.x % (2u * CRUMBS) == 0u) { warmth[b >> 1u] = warmed(b >> 1u); }
  var own = crumbs[id.x];
  let i = b >> 1u;
  let luck = chances(id.x);
  if (own.age == 0.0) {
    let other = select(fixtures[i].links.x, fixtures[i].links.y, (b & 1u) == 1u);
    if (other < 0 || bonds[b].alive != 0.0) { return; }
    let A = pieces[i];
    let B = pieces[other];
    // Cracks in glass are many, and most let nothing go.
    if (((A.info & 7u) == 2u || (B.info & 7u) == 2u) && luck.z > 0.2) { return; }
    // By when it breaks, so that the same joint throws them another way in the next collapse.
    let throw_ = chances(id.x ^ bitcast<u32>(city.time));
    own.at = mix(place(A), place(B), 0.5) + (throw_.xy - 0.5) * city.side;
    let vel = 0.5 * (A.vel + B.vel);
    let way = 6.2832 * throw_.x;
    own.vel = vel + vec2f(cos(way), sin(way) + 0.35) * (0.6 + 6.5 * throw_.y * throw_.y + 0.35 * min(length(vel), 30.0) * throw_.z);
    // Steel tears hot, and so does what breaks in the fire of a charge.
    let since = city.time - city.pulse.w;
    let fire = city.pulse.z > 0.0 && since > 0.0 && since < 0.3 && distance(own.at, city.pulse.xy) < 9.0;
    let steel = (A.info & B.info & 7u) == 1u;
    own.heat = select(0.0, 0.7 + 0.6 * luck.z, steel || (fire && fract(luck.x * 16.0) < 0.4));
  }
  let dt = step;
  own.age += dt;
  own.heat *= exp(-dt * (1.0 + 1.6 * luck.y));
  // The smaller, the more the air has its way with them.
  let wind = seen(air, own.at).xy;
  own.vel = mix(own.vel, wind, 1.0 - exp(-dt * (0.15 + 1.2 * luck.z * luck.z)));
  own.vel.y -= city.gravity * dt;
  let next = own.at + own.vel * dt;
  let full = filled(next);
  if (full > 0.45) {
    let slope = vec2f(filled(next + vec2f(0.25, 0.0)) - filled(next - vec2f(0.25, 0.0)),
      filled(next + vec2f(0.0, 0.25)) - filled(next - vec2f(0.0, 0.25)));
    let out = -slope / max(length(slope), 1e-4);
    // The rubble moves too, and takes along the air in it.
    let rel = own.vel - wind;
    let into = dot(rel, out);
    if (into < 0.0) { own.vel = wind + 0.7 * (rel - into * out) - 0.35 * into * out; }
    if (filled(own.at) > 0.6) { own.vel = wind; }
    own.at += own.vel * dt;
  } else {
    own.at = next;
  }
  if (own.at.y < 0.03) {
    own.at.y = 0.03;
    own.vel = vec2f(0.6 * own.vel.x, 0.38 * abs(own.vel.y));
  }
  crumbs[id.x] = own;
}
