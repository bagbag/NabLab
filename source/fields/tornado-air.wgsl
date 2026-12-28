// The whirlwind's air on the chip; the constants of model/tornado.ts stand before this file:
// what is carried rides with the wind (MacCormack), then forces act, then the pressure keeps the air from piling up.
// `AIR` holds the speeds at a cell's left, front and lower face, `LOAD` what a cell's air carries: how cold it is, and dust.

struct Hands {
  /** The storm moves over the ground: this fast. Its air is computed round itself, so the ground slides the other way. */
  moves: vec2f,
  lift: f32,
  spin: f32,
  gusts: f32,
  time: f32,
  /** Which of the two swirls begins anew. */
  fresh: vec2f,
  /** Where cold air comes down in this step, and how wide; no width, no air. */
  cold: vec4f,
  /** Where the storm stands over the land. */
  place: vec2f,
  /** How hard the ground holds the wind in the lowest cells. */
  drag: f32,
}
struct Level {
  across: i32,
  up: i32,
  /** Where its cells begin, and where the cells begin of the level with cells twice as wide. */
  start: i32,
  coarse: i32,
  colour: i32,
}

const LOAD = ACROSS * ACROSS * UP;
const PER_STEP = STEP * CELLS;
const MOST = vec3f(f32(ACROSS), f32(ACROSS), f32(UP));

@group(0) @binding(0) var<uniform> level: Level;
@group(0) @binding(1) var<uniform> hands: Hands;
@group(1) @binding(0) var<storage, read> old: array<vec4f>;
@group(1) @binding(1) var<storage, read_write> there: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> next: array<vec4f>;
@group(1) @binding(3) var<storage, read> swirl_old: array<vec4f>;
@group(1) @binding(4) var<storage, read_write> swirl: array<vec4f>;
@group(1) @binding(5) var<storage, read_write> pressure: array<f32>;
@group(1) @binding(6) var<storage, read_write> missing: array<f32>;

fn cell(q: vec3i) -> i32 { return (q.z * ACROSS + q.y) * ACROSS + q.x; }

/** The cell whose lower corner a place lies over, and how far over it, for the eight values around. */
struct Eight { o: i32, f: vec3f }
fn eight(p: vec3f) -> Eight {
  let q = clamp(p, vec3f(0.0), MOST - 1.001);
  let i = vec3i(floor(q));
  return Eight(cell(i), q - vec3f(i));
}
fn mixed(a: vec4f, b: vec4f, f: vec3f) -> f32 {
  let r = mix(a, b, f.z);
  let s = mix(r.xy, r.zw, f.y);
  return mix(s.x, s.y, f.x);
}
const J = ACROSS;
const K = ACROSS * ACROSS;
fn old_u(p: vec3f) -> f32 {
  let e = eight(p);
  let o = e.o;
  return mixed(
    vec4f(old[o].x, old[o + 1].x, old[o + J].x, old[o + J + 1].x),
    vec4f(old[o + K].x, old[o + K + 1].x, old[o + K + J].x, old[o + K + J + 1].x), e.f);
}
fn old_v(p: vec3f) -> f32 {
  let e = eight(p);
  let o = e.o;
  return mixed(
    vec4f(old[o].y, old[o + 1].y, old[o + J].y, old[o + J + 1].y),
    vec4f(old[o + K].y, old[o + K + 1].y, old[o + K + J].y, old[o + K + J + 1].y), e.f);
}
fn old_w(p: vec3f) -> f32 {
  let e = eight(p);
  let o = e.o;
  return mixed(
    vec4f(old[o].z, old[o + 1].z, old[o + J].z, old[o + J + 1].z),
    vec4f(old[o + K].z, old[o + K + 1].z, old[o + K + J].z, old[o + K + J + 1].z), e.f);
}
fn there_u(p: vec3f) -> f32 {
  let e = eight(p);
  let o = e.o;
  return mixed(
    vec4f(there[o].x, there[o + 1].x, there[o + J].x, there[o + J + 1].x),
    vec4f(there[o + K].x, there[o + K + 1].x, there[o + K + J].x, there[o + K + J + 1].x), e.f);
}
fn there_v(p: vec3f) -> f32 {
  let e = eight(p);
  let o = e.o;
  return mixed(
    vec4f(there[o].y, there[o + 1].y, there[o + J].y, there[o + J + 1].y),
    vec4f(there[o + K].y, there[o + K + 1].y, there[o + K + J].y, there[o + K + J + 1].y), e.f);
}
fn there_w(p: vec3f) -> f32 {
  let e = eight(p);
  let o = e.o;
  return mixed(
    vec4f(there[o].z, there[o + 1].z, there[o + J].z, there[o + J + 1].z),
    vec4f(there[o + K].z, there[o + K + 1].z, there[o + K + J].z, there[o + K + J + 1].z), e.f);
}
fn old_load(p: vec3f) -> vec2f {
  let e = eight(p);
  let o = e.o + LOAD;
  let low = mix(mix(old[o].xy, old[o + 1].xy, e.f.x), mix(old[o + J].xy, old[o + J + 1].xy, e.f.x), e.f.y);
  let q = o + K;
  let high = mix(mix(old[q].xy, old[q + 1].xy, e.f.x), mix(old[q + J].xy, old[q + J + 1].xy, e.f.x), e.f.y);
  return mix(low, high, e.f.z);
}
fn there_load(p: vec3f) -> vec2f {
  let e = eight(p);
  let o = e.o + LOAD;
  let low = mix(mix(there[o].xy, there[o + 1].xy, e.f.x), mix(there[o + J].xy, there[o + J + 1].xy, e.f.x), e.f.y);
  let q = o + K;
  let high = mix(mix(there[q].xy, there[q + 1].xy, e.f.x), mix(there[q + J].xy, there[q + J + 1].xy, e.f.x), e.f.y);
  return mix(low, high, e.f.z);
}
fn old_swirl(p: vec3f, half_of: i32) -> vec3f {
  let e = eight(p);
  let o = e.o + half_of;
  let low = mix(mix(swirl_old[o].xyz, swirl_old[o + 1].xyz, e.f.x), mix(swirl_old[o + J].xyz, swirl_old[o + J + 1].xyz, e.f.x), e.f.y);
  let q = o + K;
  let high = mix(mix(swirl_old[q].xyz, swirl_old[q + 1].xyz, e.f.x), mix(swirl_old[q + J].xyz, swirl_old[q + J + 1].xyz, e.f.x), e.f.y);
  return mix(low, high, e.f.z);
}

const AT_U = vec3f(0.0, 0.5, 0.5);
const AT_V = vec3f(0.5, 0.0, 0.5);
const AT_W = vec3f(0.5, 0.5, 0.0);
fn speed_at(p: vec3f) -> vec3f { return vec3f(old_u(p - AT_U), old_v(p - AT_V), old_w(p - AT_W)); }
/** Where the air at a place in cells was a step ago (`k` over 0), by the speed halfway there. */
fn before(p: vec3f, k: f32) -> vec3f {
  let half_way = p - 0.5 * k * speed_at(p);
  return clamp(p - k * speed_at(half_way), vec3f(0.0), MOST);
}

@compute @workgroup_size(4, 4, 4)
fn ride(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  let p = vec3f(q);
  let o = cell(q);
  there[o] = vec4f(
    old_u(before(p + AT_U, PER_STEP) - AT_U),
    old_v(before(p + AT_V, PER_STEP) - AT_V),
    old_w(before(p + AT_W, PER_STEP) - AT_W), 0.0);
  let middle = p + 0.5;
  let origin = before(middle, PER_STEP);
  there[LOAD + o] = vec4f(old_load(origin - 0.5), 0.0, 0.0);
  let gone = (middle - origin) / CELLS;
  swirl[o] = vec4f((old_swirl(origin - 0.5, 0) + gone) * (1.0 - hands.fresh.x), 0.0);
  swirl[LOAD + o] = vec4f((old_swirl(origin - 0.5, LOAD) + gone) * (1.0 - hands.fresh.y), 0.0);
}

/** There and back shows the error of the ride: half of it comes off, within the eight values it came from. */
@compute @workgroup_size(4, 4, 4)
fn mend(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  let p = vec3f(q);
  let o = cell(q);
  var better = vec3f(
    there[o].x + 0.5 * (old[o].x - there_u(before(p + AT_U, -PER_STEP) - AT_U)),
    there[o].y + 0.5 * (old[o].y - there_v(before(p + AT_V, -PER_STEP) - AT_V)),
    there[o].z + 0.5 * (old[o].z - there_w(before(p + AT_W, -PER_STEP) - AT_W)));
  let middle = p + 0.5;
  var load = there[LOAD + o].xy + 0.5 * (old[LOAD + o].xy - there_load(before(middle, -PER_STEP) - 0.5));
  let u = eight(before(p + AT_U, PER_STEP) - AT_U).o;
  let v = eight(before(p + AT_V, PER_STEP) - AT_V).o;
  let w = eight(before(p + AT_W, PER_STEP) - AT_W).o;
  let c = eight(before(middle, PER_STEP) - 0.5).o + LOAD;
  var low = vec3f(1e9);
  var high = vec3f(-1e9);
  var least = vec2f(1e9);
  var most = vec2f(-1e9);
  for (var n = 0; n < 8; n += 1) {
    let on = (n & 1) + ((n >> 1u) & 1) * J + (n >> 2u) * K;
    let value = vec3f(old[u + on].x, old[v + on].y, old[w + on].z);
    low = min(low, value);
    high = max(high, value);
    least = min(least, old[c + on].xy);
    most = max(most, old[c + on].xy);
  }
  better = clamp(better, low, high);
  load = clamp(load, least, most);
  next[o] = vec4f(better, 0.0);
  next[LOAD + o] = vec4f(load, 0.0, 0.0);
}

/** Eight waves across the ground in unlike directions, which nothing repeats. */
fn gust(p: vec2f) -> vec2f {
  var sum = vec2f(0.0);
  for (var n = 0; n < 8; n += 1) {
    let k = f32(n);
    let way = vec2f(cos(2.4 * k), sin(2.4 * k));
    let wave = sin(6.2831853 / (0.18 + 0.04 * k) * dot(way, p) + 1.7 * k + (1.3 + 0.37 * k) * hands.time) / 2.8284271;
    sum += wave * vec2f(-way.y, way.x);
  }
  return sum;
}

@compute @workgroup_size(4, 4, 4)
fn push(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  let o = cell(q);
  let here = next[o].xyz;
  let z = (f32(q.z) + 0.5) / CELLS;
  let high = max(0.0, 2.0 * z - 1.0);
  let spread = VISCOSITY * (1.0 + (LID - 1.0) * high * high * (3.0 - 2.0 * high)) * CELLS * CELLS * STEP;
  // Air sticks to the ground and the lid and slips along the sides.
  let left = select(o, o - 1, q.x > 0);
  let right = select(o, o + 1, q.x < ACROSS - 1);
  let front = select(o, o - J, q.y > 0);
  let back = select(o, o + J, q.y < ACROSS - 1);
  let below = select(vec3f(-here.xy - 2.0 * hands.moves, 0.0), next[max(o - K, 0)].xyz, q.z > 0);
  let above = select(vec3f(-here.xy, 0.0), next[min(o + K, LOAD - 1)].xyz, q.z < UP - 1);
  var air = here + spread * (next[left].xyz + next[right].xyz + next[front].xyz + next[back].xyz + below + above - 6.0 * here);
  let p = (vec2f(q.xy) + 0.5) / CELLS - 1.0;
  var load = next[LOAD + o].xy;
  if (hands.cold.w > 0.0) {
    let away = length(vec3f(p - hands.cold.xy, z));
    load.x = max(load.x, clamp(4.0 * (1.0 - away / hands.cold.w), 0.0, 1.0));
  }
  if (q.z > 0) {
    let away = length(vec3f(p, z - 0.5 / CELLS - 0.5));
    let cold = min(1.0, 0.5 * (load.x + next[LOAD + o - K].x));
    let pull = select(0.0, 0.5 * (1.0 + cos(6.2831853 * away)) * hands.lift * hands.lift, away < 0.5);
    air.z += STEP * (pull * (1.0 - cold) - WEIGHT * cold);
  }
  let wild = STEP * hands.gusts * gust(p);
  air.x += wild.x;
  air.y += wild.y;
  // The surroundings turn about the updraft.
  let r = length(p);
  if (r > RIM) {
    let turning = (air.y * p.x - air.x * p.y) / r;
    let gain = (hands.spin / r - turning) * (1.0 - exp(-4.0 * STEP * min(1.0, (r - RIM) / 0.1)));
    air.x -= gain * p.y / r;
    air.y += gain * p.x / r;
  }
  // Turbulence mixes the dust as it does over open ground: the faster the wind and the higher up, the more.
  let k = STEP * CELLS * CELLS * STIRS * length(here.xy + hands.moves);
  let dust = next[LOAD + o].y;
  var over = 0.0;
  if (q.z < UP - 1) { over = next[LOAD + o + K].y; }
  load.y += k * min(z, 0.12) * (next[LOAD + left].y + next[LOAD + right].y + next[LOAD + front].y + next[LOAD + back].y - 4.0 * dust);
  load.y += k * min(z + 0.5 / CELLS, 0.12) * (over - dust);
  if (q.z > 0) { load.y -= k * min(z - 0.5 / CELLS, 0.12) * (dust - next[LOAD + o - K].y); }
  load.y += FALLS * PER_STEP * (over - dust);
  if (q.z == 0) {
    // It holds what blows over it, not what blows by the storm.
    let over_land = air.xy + hands.moves;
    let kept = over_land / (1.0 + hands.drag * STEP * length(over_land)) - hands.moves;
    air.x = kept.x;
    air.y = kept.y;
    // The land round the farm holds its soil: a storm that reaches the barn can be seen through.
    let bare = mix(0.04, 1.0, smoothstep(0.25, 0.5, length(p + hands.place - BARN_AT.xy)));
    load.y += 8.0 * bare * STEP * max(0.0, length(air.xy + hands.moves) - LIFTS);
  }
  load.y = max(0.0, load.y) * exp(-THINS * STEP);
  if (q.x == 0) { air.x = 0.0; }
  if (q.y == 0) { air.y = 0.0; }
  if (q.z == 0) { air.z = 0.0; }
  there[o] = vec4f(air, 0.0);
  there[LOAD + o] = vec4f(load, 0.0, 0.0);
}

@compute @workgroup_size(4, 4, 4)
fn pile(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  let o = cell(q);
  var out = 0.0;
  if (q.x < ACROSS - 1) { out += there[o + 1].x; }
  if (q.y < ACROSS - 1) { out += there[o + J].y; }
  if (q.z < UP - 1) { out += there[o + K].z; }
  missing[o] = (out - there[o].x - there[o].y - there[o].z) / PER_STEP;
}

/** What the six cells beside one add up to, less what is asked for, and how many there are. */
fn beside(q: vec3i, o: i32) -> vec2f {
  let a = level.across;
  let layer = a * a;
  var sum = vec2f(-missing[o], 0.0);
  if (q.x > 0) { sum += vec2f(pressure[o - 1], 1.0); }
  if (q.x < a - 1) { sum += vec2f(pressure[o + 1], 1.0); }
  if (q.y > 0) { sum += vec2f(pressure[o - a], 1.0); }
  if (q.y < a - 1) { sum += vec2f(pressure[o + a], 1.0); }
  if (q.z > 0) { sum += vec2f(pressure[o - layer], 1.0); }
  if (q.z < level.up - 1) { sum += vec2f(pressure[o + layer], 1.0); }
  return sum;
}
fn at_level(q: vec3i) -> i32 { return level.start + (q.z * level.across + q.y) * level.across + q.x; }
/** Every other cell, as on a chessboard, takes the value that suits its neighbours. */
@compute @workgroup_size(4, 4, 4)
fn sweep(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(2 * i32(id.x) + ((i32(id.y) + i32(id.z) + level.colour) & 1), i32(id.y), i32(id.z));
  if (q.x >= level.across || q.y >= level.across || q.z >= level.up) { return; }
  let o = at_level(q);
  let sum = beside(q, o);
  pressure[o] = sum.x / sum.y;
}
/** For the cells twice as wide: what is still missing in the eight below, over faces four times as large, twice as far apart. */
@compute @workgroup_size(4, 4, 4)
fn gather(@builtin(global_invocation_id) id: vec3u) {
  let wide = level.across / 2;
  let q = vec3i(id);
  if (q.x >= wide || q.y >= wide || q.z >= level.up / 2) { return; }
  var rest = 0.0;
  for (var n = 0; n < 8; n += 1) {
    let c = 2 * q + vec3i(n & 1, (n >> 1u) & 1, n >> 2u);
    let o = at_level(c);
    let sum = beside(c, o);
    rest += sum.y * pressure[o] - sum.x;
  }
  let o = level.coarse + (q.z * wide + q.y) * wide + q.x;
  missing[o] = 0.5 * rest;
  pressure[o] = 0.0;
}
@compute @workgroup_size(4, 4, 4)
fn spread(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  if (q.x >= level.across || q.y >= level.across || q.z >= level.up) { return; }
  let a = level.across / 2;
  let p = clamp(vec3f(q) / 2.0 - 0.25, vec3f(0.0), vec3f(f32(a), f32(a), f32(level.up / 2)) - 1.001);
  let i = vec3i(floor(p));
  let o = level.coarse + (i.z * a + i.y) * a + i.x;
  let l = o + a * a;
  pressure[at_level(q)] += mixed(
    vec4f(pressure[o], pressure[o + 1], pressure[o + a], pressure[o + a + 1]),
    vec4f(pressure[l], pressure[l + 1], pressure[l + a], pressure[l + a + 1]), p - vec3f(i));
}

@compute @workgroup_size(4, 4, 4)
fn still(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  let o = cell(q);
  let p = pressure[o];
  var air = there[o].xyz;
  if (q.x > 0) { air.x -= PER_STEP * (p - pressure[o - 1]); }
  if (q.y > 0) { air.y -= PER_STEP * (p - pressure[o - J]); }
  if (q.z > 0) { air.z -= PER_STEP * (p - pressure[o - K]); }
  next[o] = vec4f(air, 0.0);
  next[LOAD + o] = there[LOAD + o];
}
