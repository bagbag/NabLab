// The liquid in the cold coil, boiling (runtime/coil-pool.ts lists the passes of a slice). The method is that of
// grid-splash.wgsl, affine particle-in-cell with a share of FLIP and four particles to a full cell, in a straight channel
// and with the same pressure solve. A bubble is a disc in that solve, as large as the gas it holds: it weighs nothing, its
// growth is a source, so it pushes the liquid aside and is lifted; bubbles that touch join, and one at the surface opens.
// The model says how much boils in each piece of the coil, how fast its liquid goes and how much of it there is.
// Lengths are in cells, which are units of the scene, and y points down. Composed after grid-common.wgsl and poisson-solve.wgsl.

struct Piece {
  boils: f32, // particles' worth of heat that comes in in a slice
  over: f32, // kelvin that its wall is warmer than boiling
  pace: f32, // cells a second to the right
  room: f32, // cells that a particle takes as gas
  holds: f32, // particles that the model has there
  pad0: f32,
  pad1: f32,
  pad2: f32,
}
struct Pool {
  shape: GridShape,
  dt: f32,
  comes: u32, // particles from the valve in this slice, and how fast through which rows
  enters: f32,
  leaves: f32, // particles into the compressor's pipe
  top: f32,
  bottom: f32,
  slots: u32,
  step: u32,
  out: f32, // cells a second into the compressor's pipe, below this row
  over: f32,
  sill: f32, // the lower edge of the pipe that brings it
  pad1: f32,
  piece: array<Piece, PIECES>,
}
@group(0) @binding(0) var<uniform> ps: Pool;
// A particle: place and velocity, then the velocity's gradient, and GONE for a spare one.
@group(0) @binding(8) var<storage, read_write> parts: array<vec4f>;
@group(0) @binding(9) var<storage, read_write> counts: array<atomic<i32>>;
@group(0) @binding(10) var<storage, read_write> more: array<f32>;

const N = u32(NX * NY);
const PIECE = f32(NX) / f32(PIECES);
const GONE = -1.0;
const FLIP = 0.85;
// Not the earth's: the channel is drawn large and slow. It lets a bubble cross the pool in about a quarter of a second.
const GRAVITY = 4000.0;
const ONE = 65536.0;
const SPEED = 1000.0;
// A particle's heat of boiling in the pools of heat.
const LATENT = 1024.0;

// Planes of `scalars`; the first is the pressure solve's.
const U = 1u;
const V = 2u;
const U0 = 3u;
const V0 = 4u;
const DENSITY = 5u;
const HELD = 6u;

// `counts`: seven a cell, then the disc over each cell, then pools of heat by bubble and by bin of the surface, what each
// bubble has grown by, and by piece what is too much and what is short.
const DISC = 7u * N;
const WANTED = 8u * N;
const TAKEN = WANTED + 1u;
const LEAVES = WANTED + 2u;
const EXCESS = WANTED + 16u;
const SHORT = WANTED + 32u;
const HEAT = WANTED + 64u;
const GREW = HEAT + BUBBLES;
const SURFACE = GREW + BUBBLES;
const BIN = 8.0;

// `more`: the bubbles, how long each spot waits, the columns, the pieces' pace, fractions of particles, then the picture.
const WAITS = 12u * BUBBLES;
const COLUMNS = WAITS + SPOTS;
const PACE = COLUMNS + 4u * u32(NX);
const CREDIT = PACE + u32(PIECES);

struct Bubble {
  at: vec2f,
  v: vec2f,
  r: f32,
  mass: f32, // particles
  state: f32,
  grows: f32, // its growth, against its size a second
  partner: f32,
  area: f32,
  flow: vec2f, // of what is in its place
}
// A bubble holds on to its spot, is free, shrinks into another one, or has just opened.
const NONE = 0.0;
const HOLDS = 1.0;
const FREE = 2.0;
const JOINS = 3.0;
const OPENS = 4.0;
// Of a new one, in cells, before it holds anything.
const SEED = 3.14;

fn bubble(k: u32) -> Bubble {
  let o = 12u * k;
  return Bubble(vec2f(more[o], more[o + 1u]), vec2f(more[o + 2u], more[o + 3u]), more[o + 4u], more[o + 5u],
    more[o + 6u], more[o + 7u], more[o + 8u], more[o + 9u], vec2f(more[o + 10u], more[o + 11u]));
}
fn keep(k: u32, b: Bubble) {
  let all = array<f32, 12>(b.at.x, b.at.y, b.v.x, b.v.y, b.r, b.mass, b.state, b.grows, b.partner, b.area, b.flow.x, b.flow.y);
  for (var n = 0u; n < 12u; n++) { more[12u * k + n] = all[n]; }
}

fn hash(seed: u32) -> f32 {
  var h = seed * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32(((h >> 22u) ^ h) >> 8u) / 16777216.0;
}
/** Spots of the floor where bubbles start, each fed by its own bit of floor. */
const SPOT = f32(NX) / f32(SPOTS);
fn spot_x(k: u32) -> f32 { return (f32(k) + 0.2 + 0.6 * hash(k + 11u)) * SPOT - 0.5; }
fn spot_of(x: f32) -> u32 { return u32(clamp((x + 0.5) / SPOT, 0.0, f32(SPOTS) - 1.0)); }
fn piece_of(x: f32) -> u32 { return u32(clamp((x + 0.5) / PIECE, 0.0, f32(PIECES) - 1.0)); }
fn bin_of(x: f32) -> u32 { return SURFACE + u32(clamp((x + 0.5) / BIN, 0.0, f32(BINS) - 1.0)); }

fn index_of(p: vec2i) -> u32 { return u32(p.y * NX + p.x); }
fn inside(p: vec2i) -> bool { return all(p >= vec2i(0)) && p.x < NX && p.y < NY; }
fn clamped(p: vec2i) -> vec2i { return clamp(p, vec2i(0), vec2i(NX - 1, NY - 1)); }
fn plane(k: u32, p: vec2i) -> f32 { return scalars[k * N + index_of(clamped(p))]; }
fn sum(i: u32, channel: u32) -> f32 { return f32(atomicLoad(&counts[7u * i + channel])) / ONE; }
fn add(i: u32, channel: u32, value: f32) { atomicAdd(&counts[7u * i + channel], i32(round(value * ONE))); }
fn in_cell(p: vec2i) -> f32 { return f32(atomicLoad(&counts[7u * index_of(p) + 6u])); }
/** The liquid's pace in a column, its height with the bubbles in it, how many particles lie on its floor and in all of it. */
fn column(x: i32) -> vec4f {
  let o = COLUMNS + 4u * u32(clamp(x, 0, NX - 1));
  return vec4f(more[o], more[o + 1u], more[o + 2u], more[o + 3u]);
}
/** The disc over a cell: its number or -1, and how deep the cell lies in it. */
fn disc(p: vec2i) -> vec2f {
  if (!inside(p)) { return vec2f(-1.0, -9.0); }
  let mark = atomicLoad(&counts[DISC + index_of(p)]);
  return select(vec2f(f32((mark & 511) - 1), f32(mark >> 9u) / 16.0 - 64.0), vec2f(-1.0, -9.0), mark == 0);
}
/** Takes heat or a claim out of a pool, if there is enough. */
fn pay(pool: u32, price: i32) -> bool {
  if (atomicLoad(&counts[pool]) < price) { return false; }
  if (atomicSub(&counts[pool], price) >= price) { return true; }
  atomicAdd(&counts[pool], price);
  return false;
}

@compute @workgroup_size(8, 8)
fn pool_clear(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = index_of(p);
  for (var k = 0u; k < 7u; k++) { atomicStore(&counts[7u * i + k], 0); }
  atomicStore(&counts[DISC + i], 0);
}
/** Marks the cells of a bubble and three round it. */
@compute @workgroup_size(1)
fn pool_stamp(@builtin(global_invocation_id) id: vec3u) {
  let b = bubble(id.x);
  if (b.state == NONE) { return; }
  let reach = i32(ceil(b.r + 3.0));
  let middle = vec2i(round(b.at));
  for (var y = -reach; y <= reach; y++) {
    for (var x = -reach; x <= reach; x++) {
      let q = middle + vec2i(x, y);
      let deep = b.r - distance(vec2f(q), b.at);
      if (!inside(q) || deep < -3.0) { continue; }
      atomicMax(&counts[DISC + index_of(q)], (i32(round((deep + 64.0) * 16.0)) << 9u) | i32(id.x + 1u));
    }
  }
}

fn quadratic(t: f32) -> vec3f { return vec3f(0.5 * (0.5 - t) * (0.5 - t), 0.75 - t * t, 0.5 * (0.5 + t) * (0.5 + t)); }
@compute @workgroup_size(64)
fn pool_scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ps.slots) { return; }
  let slope = parts[2u * id.x + 1u];
  if (slope.w < 0.0) { return; }
  let a = parts[2u * id.x];
  for (var axis = 0u; axis < 2u; axis++) {
    let at = a.xy + select(vec2f(0.0, 0.5), vec2f(0.5, 0.0), axis == 0u);
    let base = floor(at);
    let t = at - base;
    let along = select(vec2f(slope.z, -slope.x), slope.xy, axis == 0u);
    for (var k = 0u; k < 4u; k++) {
      let corner = vec2f(f32(k & 1u), f32(k >> 1u));
      let q = vec2i(base + corner);
      if (!inside(q)) { continue; }
      let share = mix(1.0 - t.x, t.x, corner.x) * mix(1.0 - t.y, t.y, corner.y);
      add(index_of(q), 2u * axis, share);
      add(index_of(q), 2u * axis + 1u, share * clamp((a[2u + axis] + dot(along, corner - t)) / SPEED, -1.0, 1.0));
    }
  }
  let near = round(a.xy);
  let wx = quadratic(a.x - near.x);
  let wy = quadratic(a.y - near.y);
  for (var k = 0; k < 9; k++) {
    let q = vec2i(near) + vec2i(k % 3 - 1, k / 3 - 1);
    if (inside(q)) { add(index_of(q), 4u, wx[k % 3] * wy[k / 3]); }
  }
  atomicAdd(&counts[7u * index_of(clamped(vec2i(near))) + 6u], 1);
}
@compute @workgroup_size(64)
fn pool_columns(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(NX)) { return; }
  var weight = 0.0;
  var pace = 0.0;
  var all = 0.0;
  var low = 0.0;
  var gas = 0.0;
  for (var y = 0; y < NY; y++) {
    let p = vec2i(i32(id.x), y);
    let i = index_of(p);
    weight += sum(i, 0u);
    pace += sum(i, 1u) * SPEED;
    let there = in_cell(p);
    all += there;
    if (y >= NY - 2) { low += there; }
    if (there < 2.0 && disc(p).y > 0.0) { gas += 1.0; }
  }
  let o = COLUMNS + 4u * id.x;
  more[o] = select(0.0, pace / weight, weight > 0.5);
  more[o + 1u] = all / 4.0 + gas;
  more[o + 2u] = low;
  more[o + 3u] = all;
}

/** A film as thin as this boils off its surface: no bubble fits in it. */
const FILM = 3.5;
/**
 * Holds the pool to the model. A piece's heat goes to the wet part of its floor: to the bubble on each spot there, or to
 * the surface where the liquid is a mere film. What the pool has too much of upstream hurries on, and what is still too
 * much or short in a piece goes or comes within a second or two.
 */
@compute @workgroup_size(1)
fn pool_hold() {
  var wet: array<f32, PIECES>;
  var there: array<f32, PIECES>;
  var spots: array<f32, SPOTS>;
  for (var x = 0; x < NX; x++) {
    let here = column(x);
    let piece = piece_of(f32(x));
    there[piece] += here.w;
    if (here.z < 2.0) { continue; }
    wet[piece] += 1.0;
    let spot = spot_of(f32(x));
    if (here.y >= FILM || bubble(spot).state == HOLDS) { spots[spot] += 1.0; }
  }
  // Heat for each column of wet floor. Dry floor hands its own to the wet one beside it, and what that cannot take goes upstream.
  var heat: array<f32, PIECES>;
  var rest = 0.0;
  for (var k = i32(PIECES) - 1; k >= 0; k--) {
    let all = ps.piece[k].boils + rest;
    heat[k] = all / max(wet[k], PIECE / 3.0);
    rest = all - heat[k] * wet[k];
  }
  for (var x = 0; x < NX; x++) {
    let here = column(x);
    if (here.z < 2.0 || here.y >= FILM || bubble(spot_of(f32(x))).state == HOLDS) { continue; }
    atomicAdd(&counts[bin_of(f32(x))], i32(LATENT * heat[piece_of(f32(x))]));
  }
  for (var k = 0u; k < SPOTS; k++) {
    atomicAdd(&counts[HEAT + k], i32(LATENT * heat[piece_of(spot_x(k))] * spots[k]));
  }
  var upstream = 0.0;
  var wanted = i32(ps.comes);
  for (var k = 0u; k < u32(PIECES); k++) {
    let piece = ps.piece[k];
    let excess = there[k] - piece.holds;
    let hurry = clamp(1.5 * PIECE * (upstream + 0.5 * excess) / max(piece.holds, 400.0) / max(abs(piece.pace), 1.0), -0.5, 0.5) * abs(piece.pace);
    more[PACE + k] = piece.pace + hurry;
    upstream += excess;
    // A few more or less are only the pool's own stir.
    let amiss = sign(excess) * max(0.0, abs(excess) - min(40.0, 0.2 * piece.holds) - 0.03 * piece.holds);
    // The further off, the sooner: what is thrown on to a dry warm wall is gone at once.
    let soon = 0.8 + 4.0 * min(1.0, abs(excess) / max(piece.holds, 1.0));
    let credit = clamp(more[CREDIT + k] + soon * ps.dt * amiss, -4000.0, 4000.0);
    let whole = trunc(credit);
    more[CREDIT + k] = credit - whole;
    atomicStore(&counts[EXCESS + k], i32(max(0.0, whole)));
    wanted += i32(max(0.0, -whole));
    atomicStore(&counts[SHORT + k], wanted);
  }
  atomicStore(&counts[WANTED], wanted);
  atomicStore(&counts[TAKEN], 0);
  let leaves = more[CREDIT + u32(PIECES)] + ps.leaves;
  more[CREDIT + u32(PIECES)] = fract(leaves);
  atomicStore(&counts[LEAVES], i32(floor(leaves)));
}

@compute @workgroup_size(8, 8)
fn pool_grid(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = index_of(p);
  let across = sum(i, 0u);
  let down = sum(i, 2u);
  var u = select(0.0, sum(i, 1u) / across * SPEED, across > 1e-3);
  var v = select(0.0, sum(i, 3u) / down * SPEED, down > 1e-3);
  let here = disc(p);
  let left = disc(p - vec2i(1, 0));
  let up = disc(p - vec2i(0, 1));
  let gasU = here.y + left.y > 0.0;
  let gasV = here.y + up.y > 0.0;
  let pace = more[PACE + piece_of(f32(p.x))];
  if (gasU) {
    // One that holds on is no post in the stream: the model's pace has the wall's friction in it already.
    let b = bubble(u32(max(here.x, left.x)));
    u = select(b.v.x, pace, b.state == HOLDS);
  }
  if (gasV) { v = bubble(u32(max(here.x, up.x))).v.y; }
  scalars[U0 * N + i] = u;
  scalars[V0 * N + i] = v;
  // The gas above draws the liquid along at the model's pace; what turns and rises within it is left alone.
  if (across > 1e-3 || gasU) { u += (pace - column(p.x).x) * (1.0 - exp(-12.0 * ps.dt)); }
  if (down > 1e-3 && !gasV) {
    // The gas that rushes into the compressor's pipe draws the last of the liquid up over its lip.
    let drawn = select(0.0, smoothstep(f32(NX) - 50.0, f32(NX) - 10.0, f32(p.x)), ps.out > 0.0 && f32(p.y) > ps.bottom - 3.0);
    v = mix(v + GRAVITY * ps.dt, -110.0, drawn);
  }
  scalars[U * N + i] = u;
  scalars[V * N + i] = v;

  var solid = 0.0;
  for (var k = 0; k < 9; k++) {
    let d = vec2i(k % 3 - 1, k / 3 - 1);
    solid += select(0.125, 0.75, d.x == 0) * select(0.125, 0.75, d.y == 0) * select(1.0, 0.0, inside(p + d));
  }
  let mass = sum(i, 4u) / 4.0;
  let filled = clamp(here.y + 0.5, 0.0, 1.0);
  let liquid = select(mass + solid, 0.0, mass < 0.06);
  scalars[DENSITY * N + i] = select(liquid + filled, max(1.0, mass), filled >= 1.0);
  // One corner stays open, so that the pressure is defined in a full pipe, too.
  scalars[HELD * N + i] = select(1.0, 0.0, (liquid > 0.5 || here.y > 0.0) && i != 0u);
}

// The pressure problem, as in grid-splash.wgsl.
fn wet(p: vec2i) -> bool { return inside(p) && !ps_held(index_of(p)); }
fn ps_held(i: u32) -> bool { return scalars[HELD * N + i] != 0.0; }
fn ps_ground(i: u32) -> f32 { return 0.0; }
fn ps_held_value(i: u32) -> f32 {
  let p = vec2i(vec2u(i % u32(NX), i / u32(NX)));
  if (!(wet(p + vec2i(0, 1)) && wet(p + vec2i(0, 2)) && wet(p + vec2i(0, 3))) || disc(p + vec2i(0, 2)).y > -1.0) { return 0.0; }
  let height = plane(DENSITY, p - vec2i(0, 1)) + plane(DENSITY, p) + plane(DENSITY, p + vec2i(0, 1))
    + plane(DENSITY, p + vec2i(0, 2)) - 1.0;
  return -GRAVITY * ps.dt * clamp(1.5 - height, -0.5, 1.0);
}
fn ps_faces(p: vec2i) -> vec2f { return select(vec2f(1.0), vec2f(0.0), p + 1 >= vec2i(NX, NY)); }
fn flux(p: vec2i, axis: u32) -> f32 {
  if (axis == 0u && p.x == 0) { return select(0.0, ps.enters, f32(p.y) > ps.top && f32(p.y) < ps.sill); }
  if (axis == 0u && p.x == NX) { return select(0.0, ps.out, f32(p.y) > ps.over && f32(p.y) < ps.bottom); }
  if (!inside(p) || p[axis] == 0) { return 0.0; }
  return scalars[(U + axis) * N + index_of(p)];
}
fn ps_source(p: vec2i) -> f32 {
  let apart = flux(p + vec2i(1, 0), 0u) - flux(p, 0u) + flux(p + vec2i(0, 1), 1u) - flux(p, 1u);
  let here = disc(p);
  let grows = select(0.0, bubble(u32(max(0.0, here.x))).grows, here.y > 0.0);
  // At a wall and at a bubble's rim the count is rough.
  let slack = select(0.0, 0.3, p.y > NY - 3 || p.y < 2 || abs(here.y) < 1.5);
  let count = plane(DENSITY, p) - 1.0;
  let over = select(count, max(0.0, count - slack), count > 0.0);
  let within = wet(p + vec2i(1, 0)) && wet(p - vec2i(1, 0)) && wet(p - vec2i(0, 1)) && here.y < -1.5;
  return clamp(over, select(0.0, -0.2, within), 0.6) * 0.15 / ps.dt + grows - apart;
}
@compute @workgroup_size(8, 8)
fn pool_project(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = index_of(p);
  // The next slice starts from this one's pressure.
  current[4u * i] = select(third[4u * i], 0.0, grid_runaway(third[4u * i]));
  for (var axis = 0u; axis < 2u; axis++) {
    let at = (U + axis) * N + i;
    if (p[axis] == 0) { scalars[at] = flux(p, axis); continue; }
    let j = index_of(p - select(vec2i(0, 1), vec2i(1, 0), axis == 0u));
    if (!ps_held(i) || !ps_held(j)) { scalars[at] -= third[4u * i] - third[4u * j]; }
  }
}
/** A bubble goes as what is in its place goes, and finds one that it touches. */
@compute @workgroup_size(1)
fn pool_lift(@builtin(global_invocation_id) id: vec3u) {
  let b = bubble(id.x);
  if (b.state == NONE) { return; }
  let reach = i32(ceil(b.r));
  let middle = vec2i(round(b.at));
  var flow = vec2f(0.0);
  var cells = 0.0;
  for (var y = -reach; y <= reach; y++) {
    for (var x = -reach; x <= reach; x++) {
      let q = middle + vec2i(x, y);
      if (!inside(q) || distance(vec2f(q), b.at) > max(b.r, 1.0)) { continue; }
      flow += 0.5 * (vec2f(plane(U, q), plane(V, q)) + select(vec2f(0.0), vec2f(plane(U, q + vec2i(1, 0)), plane(V, q + vec2i(0, 1))), q + 1 < vec2i(NX, NY)));
      cells += 1.0;
    }
  }
  var partner = -1.0;
  for (var k = 0u; k < BUBBLES && b.state < JOINS; k++) {
    let other = bubble(k);
    if (k == id.x || other.state == NONE || other.state >= JOINS) { continue; }
    if (distance(other.at, b.at) < other.r + b.r + 0.4) { partner = f32(k); break; }
  }
  let o = 12u * id.x;
  more[o + 8u] = partner;
  more[o + 10u] = flow.x / max(cells, 1.0);
  more[o + 11u] = flow.y / max(cells, 1.0);
}

struct Gathered { now: vec2f, before: vec2f, slope: vec4f, }
fn gather(p: vec2f) -> Gathered {
  var result = Gathered(vec2f(0.0), vec2f(0.0), vec4f(0.0));
  for (var axis = 0u; axis < 2u; axis++) {
    let at = p + select(vec2f(0.0, 0.5), vec2f(0.5, 0.0), axis == 0u);
    let base = floor(at);
    let t = at - base;
    var now: array<f32, 4>;
    var old: array<f32, 4>;
    for (var k = 0u; k < 4u; k++) {
      let q = vec2i(base) + vec2i(vec2u(k & 1u, k >> 1u));
      if (q[axis] >= select(NY, NX, axis == 0u)) { continue; }
      now[k] = plane(U + axis, q);
      old[k] = plane(U0 + axis, q);
    }
    result.now[axis] = mix(mix(now[0], now[1], t.x), mix(now[2], now[3], t.x), t.y);
    result.before[axis] = mix(mix(old[0], old[1], t.x), mix(old[2], old[3], t.x), t.y);
    result.slope[2u * axis] = mix(now[1] - now[0], now[3] - now[2], t.y);
    result.slope[2u * axis + 1u] = mix(now[2] - now[0], now[3] - now[1], t.x);
  }
  return result;
}
const FLOOR = f32(NY) - 0.55;
/** A spare particle comes in from the valve, or where a piece is short of some. */
fn come(i: u32) {
  let wanted = atomicLoad(&counts[WANTED]);
  if (atomicLoad(&counts[TAKEN]) >= wanted) { return; }
  let ticket = atomicAdd(&counts[TAKEN], 1);
  if (ticket >= wanted) { return; }
  let seed = 5u * i + 7919u * ps.step;
  let a = hash(seed);
  let b = hash(seed + 1u);
  var at = vec2f(-0.5 + a * ps.enters * ps.dt, mix(ps.top, ps.sill, b));
  var pace = ps.enters;
  if (ticket >= i32(ps.comes)) {
    var piece = 0u;
    while (piece + 1u < u32(PIECES) && ticket >= atomicLoad(&counts[SHORT + piece])) { piece++; }
    let x = (f32(piece) + a) * PIECE - 0.5;
    at = vec2f(x, clamp(FLOOR - column(i32(round(x))).y - b, 0.0, FLOOR));
    pace = more[PACE + piece];
  }
  parts[2u * i] = vec4f(at, pace, 0.0);
  parts[2u * i + 1u] = vec4f(0.0);
}
@compute @workgroup_size(64)
fn pool_carry(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= ps.slots) { return; }
  let a = parts[2u * i];
  if (parts[2u * i + 1u].w < 0.0) { come(i); return; }
  let cell = clamped(vec2i(round(a.xy)));
  let here = disc(cell);
  let rim = here.y > -2.5;
  let open = !wet(cell) || !wet(cell - vec2i(0, 1)) || !wet(cell - vec2i(0, 2));
  let seed = 3u * i + 104729u * ps.step;
  // It boils: into the bubble beside it, or off the surface.
  var gone = false;
  if ((rim || open) && hash(seed) < 0.35) {
    let number = u32(max(0.0, here.x));
    gone = pay(select(bin_of(a.x), HEAT + number, rim), i32(LATENT));
    if (gone && rim) { atomicAdd(&counts[GREW + number], 1); }
    if (!gone && open) { gone = pay(EXCESS + piece_of(a.x), 1); }
  }
  if (!gone && a.x > f32(NX) - 5.0 && a.y < ps.bottom + 1.0) { gone = pay(LEAVES, 1); }
  let g = gather(a.xy);
  var v = g.now + FLIP * (a.zw - g.before);
  v *= exp(-0.4 * ps.dt);
  var way = ps.dt * (g.now + 0.5 * ps.dt * vec2f(dot(g.slope.xy, g.now), dot(g.slope.zw, g.now)));
  // A crowd shakes itself apart.
  let crowd = clamp(plane(DENSITY, cell) - 1.4, 0.0, 1.0);
  way += 0.6 * crowd * (vec2f(hash(seed + 1u), hash(seed + 2u)) - 0.5);
  way *= min(1.0, 8.0 / max(length(way), 1e-6));
  v *= min(1.0, 8.0 / ps.dt / max(length(v), 1e-6));
  var at = a.xy + way;
  if (here.x >= 0.0) {
    // The skin over a bubble that opens pulls back to its rim.
    let b = bubble(u32(here.x));
    let off = a.xy - b.at;
    if (b.state == OPENS && off.y < -0.4 * b.r) {
      let n = normalize(off);
      v = 320.0 * vec2f(-n.y, n.x) * select(-1.0, 1.0, off.x > 0.0);
      at = a.xy + v * ps.dt;
    }
  }
  let into = disc(vec2i(round(at)));
  if (into.x >= 0.0) {
    // Out of a bubble the short way.
    let b = bubble(u32(into.x));
    let off = at - b.at;
    let far = length(off);
    if (far < b.r) {
      let n = select(vec2f(0.0, 1.0), off / far, far > 1e-3);
      at += n * min(1.5, b.r - far + 0.05);
      v -= n * min(0.0, dot(v - b.v, n));
    }
  }
  let low = vec2f(-0.45);
  let high = vec2f(f32(NX) - 0.55, FLOOR);
  v = select(select(v, min(v, vec2f(0.0)), at > high), max(v, vec2f(0.0)), at < low);
  at = clamp(at, low, high);
  gone = gone || grid_runaway(v.x) || grid_runaway(v.y);
  parts[2u * i] = vec4f(at, v);
  parts[2u * i + 1u] = vec4f(0.5 * (g.slope.x - g.slope.w), g.slope.y, g.slope.z, select(0.0, GONE, gone));
}

fn air_at(p: vec2f) -> f32 {
  let q = vec2i(round(p));
  return select(0.0, 1.0, q.y < 0 || !wet(clamped(q)));
}
@compute @workgroup_size(1)
fn pool_bubbles() {
  var spare = SPOTS;
  for (var k = 0u; k < BUBBLES; k++) {
    var b = bubble(k);
    let grew = f32(atomicExchange(&counts[GREW + k], 0));
    if (b.state == NONE) {
      if (k >= SPOTS) {
        atomicAdd(&counts[bin_of(b.at.x)], atomicExchange(&counts[HEAT + k], 0));
        continue;
      }
      let x = spot_x(k);
      let piece = piece_of(x);
      let here = column(i32(round(x)));
      more[WAITS + k] -= ps.dt;
      let hot = ps.piece[piece].over > 0.3 + 1.4 * hash(k + 77u) && here.y >= FILM && here.z >= 3.0;
      let heat = atomicLoad(&counts[HEAT + k]);
      if (hot && more[WAITS + k] <= 0.0 && heat > i32(2.0 * LATENT)) {
        keep(k, Bubble(vec2f(x, f32(NY) - 1.5), vec2f(0.0), 1.0, 0.0, HOLDS, 0.0, -1.0, SEED, vec2f(0.0)));
      } else if (!hot || heat > i32(40.0 * LATENT)) {
        // No bubble starts here: the liquid carries the heat to its surface.
        atomicAdd(&counts[bin_of(x)], atomicExchange(&counts[HEAT + k], 0));
      }
      continue;
    }
    if (b.state == OPENS) {
      b.state = NONE;
      keep(k, b);
      if (k < SPOTS) { more[WAITS + k] = 0.05; }
      continue;
    }
    b.mass += grew;
    if (b.partner >= 0.0 && b.state < JOINS) {
      // The larger takes the smaller in, which shrinks into it.
      let n = u32(b.partner);
      let other = bubble(n);
      if (other.state != NONE && other.state < JOINS && (other.mass > b.mass || (other.mass == b.mass && n < k))) {
        more[12u * n + 5u] += b.mass;
        if (b.state == FREE && b.mass > 0.4 * other.mass) { more[12u * n + 6u] = FREE; }
        atomicAdd(&counts[HEAT + n], atomicExchange(&counts[HEAT + k], 0));
        b.state = JOINS;
        b.mass = 0.0;
      }
    }
    if (b.state == JOINS && b.area < 3.0) {
      b.state = NONE;
      keep(k, b);
      if (k < SPOTS) { more[WAITS + k] = 0.04; }
      continue;
    }
    let piece = ps.piece[piece_of(b.at.x)];
    let asked = b.mass * piece.room + select(SEED, 0.0, b.state == JOINS);
    let area = b.area + (asked - b.area) * min(1.0, ps.dt / 0.04);
    b.grows = clamp((area - b.area) / ps.dt / max(b.area, 3.0), -30.0, 30.0);
    b.area = area;
    b.r = sqrt(area / 3.14159);
    let ground = f32(NY) - 0.5;
    if (b.state == HOLDS) {
      let y = ground - 0.92 * b.r;
      b.v = vec2f(0.0, (y - b.at.y) / ps.dt);
      b.at.y = y;
      // Each lets go at a size of its own, or once nothing boils any more.
      let least = 4.5 + 4.0 * hash(k + 1009u * u32(more[WAITS + k] * -1000.0));
      if (b.r > least || piece.boils <= 0.0) { b.state = FREE; }
    } else {
      b.v = b.flow;
      b.at += b.v * ps.dt;
    }
    b.at = clamp(b.at, vec2f(b.r - 0.5), max(vec2f(b.r - 0.5), vec2f(f32(NX) - 0.5 - b.r, ground - 0.9 * b.r)));
    let top = b.at.y - b.r - 0.7;
    if (air_at(vec2f(b.at.x, top)) + air_at(vec2f(b.at.x - 0.35 * b.r, top)) + air_at(vec2f(b.at.x + 0.35 * b.r, top)) >= 2.0) {
      b.state = OPENS;
      b.mass = 0.0;
    }
    if (b.state == FREE && k < SPOTS) {
      // Its spot is for the next one.
      while (spare < BUBBLES && more[12u * spare + 6u] != NONE) { spare++; }
      if (spare < BUBBLES) {
        keep(spare, b);
        atomicAdd(&counts[HEAT + spare], atomicExchange(&counts[HEAT + k], 0));
        spare++;
        b.state = NONE;
        b.mass = 0.0;
        more[WAITS + k] = 0.04;
      } else {
        b.state = HOLDS;
      }
    }
    keep(k, b);
  }
}

/**
 * What is drawn, by cell: over 0.5 is liquid, below it the gas above and in the bubbles. After a last clear, stamp and
 * scatter, so that it shows where all has come to.
 */
@compute @workgroup_size(8, 8)
fn pool_show(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  var cover = 0.0;
  var weight = 0.0;
  for (var k = 0; k < 25; k++) {
    let d = vec2i(k % 5 - 2, k / 5 - 2);
    let q = p + d;
    if (!inside(q)) { continue; }
    let share = exp(-0.6 * f32(dot(d, d)));
    // Beside a bubble and at the walls a cell holds fewer.
    let room = clamp(1.0 - clamp(disc(q).y + 0.5, 0.0, 1.0) - select(0.0, 0.25, q.y == 0 || q.y == NY - 1), 0.2, 1.0);
    cover += share * min(1.0, sum(index_of(q), 4u) / 2.2 / room);
    weight += share;
  }
  cover /= weight;
  let deep = disc(p).y;
  if (deep > -3.0) {
    // The rim is as round as the disc; the gaps that its liquid leaves in the pool are none.
    if (deep < 0.0 && f32(NY - p.y) < column(p.x).y - 3.0) { cover = max(cover, 0.95); }
    cover = min(cover, 0.5 - 0.25 * deep);
  }
  more[PICTURE + index_of(p)] = clamp(cover, 0.0, 1.0);
}
