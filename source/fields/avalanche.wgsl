// Snow on a mountainside as material points on a grid, the law and the numbers of model/snowslide.ts (runtime/avalanche-grid.ts).
// Metres, seconds and newtons per metre of depth, y up. Snow at rest is left out: a tile of nodes sleeps once nothing in it or
// beside it has moved for a while. The first half runs every step, the second once a frame for the picture and the powder.
struct Snow {
  dt: f32, cell: f32, volume: f32, keep: f32, // keep: of the speed, over a step; less than 1 only while the snow is laid
  nodes: vec2u, tiles: vec2u,
  count: u32, patience: u32, bed: f32, time: f32, // patience: steps
  law: array<vec4f, 6>, // per kind: resistance to pressing and to shear, cohesion, friction; then hardening, how packed, a point's mass, brittle
  hand: vec4f, // where it is and how far it reaches, and how hard it pushes down, in m/s²
  saw: vec4f, // from and to along the slope, whether it cuts, and how far the room of a broken weak layer falls in
  fall: vec4f, // where snow falls: the middle along the slope and how far to both sides; then the first point and how many
  slope: vec4f, // the angle's sine and cosine, and the height of the ground at the right edge; the picture's width
  passed: f32, reach: f32, pad0: f32, pad1: f32, // scene seconds of this frame, and how high over the ground new snow starts
}
struct Point {
  at: vec2f, vel: vec2f,
  slip: vec4f, // how the speed changes over a metre: xx, xy, yx, yy
  strain: vec3f, swell: f32, // the elastic left Cauchy-Green strain less one: xx, xy, yy; the log of the lasting change of volume
  from_: vec2f, kind: u32, state: u32, // where it lay: along the slope and out of the ground; state: 0 whole, 1 broken, 2 waits to fall
}
struct Stand { x: f32, half: f32, tree: f32, bears: f32, felt: f32, broken: f32, white: f32, load: atomic<i32>, }
@group(0) @binding(0) var<uniform> snow: Snow;
@group(0) @binding(1) var<storage, read_write> points: array<Point>;
// Per node LANES sums in fixed point. In a step: mass, its motion along x and y, and how much of it is still frozen on.
@group(0) @binding(2) var<storage, read_write> sums: array<atomic<i32>>;
@group(0) @binding(3) var<storage, read_write> flow: array<vec2f>;
// Per node how deep in the ground, the way out, and 1 + the stand there.
@group(0) @binding(4) var<storage, read> ground: array<vec4f>;
// The step count, how many tiles are awake, weak points broken since the last frame; from TILE on, per tile the last step in which
// snow moved there, then per tile what it is: 1 awake, 2 beside one, 4 near one.
@group(0) @binding(5) var<storage, read_write> tiles: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> stands: array<Stand>;

const LANES = 6u;
const TILE = 4u;
/** A point's share of a sum: 2^18 for a slab point at 1 m/s. */
const UNITS = 262144.0;
const FULL = 0.625;
/** Of what a stand feels in a step, a newton second per metre. */
const LOADS = 1e5;
const BROKEN = 1u;
const WAITS = 2u;

fn node(c: vec2i) -> u32 { return u32(c.y) * snow.nodes.x + u32(c.x); }
fn tile_of(p: vec2f) -> u32 {
  let t = clamp(vec2i(p / snow.cell) / 8, vec2i(0), vec2i(snow.tiles) - 1);
  return u32(t.y) * snow.tiles.x + u32(t.x);
}
fn kind_of(t: u32) -> u32 { return atomicLoad(&tiles[TILE + snow.tiles.x * snow.tiles.y + t]); }
fn stir(p: vec2f) { atomicMax(&tiles[TILE + tile_of(p)], atomicLoad(&tiles[0])); }
fn lost(at: vec2f) -> bool {
  let q = at / snow.cell - 0.5;
  return !(q.x >= 0.0 && q.y >= 0.0 && q.x < f32(snow.nodes.x) - 3.0 && q.y < f32(snow.nodes.y) - 3.0);
}
fn weights(f: f32) -> vec3f { return vec3f(0.5 * (1.5 - f) * (1.5 - f), 0.75 - (f - 1.0) * (f - 1.0), 0.5 * (f - 0.5) * (f - 0.5)); }
/** log(1 + x) and e^x - 1 for small x, whose digits the built-in ones lose. */
fn log1(x: f32) -> f32 {
  let t = x / (2.0 + x);
  let s = t * t;
  return 2.0 * t * (1.0 + s * (1.0 / 3.0 + s * (0.2 + s / 7.0)));
}
fn exp1(x: f32) -> f32 { return x * (1.0 + x / 2.0 * (1.0 + x / 3.0 * (1.0 + x / 4.0 * (1.0 + x / 5.0)))); }

// Which tiles are awake: those within one of a tile where snow moved lately. Then those whose points and nodes they need.
@compute @workgroup_size(64)
fn snow_wake(@builtin(global_invocation_id) id: vec3u) {
  let all = snow.tiles.x * snow.tiles.y;
  if (id.x >= all) { return; }
  let c = vec2i(i32(id.x % snow.tiles.x), i32(id.x / snow.tiles.x));
  let now = atomicLoad(&tiles[0]);
  var what = 0u;
  for (var j = -3; j <= 3; j++) {
    for (var i = -3; i <= 3; i++) {
      let q = c + vec2i(i, j);
      if (q.x < 0 || q.y < 0 || q.x >= i32(snow.tiles.x) || q.y >= i32(snow.tiles.y)) { continue; }
      if (now - atomicLoad(&tiles[TILE + u32(q.y) * snow.tiles.x + u32(q.x)]) > snow.patience) { continue; }
      let far = max(abs(i), abs(j));
      what |= select(select(4u, 6u, far <= 2), 7u, far <= 1);
    }
  }
  if ((what & 1u) != 0u) { atomicAdd(&tiles[1], 1u); }
  atomicStore(&tiles[TILE + all + id.x], what);
}

@compute @workgroup_size(64)
fn snow_spread(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= snow.count) { return; }
  let p = points[id.x];
  if (p.state == WAITS || (kind_of(tile_of(p.at)) & 2u) == 0u || lost(p.at)) { return; }
  let law = snow.law[p.kind];
  let m = snow.law[p.kind + 3u].z;
  let q = p.at / snow.cell;
  let corner = floor(q - 0.5);
  let f = q - corner;
  // Stress from the strain: Hencky's law, along the strain's own axes.
  let mid = 0.5 * (p.strain.x + p.strain.z);
  let dif = 0.5 * (p.strain.x - p.strain.z);
  let rad = sqrt(dif * dif + p.strain.y * p.strain.y);
  let e1 = 0.5 * log1(mid + rad);
  let e2 = 0.5 * log1(mid - rad);
  let iso = law.x * (e1 + e2);
  let dev = law.y * (e1 - e2);
  let axis = select(vec2f(0.0), vec2f(dif, p.strain.y) / max(rad, 1e-20), rad > 1e-12);
  let scale = -snow.dt * snow.volume * 4.0 / (snow.cell * snow.cell);
  let push = scale * vec4f(iso + dev * axis.x, dev * axis.y, dev * axis.y, iso - dev * axis.x) + m * p.slip;
  let held = select(m, 0.0, p.kind == 0u || p.state == BROKEN);
  let wx = weights(f.x);
  let wy = weights(f.y);
  for (var j = 0; j < 3; j++) {
    for (var i = 0; i < 3; i++) {
      let w = wx[i] * wy[j] * UNITS / FULL;
      let d = (vec2f(f32(i), f32(j)) - f) * snow.cell;
      let moved = m * p.vel + vec2f(dot(push.xy, d), dot(push.zw, d));
      let n = LANES * node(vec2i(corner) + vec2i(i, j));
      atomicAdd(&sums[n], i32(round(w * m)));
      atomicAdd(&sums[n + 1u], i32(round(w * moved.x)));
      atomicAdd(&sums[n + 2u], i32(round(w * moved.y)));
      if (held > 0.0) { atomicAdd(&sums[n + 3u], i32(round(w * held))); }
    }
  }
}

@compute @workgroup_size(8, 8)
fn snow_move(@builtin(global_invocation_id) id: vec3u) {
  let t = (id.y / 8u) * snow.tiles.x + id.x / 8u;
  if ((kind_of(t) & 4u) == 0u) { return; }
  let n = id.y * snow.nodes.x + id.x;
  let raw = atomicExchange(&sums[LANES * n], 0);
  let along = atomicExchange(&sums[LANES * n + 1u], 0);
  let up = atomicExchange(&sums[LANES * n + 2u], 0);
  let bond = atomicExchange(&sums[LANES * n + 3u], 0);
  if (raw <= 0) { flow[n] = vec2f(0.0); return; }
  let m = f32(raw);
  var v = vec2f(f32(along), f32(up)) / m * snow.keep;
  v.y -= GRAVITY * snow.dt;
  let here = vec2f(id.xy) * snow.cell;
  if (snow.hand.w > 0.0 && distance(here, snow.hand.xy) < snow.hand.z) { v.y -= snow.hand.w * snow.dt; }
  let g = ground[n];
  if (g.w > 0.5) {
    let k = u32(g.w) - 1u;
    let whole = stands[k].broken < 0.0;
    let tree = stands[k].tree > 0.5;
    let brake = select(select(RUIN, FALLEN, tree), STANDING, whole);
    let less = select(1.0 / (1.0 + brake * snow.dt * length(v)), 0.0, whole && !tree);

    atomicAdd(&stands[k].load, i32(round(LOADS * m * FULL / UNITS * abs(v.x) * (1.0 - less))));
    v *= less;
  }
  if (g.x > 0.0) {
    let into = dot(v, g.yz);
    if (f32(bond) > 0.5 * m) {
      v = vec2f(0.0);
    } else if (into < 0.0) {
      let slide = v - into * g.yz;
      let fast = length(slide);
      v = select(vec2f(0.0), slide * max(0.0, 1.0 + snow.bed * into / max(fast, 1e-12)), fast > 0.0);
    }
  }
  if (id.x < 2u || id.x > snow.nodes.x - 3u) { v.x = 0.0; }
  flow[n] = v;
}

/** The pressure and shear that snow of this hardness bears, nearest to those tried in the sense of the flow rule. */
fn yield_to(tried: vec2f, hard: f32, cohesion: f32, friction: f32, bulk: f32, shear: f32) -> vec2f {
  if (hard <= 0.0) { return vec2f(0.0); }
  let mm = friction * friction;
  let c = 1.0 + 2.0 * cohesion;
  let middle = 0.5 * (1.0 - cohesion) * hard;
  if (c * tried.y * tried.y + mm * (tried.x + cohesion * hard) * (tried.x - hard) <= 0.0) { return tried; }
  let a = 2.0 * mm;
  let b = 6.0 * c * shear / bulk;
  let half = 0.5 * (1.0 + cohesion) * hard;
  let edge = mm * half * half;
  var g = 0.0;
  for (var k = 0; k < 12; k++) {
    let u = 1.0 / (1.0 + a * g);
    let w = 1.0 / (1.0 + b * g);
    let dp = (tried.x - middle) * u;
    let dq = tried.y * w;
    let f = c * dq * dq + mm * dp * dp - edge;
    if (f < 1e-4 * edge) { break; }
    g += f / (2.0 * (c * dq * dq * b * w + mm * dp * dp * a * u));
  }
  return vec2f(middle + (tried.x - middle) / (1.0 + a * g), tried.y / (1.0 + b * g));
}
fn give_way(p: ptr<function, Point>) {
  (*p).state = BROKEN;
  (*p).swell = snow.saw.w;
  (*p).strain = vec3f(0.0);
  if ((*p).kind == 1u) { atomicAdd(&tiles[2], 1u); }
}

@compute @workgroup_size(64)
fn snow_gather(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= snow.count) { return; }
  var p = points[id.x];
  if (p.state == WAITS || (kind_of(tile_of(p.at)) & 1u) == 0u || lost(p.at)) { return; }
  let q = p.at / snow.cell;
  let corner = floor(q - 0.5);
  let f = q - corner;
  let wx = weights(f.x);
  let wy = weights(f.y);
  var vel = vec2f(0.0);
  var slip = vec4f(0.0);
  for (var j = 0; j < 3; j++) {
    for (var i = 0; i < 3; i++) {
      let v = wx[i] * wy[j] * flow[node(vec2i(corner) + vec2i(i, j))];
      let d = vec2f(f32(i), f32(j)) - f;
      vel += v;
      slip += vec4f(v.x * d, v.y * d);
    }
  }
  slip *= 4.0 / snow.cell;
  p.vel = vel;
  p.slip = slip;
  p.at += snow.dt * vel;
  if (length(vel) > STILL) { stir(p.at); }

  // Strain it by this step, then let it yield.
  let law = snow.law[p.kind];
  let more = snow.law[p.kind + 3u];
  let g = snow.dt * slip;
  let s = p.strain;
  let r = vec4f(s.x + g.x * s.x + g.y * s.y, s.y + g.x * s.y + g.y * s.z, s.y + g.z * s.x + g.w * s.y, s.z + g.z * s.y + g.w * s.z);
  let xx = r.x + 2.0 * g.x + (g.x * g.x + g.y * g.y) + r.x * g.x + r.y * g.y;
  let xy = r.y + g.y + g.z + (g.x * g.z + g.y * g.w) + r.x * g.z + r.y * g.w;
  let yy = r.w + 2.0 * g.w + (g.z * g.z + g.w * g.w) + r.z * g.z + r.w * g.w;
  let mid = 0.5 * (xx + yy);
  let dif = 0.5 * (xx - yy);
  let rad = sqrt(dif * dif + xy * xy);
  let e1 = 0.5 * log1(mid + rad);
  let e2 = 0.5 * log1(mid - rad);
  let crushed = p.kind != 0u && p.state == BROKEN;
  let root = 1.7320508 * law.y;
  let tried = vec2f(-law.x * (e1 + e2), root * (e1 - e2));
  let hardness = law.x * sinh(more.x * max(-p.swell, 0.0));
  let borne = yield_to(tried, hardness, select(law.z, 0.0, crushed), law.w, law.x, law.y);
  if (all(borne == tried)) {
    p.strain = vec3f(xx, xy, yy);
  } else {
    let sum = -borne.x / law.x;
    let part = borne.y / root;
    let l1 = exp1(sum + part);
    let l2 = exp1(sum - part);
    let axis = select(vec2f(0.0), vec2f(dif, xy) / max(rad, 1e-20), rad > 1e-12);
    let m1 = 0.5 * (l1 + l2);
    let d1 = 0.5 * (l1 - l2);
    p.strain = vec3f(m1 + d1 * axis.x, d1 * axis.y, m1 - d1 * axis.x);
    let gives = e1 + e2 - sum;
    if (p.kind != 0u && p.state != BROKEN) {
      // Any crushing or opening breaks bonds; with the last one the room between the grains falls in.
      p.swell += abs(gives) * -more.y / more.w;
      if (p.swell >= 0.0) { give_way(&p); }
    } else {
      p.swell += gives;
      if (p.swell > 0.0) { p.state = BROKEN; }
    }
  }
  points[id.x] = p;
}

// Lets each stand feel what pushed on it, and counts the step.
@compute @workgroup_size(STANDS)
fn snow_count(@builtin(global_invocation_id) id: vec3u) {
  if (id.x == 0u) { atomicAdd(&tiles[0], 1u); }
  let k = id.x;
  let push = f32(atomicExchange(&stands[k].load, 0)) / LOADS / snow.dt;
  stands[k].felt += (push - stands[k].felt) * min(1.0, snow.dt / SLOW);
  if (stands[k].broken >= 0.0) {
    stands[k].broken += snow.dt;
  } else if (stands[k].felt > stands[k].bears) {
    stands[k].broken = 0.0;
  }
}

fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
// What a hand does, once a frame: it saws through the weak layer, wakes what it presses on and lets snow fall.
@compute @workgroup_size(64)
fn snow_hand(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= snow.count) { return; }
  var p = points[id.x];
  if (p.state == WAITS) {
    let k = f32(id.x) - snow.fall.z;
    if (k < 0.0 || k >= snow.fall.w) { return; }
    let along = snow.fall.x + snow.fall.y * (2.0 * hash(vec2f(f32(id.x), 3.0)) - 1.0);
    let out = snow.reach + 1.2 * hash(vec2f(f32(id.x), 8.0));
    p.at = vec2f(snow.slope.w - along * snow.slope.y - out * snow.slope.x, snow.slope.z - along * snow.slope.x + out * snow.slope.y);
    p.vel = vec2f(0.0, -3.0);
    p.from_ = vec2f(along, out);
    p.state = 0u;
    stir(p.at);
    points[id.x] = p;
    return;
  }
  if (snow.hand.w > 0.0 && distance(p.at, snow.hand.xy) < snow.hand.z) { stir(p.at); }
  if (snow.saw.z > 0.0 && p.kind == 1u && p.state == 0u && p.from_.x >= snow.saw.x && p.from_.x <= snow.saw.y) {
    give_way(&p);
    stir(p.at);
    points[id.x] = p;
  }
}
