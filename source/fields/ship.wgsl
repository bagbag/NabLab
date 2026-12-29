// Rigid bodies and moving water that push each other (model/floating.ts has the bodies, runtime/ship-grid.ts lists the
// passes). The water is that of grid-splash.wgsl and the pressure's solve is poisson-solve.wgsl. New here:
// - The bodies' speeds are unknowns of the same solve (Batty, Bertails and Bridson 2007), so the push goes both ways
//   within a slice. A body with what rests on it counts as one there; the touches then share the forces out.
// - Air that cannot reach the sky takes part as a fluid of little weight and keeps its volume.
// Metres, seconds, kilograms per metre of depth (model/ship.ts says what they stand for); y points down. Particles have their places in cells, cell i from i to i + 1.
// Composed after grid-common.wgsl, poisson-solve.wgsl and the constants of runtime/ship-grid.ts.

struct Ship {
  shape: GridShape,
  dt: f32,
  h: f32, // a cell in metres
  slots: u32, // particles
  step: u32,
  arm: vec2f, // where the crane's rope starts
  rope: f32, // how long it is
  held: i32, // the body that hangs on it, or -1
  wave: f32, // the push of the wave maker now, in m/s²
  calm: f32, // how fast the far end swallows waves, a second
  moor: f32, // where the lines to the quay hold the hull, or below 0
  grow: f32, // this slice's length over the last one's
}
@group(0) @binding(0) var<uniform> ps: Ship;
// A particle: place and speed, then the speed's gradient (du/dx, du/dy, dv/dx) and its foam.
@group(0) @binding(8) var<storage, read_write> parts: array<vec4f>;
@group(0) @binding(9) var<storage, read_write> counts: array<atomic<i32>>;
// The bodies and what is worked out about them; the places are constants of runtime/ship-grid.ts.
@group(0) @binding(10) var<storage, read_write> more: array<f32>;

// Planes of `scalars`; the first is the pressure solve's.
const U = 1u;
const V = 2u;
const U0 = 3u;
const V0 = 4u;
const FILL = 5u;
const KIND = 6u; // 0 water, 1 trapped air, 2 under the sky
const HELD = 7u;
const SU = 8u; // the share of a cell's left and upper face that a body covers, and which
const SV = 9u;
const OWN = 10u;
// COVER, FOAM, LIGHT and FILLED follow, which the picture reads: constants, too.

const SPEED = 12.0; // metres a second at most
const REACH = 8.0; // cells a slice at most
const ONE = 32768.0;
const NONE = 255u;
const TANK = 254u;

fn nx() -> i32 { return i32(ps.shape.nodes.x); }
fn ny() -> i32 { return i32(ps.shape.nodes.y); }
fn n() -> u32 { return ps.shape.nodes.x * ps.shape.nodes.y; }
fn at(p: vec2i) -> u32 { return u32(p.y * nx() + p.x); }
fn inside(p: vec2i) -> bool { return all(p >= vec2i(0)) && p.x < nx() && p.y < ny(); }
fn plane(k: u32, p: vec2i) -> f32 { return scalars[k * n() + at(p)]; }
fn count_of(i: u32, channel: u32) -> f32 { return f32(atomicLoad(&counts[6u * i + channel])) / ONE; }
fn add(i: u32, channel: u32, value: f32) { atomicAdd(&counts[6u * i + channel], i32(round(value * ONE))); }
fn body(k: u32, what: u32) -> f32 { return more[BODY + 16u * k + what]; }
fn is_on(k: u32) -> bool { return more[BODY + 16u * k + B_ON] > 0.0; }
fn hash(seed: u32) -> f32 {
  var h = seed * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32(((h >> 22u) ^ h) >> 8u) / 16777216.0;
}
fn turned(a: f32, v: vec2f) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}
/** A slab's middle in cells and its axis, for a pose of its body. */
fn placed(s: u32, pose: vec3f) -> vec4f {
  let o = SLAB + 8u * s;
  let a = pose.z + more[o + 4u];
  return vec4f((pose.xy + turned(pose.z, vec2f(more[o], more[o + 1u]))) / ps.h, cos(a), sin(a));
}
fn pose_of(k: u32) -> vec3f { return vec3f(body(k, B_X), body(k, B_Y), body(k, B_TURN)); }

@compute @workgroup_size(8, 8)
fn ship_clear(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  for (var k = 0u; k < 6u; k++) { atomicStore(&counts[6u * at(p) + k], 0); }
  if (all(p == vec2i(0))) {
    atomicStore(&counts[6u * n()], 0);
    atomicStore(&counts[6u * n() + 1u], 0);
  }
}

/** Where the slabs are as the slice begins, and which tiles of the grid each body may reach, for the sums over it. */
@compute @workgroup_size(1)
fn ship_tiles() {
  var next = 0u;
  for (var k = 0u; k < BODIES; k++) {
    more[FIRST + k] = bitcast<f32>(next);
    if (!is_on(k)) { continue; }
    let pose = pose_of(k);
    for (var s = u32(body(k, B_FIRST)); s < u32(body(k, B_FIRST) + body(k, B_SLABS)); s++) {
      let was = placed(s, pose);
      for (var q = 0u; q < 4u; q++) { more[WAS + 4u * s + q] = was[q]; }
    }
    if (body(k, B_LIGHT) == 0.0) { continue; }
    let r = body(k, B_RADIUS) / ps.h + 2.0;
    let low = max(vec2i(0), vec2i(floor((pose.xy / ps.h - r) / TILE)));
    let high = min((vec2i(nx(), ny()) - 1) / i32(TILE), vec2i(floor((pose.xy / ps.h + r) / TILE)));
    for (var y = low.y; y <= high.y; y++) {
      for (var x = low.x; x <= high.x; x++) {
        if (next >= PAIRS) { continue; }
        more[PAIR + next] = bitcast<f32>(k | (u32(x) << 8u) | (u32(y) << 16u));
        next++;
      }
    }
  }
  more[FIRST + BODIES] = bitcast<f32>(next);
}

/** The share of the stretch from a place to a cell further along an axis that a body covers. */
fn covered(k: u32, start_: vec2f, along: vec2f) -> f32 {
  var lo = 2.0;
  var hi = -1.0;
  var rest = 0.0;
  let first = u32(body(k, B_FIRST));
  for (var s = first; s < first + u32(body(k, B_SLABS)); s++) {
    let half = vec2f(more[SLAB + 8u * s + 2u], more[SLAB + 8u * s + 3u]) / ps.h;
    if (half.x <= 0.0) { continue; }
    let c = vec4f(more[WAS + 4u * s], more[WAS + 4u * s + 1u], more[WAS + 4u * s + 2u], more[WAS + 4u * s + 3u]);
    let d = start_ - c.xy;
    let start = vec2f(dot(c.zw, d), c.z * d.y - c.w * d.x);
    var way = vec2f(dot(c.zw, along), c.z * along.y - c.w * along.x);
    way = select(way, vec2f(1e-7), abs(way) < vec2f(1e-7));
    let one = (-half - start) / way;
    let two = (half - start) / way;
    let a = max(0.0, max(min(one.x, two.x), min(one.y, two.y)));
    let b = min(1.0, min(max(one.x, two.x), max(one.y, two.y)));
    if (b <= a) { continue; }
    if (hi < 0.0 || (a <= hi && b >= lo)) {
      lo = min(lo, a);
      hi = max(hi, b);
    } else {
      rest += b - a;
    }
  }
  return min(1.0, max(0.0, hi - lo) + rest);
}
@compute @workgroup_size(8, 8)
fn ship_cover(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  var shares = vec2f(0.0);
  var most = vec2f(0.0);
  var own = vec2u(NONE);
  for (var k = 0u; k < BODIES; k++) {
    let r = body(k, B_RADIUS) / ps.h + 1.5;
    let away = vec2f(p) - vec2f(body(k, B_X), body(k, B_Y)) / ps.h;
    if (!is_on(k) || dot(away, away) > r * r) { continue; }
    let share = vec2f(covered(k, vec2f(p), vec2f(0.0, 1.0)), covered(k, vec2f(p), vec2f(1.0, 0.0)));
    for (var axis = 0u; axis < 2u; axis++) {
      if (share[axis] <= 1e-4) { continue; }
      if (share[axis] > shares[axis]) { own[axis] = k; }
      shares[axis] = min(1.0, shares[axis] + share[axis]);
    }
  }
  scalars[SU * n() + at(p)] = shares.x;
  scalars[SV * n() + at(p)] = shares.y;
  scalars[OWN * n() + at(p)] = f32(own.x + 256u * own.y);
}
fn owners(p: vec2i) -> vec2u {
  if (!inside(p)) { return vec2u(TANK); }
  let both = u32(plane(OWN, p));
  return vec2u(both & 255u, both >> 8u);
}
/** A joint between two bodies, or a body and the tank, lets the pressure in: along the joint, not through a wall. */
@compute @workgroup_size(8, 8)
fn ship_joint(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let own = owners(p);
  for (var axis = 0u; axis < 2u; axis++) {
    let to = (SU + axis) * n() + at(p);
    if (scalars[to] <= 1.0 - JOINT) { continue; }
    let beside = select(vec2i(1, 0), vec2i(0, 1), axis == 0u);
    let a = owners(p - beside)[axis];
    let b = owners(p + beside)[axis];
    if ((a != NONE && a != own[axis]) || (b != NONE && b != own[axis])) { scalars[to] = 1.0 - JOINT; }
  }
}
/** The covered share of a cell. */
fn solid(p: vec2i) -> f32 {
  if (p.x < 0 || p.x >= nx() || p.y >= ny()) { return 1.0; }
  if (p.y < 0) { return 0.0; }
  return 0.25 * (plane(SU, p) + plane(SV, p) + plane(SU, vec2i(min(p.x + 1, nx() - 1), p.y)) + plane(SV, vec2i(p.x, min(p.y + 1, ny() - 1))));
}

fn bump(t: f32) -> vec3f { return vec3f(0.5 * (0.5 - t) * (0.5 - t), 0.75 - t * t, 0.5 * (0.5 + t) * (0.5 + t)); }
@compute @workgroup_size(64)
fn ship_scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ps.slots) { return; }
  let a = parts[2u * id.x];
  let slope = parts[2u * id.x + 1u];
  for (var axis = 0u; axis < 2u; axis++) {
    let where_ = a.xy - select(vec2f(0.5, 0.0), vec2f(0.0, 0.5), axis == 0u);
    let base = floor(where_);
    let t = where_ - base;
    let along = select(vec2f(slope.z, -slope.x), slope.xy, axis == 0u);
    for (var k = 0u; k < 4u; k++) {
      let corner = vec2f(f32(k & 1u), f32(k >> 1u));
      let q = vec2i(base + corner);
      if (!inside(q)) { continue; }
      let share = mix(1.0 - t.x, t.x, corner.x) * mix(1.0 - t.y, t.y, corner.y);
      add(at(q), 2u * axis, share);
      add(at(q), 2u * axis + 1u, share * clamp((a[2u + axis] + dot(along, corner - t)) / SPEED, -1.0, 1.0));
    }
  }
  let near = floor(a.xy);
  let wx = bump(a.x - near.x - 0.5);
  let wy = bump(a.y - near.y - 0.5);
  for (var k = 0; k < 9; k++) {
    let q = vec2i(near) + vec2i(k % 3 - 1, k / 3 - 1);
    if (!inside(q)) { continue; }
    let share = wx[k % 3] * wy[k / 3];
    add(at(q), 4u, share);
    add(at(q), 5u, share * slope.w);
  }
}

@compute @workgroup_size(8, 8)
fn ship_grid(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  let across = count_of(i, 0u);
  let down = count_of(i, 2u);
  let u = select(0.0, count_of(i, 1u) / across * SPEED, across > 1e-3 && p.x > 0);
  let v = select(0.0, count_of(i, 3u) / down * SPEED, down > 1e-3 && p.y > 0);
  scalars[U0 * n() + i] = u;
  scalars[V0 * n() + i] = v;
  scalars[U * n() + i] = u;
  scalars[V * n() + i] = v;
  var walls = 0.0;
  for (var k = 0; k < 9; k++) {
    let d = vec2i(k % 3 - 1, k / 3 - 1);
    walls += select(0.125, 0.75, d.x == 0) * select(0.125, 0.75, d.y == 0) * solid(p + d);
  }
  let mass = count_of(i, 4u) / PER_CELL;
  scalars[FILL * n() + i] = select(mass + walls, 0.0, mass < 0.06);
}
fn is_full(p: vec2i) -> bool { return plane(FILL, p) > 0.5 && solid(p) < 0.98; }
/** Water, or air for the present. A lone gap in the water is one the particles left, not air. */
@compute @workgroup_size(8, 8)
fn ship_kind(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  // The last answer is where the pressure's solve starts from: a push for a whole slice, however long that is.
  current[4u * at(p)] *= ps.grow;
  var water = is_full(p);
  if (!water && all(p > vec2i(0)) && p.x < nx() - 1 && p.y < ny() - 1 && solid(p) < 0.5) {
    var wet = 0;
    for (var k = 0; k < 9; k++) { wet += select(0, 1, is_full(p + vec2i(k % 3 - 1, k / 3 - 1))); }
    water = wet >= 7;
  }
  scalars[KIND * n() + at(p)] = select(select(1.0, 2.0, p.y == 0), 0.0, water);
}
/**
 * The sky reaches down through whatever is open: a thread goes along a column, or a row, and back. What three such
 * passes miss still counts as air, joined to the sky's, so it takes the sky's pressure all the same.
 */
fn reach(p: vec2i, open: f32, sky: bool) -> bool {
  let kind = plane(KIND, p);
  if (kind == 1.0 && sky && open < 0.999) {
    scalars[KIND * n() + at(p)] = 2.0;
    return true;
  }
  return kind == 2.0;
}
@compute @workgroup_size(64)
fn ship_sky_columns(@builtin(global_invocation_id) id: vec3u) {
  let x = i32(id.x);
  if (x >= nx()) { return; }
  var sky = false;
  for (var y = 0; y < ny(); y++) { sky = reach(vec2i(x, y), plane(SV, vec2i(x, y)), sky); }
  for (var y = ny() - 2; y >= 0; y--) { sky = reach(vec2i(x, y), plane(SV, vec2i(x, y + 1)), sky); }
}
@compute @workgroup_size(64)
fn ship_sky_rows(@builtin(global_invocation_id) id: vec3u) {
  let y = i32(id.x);
  if (y >= ny()) { return; }
  var sky = false;
  for (var x = 0; x < nx(); x++) { sky = reach(vec2i(x, y), plane(SU, vec2i(x, y)), sky); }
  for (var x = nx() - 2; x >= 0; x--) { sky = reach(vec2i(x, y), plane(SU, vec2i(x + 1, y)), sky); }
}

fn wet(p: vec2i) -> bool { return inside(p) && plane(KIND, p) == 0.0; }
/** Weight on the faces, the wave maker and what swallows waves at the far end, and which cells have no pressure of their own. */
@compute @workgroup_size(8, 8)
fn ship_fall(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  let up = p - vec2i(0, 1);
  if (p.y > 0 && (wet(p) || wet(up))) {
    var share = 1.0;
    // The surface stands inside a cell: only the water of that face has weight.
    if (wet(p) && !wet(up) && wet(p + vec2i(0, 1)) && wet(p + vec2i(0, 2))) {
      let height = plane(FILL, max(up - vec2i(0, 1), vec2i(0))) + plane(FILL, up) + plane(FILL, p) + plane(FILL, p + vec2i(0, 1)) - 1.0;
      share = 1.0 - clamp(1.5 - height, -0.5, 1.0);
    }
    scalars[V * n() + i] += share * GRAVITY * ps.dt;
  }
  let far = (f32(nx() - p.x)) * ps.h / WAVE_BAND;
  if (far < 1.0 && p.x > 0) {
    let calm = exp(-ps.dt * ps.calm * (1.0 - far) * (1.0 - far));
    scalars[U * n() + i] = calm * scalars[U * n() + i] + ps.dt * ps.wave * sin(PI * far) * select(0.0, 1.0, wet(p));
    scalars[V * n() + i] *= mix(1.0, calm, 0.5);
  }
  let open = 4.0 - select(1.0, plane(SU, p), p.x > 0) - select(1.0, plane(SV, p), p.y > 0)
    - select(1.0, plane(SU, vec2i(min(p.x + 1, nx() - 1), p.y)), p.x + 1 < nx()) - select(1.0, plane(SV, vec2i(p.x, min(p.y + 1, ny() - 1))), p.y + 1 < ny());
  scalars[HELD * n() + i] = select(0.0, 1.0, plane(KIND, p) == 2.0 || open <= 0.0);
}

// Sums over the faces of each body: a workgroup takes one tile of one body, then a thread adds up the tiles of each.
var<workgroup> tile_sum: array<vec3f, 256>;
const BY_LIFT = 9u;
fn on_body(k: u32, p: vec2i, comp: u32) -> vec3f {
  if (!inside(p)) { return vec3f(0.0); }
  var force = vec2f(0.0);
  let own = owners(p);
  if (comp == BY_LIFT) {
    // A wall anywhere in a cell feels the pressure of the cell's middle. The weight of the water between the two makes a
    // flat floor float at its own height.
    if (!wet(p)) { return vec3f(0.0); }
    if (own.x == k) { force.y += plane(SU, p); }
    if (own.y == k) { force.y -= plane(SV, p); }
    let right = p + vec2i(1, 0);
    let below = p + vec2i(0, 1);
    if (inside(right) && owners(right).x == k) { force.y += plane(SU, right); }
    if (inside(below) && owners(below).y == k) { force.y -= plane(SV, below); }
    force.y *= -0.5 * GRAVITY * ps.dt;
  } else {
    let here = third[4u * at(p) + comp];
    if (own.x == k && p.x > 0) { force.x = -plane(SU, p) * (here - third[4u * at(p - vec2i(1, 0)) + comp]); }
    if (own.y == k && p.y > 0) { force.y = -plane(SV, p) * (here - third[4u * at(p - vec2i(0, 1)) + comp]); }
  }
  let arm = (vec2f(p) + 0.5) * ps.h - vec2f(body(k, B_X), body(k, B_Y));
  return vec3f(force, arm.x * force.y - arm.y * force.x);
}
fn sum_tile(pair: u32, li: u32, local: vec2u, comp: u32) {
  let some = pair < bitcast<u32>(more[FIRST + BODIES]);
  if (some) {
    let mark = bitcast<u32>(more[PAIR + pair]);
    tile_sum[li] = on_body(mark & 255u, vec2i(vec2u((mark >> 8u) & 255u, mark >> 16u) * u32(TILE) + local), comp);
  }
  workgroupBarrier();
  for (var s = 128u; s > 0u; s >>= 1u) {
    if (some && li < s) { tile_sum[li] += tile_sum[li + s]; }
    workgroupBarrier();
  }
  if (some && li == 0u) {
    for (var q = 0u; q < 3u; q++) { more[PART + 3u * pair + q] = tile_sum[0][q]; }
  }
}
@compute @workgroup_size(16, 16)
fn ship_sum_lift(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32, @builtin(local_invocation_id) local: vec3u) { sum_tile(wg.x, li, local.xy, BY_LIFT); }
@compute @workgroup_size(16, 16)
fn ship_sum_phi(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32, @builtin(local_invocation_id) local: vec3u) { sum_tile(wg.x, li, local.xy, 0u); }
@compute @workgroup_size(16, 16)
fn ship_sum_p(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32, @builtin(local_invocation_id) local: vec3u) { sum_tile(wg.x, li, local.xy, 3u); }

var<workgroup> pushed: array<vec3f, BODIES>;
fn add_tiles(k: u32) {
  var all = vec3f(0.0);
  for (var pair = bitcast<u32>(more[FIRST + k]); pair < bitcast<u32>(more[FIRST + k + 1u]); pair++) {
    all += vec3f(more[PART + 3u * pair], more[PART + 3u * pair + 1u], more[PART + 3u * pair + 2u]);
  }
  pushed[k] = all * WATER * ps.h * ps.h;
}
fn change(k: u32, by: vec3f) {
  let o = BODY + 16u * k;
  more[o + B_VX] += by.x * more[o + B_LIGHT];
  more[o + B_VY] += by.y * more[o + B_LIGHT];
  more[o + B_SPIN] += by.z * more[o + B_NIMBLE];
}
/** For the readings: the water's force on a body, upwards, and its moment about the body's middle, as means over a second. */
fn felt(k: u32, push: vec3f, keep: f32) {
  let o = BODY + 16u * k;
  more[o + B_LIFT] = keep * more[o + B_LIFT] - PACE * push.y;
  more[o + B_MOMENT] = keep * more[o + B_MOMENT] - PACE * push.z;
}
fn group_of(k: u32) -> u32 { return u32(body(k, B_GROUP)); }

/** Weight, then which bodies move as one in the pressure solve: those that press on each other. */
@compute @workgroup_size(BODIES)
fn ship_gather(@builtin(local_invocation_index) k: u32) {
  add_tiles(k);
  workgroupBarrier();
  if (k != 0u) { return; }
  var group: array<u32, BODIES>;
  for (var b = 0u; b < BODIES; b++) {
    group[b] = b;
    if (is_on(b) && body(b, B_LIGHT) > 0.0) {
      change(b, pushed[b]);
      felt(b, pushed[b], 1.0 - PACE * ps.dt);
      more[BODY + 16u * b + B_VY] += GRAVITY * ps.dt;
      if (b == HULL && ps.moor > 0.0) {
        more[BODY + 16u * b + B_VX] += ps.dt * body(b, B_LIGHT) * (MOOR_PULL * (ps.moor - body(b, B_X)) - MOOR_DRAG * body(b, B_VX));
      }
    }
  }
  for (var t = 0u; t < u32(more[TOUCHES]); t++) {
    let o = TOUCH + 12u * t;
    let a = u32(more[o]);
    let other = i32(more[o + 1u]);
    if (other < 0 || more[o + 8u] <= 0.0) { continue; }
    if (body(a, B_LIGHT) == 0.0 || body(u32(other), B_LIGHT) == 0.0) { continue; }
    let start_ = group[a];
    let to = group[u32(other)];
    for (var b = 0u; b < BODIES; b++) { if (group[b] == start_) { group[b] = to; } }
  }
  var whole: array<array<f32, 8>, BODIES>;
  for (var b = 0u; b < BODIES; b++) {
    more[BODY + 16u * b + B_GROUP] = f32(group[b]);
    if (!is_on(b) || body(b, B_LIGHT) == 0.0) { continue; }
    let m = 1.0 / body(b, B_LIGHT);
    let g = group[b];
    whole[g][2] += m;
    whole[g][0] += m * body(b, B_X);
    whole[g][1] += m * body(b, B_Y);
    whole[g][4] += m * body(b, B_VX);
    whole[g][5] += m * body(b, B_VY);
  }
  for (var g = 0u; g < BODIES; g++) {
    let m = max(whole[g][2], 1e-9);
    whole[g][0] /= m;
    whole[g][1] /= m;
    whole[g][4] /= m;
    whole[g][5] /= m;
  }
  for (var b = 0u; b < BODIES; b++) {
    if (!is_on(b) || body(b, B_LIGHT) == 0.0) { continue; }
    let g = group[b];
    let m = 1.0 / body(b, B_LIGHT);
    let i = 1.0 / body(b, B_NIMBLE);
    let d = vec2f(body(b, B_X) - whole[g][0], body(b, B_Y) - whole[g][1]);
    whole[g][3] += i + m * dot(d, d);
    whole[g][6] += i * body(b, B_SPIN) + m * (d.x * body(b, B_VY) - d.y * body(b, B_VX));
  }
  for (var g = 0u; g < BODIES; g++) {
    whole[g][6] /= max(whole[g][3], 1e-9);
    for (var q = 0u; q < 7u; q++) { more[WHOLE + 8u * g + q] = whole[g][q]; }
  }
}
/** What a trial pressure would change each whole's speed by. */
fn answer() {
  var all: array<vec3f, BODIES>;
  for (var b = 0u; b < BODIES; b++) {
    let o = WHOLE + 8u * group_of(b);
    let d = vec2f(body(b, B_X) - more[o], body(b, B_Y) - more[o + 1u]);
    all[group_of(b)] += pushed[b] + vec3f(0.0, 0.0, d.x * pushed[b].y - d.y * pushed[b].x);
  }
  for (var g = 0u; g < BODIES; g++) {
    let m = max(more[WHOLE + 8u * g + 2u], 1e-9);
    more[MOVED + 4u * g] = all[g].x / m;
    more[MOVED + 4u * g + 1u] = all[g].y / m;
    more[MOVED + 4u * g + 2u] = all[g].z / max(more[WHOLE + 8u * g + 3u], 1e-9);
  }
}
@compute @workgroup_size(BODIES)
fn ship_answer(@builtin(local_invocation_index) k: u32) {
  add_tiles(k);
  workgroupBarrier();
  if (k == 0u) { answer(); }
}
/** The pressure found acts: on each body for itself, and on each whole, whose speed the water beside it takes. */
@compute @workgroup_size(BODIES)
fn ship_act(@builtin(local_invocation_index) k: u32) {
  add_tiles(k);
  workgroupBarrier();
  if (k != 0u) { return; }
  answer();
  for (var b = 0u; b < BODIES; b++) {
    if (is_on(b)) {
      change(b, pushed[b]);
      felt(b, pushed[b], 1.0);
    }
    for (var q = 0u; q < 3u; q++) { more[WHOLE + 8u * b + 4u + q] += more[MOVED + 4u * b + q]; }
  }
}

/** The speed of the body that a face belongs to, there: as the slice has it, or as the trial pressure changes it. */
fn wall_speed(k: u32, p: vec2i, axis: u32, trial: bool) -> f32 {
  if (k >= BODIES || body(k, B_LIGHT) == 0.0) { return 0.0; }
  let g = group_of(k);
  let o = select(WHOLE + 8u * g + 4u, MOVED + 4u * g, trial);
  if (axis == 0u) { return more[o] - more[o + 2u] * ((f32(p.y) + 0.5) * ps.h - more[WHOLE + 8u * g + 1u]); }
  return more[o + 1u] + more[o + 2u] * ((f32(p.x) + 0.5) * ps.h - more[WHOLE + 8u * g]);
}

// The pressure problem (poisson-solve.wgsl).
fn grid_value(index: u32) -> f32 { return 0.0; }
fn grid_wall(index: u32) -> bool { return false; }
fn ps_held(i: u32) -> bool { return scalars[HELD * n() + i] != 0.0; }
fn ps_ground(i: u32) -> f32 { return 0.0; }
fn ps_held_value(i: u32) -> f32 { return 0.0; }
fn ps_faces(p: vec2i) -> vec2f {
  var open = vec2f(0.0);
  for (var axis = 0u; axis < 2u; axis++) {
    let q = p + select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
    if (!inside(q)) { continue; }
    open[axis] = (1.0 - plane(SU + axis, q)) * select(1.0 / AIR, 1.0, wet(p) || wet(q));
  }
  return open;
}
fn flow(p: vec2i, axis: u32) -> f32 {
  if (!inside(p) || p[axis] == 0) { return 0.0; }
  let share = plane(SU + axis, p);
  var through = (1.0 - share) * plane(U + axis, p);
  if (share > 0.0) { through += share * wall_speed(owners(p)[axis], p, axis, false); }
  return through;
}
fn ps_source(p: vec2i) -> f32 {
  let leaves = flow(p + vec2i(1, 0), 0u) - flow(p, 0u) + flow(p + vec2i(0, 1), 1u) - flow(p, 1u);
  if (!wet(p)) { return -leaves; }
  var over = plane(FILL, p) - 1.0;
  if (over > 0.0 && (solid(p) > 0.0 || p.x == 0 || p.x == nx() - 1 || p.y == ny() - 1)) { over = max(0.0, over - 0.3); }
  let within = wet(p - vec2i(1, 0)) && wet(p + vec2i(1, 0)) && wet(p - vec2i(0, 1));
  return clamp(over, select(0.0, -0.2, within), 0.6) * 0.15 * ps.h / ps.dt - leaves;
}
/** What the bodies' answer to a trial pressure lets out of a cell. */
fn yields(p: vec2i) -> f32 {
  var sum = 0.0;
  for (var axis = 0u; axis < 2u; axis++) {
    let q = p + select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
    if (p[axis] > 0 && plane(SU + axis, p) > 0.0) { sum -= plane(SU + axis, p) * wall_speed(owners(p)[axis], p, axis, true); }
    if (inside(q) && plane(SU + axis, q) > 0.0) { sum += plane(SU + axis, q) * wall_speed(owners(q)[axis], q, axis, true); }
  }
  return sum;
}
@compute @workgroup_size(8, 8)
fn ship_residual(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  var left = 0.0;
  if (!ps_held(i)) { left = ps_source(p) - ps_apply(p, 0u) - yields(p); }
  third[4u * i + 1u] = left;
}
@compute @workgroup_size(8, 8)
fn ship_ap(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  var out = 0.0;
  if (!ps_held(i)) { out = ps_apply(p, 3u) + yields(p); }
  previous[4u * i] = out;
}

// The solve's V-cycle in fewer dispatches than poisson-solve.wgsl takes, which on the chip cost more than their sums. The
// numbers are the same: the first sweep over a field of zeros in one pass, and the coarse levels in one workgroup.
fn first_of(L: u32, p: vec2i) -> f32 {
  let i = u32(p.y) * lv_dim(L).x + u32(p.x);
  if (L == 0u && ps_held(i)) { return 0.0; }
  var diag = lv_get(L, A_G, i);
  for (var dir = 0u; dir < 4u; dir++) { diag += lv_nb(L, p, dir).c; }
  return select(0.0, lv_get(L, A_F, i) / diag, diag > 0.0);
}
fn first_sweep(L: u32, id: vec3u) {
  let d = lv_dim(L);
  if (any(id.xy >= d)) { return; }
  let p = vec2i(id.xy);
  let i = id.y * d.x + id.x;
  var phi = 0.0;
  if (((id.x + id.y) & 1u) == 0u) {
    phi = first_of(L, p);
  } else if (!(L == 0u && ps_held(i))) {
    var diag = lv_get(L, A_G, i);
    var sum = lv_get(L, A_F, i);
    for (var dir = 0u; dir < 4u; dir++) {
      let nb = lv_nb(L, p, dir);
      diag += nb.c;
      if (nb.c > 0.0) { sum += nb.c * first_of(L, vec2i(vec2u(nb.idx % d.x, nb.idx / d.x))); }
    }
    phi = select(0.0, sum / diag, diag > 0.0);
  }
  lv_set(L, A_PHI, i, phi);
}
var<workgroup> deep_phi: array<f32, DEEP_NODES>;
var<workgroup> deep_f: array<f32, DEEP_NODES>;
struct Near { diag: f32, sum: f32, }
fn deep_near(L: u32, start: u32, i: u32) -> Near {
  let wide = lv_dim(L).x;
  let p = vec2i(vec2u(i % wide, i / wide));
  var near = Near(lv_get(L, A_G, i), 0.0);
  for (var dir = 0u; dir < 4u; dir++) {
    let nb = lv_nb(L, p, dir);
    near.diag += nb.c;
    if (nb.c > 0.0) { near.sum += nb.c * deep_phi[start + nb.idx]; }
  }
  return near;
}
fn deep_smooth(L: u32, start: u32, li: u32, color: u32) {
  let d = lv_dim(L);
  for (var i = li; i < d.x * d.y; i += 256u) {
    if (((i % d.x + i / d.x) & 1u) != color) { continue; }
    let near = deep_near(L, start, i);
    if (near.diag > 0.0) { deep_phi[start + i] = (deep_f[start + i] + near.sum) / near.diag; }
  }
}
@compute @workgroup_size(256)
fn ship_deep(@builtin(local_invocation_index) li: u32) {
  let base = lv_offset(DEEP_FROM);
  let first = lv_dim(DEEP_FROM);
  for (var i = li; i < DEEP_NODES; i += 256u) { deep_phi[i] = 0.0; }
  for (var i = li; i < first.x * first.y; i += 256u) { deep_f[i] = lv_get(DEEP_FROM, A_F, i); }
  workgroupBarrier();
  for (var L = DEEP_FROM; L < DEEP_TO; L++) {
    let start = lv_offset(L) - base;
    for (var turn = 0u; turn < 2u * SWEEPS; turn++) {
      deep_smooth(L, start, li, turn & 1u);
      workgroupBarrier();
    }
    let fine = lv_dim(L);
    let coarse = lv_dim(L + 1u);
    let next = start + fine.x * fine.y;
    for (var k = li; k < coarse.x * coarse.y; k += 256u) {
      var sum = 0.0;
      for (var q = 0u; q < 4u; q++) {
        let at_ = vec2u(2u * (k % coarse.x) + (q & 1u), 2u * (k / coarse.x) + (q >> 1u));
        if (any(at_ >= fine)) { continue; }
        let i = at_.y * fine.x + at_.x;
        let near = deep_near(L, start, i);
        sum += deep_f[start + i] - (near.diag * deep_phi[start + i] - near.sum);
      }
      deep_f[next + k] = sum;
    }
    workgroupBarrier();
  }
  for (var turn = 0u; turn < 60u; turn++) {
    deep_smooth(DEEP_TO, lv_offset(DEEP_TO) - base, li, turn & 1u);
    workgroupBarrier();
  }
  for (var up = DEEP_TO; up > DEEP_FROM; up--) {
    let L = up - 1u;
    let start = lv_offset(L) - base;
    let fine = lv_dim(L);
    let wide = lv_dim(up).x;
    for (var i = li; i < fine.x * fine.y; i += 256u) {
      deep_phi[start + i] += deep_phi[start + fine.x * fine.y + (i / fine.x / 2u) * wide + (i % fine.x) / 2u];
    }
    workgroupBarrier();
    for (var turn = 0u; turn < 2u * SWEEPS; turn++) {
      deep_smooth(L, start, li, turn & 1u);
      workgroupBarrier();
    }
  }
  for (var i = li; i < first.x * first.y; i += 256u) { lv_set(DEEP_FROM, A_PHI, i, deep_phi[i]); }
}

@compute @workgroup_size(8, 8)
fn ship_project(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  current[4u * i] = select(third[4u * i], 0.0, grid_runaway(third[4u * i]));
  for (var axis = 0u; axis < 2u; axis++) {
    if (p[axis] == 0) { continue; }
    let to = (U + axis) * n() + i;
    let q = p - select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
    if (plane(SU + axis, p) < 0.999) {
      if (wet(p) || wet(q)) { scalars[to] -= third[4u * i] - third[4u * at(q)]; }
      continue;
    }
    // Inside a wall: along with the water, but not into the wall.
    let wall = wall_speed(owners(p)[axis], p, axis, false);
    let rise = solid(p) - solid(q);
    if (count_of(i, 2u * axis) <= 1e-3) {
      scalars[to] = wall;
    } else if (rise > 0.0) {
      scalars[to] = min(scalars[to], wall);
    } else if (rise < 0.0) {
      scalars[to] = max(scalars[to], wall);
    }
  }
}

// The touches: impulses in turn, as in Catto's Box2D Lite (2006), all in one thread, since each builds on the last.
struct Touch { a: i32, b: i32, key: f32, x: f32, y: f32, nx: f32, ny: f32, deep: f32, push: f32, rub: f32, }
struct Mover { at: vec2f, v: vec2f, spin: f32, light: f32, nimble: f32, }
struct Corners { at: vec2f, axis: vec2f, long: f32, thick: f32, }
var<workgroup> touch: array<Touch, MOST>;
var<workgroup> mover: array<Mover, BODIES>;
var<workgroup> corner: array<Corners, SLABS>;
var<private> found: u32;

fn point(c: Corners, q: u32) -> vec2f {
  let a = select(-c.long, c.long, q < 2u);
  let d = select(-c.thick, c.thick, q == 0u || q == 3u);
  return c.at + a * c.axis + d * vec2f(-c.axis.y, c.axis.x);
}
fn note(a: u32, b: i32, key: u32, p: vec2f, normal: vec2f, deep: f32) {
  if (found >= MOST) { return; }
  var t = Touch(i32(a), b, f32(key), p.x, p.y, normal.x, normal.y, deep, 0.0, 0.0);
  for (var k = 0u; k < u32(more[TOUCHES]); k++) {
    let o = TOUCH + 12u * k;
    if (more[o + 2u] == t.key) {
      t.push = more[o + 8u];
      t.rub = more[o + 9u];
      break;
    }
  }
  touch[found] = t;
  found++;
}
fn meet(a: u32, i: u32, d: u32, j: u32) {
  let one = corner[i];
  let two = corner[j];
  // The face with the widest gap between the two: its way out from the first to the second.
  var gap = -1e9;
  var out = vec2f(0.0);
  var own = true;
  for (var side = 0u; side < 2u; side++) {
    var box = one;
    var other = two;
    if (side == 1u) { box = two; other = one; }
    for (var f = 0u; f < 2u; f++) {
      let axis = select(box.axis, vec2f(-box.axis.y, box.axis.x), f == 1u);
      let way = select(1.0, -1.0, dot(other.at - box.at, axis) < 0.0);
      var near = 1e9;
      for (var q = 0u; q < 4u; q++) { near = min(near, way * dot(point(other, q) - box.at, axis)); }
      let apart = near - select(box.long, box.thick, f == 1u);
      if (apart > gap + 1e-3 * ps.h) {
        gap = apart;
        own = side == 0u;
        out = way * axis * select(-1.0, 1.0, own);
      }
    }
  }
  if (gap > 0.0) { return; }
  var face = one;
  var guest = two;
  if (!own) { face = two; guest = one; }
  let normal = select(-out, out, own);
  let along = vec2f(-normal.y, normal.x);
  var top = -1e9;
  var lo = 1e9;
  var hi = -1e9;
  // The guest's two corners that lie deepest.
  var first = vec2f(1e9);
  var second = vec2f(1e9);
  for (var q = 0u; q < 4u; q++) {
    let f = point(face, q);
    top = max(top, dot(f, normal));
    lo = min(lo, dot(f, along));
    hi = max(hi, dot(f, along));
    let g = vec2f(dot(point(guest, q), normal), dot(point(guest, q), along));
    if (g.x < first.x) { second = first; first = g; } else if (g.x < second.x) { second = g; }
  }
  if (first.y > second.y) { let swap = first; first = second; second = swap; }
  for (var q = 0u; q < 2u; q++) {
    let t = select(max(lo, first.y), min(hi, second.y), q == 1u);
    let depth = select(first.x, first.x + (second.x - first.x) * (t - first.y) / max(second.y - first.y, 1e-9), second.y - first.y > 1e-9);
    if (t < first.y - 1e-6 || t > second.y + 1e-6 || depth > top) { continue; }
    note(a, i32(d), 4096u + ((i * SLABS + j) * 2u + q) * 2u + select(0u, 1u, own), normal * depth + along * t, out, top - depth);
  }
}
fn find() {
  found = 0u;
  let width = f32(nx()) * ps.h;
  // Things lie a cell above the tank's floor, so that the water gets under them and lets them rise.
  let height = f32(ny() - 1) * ps.h;
  for (var a = 0u; a < BODIES; a++) {
    if (!is_on(a)) { continue; }
    let first = u32(body(a, B_FIRST));
    let last = first + u32(body(a, B_SLABS));
    if (body(a, B_LIGHT) > 0.0) {
      for (var i = first; i < last; i++) {
        if (corner[i].long <= 0.0) { continue; }
        for (var q = 0u; q < 4u; q++) {
          let p = point(corner[i], q);
          let key = (i * 4u + q) * 4u;
          if (p.y > height) { note(a, -1, key, p, vec2f(0.0, 1.0), p.y - height); }
          if (p.x < 0.0) { note(a, -1, key + 1u, p, vec2f(-1.0, 0.0), -p.x); }
          if (p.x > width) { note(a, -1, key + 2u, p, vec2f(1.0, 0.0), p.x - width); }
        }
      }
    }
    for (var d = a + 1u; d < BODIES; d++) {
      if (!is_on(d) || distance(mover[a].at, mover[d].at) > body(a, B_RADIUS) + body(d, B_RADIUS)) { continue; }
      for (var i = first; i < last; i++) {
        if (corner[i].long <= 0.0) { continue; }
        for (var j = u32(body(d, B_FIRST)); j < u32(body(d, B_FIRST) + body(d, B_SLABS)); j++) {
          if (corner[j].long <= 0.0 || distance(corner[i].at, corner[j].at) > length(vec2f(corner[i].long, corner[i].thick)) + length(vec2f(corner[j].long, corner[j].thick))) { continue; }
          meet(a, i, d, j);
        }
      }
    }
  }
}
fn other_of(t: Touch) -> Mover {
  if (t.b < 0) { return Mover(vec2f(0.0), vec2f(0.0), 0.0, 0.0, 0.0); }
  return mover[t.b];
}
fn hit(t: Touch, by: vec2f) {
  let ra = vec2f(t.x, t.y) - mover[t.a].at;
  mover[t.a].v -= by * mover[t.a].light;
  mover[t.a].spin -= (ra.x * by.y - ra.y * by.x) * mover[t.a].nimble;
  if (t.b < 0) { return; }
  let rb = vec2f(t.x, t.y) - mover[t.b].at;
  mover[t.b].v += by * mover[t.b].light;
  mover[t.b].spin += (rb.x * by.y - rb.y * by.x) * mover[t.b].nimble;
}
/** How fast the two part along a way, and the mass that a push there meets. */
fn along_way(t: Touch, way: vec2f) -> vec2f {
  let a = mover[t.a];
  let b = other_of(t);
  let ra = (t.x - a.at.x) * way.y - (t.y - a.at.y) * way.x;
  let rb = (t.x - b.at.x) * way.y - (t.y - b.at.y) * way.x;
  return vec2f(dot(b.v - a.v, way) + rb * b.spin - ra * a.spin, 1.0 / max(a.light + b.light + ra * ra * a.nimble + rb * rb * b.nimble, 1e-12));
}
@compute @workgroup_size(1)
fn ship_touch() {
  for (var k = 0u; k < BODIES; k++) {
    mover[k] = Mover(vec2f(body(k, B_X), body(k, B_Y)), vec2f(body(k, B_VX), body(k, B_VY)), body(k, B_SPIN), body(k, B_LIGHT), body(k, B_NIMBLE));
    if (!is_on(k)) { continue; }
    for (var s = u32(body(k, B_FIRST)); s < u32(body(k, B_FIRST) + body(k, B_SLABS)); s++) {
      corner[s] = Corners(vec2f(more[WAS + 4u * s], more[WAS + 4u * s + 1u]) * ps.h, vec2f(more[WAS + 4u * s + 2u], more[WAS + 4u * s + 3u]),
        more[SLAB + 8u * s + 2u], more[SLAB + 8u * s + 3u]);
    }
  }
  find();
  for (var k = 0u; k < found; k++) {
    let t = touch[k];
    hit(t, vec2f(t.nx * t.push - t.ny * t.rub, t.ny * t.push + t.nx * t.rub));
  }
  // The crane's rope holds the middle of a crate's lid. It only pulls, at most six times the crate's weight.
  let held = ps.held;
  var pulled = 0.0;
  var lid = vec2f(0.0);
  var way = vec2f(0.0, 1.0);
  var over = 0.0;
  if (held >= 0) {
    // The air's drag on what swings, chosen.
    mover[held].v.x *= exp(-0.35 * ps.dt);
    mover[held].spin *= exp(-1.5 * ps.dt);
    lid = turned(body(u32(held), B_TURN), vec2f(0.0, -more[SLAB + 8u * u32(body(u32(held), B_FIRST)) + 3u]));
    way = mover[held].at + lid - ps.arm;
    over = length(way) - ps.rope;
    way /= max(length(way), 1e-6);
  }
  for (var turn = 0u; turn < TURNS; turn++) {
    if (held >= 0) {
      let lever = lid.x * way.y - lid.y * way.x;
      let speed = dot(mover[held].v, way) + mover[held].spin * lever;
      // Slack may run out within the slice; what is too long comes back over a few.
      let goal = select(-min(0.3 * over / ps.dt, 3.0), -over / ps.dt, over < 0.0);
      let pull = clamp(pulled - (speed - goal) / (mover[held].light + lever * lever * mover[held].nimble), -6.0 * GRAVITY * ps.dt / mover[held].light, 0.0);
      mover[held].v += (pull - pulled) * mover[held].light * way;
      mover[held].spin += (pull - pulled) * mover[held].nimble * lever;
      pulled = pull;
    }
    for (var k = 0u; k < found; k++) {
      let normal = vec2f(touch[k].nx, touch[k].ny);
      let side = vec2f(-normal.y, normal.x);
      let straight = along_way(touch[k], normal);
      let push = max(0.0, touch[k].push + straight.y * (0.1 / ps.dt * max(0.0, touch[k].deep - 0.1 * ps.h) - straight.x));
      hit(touch[k], normal * (push - touch[k].push));
      touch[k].push = push;
      let across = along_way(touch[k], side);
      let rub = clamp(touch[k].rub - across.y * across.x, -FRICTION * push, FRICTION * push);
      hit(touch[k], side * (rub - touch[k].rub));
      touch[k].rub = rub;
    }
  }
  more[TOUCHES] = f32(found);
  for (var k = 0u; k < found; k++) {
    let t = touch[k];
    let o = TOUCH + 12u * k;
    let all = array<f32, 10>(f32(t.a), f32(t.b), t.key, t.x, t.y, t.nx, t.ny, t.deep, t.push, t.rub);
    for (var q = 0u; q < 10u; q++) { more[o + q] = all[q]; }
  }
  for (var k = 0u; k < BODIES; k++) {
    if (!is_on(k)) { continue; }
    let m = mover[k];
    let o = BODY + 16u * k;
    more[o + B_VX] = m.v.x;
    more[o + B_VY] = m.v.y;
    more[o + B_SPIN] = m.spin;
    more[o + B_X] += ps.dt * m.v.x;
    more[o + B_Y] += ps.dt * m.v.y;
    more[o + B_TURN] += ps.dt * m.spin;
    if (grid_runaway(more[o + B_X]) || grid_runaway(more[o + B_Y])) { atomicOr(&status, 1u); }
    let pose = pose_of(k);
    for (var s = u32(body(k, B_FIRST)); s < u32(body(k, B_FIRST) + body(k, B_SLABS)); s++) {
      let now = placed(s, pose);
      for (var q = 0u; q < 4u; q++) { more[IS + 4u * s + q] = now[q]; }
    }
  }
}

struct Gathered { now: vec2f, before: vec2f, slope: vec4f, }
fn taken(k: u32, q: vec2i, axis: u32) -> f32 {
  if ((axis == 0u && (q.x <= 0 || q.x >= nx())) || (axis == 1u && q.y >= ny())) { return 0.0; }
  return plane(k, clamp(q, vec2i(0), vec2i(nx(), ny()) - 1));
}
fn gathered(p: vec2f) -> Gathered {
  var result = Gathered(vec2f(0.0), vec2f(0.0), vec4f(0.0));
  for (var axis = 0u; axis < 2u; axis++) {
    let where_ = p - select(vec2f(0.5, 0.0), vec2f(0.0, 0.5), axis == 0u);
    let base = floor(where_);
    let t = where_ - base;
    var now: array<f32, 4>;
    var old: array<f32, 4>;
    for (var k = 0u; k < 4u; k++) {
      let q = vec2i(base) + vec2i(vec2u(k & 1u, k >> 1u));
      now[k] = taken(U + axis, q, axis);
      old[k] = taken(U0 + axis, q, axis);
    }
    result.now[axis] = mix(mix(now[0], now[1], t.x), mix(now[2], now[3], t.x), t.y);
    result.before[axis] = mix(mix(old[0], old[1], t.x), mix(old[2], old[3], t.x), t.y);
    result.slope[2u * axis] = mix(now[1] - now[0], now[3] - now[2], t.y);
    result.slope[2u * axis + 1u] = mix(now[2] - now[0], now[3] - now[1], t.x);
  }
  return result;
}
@compute @workgroup_size(64)
fn ship_move(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ps.slots) { return; }
  let a = parts[2u * id.x];
  let foam = parts[2u * id.x + 1u].w;
  let grid = gathered(a.xy);
  // At the far end, where waves are to die, no particle keeps a speed of its own: they would jet up the wall.
  let end_ = select(1.0, clamp((f32(nx()) - a.x) * ps.h / WAVE_BAND, 0.0, 1.0), ps.moor > 0.0);
  var v = grid.now + FLIP * end_ * (a.zw - grid.before);
  let per = ps.dt / ps.h;
  var travel = per * (grid.now + 0.5 * per * vec2f(dot(grid.slope.xy, grid.now), dot(grid.slope.zw, grid.now)));
  // Particles pressed into one place would travel as one for good: a crowd shakes itself apart.
  let cell = at(clamp(vec2i(floor(a.xy)), vec2i(0), vec2i(nx(), ny()) - 1));
  let mass = count_of(cell, 4u) / PER_CELL;
  let crowd = 0.6 * clamp(mass - 1.4, 0.0, 1.0);
  let seed = 2u * id.x + 7919u * ps.step;
  travel += crowd * (vec2f(hash(seed), hash(seed + 1u)) - 0.5);
  travel *= min(1.0, REACH / max(length(travel), 1e-6));
  var to = a.xy + travel;
  // What would enter a slab, seen from it, stays on the side it came from.
  for (var k = 0u; k < BODIES; k++) {
    let far = body(k, B_RADIUS) / ps.h + REACH;
    let off = a.xy - vec2f(body(k, B_X), body(k, B_Y)) / ps.h;
    if (!is_on(k) || dot(off, off) > far * far) { continue; }
    for (var s = u32(body(k, B_FIRST)); s < u32(body(k, B_FIRST) + body(k, B_SLABS)); s++) {
      let half = vec2f(more[SLAB + 8u * s + 2u], more[SLAB + 8u * s + 3u]) / ps.h;
      if (half.x <= 0.0) { continue; }
      let was = vec4f(more[WAS + 4u * s], more[WAS + 4u * s + 1u], more[WAS + 4u * s + 2u], more[WAS + 4u * s + 3u]);
      let now = vec4f(more[IS + 4u * s], more[IS + 4u * s + 1u], more[IS + 4u * s + 2u], more[IS + 4u * s + 3u]);
      let e = a.xy - was.xy;
      let f = to - now.xy;
      let start_ = vec2f(dot(was.zw, e), was.z * e.y - was.w * e.x);
      let end = vec2f(dot(now.zw, f), now.z * f.y - now.w * f.x);
      var way = end - start_;
      let flat_ = abs(way) < vec2f(1e-7);
      if ((flat_.x && abs(start_.x) >= half.x) || (flat_.y && abs(start_.y) >= half.y)) { continue; }
      way = select(way, vec2f(1e-7), flat_);
      let one = (-half - start_) / way;
      let two = (half - start_) / way;
      let enters = min(one, two);
      let lo = max(enters.x, enters.y);
      let hi = min(1.0, min(max(one.x, two.x), max(one.y, two.y)));
      if (hi <= max(lo, 0.0)) { continue; }
      var side = select(1u, 0u, enters.x > enters.y);
      if (lo < 0.0) { side = select(1u, 0u, half.x - abs(start_.x) < half.y - abs(start_.y)); }
      let sign_ = select(1.0, -1.0, start_[side] < 0.0);
      var out = end;
      out[side] = sign_ * (half[side] + 0.02);
      to = now.xy + vec2f(now.z * out.x - now.w * out.y, now.w * out.x + now.z * out.y);
      let normal = sign_ * select(vec2f(-now.w, now.z), now.zw, side == 0u);
      let arm = to * ps.h - vec2f(body(k, B_X), body(k, B_Y));
      let wall = vec2f(body(k, B_VX), body(k, B_VY)) + body(k, B_SPIN) * vec2f(-arm.y, arm.x);
      v -= min(0.0, dot(v - wall, normal)) * normal;
    }
  }
  if (to.y < 0.02) { v.y = max(v.y, 0.0); }
  to = clamp(to, vec2f(0.02), vec2f(f32(nx()), f32(ny())) - 0.02);
  if (grid_runaway(v.x) || grid_runaway(v.y)) { atomicOr(&status, 1u); }
  // Foam as in grid-splash.wgsl, whose unit is some three metres: made where fast water breaks up or is hit hard, then it fades.
  let quick = length(v) / 2.4;
  let thin = 1.0 - smoothstep(0.55, 0.95, scalars[FILL * n() + cell]);
  let hard = length(grid.now - grid.before - vec2f(0.0, GRAVITY * ps.dt)) / 2.4;
  let made = 4.0 * thin * smoothstep(0.7, 1.6, quick) + 3.0 * smoothstep(0.12, 0.5, hard) * smoothstep(0.1, 0.4, quick) / (ps.dt * 60.0);
  let white = clamp(foam * exp(-1.1 * ps.dt) + ps.dt * made * (1.0 - foam), 0.0, 1.0);
  parts[2u * id.x] = vec4f(to, v);
  parts[2u * id.x + 1u] = vec4f(0.5 * (grid.slope.x - grid.slope.w), grid.slope.y, grid.slope.z, white);
}

// What the picture reads, as grid-splash.wgsl makes it: the cover, 1 in water with the surface at one half, the foam's
// share of it, and the water that light has crossed from above.
const BLUR = array<f32, 5>(exp(-2.4), exp(-0.6), 1.0, exp(-0.6), exp(-2.4));
var<workgroup> near_: array<vec4f, 144>;
fn seen(p: vec2i) -> vec4f {
  if (!inside(p) || solid(p) >= 0.5) { return vec4f(0.0); }
  let mass = count_of(at(p), 4u) / PER_CELL;
  return vec4f(min(1.0, mass / 0.55 / max(0.2, 1.0 - max(0.0, plane(FILL, p) - mass))), count_of(at(p), 5u) / PER_CELL, mass, 1.0);
}
@compute @workgroup_size(8, 8)
fn ship_show(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_id) local: vec3u, @builtin(local_invocation_index) thread: u32) {
  let first = vec2i(id.xy - local.xy) - 2;
  for (var k = thread; k < 144u; k += 64u) { near_[k] = seen(first + vec2i(vec2u(k % 12u, k / 12u))); }
  workgroupBarrier();
  if (!inside(vec2i(id.xy))) { return; }
  var sum = vec4f(0.0);
  for (var k = 0u; k < 25u; k++) {
    let d = vec2u(k % 5u, k / 5u);
    let q = local.xy + d;
    sum += BLUR[d.x] * BLUR[d.y] * near_[12u * q.y + q.x];
  }
  let i = at(vec2i(id.xy));
  scalars[COVER * n() + i] = sum.x / max(sum.w, 1e-4);
  scalars[FOAM * n() + i] = sum.y / max(max(sum.w, sum.z), 1e-4);
}
/**
 * What the picture takes for water: the cover, but for gaps too small to be air with a surface of its own, which rough
 * water and moving walls tear into it. They close and leave foam.
 */
@compute @workgroup_size(8, 8)
fn ship_fill(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  var sum = vec2f(0.0);
  for (var k = 0; k < 25; k++) {
    let q = p + 2 * vec2i(k % 5 - 2, k / 5 - 2);
    if (inside(q) && solid(q) < 0.5) { sum += vec2f(clamp(plane(COVER, q), 0.0, 1.0), 1.0); }
  }
  let i = at(p);
  let cover = scalars[COVER * n() + i];
  let filled = max(cover, smoothstep(0.58, 0.80, sum.x / max(sum.y, 1.0)));
  scalars[FILLED * n() + i] = filled;
  scalars[FOAM * n() + i] = max(scalars[FOAM * n() + i], 0.45 * (filled - cover));
}
/** For the readings: water in her hold and in the sea before her bow, in thousandths of a cell, and the pressure in kPa. */
@compute @workgroup_size(8, 8)
fn ship_gauge(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  let place = (vec2f(p) + 0.5) * ps.h;
  let water = i32(round(1000.0 * count_of(i, 4u) / PER_CELL));
  let q = turned(-body(HULL, B_TURN), place - vec2f(body(HULL, B_X), body(HULL, B_Y)));
  if (all(q > HOLD.xy) && all(q < HOLD.zw)) { atomicAdd(&counts[6u * n()], water); }
  if (place.x > GAUGE.x && place.x < GAUGE.y) { atomicAdd(&counts[6u * n() + 1u], water); }
  scalars[PRESSURE * n() + i] = select(max(0.0, current[4u * i]) * ps.h / ps.dt * METRES * WATER / 1000.0, 0.0, ps_held(i));
}
fn above_at(level: u32, p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), vec2i(nx(), ny()) - 1);
  if (level == 0u) { return clamp(plane(COVER, q), 0.0, 1.0); }
  return plane(LIGHT + (level & 1u), q);
}
fn shade(id: vec3u, level: u32) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let far = i32(1u << level);
  let side = max(1, far / 2);
  var above = 0.0;
  if (p.y >= far) {
    above = 0.5 * above_at(level, p - vec2i(0, far)) + 0.25 * (above_at(level, p - vec2i(side, far)) + above_at(level, p + vec2i(side, -far)));
  }
  scalars[(LIGHT + 1u - (level & 1u)) * n() + at(p)] = above_at(level, p) + above;
}

@group(1) @binding(0) var<uniform> output: vec4u; // the first word of the grid's outputs
@group(1) @binding(1) var<storage, read_write> published: array<f32>;
@compute @workgroup_size(8, 8)
fn ship_publish(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (inside(p)) { published[output.x + at(p)] = plane(COVER, p); }
}
