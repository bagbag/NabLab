// Schrödinger equation i ψ_t = H ψ with H = −(α/2)∇² + V (ħ = 1, α = ħ/m, V a rate per scene second), Visscher's
// staggered leapfrog on ψ = R + iI. A state level holds (R_n, I_{n−1/2}) per node, interleaved; a slice is two passes:
//   quantum_kick   I_{n+1/2} = I_{n−1/2} − dt H R_n         (writes the third level's I)
//   quantum_drift  R_{n+1}   = R_n + dt H I_{n+1/2}         (reads that I, writes the third level's R)
// The scheme conserves R_n² + I_{n−1/2} I_{n+1/2}, not R² + I². It is stable while |dt E| ≤ 2 over H's spectrum
// (runtime/grid-solvers/quantum.ts). Wall nodes are pinned at ψ = 0 under the shared odd-image closure. The open band
// is a complex absorbing potential: each update is damped by e^(−Γ dt / 2), Γ = bandRate · depth².
// Composed after grid-common.wgsl.

struct Quantum {
  shape: GridShape,
  kinetic: f32, // α dt / (2 h²): the Laplacian's weight in cell units
  slice: f32, // dt in scene seconds
  bandRate: f32, // Γ at the band's outer nodes, per scene second
  centreX: f32, // the packet's centre in cells of the extent
  centreY: f32,
  width: f32, // the packet's σ in cells (the density's, so the amplitude is e^(−r²/4σ²))
  momentumX: f32, // the packet's wavenumber in radians per cell
  momentumY: f32,
  fill: u32, // init entry only: 1 fills resampled-in nodes (rest), 0 is a first run
}
// A packet per item: centre in cells, amplitude, σ in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}
@group(0) @binding(0) var<uniform> quantum: Quantum;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// Plane 0: the walls input minus its level (a wall node where positive); plane 1: the potential V per scene second.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

// Which component the shared Laplacian reads: 0 the current level's R, 1 the third level's new I.
var<private> laplacian_of: u32;

fn grid_value(index: u32) -> f32 {
  return select(current[2u * index], third[2u * index + 1u], laplacian_of == 1u);
}

fn grid_wall(index: u32) -> bool {
  return medium[index] > 0.0;
}

fn quantum_keep(p: vec2i) -> f32 {
  let depth = grid_band_depth(quantum.shape, p);
  return exp(-0.5 * quantum.bandRate * depth * depth * quantum.slice);
}

@compute @workgroup_size(8, 8)
fn quantum_kick(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= quantum.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * quantum.shape.nodes.x + id.x;
  if (grid_wall(index)) {
    third[2u * index + 1u] = 0.0;
    return;
  }
  laplacian_of = 0u;
  let count = quantum.shape.nodes.x * quantum.shape.nodes.y;
  let h = -quantum.kinetic * grid_laplacian(quantum.shape, p) + quantum.slice * medium[count + index] * current[2u * index];
  let next = quantum_keep(p) * (current[2u * index + 1u] - h);
  third[2u * index + 1u] = next;
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

@compute @workgroup_size(8, 8)
fn quantum_drift(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= quantum.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * quantum.shape.nodes.x + id.x;
  if (grid_wall(index)) {
    third[2u * index] = 0.0;
    return;
  }
  laplacian_of = 1u;
  let count = quantum.shape.nodes.x * quantum.shape.nodes.y;
  let h = -quantum.kinetic * grid_laplacian(quantum.shape, p) + quantum.slice * medium[count + index] * third[2u * index + 1u];
  let next = quantum_keep(p) * (current[2u * index] + h);
  third[2u * index] = next;
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

// The packet e^(−r²/4σ²) e^(i k·r) at node p, its phase measured from the centre so f32 keeps it small. On a wrapping
// grid r is the nearest image.
fn quantum_packet(p: vec2f, centre: vec2f, sigma: f32) -> vec2f {
  var d = p - centre;
  if (quantum.shape.edges == 1u) {
    let n = vec2f(quantum.shape.nodes);
    d -= n * round(d / n);
  }
  let phase = dot(vec2f(quantum.momentumX, quantum.momentumY), d);
  return exp(-dot(d, d) / (4.0 * sigma * sigma)) * vec2f(cos(phase), sin(phase));
}

// The state a packet adds: R at the level's time and I half a slice earlier, ψ·e^(+iE dt/2) with E = α k²/2 the free
// packet's energy, so the staggered scheme starts consistent.
fn quantum_level(psi: vec2f) -> vec2f {
  let turn = 0.5 * quantum.kinetic * (quantum.momentumX * quantum.momentumX + quantum.momentumY * quantum.momentumY);
  return vec2f(psi.x, psi.x * sin(turn) + psi.y * cos(turn));
}

// The initial packet from the packet params, in all three levels (0 at walls); on a fill of resampled-in nodes, rest (0).
@compute @workgroup_size(8, 8)
fn quantum_init(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= quantum.shape.nodes)) {
    return;
  }
  let index = id.y * quantum.shape.nodes.x + id.x;
  var level = vec2f(0.0);
  if (quantum.fill == 0u && !grid_wall(index)) {
    level = quantum_level(quantum_packet(vec2f(id.xy), vec2f(quantum.centreX, quantum.centreY) + f32(quantum.shape.band), quantum.width));
  }
  for (var k = 0u; k < 2u; k++) {
    current[2u * index + k] = level[k];
    previous[2u * index + k] = level[k];
    third[2u * index + k] = level[k];
  }
}

// A launched packet per item, with the params' momentum, added to every level; wall nodes stay at rest.
@compute @workgroup_size(8, 8)
fn quantum_poke(@builtin(global_invocation_id) id: vec3u) {
  let index = id.y * quantum.shape.nodes.x + id.x;
  if (any(id.xy >= quantum.shape.nodes) || grid_wall(index)) {
    return;
  }
  var add = vec2f(0.0);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    add += item.z * quantum_level(quantum_packet(vec2f(id.xy), item.xy, item.w));
  }
  for (var k = 0u; k < 2u; k++) {
    current[2u * index + k] += add[k];
    previous[2u * index + k] += add[k];
    third[2u * index + k] += add[k];
  }
  if (grid_runaway(current[2u * index]) || grid_runaway(current[2u * index + 1u])) {
    atomicOr(&status, 1u);
  }
}

// The published ψ at word `offset` of the shared `gridOutputs`, the extent's nodes only, interleaved (R, I). The levels
// hold I half a slice behind R, so each level's I at its own time is the mean with the next level's (extrapolated for
// the latest); the picture lands on scene time one slice behind grid time by the leftover slice fraction.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn quantum_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = quantum.shape.nodes - vec2u(2u * quantum.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let index = (id.y + quantum.shape.band) * quantum.shape.nodes.x + id.x + quantum.shape.band;
  let before = vec2f(previous[2u * index], 0.5 * (previous[2u * index + 1u] + current[2u * index + 1u]));
  let now = vec2f(current[2u * index], 1.5 * current[2u * index + 1u] - 0.5 * previous[2u * index + 1u]);
  let psi = mix(before, now, output.blend);
  let pair = output.offset + 2u * (id.y * extent.x + id.x);
  gridOutputs[pair] = psi.x;
  gridOutputs[pair + 1u] = psi.y;
}
