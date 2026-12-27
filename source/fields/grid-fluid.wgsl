// Stable Fluids (Stam 1999) on the collocated grid, one slice at a time: semi-Lagrangian advection of velocity and dye
// with bicubic taps, the stir, vents, leaks, the dye source and buoyancy, then the pressure projection and the boundary
// rules (runtime/grid-solvers/fluid.ts lists the passes of a slice). The pressure starts from the last slice's, which
// lives in the solver's persistent plane (binding 6), takes one coarse correction over 8 × 8 blocks and then a few
// red-black sweeps. Velocity is in world units per scene second, y down, so the state needs no rescaling when the slice
// or the size changes; `cells` converts it to cells per slice. The dye is signed, a temperature about 0. A node holds
// (u, v, dye, scratch).
// Each slice reads `current` and writes `third`, which the next slice reads as `current`; the divergence waits in
// `third`'s scratch component. Composed after grid-common.wgsl, orbital.wgsl and emitter.wgsl.

struct Fluid {
  shape: GridShape,
  cells: f32, // cells per slice for 1 world unit per second: slice / h
  inflow: f32, // the open channel's inflow at the left edge, world units per second
  lift: f32, // β · slice: velocity gained per unit of dye each slice, along screen-up (−y)
  keep: f32, // dye kept per slice, e^(−fade · slice)
  relax: f32, // the weight per slice of a stir at its centre and of a vent
  open: f32, // 1 for a channel: inflow at the left, outflow at the right, walls above and below; 2 for open air
  slice: f32, // scene seconds
  outside: f32, // the dye leaks take the air toward
  fill: u32, // the adapter's, for solvers with an init entry
  ventX: f32, // the vents' velocity, world units per second
  ventY: f32,
  supply: f32, // the vents' dye
  coast: f32, // velocity kept per slice as swirls break up, e^(−eddy breakup · slice)
  surroundings: f32, // the dye of the air round an open-air grid
  warming: f32, // a house's (grid-house.wgsl): what is left per slice of the air's distance from its walls' warmth
  unitFlow: f32, // its ventilation unit's: the air of one stream, in square world units per second
  recovered: f32, // and the share of the heat that its exchanger takes back
  damp: f32, // the vapour outside, in g per kg of air
  shower: f32, // what the shower and the pot give the air round them, in g per kg and second
  pot: f32,
}
// Two items per poke: centre in cells, dye, σ in cells; then the stir velocity (world units per second, capped) and 1
// where the poke stirs.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> fluid: Fluid;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// The medium pass's planes: the obstacles input minus its level (solid where positive), the dye the source holds, 1 in
// vents, the leaks' rate per scene second and the heat sources' warming per scene second.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
@group(0) @binding(6) var<storage, read_write> pressure: array<f32>;
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

fn grid_value(index: u32) -> f32 {
  return current[4u * index + 2u];
}

fn grid_wall(index: u32) -> bool {
  return medium[index] > 0.0;
}

// Four floats per node in each level (u, v, dye, scratch), read as f32 so the layout's 4-byte binding minimum holds.
fn current_state(index: u32) -> vec4f {
  let b = 4u * index;
  return vec4f(current[b], current[b + 1u], current[b + 2u], current[b + 3u]);
}

fn previous_state(index: u32) -> vec4f {
  let b = 4u * index;
  return vec4f(previous[b], previous[b + 1u], previous[b + 2u], previous[b + 3u]);
}

fn third_state(index: u32) -> vec4f {
  let b = 4u * index;
  return vec4f(third[b], third[b + 1u], third[b + 2u], third[b + 3u]);
}

fn set_third(index: u32, v: vec4f) {
  let b = 4u * index;
  third[b] = v.x;
  third[b + 1u] = v.y;
  third[b + 2u] = v.z;
  third[b + 3u] = v.w;
}

fn fluid_node(p: vec2i) -> u32 {
  return u32(p.y) * fluid.shape.nodes.x + u32(p.x);
}

fn fluid_count() -> u32 {
  return fluid.shape.nodes.x * fluid.shape.nodes.y;
}

fn fluid_wrap() -> bool {
  return fluid.shape.edges == 1u;
}

// Whether p lies on the outer ring of nodes, where the boundary rules replace the interior scheme (none when wrapping).
fn fluid_rim(p: vec2i) -> bool {
  let n = vec2i(fluid.shape.nodes);
  return !fluid_wrap() && (p.x == 0 || p.y == 0 || p.x == n.x - 1 || p.y == n.y - 1);
}

fn fluid_channel() -> bool {
  return fluid.open == 1.0;
}

// Open air over closed ground: air leaves and enters freely at the left, the right and the top.
fn fluid_open_air() -> bool {
  return fluid.open == 2.0;
}

// The dye of the air round the grid, which open air fades to and rises or sinks in: without a wall to lean on, still
// air must weigh nothing.
fn fluid_surroundings() -> f32 {
  return select(0.0, fluid.surroundings, fluid_open_air());
}

// Whether q lies on or past an edge where the pressure is held at 0, so that air can cross it.
fn fluid_free(q: vec2i) -> bool {
  let right = q.x >= i32(fluid.shape.nodes.x) - 1;
  return (fluid_channel() && right) || (fluid_open_air() && (right || q.x <= 0 || q.y <= 0));
}

fn fluid_runaway(v: vec4f) -> bool {
  return grid_runaway(v.x) || grid_runaway(v.y) || grid_runaway(v.z);
}

// The velocity at p after the boundary rules, read from `third`. Solid nodes are at rest; a closed box has no flow
// through its edges and slips along them; an open channel takes the inflow at the left, copies the node beside it at
// the right (the outflow) and has walls above and below. Open air copies the node inside it, over ground that air slips
// along.
fn fluid_velocity(p: vec2i) -> vec2f {
  let n = vec2i(fluid.shape.nodes);
  let q = grid_edge(fluid.shape, p);
  let index = fluid_node(q);
  if (grid_wall(index)) {
    return vec2f(0.0);
  }
  var v = third_state(index).xy;
  if (fluid_wrap()) {
    return v;
  }
  if (fluid_open_air()) {
    if (fluid_rim(q)) {
      let inner = fluid_node(clamp(q, vec2i(1), n - vec2i(2)));
      v = select(third_state(inner).xy, vec2f(0.0), grid_wall(inner));
    }
    return select(v, vec2f(v.x, 0.0), q.y == n.y - 1);
  }
  let open = fluid_channel();
  if (q.x == 0) {
    v = select(vec2f(0.0, v.y), vec2f(fluid.inflow, 0.0), open);
  } else if (q.x == n.x - 1) {
    let inner = fluid_node(vec2i(n.x - 2, q.y));
    v = select(vec2f(0.0, v.y), select(third_state(inner).xy, vec2f(0.0), grid_wall(inner)), open);
  }
  if (q.y == 0 || q.y == n.y - 1) {
    v.y = 0.0;
  }
  return v;
}

// A position in cells, clamped to the nodes, or wrapped.
fn fluid_inside(at: vec2f) -> vec2f {
  let n = vec2f(fluid.shape.nodes);
  return select(clamp(at, vec2f(0.0), n - vec2f(1.001)), at - n * floor(at / n), fluid_wrap());
}

// How far a place in cells lies past the last nodes inside open air's edges, up to 1: air from there is the
// surroundings', and at rest. The rim's own speed is a copy of theirs; let back in, it would drive a wind for ever.
fn fluid_past(at: vec2f) -> f32 {
  let past = max(max(1.0 - at.x, at.x - f32(fluid.shape.nodes.x - 2u)), 1.0 - at.y);
  return select(0.0, clamp(past, 0.0, 1.0), fluid_open_air());
}

// Where the air at p came from, in cells and maybe past the edges: back along the velocity halfway there (midpoint
// rule), so a long step follows a swirl instead of leaving it on a straight line.
fn fluid_origin(p: vec2i, own: vec2f) -> vec2f {
  let q = fluid_inside(vec2f(p) - 0.5 * fluid.cells * own);
  let i = vec2i(floor(q));
  let t = fract(q);
  let a = current_state(grid_index(fluid.shape, i)).xy;
  let b = current_state(grid_index(fluid.shape, i + vec2i(1, 0))).xy;
  let c = current_state(grid_index(fluid.shape, i + vec2i(0, 1))).xy;
  let d = current_state(grid_index(fluid.shape, i + vec2i(1, 1))).xy;
  return vec2f(p) - fluid.cells * mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

// Catmull-Rom weights of the four nodes round a fraction t between the middle two, less a tenth of what alternates from
// node to node. The projection cannot see that part, and along a wall the air stays on its rows (t = 0) where the
// weights alone would keep it, so the rows would slide apart and comb the smoke. Wider curls hardly change.
fn fluid_cubic(t: f32) -> vec4f {
  return vec4f(
    t * (-0.5 + t * (1.0 - 0.5 * t)),
    1.0 + t * t * (1.5 * t - 2.5),
    t * (0.5 + t * (2.0 - 1.5 * t)),
    t * t * (0.5 * t - 0.5),
  ) + 0.0125 * (1.0 - 2.0 * t) * vec4f(1.0, -3.0, 3.0, -1.0);
}

// u, v and dye of `current` at a position in cells: bicubic, which keeps curls that bilinear taps blur away, held within
// the four nodes round it so nothing overshoots. Beside a solid or the rim it is bilinear. A solid node stores 0 and
// holds no dye, so there the dye mixes only the open taps, or stays `own` without one.
fn fluid_sample(q: vec2f, own: f32) -> vec3f {
  let i = vec2i(floor(q));
  let t = fract(q);
  let wx = fluid_cubic(t.x);
  let wy = fluid_cubic(t.y);
  var near: array<vec3f, 4>;
  var solid: vec4<bool>;
  var smoothed = vec3f(0.0);
  var plain = !fluid_wrap() && (any(i < vec2i(2)) || any(i > vec2i(fluid.shape.nodes) - vec2i(4)));
  for (var k = 0; k < 16; k++) {
    let x = k & 3;
    let y = k >> 2u;
    let inner = x > 0 && x < 3 && y > 0 && y < 3;
    if (plain && !inner) {
      continue;
    }
    let node = grid_index(fluid.shape, i + vec2i(x - 1, y - 1));
    let wall = grid_wall(node);
    let s = current_state(node).xyz;
    plain = plain || wall;
    smoothed += wx[x] * wy[y] * s;
    if (inner) {
      let corner = x - 1 + 2 * (y - 1);
      near[corner] = s;
      solid[corner] = wall;
    }
  }
  if (!plain) {
    return clamp(smoothed, min(min(near[0], near[1]), min(near[2], near[3])), max(max(near[0], near[1]), max(near[2], near[3])));
  }
  var s = mix(mix(near[0], near[1], t.x), mix(near[2], near[3], t.x), t.y);
  if (any(solid)) {
    let share = vec4f((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y);
    let air = dot(share, select(vec4f(1.0), vec4f(0.0), solid));
    s.z = select(own, s.z / max(air, 1e-4), air > 1e-4);
  }
  return s;
}

// Air at rest, at creation and Restart and in nodes new after a resample; open air starts as its surroundings, or all of
// it would be too warm.
@compute @workgroup_size(8, 8)
fn fluid_init(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let index = fluid_node(vec2i(id.xy));
  let b = 4u * index;
  let rest = vec4f(0.0, 0.0, fluid_surroundings(), 0.0);
  for (var k = 0u; k < 4u; k++) {
    current[b + k] = rest[k];
    previous[b + k] = rest[k];
  }
  set_third(index, rest);
}

// Advection, the stir, vents, dye fade, leaks and source, then buoyancy: current -> third.
@compute @workgroup_size(8, 8)
fn fluid_advect(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = fluid_node(p);
  if (grid_wall(index)) {
    set_third(index, vec4f(0.0));
    return;
  }
  let own = current_state(index);
  let around = fluid_surroundings();
  let origin = fluid_origin(p, own.xy);
  var s = mix(fluid_sample(fluid_inside(origin), own.z), vec3f(0.0, 0.0, around), fluid_past(origin));
  // A stir relaxes the velocity toward the drag's, a fixed weight per slice, so neither the polling rate nor the
  // slice changes its push, and it never exceeds the drag's (the host caps that at the Stir speed).
  for (var k = 0u; k + 1u < pokes.count; k += 2u) {
    let item = pokes.items[k];
    let d = vec2f(p) - item.xy;
    let stir = pokes.items[k + 1u];
    let weight = stir.z * fluid.relax * exp(-dot(d, d) / (2.0 * item.w * item.w));
    s = vec3f(s.xy + weight * (stir.xy - s.xy), s.z);
  }
  let count = fluid_count();
  // A vent drives the air inside it rather than letting any in, so a closed box stays solvable.
  s = mix(s, vec3f(fluid.ventX, fluid.ventY, fluid.supply), fluid.relax * medium[2u * count + index]);
  s.z = mix(fluid.outside, mix(around, s.z, fluid.keep), exp(-medium[3u * count + index] * fluid.slice));
  let held = medium[count + index];
  s.z = select(s.z, max(s.z, held), held > 0.0);
  s.z = min(s.z + medium[4u * count + index] * fluid.slice, 2.0);
  s.y -= fluid.lift * (s.z - around);
  s = vec3f(s.xy * fluid.coast, s.z);
  let result = vec4f(s, 0.0);
  set_third(index, result);
  if (fluid_runaway(result)) {
    atomicOr(&status, 1u);
  }
}

// The velocity at p's neighbour q for the divergence. A solid or a closed rim sends back the mirror of p's own, so the
// face between carries no flow, exactly as the pressure solve has it: otherwise a closed box has no solution and its
// pressure drifts without end. An open inlet's face carries the inflow.
fn fluid_beside(q: vec2i, own: vec2f) -> vec2f {
  if (grid_wall(grid_index(fluid.shape, q))) {
    return -own;
  }
  if (fluid_rim(q)) {
    if (fluid_channel() && q.x == 0) {
      return vec2f(2.0 * fluid.inflow, 0.0) - own;
    }
    if (!fluid_free(q)) {
      return -own;
    }
  }
  return fluid_velocity(q);
}

// The divergence by central differences, into third's scratch component; zero on the rim and in solids.
@compute @workgroup_size(8, 8)
fn fluid_divergence(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = fluid_node(p);
  var div = 0.0;
  if (!grid_wall(index) && !fluid_rim(p)) {
    let own = third_state(index).xy;
    div = 0.5 * (fluid_beside(p + vec2i(1, 0), own).x - fluid_beside(p - vec2i(1, 0), own).x +
      fluid_beside(p + vec2i(0, 1), own).y - fluid_beside(p - vec2i(0, 1), own).y);
  }
  third[4u * index + 3u] = div;
}

// The pressure at p. The rim reads the node inside it, so nothing flows through a wall, except where air can
// cross the edge, which holds 0.
fn fluid_pressure(p: vec2i) -> f32 {
  let n = vec2i(fluid.shape.nodes);
  if (fluid_wrap()) {
    return pressure[grid_index(fluid.shape, p)];
  }
  if (fluid_free(p)) {
    return 0.0;
  }
  return pressure[fluid_node(clamp(p, vec2i(1), n - vec2i(2)))];
}

// The pressure at p's right, left, lower (+y) and upper neighbours; a solid neighbour reads as c, p's own, so nothing
// flows through it.
fn fluid_sides(p: vec2i, c: f32) -> vec4f {
  let q = array<vec2i, 4>(p + vec2i(1, 0), p - vec2i(1, 0), p + vec2i(0, 1), p - vec2i(0, 1));
  return vec4f(
    select(fluid_pressure(q[0]), c, grid_wall(grid_index(fluid.shape, q[0]))),
    select(fluid_pressure(q[1]), c, grid_wall(grid_index(fluid.shape, q[1]))),
    select(fluid_pressure(q[2]), c, grid_wall(grid_index(fluid.shape, q[2]))),
    select(fluid_pressure(q[3]), c, grid_wall(grid_index(fluid.shape, q[3]))),
  );
}

// The coarse correction. Sweeps over single nodes carry the pressure only a few nodes each, far too few to cross the
// grid, so before them every 8 × 8 block sums what its nodes still miss, a few sweeps over the blocks spread that
// over the whole grid, and the nodes take the result, interpolated. The blocks live in the oldest level, which
// nothing reads any more once the air has moved: 8 floats each.
const blockCorrection = 0u;
const blockResidual = 1u;
const blockRight = 2u; // the open share of the face to the next block on the right, 0 to 1, or of the outflow
const blockBelow = 3u;
const blockAir = 4u; // nodes that hold air
const blockOut = 5u; // the faces to open air's edges, which hold 0

// Nodes the blocks start before the left edge: in a channel the outflow is always a block's last column, since its pull
// on the correction must not depend on the size.
fn fluid_block_shift() -> vec2i {
  let last = i32(fluid.shape.nodes.x) - 1;
  return vec2i(select(0, 7 - last % 8, fluid_channel()), 0);
}

fn fluid_blocks() -> vec2i {
  return (vec2i(fluid.shape.nodes) + vec2i(7)) / 8;
}

// The middle of a block, in nodes from the first block's start. Round a wrapped seam or beside open air's edge the last
// block may be narrower; taking it for a full one would push the correction too far there, and the air would speed up
// without end.
fn fluid_block_middle(at: vec2i) -> vec2f {
  if (!fluid_wrap() && !fluid_open_air()) {
    return 8.0 * vec2f(at) + 3.5;
  }
  let n = vec2f(fluid.shape.nodes);
  let blocks = vec2f(fluid_blocks());
  let turns = floor(vec2f(at) / blocks);
  let start = 8.0 * (vec2f(at) - turns * blocks);
  return turns * n + start + 0.5 * (min(vec2f(8.0), n - start) - 1.0);
}

// A block's place in the oldest level; wrapped, or −1 past an edge.
fn fluid_block(at: vec2i) -> i32 {
  let n = fluid_blocks();
  if (!fluid_wrap() && (any(at < vec2i(0)) || any(at >= n))) {
    return -1;
  }
  let q = (at + n) % n;
  return 8 * (q.y * n.x + q.x);
}

fn fluid_block_value(block: i32, part: u32) -> f32 {
  if (block < 0) {
    return 0.0;
  }
  return previous[u32(block) + part];
}

// Whether air can cross from a node to its neighbour q: into another open node or the outflow.
fn fluid_passes(q: vec2i) -> bool {
  return !grid_wall(grid_index(fluid.shape, q)) &&
    (!fluid_rim(q) || (fluid_channel() && fluid_free(q)));
}

var<workgroup> gathered: array<vec4f, 64>;
var<workgroup> gatheredAway: array<f32, 64>;

// One group per block: the residual of its nodes, its open faces and its air.
@compute @workgroup_size(8, 8)
fn fluid_gather(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_id) local: vec3u,
  @builtin(local_invocation_index) member: u32,
  @builtin(workgroup_id) group: vec3u,
) {
  let p = vec2i(id.xy) - fluid_block_shift();
  let n = vec2i(fluid.shape.nodes);
  var share = vec4f(0.0);
  var away = 0.0;
  if (all(p >= vec2i(0)) && all(p < n) && !fluid_rim(p) && !grid_wall(fluid_node(p))) {
    let index = fluid_node(p);
    let c = pressure[index];
    let sides = fluid_sides(p, c);
    let last = fluid_channel() && p.x == n.x - 2;
    let crosses = vec2<bool>(local.x == 7u || p.x == n.x - 1 || last, local.y == 7u || p.y == n.y - 1);
    let at = vec2i(group.xy);
    let apart = fluid_block_middle(at + vec2i(1)) - fluid_block_middle(at);
    // The outflow holds 0 and lies 3.5 nodes from the middle of its block.
    let right = 1.0 / select(apart.x, 3.5, last);
    share = vec4f(
      third[4u * index + 3u] + 4.0 * c - (sides.x + sides.y + sides.z + sides.w),
      select(0.0, right, crosses.x && fluid_passes(p + vec2i(1, 0))),
      select(0.0, 1.0 / apart.y, crosses.y && fluid_passes(p + vec2i(0, 1))),
      1.0,
    );
    if (fluid_open_air()) {
      let middle = fluid_block_middle(at);
      let reach = 1.0 / max(vec3f(middle, f32(n.x - 1) - middle.x), vec3f(1.0));
      away = dot(select(vec3f(0.0), reach, vec3<bool>(p.x == 1, p.y == 1, p.x == n.x - 2)), vec3f(1.0));
    }
  }
  gathered[member] = share;
  gatheredAway[member] = away;
  workgroupBarrier();
  if (member == 0u) {
    var sum = vec4f(0.0);
    var off = 0.0;
    for (var k = 0u; k < 64u; k++) {
      sum += gathered[k];
      off += gatheredAway[k];
    }
    let block = u32(fluid_block(vec2i(group.xy)));
    previous[block + blockCorrection] = 0.0;
    previous[block + blockResidual] = sum.x;
    previous[block + blockRight] = sum.y;
    previous[block + blockBelow] = sum.z;
    previous[block + blockAir] = sum.w;
    previous[block + blockOut] = off;
  }
}

fn fluid_relax_block(id: vec3u, color: u32) {
  let at = vec2i(vec2u(2u * id.x + ((id.y + color) & 1u), id.y));
  if (any(at >= fluid_blocks())) {
    return;
  }
  let block = fluid_block(at);
  let q = vec4i(
    fluid_block(at + vec2i(1, 0)),
    fluid_block(at - vec2i(1, 0)),
    fluid_block(at + vec2i(0, 1)),
    fluid_block(at - vec2i(0, 1)),
  );
  let face = vec4f(
    fluid_block_value(block, blockRight),
    fluid_block_value(q.y, blockRight),
    fluid_block_value(block, blockBelow),
    fluid_block_value(q.w, blockBelow),
  );
  let sides = vec4f(
    fluid_block_value(q.x, blockCorrection),
    fluid_block_value(q.y, blockCorrection),
    fluid_block_value(q.z, blockCorrection),
    fluid_block_value(q.w, blockCorrection),
  );
  let open = face.x + face.y + face.z + face.w + fluid_block_value(block, blockOut);
  if (open > 0.0) {
    let c = fluid_block_value(block, blockCorrection);
    let settled = (dot(face, sides) - fluid_block_value(block, blockResidual)) / open;
    previous[u32(block) + blockCorrection] = c + overRelaxation * (settled - c);
  }
}

// One group per 8 × 8 blocks; half of them are of one colour.
@compute @workgroup_size(4, 8)
fn fluid_block_red(@builtin(global_invocation_id) id: vec3u) {
  fluid_relax_block(id, 0u);
}

@compute @workgroup_size(4, 8)
fn fluid_block_black(@builtin(global_invocation_id) id: vec3u) {
  fluid_relax_block(id, 1u);
}

// Adds the blocks' correction to the nodes, bilinear between the middles of the blocks that hold air.
@compute @workgroup_size(8, 8)
fn fluid_spread(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(id.xy >= fluid.shape.nodes) || fluid_rim(p) || grid_wall(fluid_node(p))) {
    return;
  }
  let at = vec2f(p + fluid_block_shift());
  var corner = vec2i(floor((at - 3.5) / 8.0));
  corner += select(vec2i(0), vec2i(1), at >= fluid_block_middle(corner + vec2i(1)));
  let start = fluid_block_middle(corner);
  let t = (at - start) / (fluid_block_middle(corner + vec2i(1)) - start);
  let weight = vec4f((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y);
  var sum = 0.0;
  var air = 0.0;
  for (var k = 0; k < 4; k++) {
    let block = fluid_block(corner + vec2i(k & 1, k >> 1u));
    if (fluid_block_value(block, blockAir) > 0.0) {
      sum += weight[k] * fluid_block_value(block, blockCorrection);
      air += weight[k];
    }
  }
  // Where air can cross the edge it holds 0, so the correction fades to 0 toward it; a step there would grow from slice
  // to slice.
  var off = 4;
  if (fluid_channel() || fluid_open_air()) {
    off = min(off, i32(fluid.shape.nodes.x) - 1 - p.x);
  }
  if (fluid_open_air()) {
    off = min(off, min(p.x, p.y));
  }
  let fade = f32(off) / 4.0;
  if (air > 1e-4) {
    pressure[fluid_node(p)] += fade * sum / air;
  }
}

// How far an update overshoots (successive over-relaxation), which carries the pressure further per sweep. Each slice's
// solve starts from the last one's error, so overshoot feeds back: from 1.5 on, one or two sweeps can run away.
const overRelaxation = 1.3;

// Half a sweep of the pressure Poisson equation, sum of the neighbours − 4p = divergence, over the nodes of one colour
// of a checkerboard. A node reads only the other colour, so the update is in place.
fn fluid_relax(id: vec3u, color: u32) {
  let p = vec2i(vec2u(2u * id.x + ((id.y + color) & 1u), id.y));
  if (any(vec2u(p) >= fluid.shape.nodes) || fluid_rim(p)) {
    return;
  }
  let index = fluid_node(p);
  if (grid_wall(index)) {
    return;
  }
  let c = pressure[index];
  let sides = fluid_sides(p, c);
  pressure[index] = c + overRelaxation * ((sides.x + sides.y + sides.z + sides.w - third[4u * index + 3u]) * 0.25 - c);
}

// The adapter dispatches one group per 8 × 8 nodes; half of them are of one colour.
@compute @workgroup_size(4, 8)
fn fluid_red(@builtin(global_invocation_id) id: vec3u) {
  fluid_relax(id, 0u);
}

@compute @workgroup_size(4, 8)
fn fluid_black(@builtin(global_invocation_id) id: vec3u) {
  fluid_relax(id, 1u);
}

// Subtracts the pressure gradient (central differences) from the velocity. The rim takes it too, so a wall's tangential
// flow feels the pressure that balances a body force; the boundary pass then overrides what the rim fixes.
@compute @workgroup_size(8, 8)
fn fluid_project(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = fluid_node(p);
  if (grid_wall(index)) {
    return;
  }
  let sides = fluid_sides(p, fluid_pressure(p));
  let v = third_state(index).xy - 0.5 * vec2f(sides.x - sides.y, sides.z - sides.w);
  set_third(index, vec4f(v, third[4u * index + 2u], 0.0));
  if (grid_runaway(v.x) || grid_runaway(v.y)) {
    atomicOr(&status, 1u);
  }
}

// Writes the rim's velocity by the boundary rules, from the projected interior, and the dye that leaves with it.
@compute @workgroup_size(8, 8)
fn fluid_boundary(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  if (fluid_rim(p)) {
    let index = fluid_node(p);
    var source = index;
    if (fluid_open_air() && fluid_free(p)) {
      let inner = fluid_node(clamp(p, vec2i(1), vec2i(fluid.shape.nodes) - vec2i(2)));
      source = select(inner, index, grid_wall(inner));
    }
    set_third(index, vec4f(fluid_velocity(p), third[4u * source + 2u], 0.0));
  }
}

// A drop of dye per poke, a Gaussian added to the latest two levels so the blended picture shows it at once; the stir
// acts in the slices.
@compute @workgroup_size(8, 8)
fn fluid_poke(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let index = fluid_node(vec2i(id.xy));
  if (grid_wall(index)) {
    return;
  }
  var add = 0.0;
  for (var k = 0u; k + 1u < pokes.count; k += 2u) {
    let item = pokes.items[k];
    let d = vec2f(id.xy) - item.xy;
    add += item.z * exp(-dot(d, d) / (2.0 * item.w * item.w));
  }
  current[4u * index + 2u] += add;
  previous[4u * index + 2u] += add;
  third[4u * index + 2u] += add;
  if (grid_runaway(current[4u * index + 2u])) {
    atomicOr(&status, 1u);
  }
}

// The published outputs at word `offset` of the shared `gridOutputs`, in the row's order (gridOutputPlane in
// model/grid-field.ts): the velocity interleaved, then the dye. The previous and current levels are mixed by the
// leftover slice fraction, as the wave's are.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn fluid_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = fluid.shape.nodes - vec2u(2u * fluid.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let index = (id.y + fluid.shape.band) * fluid.shape.nodes.x + id.x + fluid.shape.band;
  let node = id.y * extent.x + id.x;
  let s = mix(previous_state(index), current_state(index), output.blend);
  gridOutputs[output.offset + 2u * node] = s.x;
  gridOutputs[output.offset + 2u * node + 1u] = s.y;
  gridOutputs[output.offset + 2u * extent.x * extent.y + node] = s.z;
}
