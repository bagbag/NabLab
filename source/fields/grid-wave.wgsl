// Wave equation u_tt + γ u_t = (c0 / n)² ∇²u, kick-drift written on two displacement levels: v_n = (u_n − u_{n−1}) /
// dt, so with a = e^(−γ dt), u_{n+1} = u_n + a (u_n − u_{n−1}) + √a (c0 dt / h)² / n² L u_n. Each slice reads
// `current` (u_n) and overwrites `previous` (u_{n−1}) with u_{n+1} at the same node, so the two buffers swap roles
// every slice and always hold the last two states. The index n ≥ 1 keeps c0 the fastest speed. Weighting the kick by
// the half-slice decay √a keeps every mode stable at any γ and time step below the limit (√a·K < 2(1 + a) whenever
// K < 4) and is second order in γ dt; an unweighted kick diverges above time step 1/√2 (fx-0ll review 4), so the
// slice depends on c0 alone (fx-yino).
// Open edges add graded damping in the band beyond the extent: γ = bandRate · depth², depth 0 at the extent to 1 at
// the outer nodes, with bandRate = 25 c0 / band width (runtime/grid-solvers/wave.ts).

struct Wave {
  shape: GridShape,
  courant2: f32, // (c0 dt / h)²
  slice: f32, // dt in scene seconds
  bandRate: f32, // the open band's damping rate at its outer nodes, per scene second
  pad1: f32,
}
// A drop per item: centre in cells, amplitude, σ in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> wave: Wave;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// The medium pass's mapped inputs (runtime/grid-solvers/wave.ts), each 0 where its role is unbound: the walls input
// minus its level (a wall node where positive), the index input s ≥ 0 (index n = 1 + s) and the loss rate γ.
@group(0) @binding(4) var<storage, read> walls: array<f32>;
@group(0) @binding(5) var<storage, read> refractive: array<f32>;
@group(0) @binding(6) var<storage, read> loss: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

fn grid_value(index: u32) -> f32 {
  return current[index];
}

fn grid_wall(index: u32) -> bool {
  return walls[index] > 0.0;
}

@compute @workgroup_size(8, 8)
fn wave_step(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= wave.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * wave.shape.nodes.x + id.x;
  if (grid_wall(index)) {
    previous[index] = 0.0;
    return;
  }
  let u = current[index];
  let n = 1.0 + refractive[index];
  let depth = grid_band_depth(wave.shape, p);
  let keep = exp(-(loss[index] + wave.bandRate * depth * depth) * wave.slice);
  let next = u + keep * (u - previous[index]) +
    sqrt(keep) * wave.courant2 / (n * n) * grid_laplacian(wave.shape, p);
  previous[index] = next;
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

// Zero-mean Mexican hat (1 − s)·e^(−s), s = r²/2σ², added to both levels so the drop starts at rest. Wall nodes stay
// at rest.
@compute @workgroup_size(8, 8)
fn wave_poke(@builtin(global_invocation_id) id: vec3u) {
  let index = id.y * wave.shape.nodes.x + id.x;
  if (any(id.xy >= wave.shape.nodes) || grid_wall(index)) {
    return;
  }
  let n = vec2f(wave.shape.nodes);
  var add = 0.0;
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    var d = vec2f(id.xy) - item.xy;
    if (wave.shape.edges == 1u) {
      d -= n * round(d / n);
    }
    let s = dot(d, d) / (2.0 * item.w * item.w);
    add += item.z * (1.0 - s) * exp(-s);
  }
  current[index] += add;
  previous[index] += add;
  if (grid_runaway(current[index])) {
    atomicOr(&status, 1u);
  }
}

// The published value at word `offset` of the shared `gridOutputs`, the extent's nodes only (the open band is not
// published): u_{n−1} and u_n mixed by the leftover slice fraction, so the picture lands on scene time one slice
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
fn wave_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = wave.shape.nodes - vec2u(2u * wave.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let index = (id.y + wave.shape.band) * wave.shape.nodes.x + id.x + wave.shape.band;
  gridOutputs[output.offset + id.y * extent.x + id.x] = mix(previous[index], current[index], output.blend);
}
