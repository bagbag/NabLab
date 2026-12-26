// Two liquids that do not mix, in a closed box: oil in water, or warm wax in a lamp. Stable Fluids on the collocated grid
// carries the velocity; how much of a cell is oil is a conservative Allen-Cahn phase field (Jain 2022), moved and kept
// about four cells wide by fluxes across the faces between cells, so no oil is made or lost. Surface tension pushes on
// the same faces as the pressure, which lets a drop rest instead of stirring itself. Both liquids have one density and
// one thickness; oil only feels an upward push (runtime/grid-solvers/two-liquids.ts lists the passes of a slice).
// A node holds (u, v, oil, warmth), velocity in world units per scene second, y down. A slice reads `current`, keeps its
// halfway state in `previous` and writes `third`, which the next slice reads as `current`. The planes hold the pressure,
// then the surface (curvature, its direction, the divergence) and the blocks of the coarse pressure correction.
// Composed after grid-common.wgsl, orbital.wgsl and emitter.wgsl.

struct Liquids {
  shape: GridShape,
  cells: f32, // cells per slice for 1 world unit per second: slice / h
  tension: f32, // σ · slice / h²: the velocity a face gains per unit of curvature per cell
  spread: f32, // ν · slice / h²
  lift: f32, // velocity oil gains upward each slice
  heat: f32, // and per unit of warmth above the middle
  keep: f32, // how hard the surface is held to its width, in cells per slice
  slice: f32, // scene seconds
  time: f32, // grid seconds at the start of the frame
  fill: u32, // 1 while the adapter fills in nodes a resize added
  amount: f32, // the oil's share of the box at the start
  shake: f32, // speed of the shake at the start, world units per second
}
// Two items per poke: centre in cells, unused, σ in cells; then the stir velocity and 1 where the poke stirs.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> liquids: Liquids;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
@group(0) @binding(6) var<storage, read_write> planes: array<f32>;
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

// How warmth spreads through both liquids, world units² per second.
const warmthSpread = 0.002;
// Seconds the lamp takes to warm what lies on its floor, and to cool what is under its lid.
const lampTime = 0.6;
const stirTime = 0.02;
const shakeSeconds = 1.6;
// How strongly water wets the glass: the cosine of its contact angle, so oil lets go of the walls.
const wetting = 0.9;
const overRelaxation = 1.3;
const PI = 3.14159265;

fn grid_value(index: u32) -> f32 {
  return current[4u * index + 2u];
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn lq_size() -> vec2i {
  return vec2i(liquids.shape.nodes);
}

fn lq_inside(p: vec2i) -> bool {
  return all(p >= vec2i(0)) && all(p < lq_size());
}

fn lq_node(p: vec2i) -> u32 {
  let q = clamp(p, vec2i(0), lq_size() - 1);
  return u32(q.y) * liquids.shape.nodes.x + u32(q.x);
}

fn lq_count() -> u32 {
  return liquids.shape.nodes.x * liquids.shape.nodes.y;
}

fn lq_state(index: u32) -> vec4f {
  let b = 4u * index;
  return vec4f(current[b], current[b + 1u], current[b + 2u], current[b + 3u]);
}

fn lq_half(index: u32) -> vec4f {
  let b = 4u * index;
  return vec4f(previous[b], previous[b + 1u], previous[b + 2u], previous[b + 3u]);
}

// Curvature per cell (positive for a drop), the unit direction into the oil, and the divergence.
fn lq_surface(index: u32) -> vec4f {
  let b = lq_count() + 4u * index;
  return vec4f(planes[b], planes[b + 1u], planes[b + 2u], planes[b + 3u]);
}

// Cells from the surface into the oil: the phase field is a tanh of it.
fn lq_depth_of(oil: f32) -> f32 {
  let z = clamp(oil, 1e-6, 1.0 - 1e-6);
  return log(z / (1.0 - z));
}

// Past the floor and the sides the oil falls away, which turns the surface as glass wetted by water does. The top is
// left alone: it stands for the liquid's open surface.
fn lq_depth(p: vec2i) -> f32 {
  let n = lq_size();
  return lq_depth_of(current[4u * lq_node(p) + 2u]) - select(0.0, wetting, p.x < 0 || p.x >= n.x || p.y >= n.y);
}

@compute @workgroup_size(8, 8)
fn lq_surfaces(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!lq_inside(p)) {
    return;
  }
  let c = lq_depth(p);
  let e = lq_depth(p + vec2i(1, 0));
  let w = lq_depth(p - vec2i(1, 0));
  let s = lq_depth(p + vec2i(0, 1));
  let n = lq_depth(p - vec2i(0, 1));
  let g = 0.5 * vec2f(e - w, s - n);
  let steep = sqrt(dot(g, g) + 1e-12);
  let twist = 0.25 * (lq_depth(p + vec2i(1, 1)) - lq_depth(p + vec2i(-1, 1)) - lq_depth(p + vec2i(1, -1)) +
    lq_depth(p - vec2i(1, 1)));
  let turn = (e + w - 2.0 * c) * g.y * g.y - 2.0 * g.x * g.y * twist + (s + n - 2.0 * c) * g.x * g.x;
  let curve = clamp(-turn / (steep * steep * steep), -1.0, 1.0);
  let b = lq_count() + 4u * lq_node(p);
  planes[b] = curve;
  planes[b + 1u] = g.x / steep;
  planes[b + 2u] = g.y / steep;
}

// Catmull-Rom weights, less a little fourth difference that damps what flips from node to node.
fn lq_weights(t: f32) -> vec4f {
  return vec4f(
    t * (-0.5 + t * (1.0 - 0.5 * t)),
    1.0 + t * t * (1.5 * t - 2.5),
    t * (0.5 + t * (2.0 - 1.5 * t)),
    t * t * (0.5 * t - 0.5),
  ) + 0.0125 * (1.0 - 2.0 * t) * vec4f(1.0, -3.0, 3.0, -1.0);
}

fn lq_clamped(at: vec2f) -> vec2f {
  return clamp(at, vec2f(0.0), vec2f(lq_size()) - 1.001);
}

fn lq_velocity(at: vec2f) -> vec2f {
  let i = vec2i(floor(at));
  let t = fract(at);
  return mix(
    mix(lq_state(lq_node(i)).xy, lq_state(lq_node(i + vec2i(1, 0))).xy, t.x),
    mix(lq_state(lq_node(i + vec2i(0, 1))).xy, lq_state(lq_node(i + vec2i(1, 1))).xy, t.x),
    t.y,
  );
}

// The rolling flow a shake drives, still at the walls: eddies of three sizes that swap direction a few times a second.
fn lq_shaken(at: vec2f) -> vec2f {
  let a = PI * at;
  let swing = vec3f(cos(9.0 * liquids.time), sin(7.0 * liquids.time + 0.9), cos(13.0 * liquids.time + 1.0));
  let wide = vec2f(sin(2.0 * a.x + 0.4) * cos(a.y), -cos(2.0 * a.x + 0.4) * sin(a.y));
  let middle = vec2f(sin(3.0 * a.x + 0.7) * cos(2.0 * a.y), -cos(3.0 * a.x + 0.7) * sin(2.0 * a.y));
  let small = vec2f(sin(5.0 * a.x + 1.0) * cos(3.0 * a.y), -cos(5.0 * a.x + 1.0) * sin(3.0 * a.y));
  return swing.x * wide + swing.y * middle + 0.8 * swing.z * small;
}

// Carries velocity and warmth, then thickness, the push on the oil, the lamp's heat, the shake and the stir.
@compute @workgroup_size(8, 8)
fn lq_carry(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!lq_inside(p)) {
    return;
  }
  let index = lq_node(p);
  let own = lq_state(index);
  let middle = lq_velocity(lq_clamped(vec2f(p) - 0.5 * liquids.cells * own.xy));
  let origin = lq_clamped(vec2f(p) - liquids.cells * middle);
  let corner = vec2i(floor(origin));
  let wx = lq_weights(fract(origin.x));
  let wy = lq_weights(fract(origin.y));
  var sum = vec3f(0.0);
  var low = vec3f(1e9);
  var high = vec3f(-1e9);
  for (var k = 0; k < 16; k++) {
    let tap = vec2i(k & 3, k >> 2u);
    let s = lq_state(lq_node(corner + tap - 1)).xyw;
    sum += wx[tap.x] * wy[tap.y] * s;
    if (all(tap > vec2i(0)) && all(tap < vec2i(3))) {
      low = min(low, s);
      high = max(high, s);
    }
  }
  var s = clamp(sum, low, high);
  // The liquids stick to the glass: past a wall lies the mirror of the flow.
  var around = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let q = p + select(vec2i(0, 2 * k - 5), vec2i(2 * k - 1, 0), k < 2);
    let beside = lq_state(lq_node(q)).xyw;
    around += select(vec3f(-own.xy, own.w), beside, lq_inside(q)) - own.xyw;
  }
  s += around * vec3f(vec2f(liquids.spread), warmthSpread * liquids.cells * liquids.cells / liquids.slice);
  s.y -= own.z * (liquids.lift + liquids.heat * (own.w - 0.5));
  let at = (vec2f(p) + 0.5) / vec2f(lq_size());
  if (liquids.heat > 0.0) {
    let share = 1.0 - exp(-liquids.slice / lampTime);
    s.z = mix(s.z, select(0.0, 1.0, at.y > 0.5), select(0.0, share, at.y > 0.93 || at.y < 0.12));
  }
  let relax = 1.0 - exp(-liquids.slice / stirTime);
  if (liquids.time < shakeSeconds && liquids.shake > 0.0) {
    let ease = smoothstep(shakeSeconds, 0.6 * shakeSeconds, liquids.time);
    s = vec3f(mix(s.xy, liquids.shake * lq_shaken(at), 0.6 * relax * ease), s.z);
  }
  for (var k = 0u; k + 1u < pokes.count; k += 2u) {
    let item = pokes.items[k];
    let stir = pokes.items[k + 1u];
    let d = vec2f(p) - item.xy;
    s = vec3f(mix(s.xy, stir.xy, stir.z * relax * exp(-dot(d, d) / (2.0 * item.w * item.w))), s.z);
  }
  let b = 4u * index;
  previous[b] = s.x;
  previous[b + 1u] = s.y;
  previous[b + 2u] = own.z;
  previous[b + 3u] = s.z;
}

// What surface tension adds to the velocity across the face from a to b, of the axis's component.
fn lq_tension(a: u32, b: u32) -> f32 {
  let oilA = previous[4u * a + 2u];
  let oilB = previous[4u * b + 2u];
  let weightA = max(oilA * (1.0 - oilA), 0.0) + 1e-7;
  let weightB = max(oilB * (1.0 - oilB), 0.0) + 1e-7;
  let curve = (weightA * planes[lq_count() + 4u * a] + weightB * planes[lq_count() + 4u * b]) / (weightA + weightB);
  return liquids.tension * curve * (oilB - oilA);
}

fn lq_across(a: u32, b: u32, axis: u32) -> f32 {
  return 0.5 * (previous[4u * a + axis] + previous[4u * b + axis]) + lq_tension(a, b);
}

@compute @workgroup_size(8, 8)
fn lq_divergence(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  let n = lq_size();
  if (!lq_inside(p)) {
    return;
  }
  let c = lq_node(p);
  let row = liquids.shape.nodes.x;
  var sum = 0.0;
  if (p.x < n.x - 1) { sum += lq_across(c, c + 1u, 0u); }
  if (p.x > 0) { sum -= lq_across(c - 1u, c, 0u); }
  if (p.y < n.y - 1) { sum += lq_across(c, c + row, 1u); }
  if (p.y > 0) { sum -= lq_across(c - row, c, 1u); }
  planes[lq_count() + 4u * c + 3u] = sum;
}

// The neighbours' pressure less the divergence, and how many there are: no flow crosses a wall.
fn lq_sides(p: vec2i) -> vec2f {
  let n = lq_size();
  let c = lq_node(p);
  let row = liquids.shape.nodes.x;
  var sum = -planes[lq_count() + 4u * c + 3u];
  var sides = 0.0;
  if (p.x < n.x - 1) { sum += planes[c + 1u]; sides += 1.0; }
  if (p.x > 0) { sum += planes[c - 1u]; sides += 1.0; }
  if (p.y < n.y - 1) { sum += planes[c + row]; sides += 1.0; }
  if (p.y > 0) { sum += planes[c - row]; sides += 1.0; }
  return vec2f(sum, sides);
}

// Blocks of 8 × 8 nodes; the last of a row or column may be narrower.
fn lq_blocks() -> vec2i {
  return (lq_size() + 7) / 8;
}

fn lq_block(at: vec2i) -> u32 {
  let n = lq_blocks();
  let q = clamp(at, vec2i(0), n - 1);
  return 5u * lq_count() + 2u * u32(q.y * n.x + q.x);
}

fn lq_block_nodes(at: vec2i) -> vec2f {
  return vec2f(clamp(lq_size() - 8 * at, vec2i(1), vec2i(8)));
}

fn lq_block_middle(at: vec2i) -> vec2f {
  return 8.0 * vec2f(at) + 0.5 * (lq_block_nodes(at) - 1.0);
}

var<workgroup> gathered: array<f32, 64>;

@compute @workgroup_size(8, 8)
fn lq_gather(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_index) member: u32,
  @builtin(workgroup_id) group: vec3u,
) {
  let p = vec2i(id.xy);
  var missing = 0.0;
  if (lq_inside(p)) {
    let sides = lq_sides(p);
    missing = sides.y * planes[lq_node(p)] - sides.x;
  }
  gathered[member] = missing;
  workgroupBarrier();
  if (member == 0u) {
    var sum = 0.0;
    for (var k = 0u; k < 64u; k++) {
      sum += gathered[k];
    }
    let block = lq_block(vec2i(group.xy));
    planes[block] = 0.0;
    planes[block + 1u] = sum;
  }
}

fn lq_relax_block(id: vec3u, color: u32) {
  let at = vec2i(vec2u(2u * id.x + ((id.y + color) & 1u), id.y));
  if (any(at >= lq_blocks())) {
    return;
  }
  let own = lq_block_nodes(at);
  var sum = 0.0;
  var open = 0.0;
  for (var k = 0; k < 4; k++) {
    let step = select(vec2i(0, 2 * k - 5), vec2i(2 * k - 1, 0), k < 2);
    let q = at + step;
    if (all(q >= vec2i(0)) && all(q < lq_blocks())) {
      let apart = 0.5 * (own + lq_block_nodes(q));
      let face = select(own.x / apart.y, own.y / apart.x, k < 2);
      sum += face * planes[lq_block(q)];
      open += face;
    }
  }
  if (open > 0.0) {
    let block = lq_block(at);
    planes[block] += overRelaxation * ((sum - planes[block + 1u]) / open - planes[block]);
  }
}

@compute @workgroup_size(4, 8)
fn lq_block_red(@builtin(global_invocation_id) id: vec3u) {
  lq_relax_block(id, 0u);
}

@compute @workgroup_size(4, 8)
fn lq_block_black(@builtin(global_invocation_id) id: vec3u) {
  lq_relax_block(id, 1u);
}

@compute @workgroup_size(8, 8)
fn lq_smear(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!lq_inside(p)) {
    return;
  }
  let at = vec2f(p);
  var corner = vec2i(floor((at - 3.5) / 8.0));
  corner += select(vec2i(0), vec2i(1), at >= lq_block_middle(corner + 1));
  let start = lq_block_middle(corner);
  let t = (at - start) / (lq_block_middle(corner + 1) - start);
  planes[lq_node(p)] += mix(
    mix(planes[lq_block(corner)], planes[lq_block(corner + vec2i(1, 0))], t.x),
    mix(planes[lq_block(corner + vec2i(0, 1))], planes[lq_block(corner + 1)], t.x),
    t.y,
  );
}

// Half a sweep over the nodes, those of one colour of a checkerboard, in place.
fn lq_relax(id: vec3u, color: u32) {
  let p = vec2i(vec2u(2u * id.x + ((id.y + color) & 1u), id.y));
  if (!lq_inside(p)) {
    return;
  }
  let sides = lq_sides(p);
  let c = lq_node(p);
  planes[c] += overRelaxation * (sides.x / sides.y - planes[c]);
}

@compute @workgroup_size(4, 8)
fn lq_red(@builtin(global_invocation_id) id: vec3u) {
  lq_relax(id, 0u);
}

@compute @workgroup_size(4, 8)
fn lq_black(@builtin(global_invocation_id) id: vec3u) {
  lq_relax(id, 1u);
}

// Across the face from a to b: what tension and pressure add to the velocity, and the oil that crosses. The oil rides on
// the face's own velocity, which the pressure solve made free of sources, and is spread and sharpened to its width.
fn lq_face(a: u32, b: u32, axis: u32) -> vec2f {
  let push = lq_tension(a, b) - (planes[b] - planes[a]);
  let speed = 0.5 * (previous[4u * a + axis] + previous[4u * b + axis]) + push;
  let oilA = previous[4u * a + 2u];
  let oilB = previous[4u * b + 2u];
  let share = tanh(0.25 * (lq_depth_of(oilA) + lq_depth_of(oilB)));
  let facing = 0.5 * (planes[lq_count() + 4u * a + 1u + axis] + planes[lq_count() + 4u * b + 1u + axis]);
  return vec2f(
    push,
    liquids.cells * speed * 0.5 * (oilA + oilB) -
      liquids.keep * (oilB - oilA - 0.25 * (1.0 - share * share) * facing),
  );
}

@compute @workgroup_size(8, 8)
fn lq_finish(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  let n = lq_size();
  if (!lq_inside(p)) {
    return;
  }
  let c = lq_node(p);
  let row = liquids.shape.nodes.x;
  var east = vec2f(0.0);
  var west = vec2f(0.0);
  var south = vec2f(0.0);
  var north = vec2f(0.0);
  if (p.x < n.x - 1) { east = lq_face(c, c + 1u, 0u); }
  if (p.x > 0) { west = lq_face(c - 1u, c, 0u); }
  if (p.y < n.y - 1) { south = lq_face(c, c + row, 1u); }
  if (p.y > 0) { north = lq_face(c - row, c, 1u); }
  let s = lq_half(c);
  let v = s.xy + 0.5 * vec2f(east.x + west.x, south.x + north.x);
  let b = 4u * c;
  third[b] = v.x;
  third[b + 1u] = v.y;
  third[b + 2u] = s.z - east.y + west.y - south.y + north.y;
  third[b + 3u] = s.w;
  if (grid_runaway(v.x) || grid_runaway(v.y)) {
    atomicOr(&status, 1u);
  }
}

// Oil starts where it would end up, on top, where it floats by itself. A lamp starts warmed up: a pool of wax on its floor
// and two warm blobs on their way up.
const blobs = array<vec3f, 2>(vec3f(0.33, 0.52, 0.10), vec3f(0.72, 0.70, 0.075));
@compute @workgroup_size(8, 8)
fn lq_init(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!lq_inside(p)) {
    return;
  }
  let at = (vec2f(p) + 0.5) / vec2f(lq_size());
  let rows = f32(lq_size().y);
  let wide = f32(lq_size().x) / rows;
  var depth = (liquids.amount - at.y) * rows;
  var warmth = 0.45;
  if (liquids.lift <= 0.0) {
    var pool = liquids.amount;
    var rising = -1e9;
    for (var k = 0; k < 2; k++) {
      let blob = blobs[k];
      pool -= PI * blob.z * blob.z / wide;
      rising = max(rising, blob.z - length((at - blob.xy) * vec2f(wide, 1.0)));
    }
    depth = max(at.y - 1.0 + pool - 0.03 * cos(3.0 * PI * at.x), rising) * rows;
    warmth = mix(warmth, 0.85, smoothstep(-0.03, 0.03, rising));
  }
  // Far from the surface tanh would overflow in the GPU's fast maths.
  let oil = select(0.5 + 0.5 * tanh(0.5 * clamp(depth, -20.0, 20.0)), 0.0, liquids.fill == 1u);
  let state = array<f32, 4>(0.0, 0.0, oil, warmth);
  let b = 4u * lq_node(p);
  for (var k = 0u; k < 4u; k++) {
    current[b + k] = state[k];
    previous[b + k] = state[k];
    third[b + k] = state[k];
  }
}

// A stir acts in the slices and a click does nothing.
@compute @workgroup_size(1)
fn lq_poke() {}

// What the drawing needs of a drop's body: the oil blurred over about a tenth of the box, along x and then y.
const reach = 18;
fn lq_blur(p: vec2i, along: vec2i, from_: u32) -> f32 {
  var sum = 0.0;
  var weight = 0.0;
  let width = 0.05 * f32(lq_size().y);
  let stride = max(1, i32(round(2.4 * width / f32(reach))));
  for (var k = -reach; k <= reach; k++) {
    let q = p + k * stride * along;
    let far = f32(k * stride) / width;
    let w = exp(-0.5 * far * far);
    let index = lq_node(q);
    sum += w * select(planes[lq_count() + 4u * index], lq_state(index).z, from_ == 0u);
    weight += w;
  }
  return sum / weight;
}

@compute @workgroup_size(8, 8)
fn lq_blur_x(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (lq_inside(p)) {
    planes[lq_count() + 4u * lq_node(p)] = lq_blur(p, vec2i(1, 0), 0u);
  }
}

@compute @workgroup_size(8, 8)
fn lq_blur_y(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (lq_inside(p)) {
    planes[lq_count() + 4u * lq_node(p) + 1u] = lq_blur(p, vec2i(0, 1), 1u);
  }
}

// The published outputs in the row's order: the oil's share, the velocity, cells from the surface, and the blurred oil.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn lq_output(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!lq_inside(p)) {
    return;
  }
  let node = lq_node(p);
  let count = lq_count();
  let s = lq_state(node);
  let at = output.offset;
  gridOutputs[at + node] = s.z;
  gridOutputs[at + count + 2u * node] = s.x;
  gridOutputs[at + count + 2u * node + 1u] = s.y;
  gridOutputs[at + 3u * count + node] = clamp(lq_depth_of(s.z), -8.0, 8.0);
  gridOutputs[at + 4u * count + node] = planes[count + 4u * node + 1u];
}
