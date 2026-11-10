// SmoothLife-like continuous automaton (Rafler 2011; the accepted proof .scratch/explorer/webgpu-kernels/smoothlife/):
// occupancy f in [0, 1], its disc (R/3) and annulus (R) fillings by a direct weighted sum with one-cell antialiased
// rims, a sigmoid birth/death transition s, and f' = clamp(f + dt (2 s − 1), 0, 1). Saturation is part of the rule, not
// a limiter. The weights come from the distance in the loop, so there is no tap table; their sums arrive from
// runtime/grid-solvers/smoothlife.ts. Edges wrap. Each slice reads `current` and writes `third`; `previous` is the state
// one slice before, which the output pass blends with `current`. Composed after grid-common.wgsl.

struct SmoothLife {
  shape: GridShape,
  a: vec4f, // R in cells, model step dt, disc weight sum, annulus weight sum
  b: vec4f, // birth low and high, death low and high
  fill: u32, // init entries only: 1 fills resampled-in nodes (empty), 0 is a first run
}
// A poke per item: centre in cells, amplitude, radius in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> life: SmoothLife;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// Plane 0: the seeds (0 where unbound).
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn sl_node(id: vec3u) -> u32 {
  return id.y * life.shape.nodes.x + id.x;
}

fn sl_outside(id: vec3u) -> bool {
  return any(id.xy >= life.shape.nodes);
}

fn sl_sigmoid(x: f32, centre: f32, width: f32) -> f32 {
  return 1.0 / (1.0 + exp(-(x - centre) * 4.0 / width));
}

// (disc, annulus) weight of a neighbour at distance d cells; runtime/grid-solvers/smoothlife.ts sums the same formula.
fn sl_weights(d: f32, radius: f32) -> vec2f {
  let disc = clamp(radius / 3.0 + 0.5 - d, 0.0, 1.0);
  return vec2f(disc, clamp(radius + 0.5 - d, 0.0, 1.0) - disc);
}

@compute @workgroup_size(8, 8)
fn smoothlife_step(@builtin(global_invocation_id) id: vec3u) {
  if (sl_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = sl_node(id);
  let radius = life.a.x;
  let reach = i32(ceil(radius));
  var sums = vec2f(0.0);
  for (var y = -reach; y <= reach; y++) {
    for (var x = -reach; x <= reach; x++) {
      let w = sl_weights(length(vec2f(f32(x), f32(y))), radius);
      if (w.x > 0.0 || w.y > 0.0) {
        sums += current[grid_index(life.shape, p + vec2i(x, y))] * w;
      }
    }
  }
  let filling = sums / life.a.zw;
  // The disc filling slides the birth interval to the death one.
  let alive = sl_sigmoid(filling.x, 0.5, 0.147);
  let low = mix(life.b.x, life.b.z, alive);
  let high = mix(life.b.y, life.b.w, alive);
  let s = sl_sigmoid(filling.y, low, 0.028) * (1.0 - sl_sigmoid(filling.y, high, 0.028));
  let next = clamp(current[index] + life.a.y * (2.0 * s - 1.0), 0.0, 1.0);
  third[index] = next;
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

fn sl_hash(x: u32) -> f32 {
  var h = x * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((h >> 22u) ^ h) / 4294967295.0;
}

fn sl_set(index: u32, value: f32) {
  current[index] = value;
  previous[index] = value;
  third[index] = value;
}

// Where the seeds' input is positive the cell starts at that strength times uniform noise, so a blob grows spots; empty
// elsewhere and on a fill.
@compute @workgroup_size(8, 8)
fn smoothlife_init(@builtin(global_invocation_id) id: vec3u) {
  if (sl_outside(id)) {
    return;
  }
  let index = sl_node(id);
  sl_set(index, select(medium[index] * sl_hash(index), 0.0, life.fill == 1u));
}

// A poke seeds a noise disc at the amplitude clamped to 0..1, over what is there.
@compute @workgroup_size(8, 8)
fn smoothlife_poke(@builtin(global_invocation_id) id: vec3u) {
  if (sl_outside(id)) {
    return;
  }
  let index = sl_node(id);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    var d = vec2f(id.xy) - item.xy;
    let n = vec2f(life.shape.nodes);
    d -= n * round(d / n);
    if (dot(d, d) <= item.w * item.w) {
      sl_set(index, max(current[index], clamp(item.z, 0.0, 1.0) * sl_hash(index)));
    }
  }
}

// The published value at word `offset` of the shared `gridOutputs`: the previous and current states mixed by the
// leftover slice fraction, so the picture lands on scene time one slice behind grid time.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn smoothlife_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = life.shape.nodes - vec2u(2u * life.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let at = (id.y + life.shape.band) * life.shape.nodes.x + id.x + life.shape.band;
  gridOutputs[output.offset + id.y * extent.x + id.x] = mix(previous[at], current[at], output.blend);
}
