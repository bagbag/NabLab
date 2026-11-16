// Schrödinger equation i ψ_t = H ψ with H = −(α/2)∇² + V (ħ = 1, α = ħ/m, V a rate per scene second), stepped by the
// three-level complex leapfrog ψ_{n+1} = ψ_{n−1} − 2i dt H ψ_n (Askar and Cakmak 1978) on ψ = R + iI. A state level holds
// (R, I) per node at its own time, interleaved; a slice is one pass reading the current and previous levels and writing
// the third:
//   R_{n+1} = R_{n−1} + 2 dt H I_n        I_{n+1} = I_{n−1} − 2 dt H R_n
// The scheme conserves Re⟨ψ_n|ψ_{n+1}⟩ exactly, not the plain norm, which ripples by a percent or so. It is stable while
// |dt E| < 1 over H's spectrum (runtime/grid-solvers/quantum.ts). Wall nodes are pinned at ψ = 0 under the shared odd-image
// closure. The open band is a complex absorbing potential: each update is damped by e^(−Γ dt), Γ = bandRate · depth².
// An Aharonov-Bohm solenoid (fx-sdgox) is a branch cut: every Laplacian tap that crosses the boundary between rows
// cutRow and cutRow + 1 at a column from cutX on carries the Peierls phase, a tap reading a node below the cut from above
// e^(+iθ) and the reverse e^(−iθ), θ = 2π flux; H stays Hermitian, so the leapfrog's conserved sum and stability hold.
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
  average: f32, // the average density EMA's weight per slice, 1 − e^(−dt / averaging time)
  screen: f32, // the detector screen's column in state nodes (the band included)
  flux: f32, // θ = 2π flux, the Peierls phase of the branch cut in radians
  cutX: f32, // the cut's first column in state nodes
  cutRow: f32, // the cut's row j0 in state nodes: it runs between rows j0 and j0 + 1
}
// A packet per item: centre in cells, amplitude, σ in cells. A negative σ makes it a detector hit instead: a dot of
// amplitude and σ −w cells in the hits plane, and the arrival plane cleared.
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
// Accumulator planes of one word per node (the solver's `planes`): 0 the running mean (EMA) of the conserved density
// Re(ψ_n* ψ_n+1) in grid time, updated every slice (the average density); 1 the hits, dots the detector screen has taken;
// 2 the arrival, ∫ Re(ψ_n* ψ_n+1) dt at the screen column since the last hit (zero elsewhere).
@group(0) @binding(6) var<storage, read_write> accumulators: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

// Which component the shared Laplacian reads: 0 and 1 the current level's R and I, 2 and 3 the third level's, 4 and 5 the
// poke batch's packets alone (`poke_delta`).
var<private> laplacian_of: u32;

fn grid_value(index: u32) -> f32 {
  if (laplacian_of < 2u) {
    return current[2u * index + laplacian_of];
  }
  if (laplacian_of < 4u) {
    return third[2u * index + laplacian_of - 2u];
  }
  return poke_delta(index)[laplacian_of - 4u];
}

fn grid_wall(index: u32) -> bool {
  return medium[index] > 0.0;
}

fn quantum_pair(index: u32, base: u32) -> vec2f {
  laplacian_of = base;
  let re = grid_value(index);
  laplacian_of = base + 1u;
  return vec2f(re, grid_value(index));
}

// The Peierls correction to the Laplacian at p over the components base and base + 1 (as complex numbers): (e^(±iθ) − 1)
// times the weight and value of each tap that crosses the cut. Only rows cutRow − 1 to cutRow + 2 have such taps: the
// distance-1 tap across the boundary and the distance-2 taps from the rows next to it. A wall tap contributes nothing,
// as in grid_taps. The cut stays 3 rows clear of a reflecting edge (quantumCut), so no tap is mirrored.
fn quantum_cut(p: vec2i, base: u32) -> vec2f {
  let rel = p.y - i32(quantum.cutRow);
  if (quantum.flux == 0.0 || f32(p.x) < quantum.cutX || rel < -1 || rel > 2) {
    return vec2f(0.0);
  }
  var sum = vec2f(0.0);
  for (var k = 0; k < 2; k++) {
    let d = select(-1, 1, k == 1);
    let down = d > 0;
    let far_crosses = select(rel >= 1, rel <= 0, down);
    if (!far_crosses || grid_wall(grid_index(quantum.shape, p + vec2i(0, d)))) {
      continue;
    }
    let w = vec2f(cos(quantum.flux) - 1.0, f32(d) * sin(quantum.flux));
    if (rel == select(1, 0, down)) {
      let near = quantum_pair(grid_index(quantum.shape, p + vec2i(0, d)), base);
      sum += (16.0 / 12.0) * vec2f(w.x * near.x - w.y * near.y, w.x * near.y + w.y * near.x);
    }
    let far_index = grid_index(quantum.shape, p + vec2i(0, 2 * d));
    if (!grid_wall(far_index)) {
      let far = quantum_pair(far_index, base);
      sum -= (1.0 / 12.0) * vec2f(w.x * far.x - w.y * far.y, w.x * far.y + w.y * far.x);
    }
  }
  return sum;
}

// dt H ψ at free node p for the state in components base and base + 1 (laplacian_of), whose value there is psi: the
// kinetic term with the cut's phases, plus the potential. The one owner of H for the step and both start passes.
fn quantum_h(p: vec2i, base: u32, psi: vec2f, potential: f32) -> vec2f {
  laplacian_of = base;
  let re = grid_laplacian(quantum.shape, p);
  laplacian_of = base + 1u;
  let lap = vec2f(re, grid_laplacian(quantum.shape, p)) + quantum_cut(p, base);
  return -quantum.kinetic * lap + potential * psi;
}

fn quantum_keep(p: vec2i) -> f32 {
  let depth = grid_band_depth(quantum.shape, p);
  return exp(-quantum.bandRate * depth * depth * quantum.slice);
}

@compute @workgroup_size(8, 8)
fn quantum_step(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= quantum.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * quantum.shape.nodes.x + id.x;
  if (grid_wall(index)) {
    third[2u * index] = 0.0;
    third[2u * index + 1u] = 0.0;
    accumulators[index] = 0.0;
    return;
  }
  let count = quantum.shape.nodes.x * quantum.shape.nodes.y;
  let potential = quantum.slice * medium[count + index];
  let h = quantum_h(p, 0u, vec2f(current[2u * index], current[2u * index + 1u]), potential);
  let keep = quantum_keep(p);
  let next = keep * (vec2f(previous[2u * index], previous[2u * index + 1u]) + 2.0 * vec2f(h.y, -h.x));
  third[2u * index] = next.x;
  third[2u * index + 1u] = next.y;
  let density = current[2u * index] * next.x + current[2u * index + 1u] * next.y;
  accumulators[index] += quantum.average * (density - accumulators[index]);
  if (f32(p.x) == quantum.screen) {
    accumulators[2u * count + index] += quantum.slice * density;
  }
  if (grid_runaway(next.x) || grid_runaway(next.y)) {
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

// What the batch's launched packets add to node `index`: the same at every node the poke pass writes, so the start passes
// can take its Laplacian. Wall nodes stay at rest; a hit item (negative σ) adds none.
fn poke_delta(index: u32) -> vec2f {
  var add = vec2f(0.0);
  if (!grid_wall(index)) {
    let at = vec2f(f32(index % quantum.shape.nodes.x), f32(index / quantum.shape.nodes.x));
    for (var k = 0u; k < pokes.count; k++) {
      let item = pokes.items[k];
      if (item.w >= 0.0) {
        add += item.z * quantum_packet(at, item.xy, item.w);
      }
    }
  }
  return add;
}

// The start of the leapfrog, run after a fresh init and after each poke batch (the record's `start`): the previous level
// is the Taylor series of the current one a slice back, ψ + i dt Hψ − (dt H)²ψ/2. A free packet's phase turn would ignore
// the potential, and the error is a (−1)^n time-reversed copy of the state that lives on in bound states (fx-mtg5x).
// After a poke batch (`pokes.count` > 0) the series is of the batch's packets alone, added to the previous level the
// leapfrog made: the series of the whole state would recast the leapfrog's own slice back at every poke, and its gain
// sqrt(1 + (dt E)⁴/4) per poke compounds into blow-up at time step 0.9 (fx-p159h). After a fresh init (no batch) the
// series is of the initial packet in the current level, which replaces the previous one. (A batch queued in the very
// advance of an init therefore leaves the initial packet's previous level at the init's copy of it.)
// δ is that source; pass 1 writes dt Hδ to the third level.
fn start_source() -> u32 {
  return select(4u, 0u, pokes.count == 0u);
}

fn start_delta(index: u32) -> vec2f {
  if (pokes.count == 0u) {
    return vec2f(current[2u * index], current[2u * index + 1u]);
  }
  return poke_delta(index);
}

@compute @workgroup_size(8, 8)
fn quantum_start_h(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= quantum.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * quantum.shape.nodes.x + id.x;
  var h = vec2f(0.0);
  if (!grid_wall(index)) {
    let count = quantum.shape.nodes.x * quantum.shape.nodes.y;
    let potential = quantum.slice * medium[count + index];
    let delta = start_delta(index);
    h = quantum_h(p, start_source(), delta, potential);
  }
  third[2u * index] = h.x;
  third[2u * index + 1u] = h.y;
}

// Pass 2: the previous level from δ, dt Hδ (third) and dt H of it.
@compute @workgroup_size(8, 8)
fn quantum_start_previous(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= quantum.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * quantum.shape.nodes.x + id.x;
  var back = vec2f(0.0);
  if (!grid_wall(index)) {
    let count = quantum.shape.nodes.x * quantum.shape.nodes.y;
    let potential = quantum.slice * medium[count + index];
    let h = vec2f(third[2u * index], third[2u * index + 1u]);
    let hh = quantum_h(p, 2u, h, potential);
    let delta = start_delta(index);
    back = vec2f(delta.x - h.y - 0.5 * hh.x, delta.y + h.x - 0.5 * hh.y);
    if (pokes.count > 0u) {
      back += vec2f(previous[2u * index], previous[2u * index + 1u]);
    }
  }
  previous[2u * index] = back.x;
  previous[2u * index + 1u] = back.y;
}

// The initial packet from the packet params, in all three levels (0 at walls; the start passes then set the previous);
// on a fill of resampled-in nodes, rest (0).
@compute @workgroup_size(8, 8)
fn quantum_init(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= quantum.shape.nodes)) {
    return;
  }
  let index = id.y * quantum.shape.nodes.x + id.x;
  var level = vec2f(0.0);
  if (quantum.fill == 0u && !grid_wall(index)) {
    level = quantum_packet(vec2f(id.xy), vec2f(quantum.centreX, quantum.centreY) + f32(quantum.shape.band), quantum.width);
  }
  for (var k = 0u; k < 2u; k++) {
    current[2u * index + k] = level[k];
    previous[2u * index + k] = level[k];
    third[2u * index + k] = level[k];
  }
}

// A launched packet per item, with the params' momentum, added to the current level; wall nodes stay at rest.
@compute @workgroup_size(8, 8)
fn quantum_poke(@builtin(global_invocation_id) id: vec3u) {
  let index = id.y * quantum.shape.nodes.x + id.x;
  if (any(id.xy >= quantum.shape.nodes) || grid_wall(index)) {
    return;
  }
  let count = quantum.shape.nodes.x * quantum.shape.nodes.y;
  let add = poke_delta(index);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    if (item.w < 0.0) {
      let d = vec2f(id.xy) - item.xy;
      accumulators[count + index] += item.z * exp(-dot(d, d) / (2.0 * item.w * item.w));
      accumulators[2u * count + index] = 0.0;
    }
  }
  for (var k = 0u; k < 2u; k++) {
    current[2u * index + k] += add[k];
  }
  if (grid_runaway(current[2u * index]) || grid_runaway(current[2u * index + 1u])) {
    atomicOr(&status, 1u);
  }
}

// The published outputs at word `offset` of the shared `gridOutputs`, the extent's nodes only, in the row's order
// (gridOutputPlane in model/grid-field.ts): ψ interleaved (R, I), the previous and current levels' ψ mixed by the
// leftover slice fraction; then the hits; then the average density.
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
  let count = quantum.shape.nodes.x * quantum.shape.nodes.y;
  let psi = mix(
    vec2f(previous[2u * index], previous[2u * index + 1u]),
    vec2f(current[2u * index], current[2u * index + 1u]),
    output.blend,
  );
  let pair = output.offset + 2u * (id.y * extent.x + id.x);
  gridOutputs[pair] = psi.x;
  gridOutputs[pair + 1u] = psi.y;
  let at = id.y * extent.x + id.x;
  gridOutputs[output.offset + 2u * extent.x * extent.y + at] = accumulators[count + index];
  gridOutputs[output.offset + 3u * extent.x * extent.y + at] = accumulators[index];
}
