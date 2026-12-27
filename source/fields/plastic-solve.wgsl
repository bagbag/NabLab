// A flat elastic body at rest under two loads at once (runtime/plastic-solve.ts): conjugate gradients, each round made
// better by one V-cycle over grids of half the cells and half again. `xy` of a node's numbers belongs to the first load
// and `zw` to the second. Lengths are cells, the stiffness is 1.
struct Op {
  size: vec2u,   // cells of this grid
  at: u32,       // its first node among those of all grids
  cells: u32,    // its first cell
  blocks: u32,   // its first matrix; the two finest grids have none
  level: u32,
  from_plane: u32,
  to_plane: u32,
  near: vec2u,   // the grid beside it that the pass reads: cells
  near_at: u32,
  near_cells: u32,
  near_blocks: u32,
  near_plane: u32,
  keep: f32,     // shares of the last step and of the new one
  step: f32,
  start: vec2u,  // the first node or cell of the box that holds the body, and the groups that cover it
  groups: vec2u,
}
@group(0) @binding(0) var<uniform> op: Op;
/** How much of a cell is there, and how firmly the bench holds it: along x, across, along y. */
@group(0) @binding(1) var<storage, read_write> cells: array<vec4f>;
/** 8 x 8 numbers a cell, from the third grid on. */
@group(0) @binding(2) var<storage, read_write> blocks: array<f32>;
/** Undoes a node's own stiffness; w is 0 where there is nothing. */
@group(0) @binding(3) var<storage, read_write> undo: array<vec4f>;
/** Four planes over the nodes of all grids: what is asked (B), two of answers and the last step (D). */
@group(0) @binding(4) var<storage, read_write> work: array<vec4f>;
/** Four planes over the finest nodes: the shift, the direction, its pull and the load. */
@group(0) @binding(5) var<storage, read_write> outer: array<vec4f>;
/** `NUMBERS` single ones (see runtime/plastic-solve.ts), then sums of groups. */
@group(0) @binding(6) var<storage, read_write> sums: array<vec4f>;

const ASKED = 0u;
const LAST = 3u;

fn node(p: vec2u) -> u32 { return p.y * (op.size.x + 1u) + p.x; }
fn hold_of(cell: vec4f) -> vec4f { return 0.25 * cell.yzzw; }
fn times(m: vec4f, v: vec4f) -> vec4f { return vec4f(dot(m.xy, v.xy), dot(m.zw, v.xy), dot(m.xy, v.zw), dot(m.zw, v.zw)); }
/** What corner `k` of a cell pulls with when its corner `b` moves: xx, xy, yx, yy. */
fn block(at: u32, k: u32, b: u32) -> vec4f {
  let i = at + 16u * k + 2u * b;
  return vec4f(blocks[i], blocks[i + 1u], blocks[i + 8u], blocks[i + 9u]);
}
fn value(outside: bool, plane: u32, i: u32) -> vec4f {
  if (outside) { return outer[plane * FINE + i]; }
  return work[plane * NODES + op.at + i];
}
/** The cell to the lower left of a node. */
fn cell_below(p: vec2u) -> vec4f {
  if (any(p == vec2u(0u)) || any(p > op.size)) { return vec4f(0.0); }
  return cells[op.cells + (p.y - 1u) * op.size.x + p.x - 1u];
}
/** What the body pulls back with at node `p`, shifted as `plane` says. */
fn pull(p: vec2u, outside: bool, plane: u32) -> vec4f {
  let i = node(p);
  let own = value(outside, plane, i);
  if (op.level < 2u) {
    let up = op.size.x + 1u;
    let a = cell_below(p);
    let b = cell_below(p + vec2u(1u, 0u));
    let c = cell_below(p + vec2u(0u, 1u));
    let d = cell_below(p + vec2u(1u, 1u));
    // Differences, so that a shift of everything pulls on nothing: rounding would act as a spring. A neighbour outside
    // the grid has only empty cells to it.
    return times(a.x * STIFF[12], value(outside, plane, i - up - 1u) - own)
      + times(a.x * STIFF[13] + b.x * STIFF[8], value(outside, plane, i - up) - own)
      + times(b.x * STIFF[9], value(outside, plane, i - up + 1u) - own)
      + times(a.x * STIFF[14] + c.x * STIFF[4], value(outside, plane, i - 1u) - own)
      + times(b.x * STIFF[11] + d.x * STIFF[1], value(outside, plane, i + 1u) - own)
      + times(c.x * STIFF[6], value(outside, plane, i + up - 1u) - own)
      + times(c.x * STIFF[7] + d.x * STIFF[2], value(outside, plane, i + up) - own)
      + times(d.x * STIFF[3], value(outside, plane, i + up + 1u) - own)
      + times(hold_of(a + b + c + d), own);
  }
  var sum = vec4f(0.0);
  for (var q = 0u; q < 4u; q++) {
    // The cell to the lower left first; the node is its corner k.
    let c = p + vec2u(q & 1u, q >> 1u);
    if (any(c == vec2u(0u)) || any(c > op.size)) { continue; }
    let low = c - 1u;
    let k = 3u - q;
    let at = op.blocks + 64u * (low.y * op.size.x + low.x);
    if (blocks[at] == 0.0) { continue; }
    for (var b = 0u; b < 4u; b++) { sum += times(block(at, k, b), value(outside, plane, node(low + vec2u(b & 1u, b >> 1u)))); }
  }
  return sum;
}
fn alive(i: u32) -> bool { return undo[op.at + i].w > 0.0; }
fn softened(i: u32, r: vec4f) -> vec4f { return times(undo[op.at + i].xyyz, r); }

/** The second grid: a cell is the mean of four, held as they are together. */
@compute @workgroup_size(8, 8) fn mean(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id >= op.size)) { return; }
  var sum = vec4f(0.0);
  for (var q = 0u; q < 4u; q++) {
    let c = 2u * id + vec2u(q & 1u, q >> 1u);
    sum += cells[op.near_cells + c.y * op.near.x + c.x] * vec4f(0.25, 1.0, 1.0, 1.0);
  }
  cells[op.cells + id.y * op.size.x + id.x] = sum;
}
/** A matrix of a coarser grid: what the four cells inside do when their corners move as the coarse ones say. */
@compute @workgroup_size(4, 4) fn coarsen(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id >= op.size)) { return; }
  var made: array<vec4f, 16>;
  for (var q = 0u; q < 4u; q++) {
    let half = vec2u(q & 1u, q >> 1u);
    let c = 2u * id + half;
    let e = c.y * op.near.x + c.x;
    let from_cells = op.level == 2u;
    let cell = cells[op.near_cells + select(0u, e, from_cells)];
    let at = op.near_blocks + 64u * e;
    if (select(blocks[at] == 0.0, cell.x == 0.0, from_cells)) { continue; }
    var weights: array<vec4f, 4>;
    for (var p = 0u; p < 4u; p++) {
      let t = 0.5 * vec2f(half + vec2u(p & 1u, p >> 1u));
      weights[p] = vec4f((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y);
    }
    for (var k = 0u; k < 4u; k++) {
      var row: array<vec4f, 4>;
      for (var b = 0u; b < 4u; b++) {
        var m: vec4f;
        if (from_cells) {
          m = cell.x * STIFF[4u * k + b];
          if (b == k) { m += hold_of(cell); }
        } else {
          m = block(at, k, b);
        }
        for (var big = 0u; big < 4u; big++) { row[big] += weights[b][big] * m; }
      }
      for (var big = 0u; big < 16u; big++) { made[big] += weights[k][big >> 2u] * row[big & 3u]; }
    }
  }
  let to = op.blocks + 64u * (id.y * op.size.x + id.x);
  for (var k = 0u; k < 4u; k++) {
    for (var b = 0u; b < 4u; b++) {
      let i = to + 16u * k + 2u * b;
      let m = made[4u * k + b];
      blocks[i] = m.x;
      blocks[i + 1u] = m.y;
      blocks[i + 8u] = m.z;
      blocks[i + 9u] = m.w;
    }
  }
}
@compute @workgroup_size(8, 8) fn own(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  var m = vec4f(0.0);
  for (var q = 0u; q < 4u; q++) {
    let c = id + vec2u(q & 1u, q >> 1u);
    if (any(c == vec2u(0u)) || any(c > op.size)) { continue; }
    let e = (c.y - 1u) * op.size.x + c.x - 1u;
    let k = 3u - q;
    if (op.level < 2u) {
      let cell = cells[op.cells + e];
      m += cell.x * STIFF[5u * k] + hold_of(cell);
    } else {
      m += block(op.blocks + 64u * e, k, k);
    }
  }
  let det = m.x * m.w - m.y * m.y;
  let there = det > 1e-9 * m.x * m.w && m.x > 0.0;
  undo[op.at + node(id)] = select(vec4f(0.0), vec4f(vec3f(m.w, -m.y, m.x) / det, 1.0), there);
}

/** The first step of a smoothing that starts from nothing. */
@compute @workgroup_size(8, 8) fn begin(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  let d = op.step * softened(i, work[ASKED * NODES + op.at + i]);
  work[LAST * NODES + op.at + i] = d;
  work[op.to_plane * NODES + op.at + i] = d;
}
/** One more step (Chebyshev), from one plane of answers to the other. */
@compute @workgroup_size(8, 8) fn sweep(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  if (!alive(i)) { return; }
  let r = work[ASKED * NODES + op.at + i] - pull(id, false, op.from_plane);
  let d = op.keep * work[LAST * NODES + op.at + i] + op.step * softened(i, r);
  work[LAST * NODES + op.at + i] = d;
  work[op.to_plane * NODES + op.at + i] = work[op.from_plane * NODES + op.at + i] + d;
}
var<workgroup> bottom_answer: array<vec4f, BOTTOM_NODES>;
/** The coarsest grid at once: `begin` and all its sweeps, on numbers that stay within the group. */
@compute @workgroup_size(BOTTOM_NODES) fn bottom(@builtin(local_invocation_index) l: u32) {
  let p = vec2u(l % (op.size.x + 1u), l / (op.size.x + 1u));
  let i = op.at + l;
  let there = p.y <= op.size.y && alive(l);
  var asked = vec4f(0.0);
  if (there) { asked = work[ASKED * NODES + i]; }
  var last = op.step * softened(l, asked);
  bottom_answer[l] = select(vec4f(0.0), last, there);
  for (var s = 0u; s < BOTTOM_SWEEPS; s++) {
    workgroupBarrier();
    if (there) {
      var left = asked;
      for (var q = 0u; q < 4u; q++) {
        let c = p + vec2u(q & 1u, q >> 1u);
        if (any(c == vec2u(0u)) || any(c > op.size)) { continue; }
        let low = c - 1u;
        let at = op.blocks + 64u * (low.y * op.size.x + low.x);
        for (var b = 0u; b < 4u; b++) { left -= times(block(at, 3u - q, b), bottom_answer[node(low + vec2u(b & 1u, b >> 1u))]); }
      }
      last = BOTTOM[s].x * last + BOTTOM[s].y * softened(l, left);
    }
    workgroupBarrier();
    if (there) { bottom_answer[l] += last; }
  }
  if (there) { work[op.to_plane * NODES + i] = bottom_answer[l]; }
}
/** What the answer leaves over, in place of the last step. */
@compute @workgroup_size(8, 8) fn rest(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  if (!alive(i)) { return; }
  work[LAST * NODES + op.at + i] = work[ASKED * NODES + op.at + i] - pull(id, false, op.from_plane);
}
/** Asks a coarser grid for what the finer one has left over. */
@compute @workgroup_size(8, 8) fn down(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  var sum = vec4f(0.0);
  for (var j = -1; j < 2; j++) {
    for (var i = -1; i < 2; i++) {
      let p = 2 * vec2i(id) + vec2i(i, j);
      if (any(p < vec2i(0)) || any(p > vec2i(op.near))) { continue; }
      let from_node = op.near_at + u32(p.y) * (op.near.x + 1u) + u32(p.x);
      sum += (1.0 - 0.5 * abs(f32(i))) * (1.0 - 0.5 * abs(f32(j))) * work[LAST * NODES + from_node];
    }
  }
  work[ASKED * NODES + op.at + node(id)] = sum;
}
/** Adds a coarser grid's answer. */
@compute @workgroup_size(8, 8) fn up(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  if (!alive(i)) { return; }
  var sum = vec4f(0.0);
  for (var q = 0u; q < 4u; q++) {
    let c = (id + vec2u(q & 1u, q >> 1u)) / 2u;
    sum += 0.25 * work[op.near_plane * NODES + op.near_at + c.y * (op.near.x + 1u) + c.x];
  }
  work[op.to_plane * NODES + op.at + i] += sum;
}

const SHIFT = 0u;
const WAY = 1u;
const PULLED = 2u;
const LOAD = 3u;
/** Single numbers in `sums`: r·z, the share of the old direction, the way along the new one. */
const GAIN = 0u;
const TURN = 1u;
const STEP = 2u;

/** What the shift so far does with the loads, and with its own pull: rows are the shift's two, columns the other's. */
const MET = 10u;
/** The pull of the shift so far. */
@compute @workgroup_size(8, 8) fn lay(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  outer[PULLED * FINE + i] = select(vec4f(0.0), pull(id, true, SHIFT), alive(i));
}
@compute @workgroup_size(16, 16) fn sum_met(@builtin(global_invocation_id) given: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) g: vec3u) {
  part[l] = vec4f(0.0);
  let id = given.xy + op.start;
  if (all(id <= op.size)) {
    let i = node(id);
    let a = outer[SHIFT * FINE + i];
    let b = outer[op.from_plane * FINE + i];
    part[l] = vec4f(dot(a.xy, b.xy), dot(a.xy, b.zw), dot(a.zw, b.xy), dot(a.zw, b.zw));
  }
  fold(l);
  if (l == 0u) { sums[NUMBERS + g.y * op.groups.x + g.x] = part[0]; }
}
@compute @workgroup_size(256) fn total_met(@builtin(local_invocation_index) l: u32) {
  total(l);
  if (l == 0u) { sums[MET + op.to_plane] = part[0]; }
}
/** The mix of the two shifts so far that comes nearest to rest: a piece on its last bridge swings much wider after a cut. */
@compute @workgroup_size(8, 8) fn mix_shifts(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let f = sums[MET];
  let r = sums[MET + 1u];
  let m = 0.5 * (r.y + r.z);
  let det = r.x * r.w - m * m;
  if (!(det > 1e-6 * r.x * r.w)) { return; }
  let i = node(id);
  let u = outer[SHIFT * FINE + i];
  outer[SHIFT * FINE + i] = vec4f((r.w * f.x - m * f.z) * u.xy + (r.x * f.z - m * f.x) * u.zw, (r.w * f.y - m * f.w) * u.xy + (r.x * f.w - m * f.y) * u.zw) / det;
}
/** What the load asks beyond what the shift so far answers. */
@compute @workgroup_size(8, 8) fn resume(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  outer[WAY * FINE + i] = vec4f(0.0);
  // A node that a crack has emptied keeps what it had, and the sums run over all nodes.
  outer[PULLED * FINE + i] = vec4f(0.0);
  work[ASKED * NODES + i] = select(vec4f(0.0), outer[LOAD * FINE + i] - pull(id, true, SHIFT), alive(i));
  sums[GAIN] = vec4f(0.0);
}
@compute @workgroup_size(8, 8) fn turn(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  outer[WAY * FINE + i] = work[op.from_plane * NODES + i] + sums[TURN].xxyy * outer[WAY * FINE + i];
}
@compute @workgroup_size(8, 8) fn try_way(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  if (!alive(i)) { return; }
  outer[PULLED * FINE + i] = pull(id, true, WAY);
}
@compute @workgroup_size(8, 8) fn advance(@builtin(global_invocation_id) given: vec3u) {
  let id = given.xy + op.start;
  if (any(id > op.size)) { return; }
  let i = node(id);
  if (!alive(i)) { return; }
  let by = sums[STEP].xxyy;
  outer[SHIFT * FINE + i] += by * outer[WAY * FINE + i];
  work[ASKED * NODES + i] -= by * outer[PULLED * FINE + i];
}

var<workgroup> part: array<vec4f, 256>;
/** Folds what each of a group's nodes brought. */
fn fold(l: u32) {
  for (var width = 128u; width > 0u; width /= 2u) {
    workgroupBarrier();
    if (l < width) { part[l] += part[l + width]; }
  }
  workgroupBarrier();
}
@compute @workgroup_size(16, 16) fn sum_gain(@builtin(global_invocation_id) given: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) g: vec3u) {
  part[l] = vec4f(0.0);
  let id = given.xy + op.start;
  if (all(id <= op.size)) {
    let i = node(id);
    let v = work[ASKED * NODES + i] * work[op.from_plane * NODES + i];
    part[l] = vec4f(v.x + v.y, v.z + v.w, 0.0, 0.0);
  }
  fold(l);
  if (l == 0u) { sums[NUMBERS + g.y * op.groups.x + g.x] = part[0]; }
}
@compute @workgroup_size(16, 16) fn sum_way(@builtin(global_invocation_id) given: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) g: vec3u) {
  part[l] = vec4f(0.0);
  let id = given.xy + op.start;
  if (all(id <= op.size)) {
    let i = node(id);
    let v = outer[WAY * FINE + i] * outer[PULLED * FINE + i];
    part[l] = vec4f(v.x + v.y, v.z + v.w, 0.0, 0.0);
  }
  fold(l);
  if (l == 0u) { sums[NUMBERS + g.y * op.groups.x + g.x] = part[0]; }
}
fn total(l: u32) {
  let groups = op.groups.x * op.groups.y;
  var s = vec4f(0.0);
  for (var k = l; k < groups; k += 256u) { s += sums[NUMBERS + k]; }
  part[l] = s;
  fold(l);
}
@compute @workgroup_size(256) fn total_gain(@builtin(local_invocation_index) l: u32) {
  total(l);
  if (l == 0u) {
    let gain = part[0].xy;
    let old = sums[GAIN].xy;
    sums[TURN] = vec4f(select(vec2f(0.0), gain / max(old, vec2f(1e-30)), old > vec2f(0.0)), 0.0, 0.0);
    sums[GAIN] = vec4f(gain, 0.0, 0.0);
  }
}
@compute @workgroup_size(256) fn total_way(@builtin(local_invocation_index) l: u32) {
  total(l);
  if (l == 0u) {
    let asked = part[0].xy;
    sums[STEP] = vec4f(select(vec2f(0.0), sums[GAIN].xy / max(asked, vec2f(1e-30)), asked > vec2f(1e-30)), 0.0, 0.0);
  }
}
