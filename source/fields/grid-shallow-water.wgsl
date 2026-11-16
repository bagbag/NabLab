// Shallow water on a staggered grid with one signed flux per face (fx-evrb; probes sw-face2.mjs, sw-runup.mjs): depth h
// lives in the cells, the flux q across a cell's west and south faces beside it, positive towards +x and +y. A slice
// forms every face's new flux from the old depths, q += g dt/h · hf · (eta_a − eta_b) with eta = ground + depth and hf the
// depth of the cell the water leaves (the higher surface, so a dry cell passes nothing), caps each cell's outflow at
// its depth, then moves the depth by the fluxes: waves run at sqrt(g·h), depth never goes negative and water climbs a
// beach and drains back. There is no advection term. Each cell recomputes the limits of itself and its four
// neighbours, since one pass is all a slice has; every face comes from one function in one argument order, so the two
// cells sharing it get the same flux.
// State per node, interleaved: h, qx (west face), qy (south face), the bed height the step saw. The ground is the
// medium's plane 0: bed height + deepest, so its absence (0) is the flat bed at -deepest.
// Composed after grid-common.wgsl, which wants grid_value and grid_wall: no wall nodes here, land is dry ground.

struct Water {
  shape: GridShape,
  a: vec4f, // g·dt/h, dt/h, the ground clamp's depth, the sea level at Restart
  b: vec4f,
}
// A drop per item: centre in cells, amplitude, σ in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> water: Water;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const SW_X = vec2i(1, 0);
const SW_Y = vec2i(0, 1);
// Depths at or below this are dry: nothing leaves such a cell.
const SW_DRY = 1e-6;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn sw_outside(id: vec3u) -> bool {
  return any(id.xy >= water.shape.nodes);
}

fn sw_depth(p: vec2i) -> f32 {
  return current[grid_index(water.shape, p) * 4u];
}

fn sw_ground(p: vec2i) -> f32 {
  return medium[grid_index(water.shape, p)] - water.a.z;
}

// The new flux across the face between a = b − d and b, from the old flux q: the surface slope times the depth of the
// cell the water leaves. Zero when that cell is dry.
fn sw_flux(b: vec2i, d: vec2i, q: f32) -> f32 {
  let a = b - d;
  let ha = sw_depth(a);
  let hb = sw_depth(b);
  let ea = sw_ground(a) + ha;
  let eb = sw_ground(b) + hb;
  let leaving = select(hb, ha, ea >= eb);
  return select(0.0, q + water.a.x * leaving * (ea - eb), leaving > SW_DRY);
}

// The face on the low side of cell b along d, stored at b (c = 1 for d = x, 2 for y). Reflect closes the box: no flux
// through its outer faces, including the one past the last cell, which the mirror would read as that cell's own.
fn sw_face(b: vec2i, d: vec2i, c: u32) -> f32 {
  let along = dot(b, d);
  if (water.shape.edges == 0u && (along <= 0 || along >= dot(vec2i(water.shape.nodes), d))) {
    return 0.0;
  }
  return sw_flux(b, d, current[grid_index(water.shape, b) * 4u + c]);
}

// The share of cell p's outflow its depth allows: 1 unless the four faces would take more than it holds.
fn sw_limit(p: vec2i) -> f32 {
  let out = max(-sw_face(p, SW_X, 1u), 0.0) + max(sw_face(p + SW_X, SW_X, 1u), 0.0) +
    max(-sw_face(p, SW_Y, 2u), 0.0) + max(sw_face(p + SW_Y, SW_Y, 2u), 0.0);
  let h = sw_depth(p);
  return select(1.0, h / (out * water.a.y), out * water.a.y > h);
}

@compute @workgroup_size(8, 8)
fn water_step(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * water.shape.nodes.x + id.x;
  // A face's flux is capped by the limit of the cell it leaves.
  let here = sw_limit(p);
  let qw = sw_face(p, SW_X, 1u);
  let qe = sw_face(p + SW_X, SW_X, 1u);
  let qs = sw_face(p, SW_Y, 2u);
  let qn = sw_face(p + SW_Y, SW_Y, 2u);
  let w = qw * select(here, sw_limit(p - SW_X), qw > 0.0);
  let e = qe * select(sw_limit(p + SW_X), here, qe > 0.0);
  let s = qs * select(here, sw_limit(p - SW_Y), qs > 0.0);
  let n = qn * select(sw_limit(p + SW_Y), here, qn > 0.0);
  let depth = max(current[index * 4u] + water.a.y * (w - e + s - n), 0.0);
  third[index * 4u] = depth;
  third[index * 4u + 1u] = w;
  third[index * 4u + 2u] = s;
  third[index * 4u + 3u] = sw_ground(p);
  if (grid_runaway(depth) || grid_runaway(w) || grid_runaway(s)) {
    atomicOr(&status, 1u);
  }
}

fn sw_set(index: u32, depth: f32, bed: f32) {
  for (var c = 0u; c < 4u; c++) {
    let value = select(select(0.0, bed, c == 3u), depth, c == 0u);
    current[index * 4u + c] = value;
    previous[index * 4u + c] = value;
    third[index * 4u + c] = value;
  }
}

// Still water at the sea level over the ground, at Restart and creation.
@compute @workgroup_size(8, 8)
fn water_init(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let index = id.y * water.shape.nodes.x + id.x;
  let bed = sw_ground(vec2i(id.xy));
  sw_set(index, max(water.a.w - bed, 0.0), bed);
}

// A drop raises the water by a Gaussian (a negative one drains it, to the ground at most), in every level so it starts
// at rest.
@compute @workgroup_size(8, 8)
fn water_poke(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let index = id.y * water.shape.nodes.x + id.x;
  var add = 0.0;
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    var d = vec2f(id.xy) - item.xy;
    if (water.shape.edges == 1u) {
      let n = vec2f(water.shape.nodes);
      d -= n * round(d / n);
    }
    add += item.z * exp(-dot(d, d) / (2.0 * item.w * item.w));
  }
  current[index * 4u] = max(current[index * 4u] + add, 0.0);
  previous[index * 4u] = max(previous[index * 4u] + add, 0.0);
  third[index * 4u] = max(third[index * 4u] + add, 0.0);
  if (grid_runaway(current[index * 4u])) {
    atomicOr(&status, 1u);
  }
}

// The surface (bed plus depth), then the depth, at word `offset` of the shared `gridOutputs`, the extent's nodes only:
// the previous and current states mixed by the leftover slice fraction, so the picture lands on scene time one slice
// behind grid time.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn water_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = water.shape.nodes - vec2u(2u * water.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let at = ((id.y + water.shape.band) * water.shape.nodes.x + id.x + water.shape.band) * 4u;
  let k = output.offset + id.y * extent.x + id.x;
  gridOutputs[k] = mix(previous[at] + previous[at + 3u], current[at] + current[at + 3u], output.blend);
  gridOutputs[k + extent.x * extent.y] = mix(previous[at], current[at], output.blend);
}
