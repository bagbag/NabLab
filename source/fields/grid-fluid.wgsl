// Stable Fluids (Stam 1999) on the collocated grid, one slice at a time: semi-Lagrangian advection of velocity and dye,
// the stir, vents, leaks, the dye source and buoyancy, then the pressure projection by warm-started Jacobi iterations
// and the boundary rules (runtime/grid-solvers/fluid.ts lists the passes of a slice). Velocity is in world units per
// scene second, y down, so the state needs no rescaling when the slice or the size changes; `cells` converts it to
// cells per slice. The dye is signed, a temperature about 0. A node holds (u, v, dye, scratch); the pressure of the
// last slice lives in the solver's persistent plane (binding 6) as the warm start, and the second Jacobi buffer is the
// previous level's scratch component.
// Each slice reads `current` and writes `third`, which the next slice reads as `current`; the divergence waits in
// `third`'s scratch component. Composed after grid-common.wgsl, orbital.wgsl and emitter.wgsl.

struct Fluid {
  shape: GridShape,
  cells: f32, // cells per slice for 1 world unit per second: slice / h
  inflow: f32, // the open channel's inflow at the left edge, world units per second
  lift: f32, // β · slice: velocity gained per unit of dye each slice, along screen-up (−y)
  keep: f32, // dye kept per slice, e^(−fade · slice)
  relax: f32, // the weight per slice of a stir at its centre and of a vent
  open: f32, // 1 for open edges: inflow at the left, outflow at the right, walls above and below
  slice: f32, // scene seconds
  outside: f32, // the dye leaks take the air toward
  fill: u32, // the adapter's, for solvers with an init entry
  ventX: f32, // the vents' velocity, world units per second
  ventY: f32,
  supply: f32, // the vents' dye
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
// vents, and the leaks' rate per scene second.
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

fn fluid_runaway(v: vec4f) -> bool {
  return grid_runaway(v.x) || grid_runaway(v.y) || grid_runaway(v.z);
}

// The velocity at p after the boundary rules, read from `third`. Solid nodes are at rest; a closed box has no flow
// through its edges and slips along them; an open channel takes the inflow at the left, copies the node beside it at
// the right (the outflow) and has walls above and below.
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
  let open = fluid.open > 0.5;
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

// u, v and dye of `current` at a position in cells, bilinear; clamped to the nodes, or wrapped. A solid node stores 0
// and holds no dye, so the dye mixes only the open taps, or stays `own` without one.
fn fluid_sample(at: vec2f, own: f32) -> vec3f {
  let n = vec2f(fluid.shape.nodes);
  var q = clamp(at, vec2f(0.0), n - vec2f(1.001));
  if (fluid_wrap()) {
    q = at - n * floor(at / n);
  }
  let corner = floor(q);
  let t = q - corner;
  let i = vec2i(corner);
  let taps = vec4u(
    grid_index(fluid.shape, i),
    grid_index(fluid.shape, i + vec2i(1, 0)),
    grid_index(fluid.shape, i + vec2i(0, 1)),
    grid_index(fluid.shape, i + vec2i(1, 1)),
  );
  let a = current_state(taps.x).xyz;
  let b = current_state(taps.y).xyz;
  let c = current_state(taps.z).xyz;
  let d = current_state(taps.w).xyz;
  var s = mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
  let solid = vec4<bool>(grid_wall(taps.x), grid_wall(taps.y), grid_wall(taps.z), grid_wall(taps.w));
  if (any(solid)) {
    let share = vec4f((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y);
    let air = dot(share, select(vec4f(1.0), vec4f(0.0), solid));
    s.z = select(own, s.z / max(air, 1e-4), air > 1e-4);
  }
  return s;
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
  var s = fluid_sample(vec2f(p) - own.xy * fluid.cells, own.z);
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
  s.z = mix(fluid.outside, s.z * fluid.keep, exp(-medium[3u * count + index] * fluid.slice));
  let held = medium[count + index];
  s.z = select(s.z, max(s.z, held), held > 0.0);
  s.y -= fluid.lift * s.z;
  let result = vec4f(s, 0.0);
  set_third(index, result);
  if (fluid_runaway(result)) {
    atomicOr(&status, 1u);
  }
}

// The divergence of the boundary-corrected velocity by central differences, into third's scratch component; zero on
// the rim and in solids.
@compute @workgroup_size(8, 8)
fn fluid_divergence(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = fluid_node(p);
  var div = 0.0;
  if (!grid_wall(index) && !fluid_rim(p)) {
    div = 0.5 * (fluid_velocity(p + vec2i(1, 0)).x - fluid_velocity(p - vec2i(1, 0)).x +
      fluid_velocity(p + vec2i(0, 1)).y - fluid_velocity(p - vec2i(0, 1)).y);
  }
  third[4u * index + 3u] = div;
}

// One pressure buffer is the persistent plane (A), the other the previous level's scratch component (B).
fn fluid_pressure(fromB: bool, p: vec2i) -> f32 {
  let at = grid_index(fluid.shape, p);
  return select(pressure[at], previous[4u * at + 3u], fromB);
}

fn fluid_store(toB: bool, index: u32, value: f32) {
  if (toB) {
    previous[4u * index + 3u] = value;
  } else {
    pressure[index] = value;
  }
}

// The pressure at p's right, left, lower (+y) and upper neighbours; a solid neighbour reads as c, p's own, so nothing
// flows through it.
fn fluid_sides(fromB: bool, p: vec2i, c: f32) -> vec4f {
  let q = array<vec2i, 4>(p + vec2i(1, 0), p - vec2i(1, 0), p + vec2i(0, 1), p - vec2i(0, 1));
  return vec4f(
    select(fluid_pressure(fromB, q[0]), c, grid_wall(grid_index(fluid.shape, q[0]))),
    select(fluid_pressure(fromB, q[1]), c, grid_wall(grid_index(fluid.shape, q[1]))),
    select(fluid_pressure(fromB, q[2]), c, grid_wall(grid_index(fluid.shape, q[2]))),
    select(fluid_pressure(fromB, q[3]), c, grid_wall(grid_index(fluid.shape, q[3]))),
  );
}

// One Jacobi iteration of the pressure Poisson equation, p = (sum of the neighbours − divergence) / 4. The rim copies
// the node inside it, except the outflow's column, which holds 0.
fn fluid_jacobi(id: vec3u, fromB: bool) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = fluid_node(p);
  let n = vec2i(fluid.shape.nodes);
  var result = 0.0;
  if (fluid_rim(p)) {
    if (!(fluid.open > 0.5 && p.x == n.x - 1)) {
      result = fluid_pressure(fromB, clamp(p, vec2i(1), n - vec2i(2)));
    }
  } else if (!grid_wall(index)) {
    let sides = fluid_sides(fromB, p, fluid_pressure(fromB, p));
    result = (sides.x + sides.y + sides.z + sides.w - third[4u * index + 3u]) * 0.25;
  }
  fluid_store(!fromB, index, result);
}

@compute @workgroup_size(8, 8)
fn fluid_jacobi_ab(@builtin(global_invocation_id) id: vec3u) {
  fluid_jacobi(id, false);
}

@compute @workgroup_size(8, 8)
fn fluid_jacobi_ba(@builtin(global_invocation_id) id: vec3u) {
  fluid_jacobi(id, true);
}

// Subtracts the pressure gradient (central differences) from the velocity, and keeps the last pressure in the
// persistent plane for the next slice's warm start. The rim takes it too, so a wall's tangential flow feels the
// pressure that balances a body force; the boundary pass then overrides what the rim fixes.
fn fluid_project(id: vec3u, fromB: bool) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = fluid_node(p);
  let c = fluid_pressure(fromB, p);
  if (fromB) {
    pressure[index] = c;
  }
  if (grid_wall(index)) {
    return;
  }
  let sides = fluid_sides(fromB, p, c);
  let v = third_state(index).xy - 0.5 * vec2f(sides.x - sides.y, sides.z - sides.w);
  set_third(index, vec4f(v, third[4u * index + 2u], 0.0));
  if (grid_runaway(v.x) || grid_runaway(v.y)) {
    atomicOr(&status, 1u);
  }
}

@compute @workgroup_size(8, 8)
fn fluid_project_a(@builtin(global_invocation_id) id: vec3u) {
  fluid_project(id, false);
}

@compute @workgroup_size(8, 8)
fn fluid_project_b(@builtin(global_invocation_id) id: vec3u) {
  fluid_project(id, true);
}

// Writes the rim's velocity by the boundary rules, from the projected interior.
@compute @workgroup_size(8, 8)
fn fluid_boundary(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  if (fluid_rim(p)) {
    let index = fluid_node(p);
    set_third(index, vec4f(fluid_velocity(p), third[4u * index + 2u], 0.0));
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
