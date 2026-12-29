// The pressure that keeps a flow from piling up, on grids each with cells twice as wide as the one before: for the air round
// the train (fields/loco-exhaust.wgsl) and for smokebox and chimney (fields/loco-chimney.wgsl). The shader it stands in
// gives `N`, the cells of its finest grid; `solid(q, base)`, what is in a cell of the grid whose `metres` begin at `base`,
// 0 for air; `open_end(q)`, whether a finest cell is the air outside; and `told(q, u)`, the wind where it is not worked out.
struct Level { size: vec3i, start: i32, coarse: vec3i, coarse_start: i32, metres: i32, colour: i32, from_: vec3i }
@group(0) @binding(5) var<storage, read> metres: array<vec4f>; // of each cell along an axis: how strongly it is tied to the one before and the one after; its width; its middle
@group(0) @binding(6) var<uniform> level: Level;
@group(0) @binding(7) var<storage, read_write> pressure: array<f32>;
@group(0) @binding(8) var<storage, read_write> missing: array<f32>;
@group(0) @binding(11) var rode: texture_3d<f32>;
@group(0) @binding(15) var out: texture_storage_3d<rgba16float, write>;
@group(0) @binding(24) var<storage, read> walls: array<u32>; // of each cell of each level: what `solid` says; from 4 up, which of its six neighbours are solid; 256: the air outside
@group(0) @binding(25) var<storage, read_write> walling: array<u32>;
/** Where in `metres` a level's cells along y and z begin. */
const HIGH = METRES;
const SIDE = 2 * METRES;

fn within(q: vec3i) -> i32 {
  let c = clamp(q, vec3i(0), N - 1);
  return i32(walls[(c.z * N.y + c.y) * N.x + c.x] & 3u);
}
fn corner_of(n: i32) -> vec3i { return vec3i(n & 1, (n >> 1u) & 1, n >> 2u); }
fn side_of(n: i32) -> vec3i { return select(-1, 1, n > 2) * vec3i(vec3f(vec3i(n % 3) == vec3i(0, 1, 2))); }
/** Once for each level, at the start: nothing solid moves. */
@compute @workgroup_size(4, 4, 4) fn wall(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  if (any(q >= level.size)) { return; }
  var its = u32(solid(q, level.metres));
  let high = metres[level.metres + HIGH + q.y];
  // The row over the rim is let be: what comes up there is told.
  for (var n = 0; n < 6 && high.w < MOUTH.y + 0.5 * high.z; n++) {
    let there = q + side_of(n);
    if (all(there >= vec3i(0)) && all(there < level.size) && solid(there, level.metres) > 0) { its |= 4u << u32(n); }
  }
  if (level.start == 0 && open_end(q)) { its |= 256u; }
  walling[at_level(q)] = its;
}
@compute @workgroup_size(4, 4, 4) fn pile(@builtin(global_invocation_id) id: vec3u) { pile_at(vec3i(id) + level.from_); }
fn pile_at(q: vec3i) {
  let o = (q.z * N.y + q.y) * N.x + q.x;
  if (within(q) > 0 || open_end(q)) {
    missing[o] = 0.0;
    pressure[o] = 0.0;
    return;
  }
  let here = textureLoad(rode, q, 0).xyz;
  missing[o] = (textureLoad(rode, q + vec3i(1, 0, 0), 0).x - here.x) / metres[q.x].z
    + (textureLoad(rode, q + vec3i(0, 1, 0), 0).y - here.y) / metres[HIGH + q.y].z
    + (textureLoad(rode, q + vec3i(0, 0, 1), 0).z - here.z) / metres[SIDE + q.z].z;
}
fn at_level(q: vec3i) -> i32 { return level.start + (q.z * level.size.y + q.y) * level.size.x + q.x; }
/** Outside is no pressure. */
fn pressed(q: vec3i) -> f32 {
  if (any(q < vec3i(0)) || any(q >= level.size)) { return 0.0; }
  return pressure[at_level(q)];
}
/** What the six cells beside one add up to, less what is missing, and how strongly they are tied to it. */
fn beside(q: vec3i) -> vec2f {
  let x = metres[level.metres + q.x].xy;
  let y = metres[level.metres + HIGH + q.y].xy;
  let z = metres[level.metres + SIDE + q.z].xy;
  var low = vec3f(x.x, y.x, z.x);
  var high = vec3f(x.y, y.y, z.y);
  // What is solid lets nothing through: on no grid, or the wide ones would press the air
  // through it that the fine one has to hold back.
  let shut = (vec3u(walls[at_level(q)]) & vec3u(4u, 8u, 16u)) > vec3u(0u);
  let shut_after = (vec3u(walls[at_level(q)]) & vec3u(32u, 64u, 128u)) > vec3u(0u);
  low = select(low, vec3f(0.0), shut);
  high = select(high, vec3f(0.0), shut_after);
  let sum = low.x * pressed(q - vec3i(1, 0, 0)) + high.x * pressed(q + vec3i(1, 0, 0))
    + low.y * pressed(q - vec3i(0, 1, 0)) + high.y * pressed(q + vec3i(0, 1, 0))
    + low.z * pressed(q - vec3i(0, 0, 1)) + high.z * pressed(q + vec3i(0, 0, 1));
  return vec2f(sum - missing[at_level(q)], dot(low + high, vec3f(1.0)));
}
fn given(q: vec3i) -> bool { return (walls[at_level(q)] & 259u) > 0u; }
/** Of every two cells along x the one that has a colour of the chessboard. */
fn coloured(id: vec3u, colour: i32) -> vec3i { return vec3i(2 * i32(id.x) + ((i32(id.y) + i32(id.z) + colour) & 1), i32(id.y), i32(id.z)); }
/** Every other cell, as on a chessboard, takes the value that suits its neighbours. */
@compute @workgroup_size(4, 4, 4) fn sweep(@builtin(global_invocation_id) id: vec3u) { sweep_at(level.from_ + coloured(id, level.colour)); }
fn sweep_at(q: vec3i) {
  if (any(q >= level.size) || given(q)) { return; }
  let sum = beside(q);
  pressure[at_level(q)] = sum.x / max(sum.y, 1e-6);
}
/** The coarsest grid in one group: `SETTLES` times both colours. */
@compute @workgroup_size(256) fn settle(@builtin(local_invocation_index) own: u32) {
  let count = level.size.x * level.size.y * level.size.z;
  for (var n = 0; n < 2 * SETTLES; n++) {
    for (var i = i32(own); i < count; i += 256) {
      let q = vec3i(i % level.size.x, (i / level.size.x) % level.size.y, i / (level.size.x * level.size.y));
      if (((q.x + q.y + q.z + n) & 1) == 1 || given(q)) { continue; }
      let sum = beside(q);
      pressure[level.start + i] = sum.x / max(sum.y, 1e-6);
    }
    storageBarrier();
  }
}
fn at_coarse(q: vec3i) -> i32 { return level.coarse_start + (q.z * level.coarse.y + q.y) * level.coarse.x + q.x; }
@compute @workgroup_size(4, 4, 4) fn gather(@builtin(global_invocation_id) id: vec3u) { gather_at(vec3i(id)); }
fn gather_at(q: vec3i) {
  if (any(q >= level.coarse)) { return; }
  var rest = 0.0;
  // The colour that was swept last suits its neighbours: nothing is left there.
  for (var k = 0; k < 4; k++) {
    let c = 2 * q + vec3i((k ^ (k >> 1u)) & 1, k & 1, k >> 1u);
    if (given(c)) { continue; }
    let sum = beside(c);
    rest += sum.y * pressure[at_level(c)] - sum.x;
  }
  missing[at_coarse(q)] = 0.125 * rest;
  pressure[at_coarse(q)] = 0.0;
}
/** Only the first colour: the sweep after it works out the other from this one. */
@compute @workgroup_size(4, 4, 4) fn spread(@builtin(global_invocation_id) id: vec3u) { spread_at(coloured(id, 0)); }
fn spread_at(q: vec3i) {
  if (any(q >= level.size) || given(q)) { return; }
  let p = clamp(0.5 * vec3f(q) - 0.25, vec3f(0.0), vec3f(level.coarse) - 1.001);
  let i = vec3i(floor(p));
  let f = p - vec3f(i);
  var sum = 0.0;
  var whole = 0.0;
  for (var n = 0; n < 8; n++) {
    let s = corner_of(n);
    let w = select(1.0 - f, f, s == vec3i(1));
    // What is solid has no pressure to give.
    let held = w.x * w.y * w.z * f32((walls[at_coarse(i + s)] & 3u) == 0u);
    sum += held * pressure[at_coarse(i + s)];
    whole += held;
  }
  sum /= max(whole, 0.05);
  // Toward the air outside it falls to nothing.
  for (var k = 0; k < 3; k++) {
    let tied = metres[level.metres + k * METRES + q[k]].xy;
    if ((q[k] == 0 && tied.x > 0.0) || (q[k] == level.size[k] - 1 && tied.y > 0.0)) { sum *= 0.5; }
  }
  pressure[at_level(q)] += sum;
}
@compute @workgroup_size(4, 4, 4) fn still(@builtin(global_invocation_id) id: vec3u) { still_at(vec3i(id) + level.from_); }
fn still_at(q: vec3i) {
  let x = metres[q.x];
  let y = metres[HIGH + q.y];
  let z = metres[SIDE + q.z];
  let near = vec3f(pressed(q - vec3i(1, 0, 0)), pressed(q - vec3i(0, 1, 0)), pressed(q - vec3i(0, 0, 1)));
  let u = textureLoad(rode, q, 0).xyz - (pressed(q) - near) * vec3f(x.x * x.z, y.x * y.z, z.x * z.z);
  textureStore(out, q, vec4f(told(q, u), 0.0));
}
