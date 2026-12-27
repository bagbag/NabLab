// Splashing water seen from the side (runtime/grid-solvers/splash.ts lists the passes of a slice): particles carry the
// water and its velocity, a staggered grid makes the flow incompressible (affine particle-in-cell with a FLIP share;
// Jiang et al. 2015, Zhu and Bridson 2005). Lengths are in cells and speeds in cells per scene second; y points down.
// Composed after grid-common.wgsl, grid-particles-common.wgsl (group 2) and poisson-solve.wgsl, which solves for the
// pressure and declares the levels, the medium, `scalars` and `status`.
//
// A particle: position and velocity, then the velocity's gradient (du/dx, du/dy, dv/dx; dv/dy = -du/dx as the flow is
// free of divergence) and its foam, 0 to 1. Foam below 0 marks a spare particle, which a tap may take.
// Velocities sit on faces: u of node i on its left face, v on its upper face.

struct Splash {
  shape: GridShape,
  dt: f32,
  gravity: f32, // cells per second squared
  flip: f32, // share of a particle's own velocity kept beyond what the grid can hold
  flow: f32, // tap speed
  open: f32, // 1: water leaves at the edges
  foam: f32,
  size: f32, // nodes per world unit
  radius: f32, // of a poke
  fill: u32,
}
@group(0) @binding(0) var<uniform> ps: Splash;
struct GridPokes { count: u32, pad0: u32, pad1: u32, pad2: u32, items: array<vec4f, 64>, }
@group(0) @binding(3) var<uniform> pokes: GridPokes;
struct SliceIndex { index: u32, pad0: u32, pad1: u32, pad2: u32, }
@group(0) @binding(9) var<uniform> slice: SliceIndex;

// Planes of `scalars`, which stay in place between slices; the first is the pressure solve's.
const U = 1u; // face velocities: with gravity after splash_grid, free of divergence after splash_project
const V = 2u;
const U0 = 3u; // as the particles gave them
const V0 = 4u;
const DENSITY = 5u; // particles against a full cell, solid cells counted as full
const COVER = 6u;
const FOAM = 7u;
const LIGHT = 8u; // two planes: the cells of water above, and a scratch copy
const BLOCKS = 10u; // the blocks' margin of the last advance, for their speed
const PUSH = 11u; // how fast a wall moves outward
const WALL = 12u; // the margin of whatever holds the water back in this slice: the blocks and the ball
const HELD = 13u; // 1 where the pressure is given: no water, or open to the air

const PER_CELL = 4.0;
// A thin sheet of water clings to what it runs over, so a spill goes down the outside of a glass: a pull towards the
// wall, in gravities, over a reach; a sheet has air on its far side. The two lengths are in world units.
const CLING = 4.0;
const CLING_REACH = 0.012;
const SHEET = 0.035;
const GONE = -1.0;
// The most cells a particle may move in a slice, in steps of half a cell so none passes a wall.
const REACH = 8.0;

fn grid_value(index: u32) -> f32 { return 0.0; }
fn grid_wall(index: u32) -> bool { return false; }

fn sp_n() -> u32 { return ps.shape.nodes.x * ps.shape.nodes.y; }
fn sp_index(p: vec2i) -> u32 { return u32(p.y) * ps.shape.nodes.x + u32(p.x); }
fn sp_inside(p: vec2i) -> bool { return all(p >= vec2i(0)) && all(p < vec2i(ps.shape.nodes)); }
fn sp_clamped(p: vec2i) -> u32 { return sp_index(clamp(p, vec2i(0), vec2i(ps.shape.nodes) - 1)); }
fn sp_plane(plane: u32, p: vec2i) -> f32 { return scalars[plane * sp_n() + sp_clamped(p)]; }
fn sp_edge(p: vec2i) -> bool { return any(p <= vec2i(0)) || any(p >= vec2i(ps.shape.nodes) - 1); }

fn sp_hash(seed: u32) -> f32 {
  var h = seed * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32(((h >> 22u) ^ h) >> 8u) / 16777216.0;
}

// The margin of the blocks in cells, positive inside; exactly 0 is no block there.
fn sp_block_at(i: u32) -> f32 {
  let m = medium[i];
  return select(clamp(m * ps.size, -64.0, 64.0), -64.0, m == 0.0);
}
// A wall that reaches within a few cells of a closed edge goes on into it: nothing is pressed into a film between an
// object and the floor it stands on, where the way out of the object would lead into the floor.
fn sp_inner(p: vec2i) -> vec2i {
  return select(clamp(p, vec2i(4), vec2i(ps.shape.nodes) - 5), p, ps.open > 0.5);
}
fn sp_block(p: vec2i) -> f32 {
  return max(sp_block_at(sp_clamped(p)), sp_block_at(sp_clamped(sp_inner(p))));
}
fn sp_block_smooth(p: vec2f) -> f32 {
  let base = vec2i(floor(p));
  let t = p - floor(p);
  return mix(mix(sp_block(base), sp_block(base + vec2i(1, 0)), t.x),
    mix(sp_block(base + vec2i(0, 1)), sp_block(base + vec2i(1, 1)), t.x), t.y);
}
fn sp_wall(p: vec2i) -> f32 { return sp_plane(WALL, p); }
fn sp_wall_smooth(p: vec2f) -> vec3f {
  let base = vec2i(floor(p));
  let t = p - floor(p);
  let a = sp_wall(base);
  let b = sp_wall(base + vec2i(1, 0));
  let c = sp_wall(base + vec2i(0, 1));
  let d = sp_wall(base + vec2i(1, 1));
  let slope = vec2f(mix(b - a, d - c, t.y), mix(c - a, d - b, t.x));
  return vec3f(mix(mix(a, b, t.x), mix(c, d, t.x), t.y), slope);
}
// Out of the wall, against the margin's slope; up where it is flat.
fn sp_out(slope: vec2f) -> vec2f {
  let size = length(slope);
  return select(vec2f(0.0, -1.0), -slope / max(size, 1e-6), size > 1e-3);
}

// Words of the particle machinery's u32 buffer, which this solver neither sorts nor deposits with: seven counters per
// node, the nodes a tap wants filled, four counts, and a mark per particle that a restart placed.
const ACC = 7u;
fn sp_acc(i: u32, channel: u32) -> u32 { return ACC * i + channel; }
fn sp_word(k: u32) -> u32 { return 8u * sp_n() - 4u + k; }
const PLACED = 0u;
const WANTED = 1u;
const TAKEN = 2u;
const SORTED_OUT = 3u; // 1 once a restart has told its spare particles apart
// Before them what has broken up so far, by strips from the left, as what listens reads it.
const HEARD = 4u;
fn sp_heard(x: f32) -> u32 {
  return 8u * sp_n() - 8u + min(HEARD - 1u, u32(max(0.0, x) / f32(ps.shape.nodes.x) * f32(HEARD)));
}
fn sp_mark(i: u32) -> u32 { return 8u * sp_n() + i; }
fn sp_sum(i: u32, channel: u32) -> f32 {
  return f32(bitcast<i32>(atomicLoad(&gp_data[sp_acc(i, channel)]))) / GP_ONE;
}
fn sp_add(i: u32, channel: u32, value: f32) {
  atomicAdd(&gp_data[sp_acc(i, channel)], bitcast<u32>(i32(round(value * GP_ONE))));
}

// Restart: four particles to a cell on a slightly shaken lattice, wherever the initial role is positive.
@compute @workgroup_size(8, 8)
fn splash_init(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= ps.shape.nodes)) { return; }
  let i = sp_index(vec2i(id.xy));
  let n = sp_n();
  if (i == 0u) { atomicStore(&gp_data[sp_word(SORTED_OUT)], 0u); }
  for (var k = 0u; k < 4u; k++) {
    let quarter = vec2f(f32(k & 1u), f32(k >> 1u)) * 0.5 - 0.25;
    let shake = 0.2 * vec2f(sp_hash(8u * i + 2u * k), sp_hash(8u * i + 2u * k + 1u)) - 0.1;
    let p = vec2f(id.xy) + quarter;
    let base = vec2i(floor(p));
    let t = p - floor(p);
    let fill = mix(
      mix(medium[n + sp_clamped(base)], medium[n + sp_clamped(base + vec2i(1, 0))], t.x),
      mix(medium[n + sp_clamped(base + vec2i(0, 1))], medium[n + sp_clamped(base + vec2i(1, 1))], t.x), t.y);
    if (fill <= 0.0 || max(sp_block_smooth(p), sp_ball_margin(p, sp_ball())) > -0.05) { continue; }
    let slot = atomicAdd(&gp_data[sp_word(PLACED)], 1u);
    if (slot >= gp.count) { continue; }
    gp_set(slot, vec4f(p + shake, 0.0, 0.0));
    gp_particles[2u * slot + 1u] = vec4f(0.0);
    atomicStore(&gp_data[sp_mark(slot)], 1u);
  }
}

// After a restart, the particles it did not place are spare. After a poke nothing was placed and all stay.
@compute @workgroup_size(64)
fn splash_spare(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count || atomicLoad(&gp_data[sp_word(SORTED_OUT)]) != 0u) { return; }
  if (atomicExchange(&gp_data[sp_mark(id.x)], 0u) == 0u) {
    gp_particles[2u * id.x + 1u] = vec4f(0.0, 0.0, 0.0, GONE);
  }
}
@compute @workgroup_size(8, 8)
fn splash_ready(@builtin(global_invocation_id) id: vec3u) {
  if (all(id == vec3u(0u))) {
    atomicStore(&gp_data[sp_word(PLACED)], 0u);
    atomicStore(&gp_data[sp_word(SORTED_OUT)], 1u);
  }
}
@compute @workgroup_size(8, 8)
fn splash_poke(@builtin(global_invocation_id) id: vec3u) {}

// Empties the counters and sets the walls. A block's outward speed follows from how its margin changed since the last
// advance, spent in this advance's first slice; the ball's is its own.
@compute @workgroup_size(8, 8)
fn splash_clear(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= ps.shape.nodes)) { return; }
  let i = sp_index(vec2i(id.xy));
  let n = sp_n();
  for (var k = 0u; k < ACC; k++) { atomicStore(&gp_data[sp_acc(i, k)], 0u); }
  if (i == 0u) {
    for (var k = 0u; k < 3u; k++) { atomicStore(&gp_data[sp_word(k)], 0u); }
  }
  let p = vec2i(id.xy);
  let now = sp_block(p);
  var push = 0.0;
  if (slice.index == 0u) {
    let before = scalars[BLOCKS * n + i];
    // Only near the wall's face, which is all the water can feel.
    if (before != 0.0 && abs(now) < 24.0 && abs(before) < 63.0) {
      push = (now - before) / ps.dt;
    }
    scalars[BLOCKS * n + i] = select(now, 1e-3, now == 0.0);
  }
  var wall = now;
  let ball = sp_ball();
  for (var k = 0; k < 2; k++) {
    let at = vec2f(select(sp_inner(p), p, k == 0));
    let margin = sp_ball_margin(at, ball);
    if (margin > wall) {
      wall = margin;
      push = dot(ball.zw, at - ball.xy) / max(length(at - ball.xy), 1e-3);
    }
  }
  scalars[WALL * n + i] = wall;
  scalars[PUSH * n + i] = clamp(push, -3.0 / ps.dt, 3.0 / ps.dt);
}

// The ball: a light disc carried by the water it displaces and dragged along by the water around it. Its orders and
// its state are the last words of the pressure solve's plane (runtime/grid-webgpu.ts, `body`), so it moves with the
// water, slice by slice, without waiting for the page.
//   orders: position, velocity, what to do (0: float), the advance's slices, radius; state: position, velocity.
const HAND = 1.0; // reach the ordered position by the advance's end
const PLACE = 2.0; // start from the orders
const BALL_WEIGHT = 0.2; // against the water it would fill
fn sp_order(k: u32) -> f32 { return scalars[sp_n() - 16u + k]; }
fn sp_ball() -> vec4f {
  let first = select(8u, 0u, slice.index == 0u && sp_order(4u) == PLACE);
  return vec4f(sp_order(first), sp_order(first + 1u), sp_order(first + 2u), sp_order(first + 3u));
}
fn sp_ball_margin(p: vec2f, ball: vec4f) -> f32 {
  let r = sp_order(6u);
  return select(-64.0, clamp(r - distance(p, ball.xy), -64.0, 64.0), r > 0.0);
}
@compute @workgroup_size(1)
fn splash_ball() {
  let r = sp_order(6u);
  let ball = sp_ball();
  var at = ball.xy;
  var v = ball.zw;
  let does = sp_order(4u);
  if (r > 0.0 && does == HAND) {
    v = (vec2f(sp_order(0u), sp_order(1u)) - at) / (max(1.0, sp_order(5u) - f32(slice.index)) * ps.dt);
    at += v * ps.dt;
  } else if (r > 0.0 && !(does == PLACE && slice.index == 0u)) {
    // What stands around it tells the water it displaces: a point of the rim closes off cos² of its share of the disc.
    var wet = 0.0;
    var filled = 0.0;
    var flow = vec2f(0.0);
    for (var k = 0u; k < 48u; k++) {
      let angle = f32(k) * 0.1308997;
      let away = vec2f(cos(angle), sin(angle));
      // Beside the rim at its own height, clear of the cells the ball itself fills.
      let q = vec2i(round(at + away * r + vec2f(select(-3.0, 3.0, away.x > 0.0), 0.0)));
      if (!sp_inside(q)) { continue; }
      let share = clamp(sp_plane(DENSITY, q), 0.0, 1.0) / 48.0;
      wet += share;
      filled += 2.0 * away.x * away.x * share;
      flow += share * 0.5 * vec2f(sp_plane(U, q) + sp_plane(U, q + vec2i(1, 0)), sp_plane(V, q) + sp_plane(V, q + vec2i(0, 1)));
    }
    // It carries some of the water around it along, so it weighs more in it.
    let mass = BALL_WEIGHT + 0.7 * filled;
    v.y += ps.dt * ps.gravity * (BALL_WEIGHT - filled) / mass;
    let past = flow / max(wet, 1e-3) - v;
    let drag = ps.dt * wet * (1.0 + 0.3 * length(past) / r) / mass;
    v += past * drag / (1.0 + drag);
    v *= min(1.0, REACH / (ps.dt * max(length(v), 1e-6)));
    at += v * ps.dt;
    // Off the blocks and the tank's sides, at the deepest point.
    var deepest = vec3f(0.0);
    for (var k = 0u; k < 48u; k++) {
      let angle = f32(k) * 0.1308997;
      let away = vec2f(cos(angle), sin(angle));
      let depth = sp_block_smooth(at + away * r);
      if (depth > deepest.z) { deepest = vec3f(away, depth); }
    }
    if (deepest.z > 0.0) {
      at -= deepest.xy * deepest.z;
      sp_bounce(&v, deepest.xy);
    }
    if (ps.open < 0.5) {
      let far = vec2f(ps.shape.nodes) - 0.5 - r;
      for (var axis = 0u; axis < 2u; axis++) {
        var out = vec2f(0.0);
        if (at[axis] < r - 0.5) { out[axis] = -1.0; }
        if (at[axis] > far[axis]) { out[axis] = 1.0; }
        if (out[axis] != 0.0) { sp_bounce(&v, out); }
      }
      at = clamp(at, vec2f(min(r - 0.5, far.x), min(r - 0.5, far.y)), far);
    }
  }
  let state = sp_n() - 8u;
  scalars[state] = at.x;
  scalars[state + 1u] = at.y;
  scalars[state + 2u] = v.x;
  scalars[state + 3u] = v.y;
}
// Back with a third of the speed it came at, and slowed a little along the wall.
fn sp_bounce(v: ptr<function, vec2f>, wall: vec2f) {
  let into = dot(*v, wall);
  if (into > 0.0) { *v = (*v - into * wall) * exp(-2.0 * ps.dt) - 0.35 * into * wall; }
}

fn sp_quadratic(t: f32) -> vec3f {
  return vec3f(0.5 * (0.5 - t) * (0.5 - t), 0.75 - t * t, 0.5 * (0.5 + t) * (0.5 + t));
}

@compute @workgroup_size(64)
fn splash_scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count) { return; }
  let more = gp_particles[2u * id.x + 1u];
  if (more.w < 0.0) { return; }
  let particle = gp_get(id.x);
  let p = particle.xy;
  // Each component onto the four faces around, with its gradient.
  for (var axis = 0u; axis < 2u; axis++) {
    let at = p + select(vec2f(0.0, 0.5), vec2f(0.5, 0.0), axis == 0u);
    let base = floor(at);
    let t = at - base;
    let speed = select(particle.w, particle.z, axis == 0u);
    let slope = select(vec2f(more.z, -more.x), more.xy, axis == 0u);
    for (var k = 0u; k < 4u; k++) {
      let corner = vec2f(f32(k & 1u), f32(k >> 1u));
      let node = vec2i(base + corner);
      if (!sp_inside(node)) { continue; }
      let share = mix(1.0 - t.x, t.x, corner.x) * mix(1.0 - t.y, t.y, corner.y);
      let value = clamp((speed + dot(slope, corner - t)) / gp.speed, -1.0, 1.0);
      sp_add(sp_index(node), 2u * axis, share);
      sp_add(sp_index(node), 2u * axis + 1u, share * value);
    }
  }
  let near = round(p);
  let wx = sp_quadratic(p.x - near.x);
  let wy = sp_quadratic(p.y - near.y);
  for (var k = 0; k < 9; k++) {
    let node = vec2i(near) + vec2i(k % 3 - 1, k / 3 - 1);
    if (!sp_inside(node)) { continue; }
    let share = wx[k % 3] * wy[k / 3];
    sp_add(sp_index(node), 4u, share);
    sp_add(sp_index(node), 5u, share * more.w);
  }
  sp_add(sp_clamped(vec2i(near)), 6u, 1.0);
}

fn sp_solid(p: vec2i) -> f32 {
  if (!sp_inside(p)) { return 1.0 - ps.open; }
  return clamp(sp_wall(p) + 0.5, 0.0, 1.0);
}
fn sp_is_tap(p: vec2i) -> bool {
  return sp_inside(p) && medium[2u * sp_n() + sp_index(p)] > 0.0 && sp_wall(p) <= 0.0;
}

// Pokes: a drag carries the water along, a click throws it outward.
fn sp_poke(at: vec2f, speed: vec2f) -> vec2f {
  var result = speed;
  for (var k = 0u; k + 1u < pokes.count; k += 2u) {
    let item = pokes.items[k];
    let drag = pokes.items[k + 1u];
    let away = (at - item.xy) / ps.radius;
    let share = exp(-0.5 * dot(away, away));
    if (drag.z > 0.5) {
      result = mix(result, drag.xy, 0.5 * share);
    } else if (slice.index == 0u) {
      result += share * item.z * (away - vec2f(0.0, 1.5)) * 60.0;
    }
  }
  return result;
}

// What clinging adds to the speed of the face left of p (axis 0) or above it. Nothing hangs from below.
fn sp_cling(p: vec2i, axis: u32) -> f32 {
  let reach = max(3.0, CLING_REACH * ps.size);
  let here = sp_wall(p);
  let beside = sp_wall(p - select(vec2i(0, 1), vec2i(1, 0), axis == 0u));
  let near = 0.5 * (here + beside);
  if (near >= 0.0 || near <= -reach) { return 0.0; }
  let slope = vec2f(sp_wall(p + vec2i(1, 0)) - sp_wall(p - vec2i(1, 0)), sp_wall(p + vec2i(0, 1)) - sp_wall(p - vec2i(0, 1)));
  let out = sp_out(slope);
  if (out.y > 0.3 || sp_plane(COVER, p + vec2i(round(out * SHEET * ps.size))) > 0.5) { return 0.0; }
  return (here - beside) * (1.0 + near / reach) * CLING * ps.gravity * ps.dt;
}

// The faces' velocities as the particles gave them, then with gravity and pokes; the density; and the tap's wants.
@compute @workgroup_size(8, 8)
fn splash_grid(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= ps.shape.nodes)) { return; }
  let p = vec2i(id.xy);
  let i = sp_index(p);
  let n = sp_n();
  let across = sp_sum(i, 0u);
  let down = sp_sum(i, 2u);
  let u = select(0.0, sp_sum(i, 1u) / across * gp.speed, across > 1e-3);
  let v = select(0.0, sp_sum(i, 3u) / down * gp.speed, down > 1e-3);
  scalars[U0 * n + i] = u;
  scalars[V0 * n + i] = v;
  var nextU = select(0.0, sp_poke(vec2f(p) - vec2f(0.5, 0.0), vec2f(u, 0.0)).x, across > 1e-3);
  var nextV = select(0.0, sp_poke(vec2f(p) - vec2f(0.0, 0.5), vec2f(0.0, v)).y + ps.gravity * ps.dt, down > 1e-3);
  if (across > 1e-3) { nextU += sp_cling(p, 0u); }
  if (down > 1e-3) { nextV += sp_cling(p, 1u); }
  let tap = sp_is_tap(p);
  if (tap || sp_is_tap(p - vec2i(0, 1))) { nextV = ps.flow; }
  if (tap || sp_is_tap(p - vec2i(1, 0))) { nextU = 0.0; }
  scalars[U * n + i] = nextU;
  scalars[V * n + i] = nextV;

  var solid = 0.0;
  for (var k = 0; k < 9; k++) {
    let d = vec2i(k % 3 - 1, k / 3 - 1);
    solid += select(0.125, 0.75, d.x == 0) * select(0.125, 0.75, d.y == 0) * sp_solid(p + d);
  }
  let mass = sp_sum(i, 4u) / PER_CELL;
  let density = select(mass + solid, 0.0, mass < 0.06);
  scalars[DENSITY * n + i] = density;
  // One corner of a closed tank stays open to the air, so the pressure is defined even in a brimful one.
  let wet = !tap && density > 0.5 && sp_wall(p) < 0.5 && !(ps.open > 0.5 && sp_edge(p)) && i != 0u;
  scalars[HELD * n + i] = select(1.0, 0.0, wet);

  let held = i32(round(sp_sum(i, 6u)));
  if (tap && held < i32(PER_CELL)) {
    let missing = u32(i32(PER_CELL) - held);
    let slot = atomicAdd(&gp_data[sp_word(WANTED)], missing);
    for (var k = 0u; k < missing && slot + k < n - 8u; k++) {
      atomicStore(&gp_data[7u * n + slot + k], i);
    }
  }
}

// The pressure problem (poisson-solve.wgsl): cells without water, or open to the air, are held at 0; a face lets through
// its open share; the source is what flows in, less what an over- or underfull cell should give or take.
fn sp_wet(p: vec2i) -> bool {
  return sp_inside(p) && !ps_held(sp_index(p));
}
fn ps_held(i: u32) -> bool { return scalars[HELD * sp_n() + i] != 0.0; }
// Air is at 0. Over standing water the 0 belongs at the surface itself, which stands inside a cell: without the weight of
// that difference a bump lower than a cell would feel nothing and never level out.
fn ps_ground(i: u32) -> f32 {
  return 0.0;
}

fn ps_held_value(i: u32) -> f32 {
  let nx = ps.shape.nodes.x;
  let p = vec2i(vec2u(i % nx, i / nx));
  if (!(sp_wet(p + vec2i(0, 1)) && sp_wet(p + vec2i(0, 2)) && sp_wet(p + vec2i(0, 3)))) { return 0.0; }
  let height = sp_plane(DENSITY, p - vec2i(0, 1)) + sp_plane(DENSITY, p) + sp_plane(DENSITY, p + vec2i(0, 1))
    + sp_plane(DENSITY, p + vec2i(0, 2)) - 1.0;
  return -ps.gravity * ps.dt * clamp(1.5 - height, -0.5, 1.0);
}
fn sp_open_share(a: f32, b: f32) -> f32 {
  let low = min(a, b);
  let high = max(a, b);
  if (low >= 0.0) { return 0.0; }
  if (high <= 0.0) { return 1.0; }
  let share = -low / (high - low);
  return select(share, 0.0, share < 0.05);
}
fn sp_corner(p: vec2i) -> f32 {
  return 0.25 * (sp_wall(p) + sp_wall(p - vec2i(1, 0)) + sp_wall(p - vec2i(0, 1)) + sp_wall(p - vec2i(1, 1)));
}
// A cell solid enough to be held has no open face, or at a corner it would drain the water around it.
fn ps_faces(p: vec2i) -> vec2f {
  if (sp_wall(p) >= 0.5) { return vec2f(0.0); }
  let far = sp_corner(p + vec2i(1, 1));
  return select(vec2f(sp_open_share(sp_corner(p + vec2i(1, 0)), far), sp_open_share(sp_corner(p + vec2i(0, 1)), far)),
    vec2f(0.0), (p + 1 >= vec2i(ps.shape.nodes)) | vec2<bool>(sp_wall(p + vec2i(1, 0)) >= 0.5, sp_wall(p + vec2i(0, 1)) >= 0.5));
}
// The open share of the face left of p (axis 0) or above it, as the solve stored it.
fn sp_face(p: vec2i, axis: u32) -> f32 {
  let behind = p - select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
  if (!sp_inside(p) || !sp_inside(behind)) { return 0.0; }
  return previous[4u * sp_index(behind) + 1u + axis];
}
// The wall's own velocity at a point.
fn sp_wall_speed(p: vec2i) -> vec2f {
  let push = sp_plane(PUSH, p);
  if (push == 0.0) { return vec2f(0.0); }
  let slope = 0.5 * vec2f(sp_wall(p + vec2i(1, 0)) - sp_wall(p - vec2i(1, 0)), sp_wall(p + vec2i(0, 1)) - sp_wall(p - vec2i(0, 1)));
  return push * sp_out(slope) * min(1.0, length(slope));
}
fn sp_flux(p: vec2i, axis: u32) -> f32 {
  if (!sp_inside(p)) { return 0.0; }
  let open = sp_face(p, axis);
  var flux = open * scalars[(U + axis) * sp_n() + sp_index(p)];
  if (open < 1.0) {
    let behind = p - select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
    if (sp_inside(behind)) { flux += (1.0 - open) * 0.5 * (sp_wall_speed(p)[axis] + sp_wall_speed(behind)[axis]); }
  }
  return flux;
}
fn ps_source(p: vec2i) -> f32 {
  let i = sp_index(p);
  let apart = sp_flux(p + vec2i(1, 0), 0u) - sp_flux(p, 0u) + sp_flux(p + vec2i(0, 1), 1u) - sp_flux(p, 1u);
  // Beside a wall the count is rough (its share of a cell is a guess at a corner), and taking it at its word would keep
  // still water stirring there.
  let slack = select(0.0, 0.3, sp_wall(p) > -1.5);
  let count = scalars[DENSITY * sp_n() + i] - 1.0;
  let over = select(count, max(0.0, count - slack), count > 0.0);
  let inner = sp_wet(p + vec2i(1, 0)) && sp_wet(p - vec2i(1, 0)) && sp_wet(p - vec2i(0, 1));
  return clamp(over, select(0.0, -0.2, inner), 0.6) * 0.15 / ps.dt - apart;
}

// The pressure's slope taken off each face that touches water.
@compute @workgroup_size(8, 8)
fn splash_project(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= ps.shape.nodes)) { return; }
  let p = vec2i(id.xy);
  let i = sp_index(p);
  let n = sp_n();
  let wet = !ps_held(i);
  for (var axis = 0u; axis < 2u; axis++) {
    let behind = p - select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
    let at = (U + axis) * n + i;
    if (!sp_inside(behind)) {
      scalars[at] = select(0.0, scalars[at], ps.open > 0.5);
      continue;
    }
    let j = sp_index(behind);
    if (sp_face(p, axis) > 0.0) {
      if (wet || !ps_held(j)) { scalars[at] -= third[4u * i] - third[4u * j]; }
      continue;
    }
    // Inside a wall the face keeps its slip and loses what would go in, so water slides along and may let go.
    let slope = vec2f(sp_wall(p) - sp_wall(p - vec2i(1, 0)), sp_wall(p) - sp_wall(p - vec2i(0, 1)));
    let out = sp_out(slope);
    let push = 0.5 * (sp_plane(PUSH, p) + sp_plane(PUSH, behind));
    var normal = vec2f(0.0);
    normal[axis] = scalars[at];
    scalars[at] -= out[axis] * min(0.0, dot(normal, out) - push);
  }
}

struct Gathered { speed: vec2f, before: vec2f, slope: vec4f, }
fn sp_gather(p: vec2f) -> Gathered {
  var result = Gathered(vec2f(0.0), vec2f(0.0), vec4f(0.0));
  let n = sp_n();
  for (var axis = 0u; axis < 2u; axis++) {
    let at = p + select(vec2f(0.0, 0.5), vec2f(0.5, 0.0), axis == 0u);
    let base = floor(at);
    let t = at - base;
    var now: array<f32, 4>;
    var old: array<f32, 4>;
    for (var k = 0u; k < 4u; k++) {
      let corner = vec2i(base) + vec2i(vec2u(k & 1u, k >> 1u));
      // The far edge's face is not stored: nothing passes a closed one.
      if (ps.open < 0.5 && corner[axis] >= i32(ps.shape.nodes[axis])) { continue; }
      let node = sp_clamped(corner);
      now[k] = scalars[(U + axis) * n + node];
      old[k] = scalars[(U0 + axis) * n + node];
    }
    result.speed[axis] = mix(mix(now[0], now[1], t.x), mix(now[2], now[3], t.x), t.y);
    result.before[axis] = mix(mix(old[0], old[1], t.x), mix(old[2], old[3], t.x), t.y);
    result.slope[2u * axis] = mix(now[1] - now[0], now[3] - now[2], t.y);
    result.slope[2u * axis + 1u] = mix(now[2] - now[0], now[3] - now[1], t.x);
  }
  return result;
}

fn sp_density_at(p: vec2f) -> f32 {
  let base = vec2i(floor(p));
  let t = p - floor(p);
  return mix(mix(sp_plane(DENSITY, base), sp_plane(DENSITY, base + vec2i(1, 0)), t.x),
    mix(sp_plane(DENSITY, base + vec2i(0, 1)), sp_plane(DENSITY, base + vec2i(1, 1)), t.x), t.y);
}

// Each particle takes the grid's velocity, moves in half-cell steps and is put back out of any wall it meets.
@compute @workgroup_size(64)
fn splash_move(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x;
  if (index >= gp.count) { return; }
  let more = gp_particles[2u * index + 1u];
  if (more.w < 0.0) {
    if (atomicLoad(&gp_data[sp_word(WANTED)]) == 0u) { return; }
    let slot = atomicAdd(&gp_data[sp_word(TAKEN)], 1u);
    if (slot >= min(atomicLoad(&gp_data[sp_word(WANTED)]), sp_n() - 8u)) { return; }
    let node = atomicLoad(&gp_data[7u * sp_n() + slot]);
    let nx = ps.shape.nodes.x;
    let seed = 2u * (slot + node) + 977u * u32(abs(scalars[U0 * sp_n() + node]) * 97.0);
    let at = vec2f(vec2u(node % nx, node / nx)) + 0.96 * vec2f(sp_hash(seed), sp_hash(seed + 1u)) - 0.48;
    // Moved on already like the rest, or each would leave a slice late and the tap fall short.
    gp_set(index, vec4f(at + vec2f(0.0, ps.flow * ps.dt), 0.0, ps.flow));
    gp_particles[2u * index + 1u] = vec4f(0.0);
    return;
  }
  let old = gp_get(index);
  // A tap tops its cells up; what drifts together in one is taken back, or it would pour more than its flow.
  let cell = vec2i(round(old.xy));
  if (sp_is_tap(cell)) {
    let held = sp_sum(sp_index(cell), 6u);
    if (sp_hash(3u * index + 7919u * u32(fract(old.x * 17.3 + old.y * 5.1) * 4096.0)) * held < held - PER_CELL) {
      gp_particles[2u * index + 1u] = vec4f(0.0, 0.0, 0.0, GONE);
      return;
    }
  }
  let grid = sp_gather(old.xy);
  var speed = grid.speed + ps.flip * (old.zw - grid.before);
  // The floor and eddies finer than the grid slow real water; a weak drag stands in for them, more in thick water.
  speed *= exp(-ps.dt * (0.1 + 1.5 * (1.0 - ps.flip)));
  let fastest = REACH / ps.dt;
  speed *= min(1.0, fastest / max(length(speed), 1e-6));
  // Along the grid's flow, bent by its gradient, so eddies keep their particles.
  var travel = ps.dt * (grid.speed + 0.5 * ps.dt * vec2f(dot(grid.slope.xy, grid.speed), dot(grid.slope.zw, grid.speed)));
  // Particles pressed into one place would travel as one for good: a crowd shakes itself apart.
  let crowd = min(1.0, max(0.0, sp_density_at(old.xy) - 1.4));
  let seed = 2u * index + 7919u * u32(fract(old.x * 13.7 + old.y * 7.3) * 4096.0);
  travel += 0.6 * crowd * (vec2f(sp_hash(seed), sp_hash(seed + 1u)) - 0.5);
  travel *= min(1.0, REACH / max(length(travel), 1e-6));
  let steps = max(1.0, ceil(length(travel) / 0.5));
  let top = vec2f(ps.shape.nodes) - 1.0;
  let rim = select(0.45, 0.0, ps.open > 0.5);
  var at = old.xy;
  for (var k = 0.0; k < steps; k += 1.0) {
    var next = clamp(at + travel / steps, vec2f(-rim), top + rim);
    let wall = sp_wall_smooth(next);
    if (wall.x > 0.0) {
      let out = sp_out(wall.yz);
      let push = sp_plane(PUSH, vec2i(round(next)));
      next = clamp(next + out * (wall.x + 0.02), vec2f(-rim), top + rim);
      speed -= out * min(0.0, dot(speed, out) - push);
      travel -= out * min(0.0, dot(travel, out));
    }
    at = next;
  }
  for (var axis = 0u; axis < 2u; axis++) {
    if (at[axis] <= -rim) { speed[axis] = max(speed[axis], 0.0); }
    if (at[axis] >= top[axis] + rim) { speed[axis] = min(speed[axis], 0.0); }
  }

  // Foam: made where fast water breaks up or is hit hard, then it fades.
  let quick = length(speed) / ps.size;
  let thin = 1.0 - smoothstep(0.55, 0.95, sp_density_at(old.xy));
  let hit = length(grid.speed - grid.before - vec2f(0.0, ps.gravity * ps.dt)) / ps.size;
  let shear = (abs(grid.slope.y - grid.slope.z)) * ps.dt;
  let stirred = 4.0 * thin * smoothstep(0.7, 1.6, quick) + 3.0 * smoothstep(0.12, 0.5, hit) * smoothstep(0.1, 0.4, quick) / (ps.dt * 60.0)
    + 2.0 * smoothstep(0.25, 0.8, shear) * smoothstep(0.4, 1.0, quick);
  let made = ps.foam * stirred;
  // The energy that goes with it, in 1/1024.
  let heard = u32(1024.0 * ps.dt * min(stirred, 20.0) * quick * quick);
  if (heard > 0u) { atomicAdd(&gp_data[sp_heard(at.x)], heard); }
  let foam = clamp(more.w * exp(-ps.dt * 1.1) + ps.dt * made * (1.0 - more.w), 0.0, 1.0);

  if (grid_runaway(speed.x) || grid_runaway(speed.y) || grid_runaway(at.x)) { atomicOr(&status, 1u); }
  gp_set(index, vec4f(at, speed));
  let gone = ps.open > 0.5 && (any(at < vec2f(0.5)) || any(at > top - 0.5));
  gp_particles[2u * index + 1u] = vec4f(0.5 * (grid.slope.x - grid.slope.w), grid.slope.y, grid.slope.z, select(foam, GONE, gone));
}

// What the picture reads. The cover saturates before it is smoothed, so a lone drop still shows; walls take the mean of
// the open cells around them, so no seam shows where the water meets them.
// Foam is the water's share of it, so a crowd of faintly foamy particles does not add up to white.
const BLUR = array<f32, 5>(exp(-2.4), exp(-0.6), 1.0, exp(-0.6), exp(-2.4));
// The group's cells and two around them, each read once: cover, foam and mass, and 1 where the cell is open.
var<workgroup> sp_near: array<vec4f, 144>;
fn sp_seen(p: vec2i) -> vec4f {
  if (!sp_inside(p) || sp_wall(p) >= 0.5) { return vec4f(0.0); }
  let i = sp_index(p);
  let mass = sp_sum(i, 4u) / PER_CELL;
  let filled = mass / 0.55 / max(0.2, 1.0 - max(0.0, scalars[DENSITY * sp_n() + i] - mass));
  return vec4f(min(1.0, filled), sp_sum(i, 5u) / PER_CELL, mass, 1.0);
}
@compute @workgroup_size(8, 8)
fn splash_cover(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_id) local: vec3u, @builtin(local_invocation_index) thread: u32) {
  let first = vec2i(id.xy - local.xy) - 2;
  for (var k = thread; k < 144u; k += 64u) {
    sp_near[k] = sp_seen(first + vec2i(vec2u(k % 12u, k / 12u)));
  }
  workgroupBarrier();
  if (any(id.xy >= ps.shape.nodes)) { return; }
  var sum = vec4f(0.0);
  for (var k = 0u; k < 25u; k++) {
    let d = vec2u(k % 5u, k / 5u);
    let at = local.xy + d;
    sum += BLUR[d.x] * BLUR[d.y] * sp_near[12u * at.y + at.x];
  }
  let i = sp_index(vec2i(id.xy));
  scalars[COVER * sp_n() + i] = sum.x / max(sum.w, 1e-4);
  scalars[FOAM * sp_n() + i] = sum.y / max(max(sum.w, sum.z), 1e-4);
}
// The water above a cell, in cells, widening into a cone: each pass doubles the height it has seen, the first starting
// from the cover.
fn sp_above(level: u32, p: vec2i) -> f32 {
  if (level == 0u) { return clamp(sp_plane(COVER, p), 0.0, 1.0); }
  return sp_plane(LIGHT + (level & 1u), p);
}
fn splash_shade(id: vec3u, level: u32) {
  if (any(id.xy >= ps.shape.nodes)) { return; }
  let p = vec2i(id.xy);
  let reach = i32(1u << level);
  let side = max(1, reach / 2);
  var above = 0.0;
  if (p.y >= reach) {
    above = 0.5 * sp_above(level, p - vec2i(0, reach)) + 0.25 * (sp_above(level, p - vec2i(side, reach)) + sp_above(level, p + vec2i(side, -reach)));
  }
  scalars[(LIGHT + 1u - (level & 1u)) * sp_n() + sp_index(p)] = sp_above(level, p) + above;
}

struct GridOutput { offset: u32, blend: f32, pad0: u32, pad1: u32, }
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// The velocity at a node, from the faces that carry water, reaching two cells beyond it.
fn sp_carried(p: vec2i) -> vec2f {
  var sum = vec2f(0.0);
  var weight = 0.0;
  for (var k = 0; k < 9; k++) {
    let q = p + vec2i(k % 3 - 1, k / 3 - 1);
    if (!sp_inside(q)) { continue; }
    let w = scalars[COVER * sp_n() + sp_index(q)] + 1e-4;
    sum += w * 0.5 * vec2f(sp_plane(U, q) + sp_plane(U, q + vec2i(1, 0)), sp_plane(V, q) + sp_plane(V, q + vec2i(0, 1)));
    weight += w;
  }
  return sum / weight;
}
fn sp_moved(plane: u32, at: vec2f) -> f32 {
  let base = vec2i(floor(at));
  let t = at - floor(at);
  return mix(mix(sp_plane(plane, base), sp_plane(plane, base + vec2i(1, 0)), t.x),
    mix(sp_plane(plane, base + vec2i(0, 1)), sp_plane(plane, base + vec2i(1, 1)), t.x), t.y);
}

// The planes in the row's order, carried along the flow by the share of a slice scene time is past the last one.
@compute @workgroup_size(8, 8)
fn splash_output(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= ps.shape.nodes)) { return; }
  let p = vec2i(id.xy);
  let i = output.offset + sp_index(p);
  let n = sp_n();
  let speed = sp_carried(p);
  let at = vec2f(p) - speed * ps.dt * output.blend;
  gridOutputs[i] = sp_moved(COVER, at);
  gridOutputs[output.offset + n + 2u * sp_index(p)] = speed.x / ps.size;
  gridOutputs[output.offset + n + 2u * sp_index(p) + 1u] = speed.y / ps.size;
  gridOutputs[i + 3u * n] = sp_moved(LIGHT, at) / ps.size;
  gridOutputs[i + 4u * n] = sp_moved(FOAM, at);
}
