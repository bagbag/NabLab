// Particles in grid solvers (fx-qbfee, docs/field-experiments.md#grid-particles). Positions are in node units of the
// grid's lattice, 0..nodes-1 per axis, so a row's kernels share the nodes' indexing. Group 2: group 0 is the row's
// state and group 1 its output pass. Two storage buffers: a stage holds 8 in Firefox and the row's group 0 takes six.
// `speed` bounds a particle's speed: the momentum deposits scale by it, so the i32 accumulators hold up to 2^15
// particles' worth per node. `map` is the remap of a moved lattice (gp_remap).
struct GpParams { nodes: vec2u, count: u32, speed: f32, map: vec4f, }
@group(2) @binding(0) var<uniform> gp: GpParams;
// Two vec4f per particle: position and velocity, then a force for the row to keep between passes (xy).
@group(2) @binding(1) var<storage, read_write> gp_particles: array<vec4f>;
// One u32 buffer, a table after another: the per-cell counts (the scatter cursors after the scan), the per-cell start
// slots with one more entry ending the last cell, the particle indices ordered by cell, then three channels per node
// of fixed-point deposits (i32 as u32: WGSL has no float atomics; weight, weight·vx/speed, weight·vy/speed) and the
// same resolved to f32 bits (weight, weight·vx, weight·vy).
@group(2) @binding(2) var<storage, read_write> gp_data: array<atomic<u32>>;

const GP_ONE = 65536.0;

fn gp_cells() -> u32 { return gp.nodes.x * gp.nodes.y; }
fn gp_starts_at() -> u32 { return gp_cells(); }
fn gp_sorted_at() -> u32 { return 2u * gp_cells() + 1u; }
fn gp_acc_at() -> u32 { return gp_sorted_at() + gp.count; }
fn gp_field_at() -> u32 { return gp_acc_at() + 3u * gp_cells(); }
/** A resolved deposit channel of a node: 3·node + 0 weight, 1 weight·vx, 2 weight·vy. */
fn gp_field(channel: u32) -> f32 { return bitcast<f32>(atomicLoad(&gp_data[gp_field_at() + channel])); }
fn gp_get(i: u32) -> vec4f { return gp_particles[2u * i]; }
fn gp_set(i: u32, p: vec4f) { gp_particles[2u * i] = p; }
fn gp_force_get(i: u32) -> vec2f { return gp_particles[2u * i + 1u].xy; }
fn gp_force_set(i: u32, f: vec2f) { gp_particles[2u * i + 1u] = vec4f(f, 0.0, 0.0); }

/** The cell of a position: its node's, floor of the position clamped onto the lattice. */
fn gp_cell(p: vec2f) -> vec2u {
  return vec2u(clamp(vec2i(floor(p)), vec2i(0), vec2i(gp.nodes) - 1));
}

fn gp_cell_index(cell: vec2u) -> u32 { return cell.y * gp.nodes.x + cell.x; }

/** The sorted slots of a cell, as [begin, end). A neighbour loop visits the 3x3 cells around gp_cell(p). */
fn gp_range(index: u32) -> vec2u {
  let at = gp_starts_at() + index;
  return vec2u(atomicLoad(&gp_data[at]), atomicLoad(&gp_data[at + 1u]));
}

/** The particle index in a sorted slot. */
fn gp_sorted(slot: u32) -> u32 { return atomicLoad(&gp_data[gp_sorted_at() + slot]); }

@compute @workgroup_size(256)
fn gp_sort_clear(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < gp_cells()) { atomicStore(&gp_data[id.x], 0u); }
}

@compute @workgroup_size(64)
fn gp_bin(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count) { return; }
  atomicAdd(&gp_data[gp_cell_index(gp_cell(gp_get(id.x).xy))], 1u);
}

var<workgroup> gp_sums: array<u32, 256>;

// Exclusive prefix sum of the counts into the start slots by one workgroup: each thread sums a run of cells, the runs'
// totals scan in shared memory, each thread writes its run. Resets the counts to the scatter cursors.
@compute @workgroup_size(256)
fn gp_scan(@builtin(local_invocation_index) t: u32) {
  let cells = gp_cells();
  let run = (cells + 255u) / 256u;
  let lo = min(t * run, cells);
  let hi = min(lo + run, cells);
  var total = 0u;
  for (var i = lo; i < hi; i++) { total += atomicLoad(&gp_data[i]); }
  gp_sums[t] = total;
  workgroupBarrier();
  for (var d = 1u; d < 256u; d <<= 1u) {
    var before = 0u;
    if (t >= d) { before = gp_sums[t - d]; }
    workgroupBarrier();
    gp_sums[t] += before;
    workgroupBarrier();
  }
  var start = gp_sums[t] - total;
  for (var i = lo; i < hi; i++) {
    atomicStore(&gp_data[cells + i], start);
    start += atomicLoad(&gp_data[i]);
    atomicStore(&gp_data[i], 0u);
  }
  if (t == 255u) { atomicStore(&gp_data[2u * cells], gp_sums[255]); }
}

@compute @workgroup_size(64)
fn gp_scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count) { return; }
  let cell = gp_cell_index(gp_cell(gp_get(id.x).xy));
  let slot = atomicLoad(&gp_data[gp_starts_at() + cell]) + atomicAdd(&gp_data[cell], 1u);
  atomicStore(&gp_data[gp_sorted_at() + slot], id.x);
}

@compute @workgroup_size(256)
fn gp_deposit_clear(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < gp_cells() * 3u) { atomicStore(&gp_data[gp_acc_at() + id.x], 0u); }
}

// Cloud-in-cell onto the four nodes around the position. The weight channel's fourth corner takes the remainder of
// 2^16, so a particle deposits exactly one unit whatever the rounding.
@compute @workgroup_size(64)
fn gp_deposit(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count) { return; }
  let particle = gp_get(id.x);
  let top = vec2f(gp.nodes) - 1.0;
  let p = clamp(particle.xy, vec2f(0.0), top);
  let base = min(vec2u(floor(p)), gp.nodes - 2u);
  let t = p - vec2f(base);
  var w = array<f32, 4>((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y);
  var rest = i32(GP_ONE);
  for (var k = 0u; k < 4u; k++) {
    let node = gp_cell_index(base + vec2u(k & 1u, k >> 1u));
    var share = rest;
    if (k < 3u) {
      share = i32(round(w[k] * GP_ONE));
      rest -= share;
    }
    let at = gp_acc_at() + node * 3u;
    atomicAdd(&gp_data[at], bitcast<u32>(share));
    atomicAdd(&gp_data[at + 1u], bitcast<u32>(i32(round(w[k] * particle.z / gp.speed * GP_ONE))));
    atomicAdd(&gp_data[at + 2u], bitcast<u32>(i32(round(w[k] * particle.w / gp.speed * GP_ONE))));
  }
}

@compute @workgroup_size(256)
fn gp_resolve(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < gp_cells() * 3u) {
    let sum = f32(bitcast<i32>(atomicLoad(&gp_data[gp_acc_at() + id.x])));
    atomicStore(&gp_data[gp_field_at() + id.x], bitcast<u32>(sum / GP_ONE * select(gp.speed, 1.0, id.x % 3u == 0u)));
  }
}

// The positions of a lattice that moved, read as the old lattice's: node x is the old node map.xy·x + map.zw.
@compute @workgroup_size(64)
fn gp_remap(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count) { return; }
  let p = gp_get(id.x);
  gp_set(id.x, vec4f(clamp((p.xy - gp.map.zw) / gp.map.xy, vec2f(0.0), vec2f(gp.nodes) - 1.0), p.zw));
}
