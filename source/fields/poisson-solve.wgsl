// The steady Poisson solve of a grid, -div(k grad phi) = rho with held nodes: conjugate gradients preconditioned with one
// aggregation multigrid V-cycle (fx-yhjro; runtime/poisson-solve.ts builds the entry list of a slice and the per-level
// entries, probes `.scratch/ui-v2/phase-1/wave-r44/fx-tcgex/pcg-*.mjs`). Composed after grid-common.wgsl.
//
// A slice restarts CG from the last slice's phi (the warm start) and runs the iterations the row sets. The state is
// 4 f32 per node in each of the runtime's three levels; only `current` comp 0 (the last phi) outlives the slice:
//   third:    0 phi, 1 r (residual, also the V-cycle's right side), 2 z (preconditioned residual, the V-cycle's phi), 3 p
//   previous: 0 A p, 1 face conductance to the right, 2 face conductance below, 3 coarse slot 0
//   current:  0 last phi (read once), 1 coarse slot 1, 2 coarse slot 2
// The coarse levels (halved by aggregating 2x2 nodes, ceil for odd sides, down to 8 nodes a side) live in the coarse
// slots: phi and right side in slot 0, the two face conductances in slot 1, the ground conductance in slot 2, each
// array after the last, level by level. Level 0 reads the fine arrays and the medium. `scalars` (the runtime's
// mean-square plane) holds the CG scalars and, from PS_PART, one partial sum per workgroup.
//
// Held nodes (a conductor, or a ground) are Dirichlet: they keep their potential, their residual and every CG vector
// are 0, and a face to one is conductance to ground on the coarse levels. With none held and reflecting or wrapping
// edges the problem is singular (Neumann): the mean of the source and of the solution is projected out.
//
// Medium planes, in the row's order: conductivity - 1, charge, conductor margin, ground margin.

struct Poisson {
  shape: GridShape,
  a: vec4f, // h², the conductor's potential
  b: vec4f,
  fill: u32,
}
@group(0) @binding(0) var<uniform> ps: Poisson;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
@group(0) @binding(6) var<storage, read_write> scalars: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const PS_HELD = 0u;
const PS_SUM_R = 1u;
const PS_SUM_Z = 2u;
const PS_SUM_PHI = 3u;
const PS_RZ = 4u;
const PS_PAP = 5u;
const PS_ALPHA = 6u;
const PS_BETA = 7u;
const PS_PART = 16u;

const A_PHI = 0u;
const A_F = 1u;
const A_CX = 2u;
const A_CY = 3u;
const A_G = 4u;

fn ps_n() -> u32 {
  return ps.shape.nodes.x * ps.shape.nodes.y;
}

fn ps_held(i: u32) -> bool {
  let n = ps_n();
  return medium[2u * n + i] > 0.0 || medium[3u * n + i] > 0.0;
}

fn ps_held_value(i: u32) -> f32 {
  return select(0.0, ps.a.y, medium[2u * ps_n() + i] > 0.0);
}

// Level L's node counts: the fine ones halved L times, rounding up.
fn lv_dim(L: u32) -> vec2u {
  return (ps.shape.nodes + vec2u((1u << L) - 1u)) >> vec2u(L);
}

fn lv_coarsest() -> u32 {
  var L = 0u;
  loop {
    let d = lv_dim(L);
    if (max(d.x, d.y) <= 8u) {
      break;
    }
    L++;
  }
  return L;
}

// Where level L starts in a coarse array (levels 1 to L - 1 come before it).
fn lv_offset(L: u32) -> u32 {
  var o = 0u;
  for (var l = 1u; l < L; l++) {
    let d = lv_dim(l);
    o += d.x * d.y;
  }
  return o;
}

fn cget(a: u32, e: u32) -> f32 {
  switch (a >> 1u) {
    case 0u: { return previous[4u * e + 3u]; }
    case 1u: { return current[4u * e + 1u]; }
    default: { return current[4u * e + 2u]; }
  }
}

fn cset(a: u32, e: u32, v: f32) {
  switch (a >> 1u) {
    case 0u: { previous[4u * e + 3u] = v; }
    case 1u: { current[4u * e + 1u] = v; }
    default: { current[4u * e + 2u] = v; }
  }
}

fn lv_at(L: u32, a: u32, idx: u32) -> u32 {
  return (a & 1u) * lv_offset(lv_coarsest() + 1u) + lv_offset(L) + idx;
}

fn lv_get(L: u32, a: u32, idx: u32) -> f32 {
  if (L == 0u) {
    switch (a) {
      case 0u: { return third[4u * idx + 2u]; }
      case 1u: { return third[4u * idx + 1u]; }
      case 2u: { return previous[4u * idx + 1u]; }
      case 3u: { return previous[4u * idx + 2u]; }
      default: { return 0.0; }
    }
  }
  return cget(a, lv_at(L, a, idx));
}

fn lv_set(L: u32, a: u32, idx: u32, v: f32) {
  if (L == 0u) {
    if (a == 0u) {
      third[4u * idx + 2u] = v;
    } else {
      third[4u * idx + 1u] = v;
    }
    return;
  }
  cset(a, lv_at(L, a, idx), v);
}

// The neighbour of p in a direction (0 left, 1 right, 2 up, 3 down) and the conductance of the face between: 0 where
// the face is absent (past a reflecting edge). A face is stored at its left or upper node.
struct Nb {
  c: f32,
  idx: u32,
}

fn lv_nb(L: u32, p: vec2i, dir: u32) -> Nb {
  let d = vec2i(lv_dim(L));
  var q = p;
  switch (dir) {
    case 0u: { q.x -= 1; }
    case 1u: { q.x += 1; }
    case 2u: { q.y -= 1; }
    default: { q.y += 1; }
  }
  if (q.x < 0 || q.x >= d.x || q.y < 0 || q.y >= d.y) {
    if (ps.shape.edges != 1u) {
      return Nb(0.0, 0u);
    }
    q = (q + d) % d;
  }
  let owner = select(p, q, (dir & 1u) == 0u);
  let o = u32(owner.y * d.x + owner.x);
  return Nb(lv_get(L, select(A_CY, A_CX, dir < 2u), o), u32(q.y * d.x + q.x));
}

fn lv_resid(L: u32, p: vec2i) -> f32 {
  let d = lv_dim(L);
  let i = u32(p.y) * d.x + u32(p.x);
  if (L == 0u && ps_held(i)) {
    return 0.0;
  }
  var diag = lv_get(L, A_G, i);
  var sum = 0.0;
  for (var dir = 0u; dir < 4u; dir++) {
    let nb = lv_nb(L, p, dir);
    diag += nb.c;
    sum += nb.c * lv_get(L, A_PHI, nb.idx);
  }
  return lv_get(L, A_F, i) - (diag * lv_get(L, A_PHI, i) - sum);
}

// One Gauss-Seidel update of a free node.
fn ps_relax(L: u32, x: u32, y: u32) {
  let d = lv_dim(L);
  let i = y * d.x + x;
  if (L == 0u && ps_held(i)) {
    return;
  }
  let p = vec2i(i32(x), i32(y));
  var diag = lv_get(L, A_G, i);
  var sum = 0.0;
  for (var dir = 0u; dir < 4u; dir++) {
    let nb = lv_nb(L, p, dir);
    diag += nb.c;
    sum += nb.c * lv_get(L, A_PHI, nb.idx);
  }
  if (diag > 0.0) {
    lv_set(L, A_PHI, i, (lv_get(L, A_F, i) + sum) / diag);
  }
}

fn ps_smooth(L: u32, color: u32, id: vec3u) {
  let d = lv_dim(L);
  if (any(id.xy >= d) || ((id.x + id.y) & 1u) != color) {
    return;
  }
  ps_relax(L, id.x, id.y);
}

// Level L + 1 from level L: Galerkin sums for piecewise-constant aggregates. Faces inside an aggregate cancel, the
// rest add, and on level 0 a face to a held node is conductance to ground instead.
fn ps_coarsen(L: u32, id: vec3u) {
  let cd = lv_dim(L + 1u);
  if (any(id.xy >= cd)) {
    return;
  }
  let fd = lv_dim(L);
  let x0 = 2u * id.x;
  let y0 = 2u * id.y;
  let xl = min(x0 + 1u, fd.x - 1u);
  let yl = min(y0 + 1u, fd.y - 1u);
  var g = 0.0;
  var sx = 0.0;
  var sy = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let x = x0 + (k & 1u);
    let y = y0 + (k >> 1u);
    if (x >= fd.x || y >= fd.y) {
      continue;
    }
    let i = y * fd.x + x;
    if (L == 0u && ps_held(i)) {
      continue;
    }
    let p = vec2i(i32(x), i32(y));
    g += lv_get(L, A_G, i);
    if (L == 0u) {
      for (var dir = 0u; dir < 4u; dir++) {
        let nb = lv_nb(L, p, dir);
        if (ps_held(nb.idx)) {
          g += nb.c;
        }
      }
    }
    let right = lv_nb(L, p, 1u);
    if (x == xl && !(L == 0u && ps_held(right.idx))) {
      sx += right.c;
    }
    let below = lv_nb(L, p, 3u);
    if (y == yl && !(L == 0u && ps_held(below.idx))) {
      sy += below.c;
    }
  }
  let ci = id.y * cd.x + id.x;
  lv_set(L + 1u, A_G, ci, g);
  lv_set(L + 1u, A_CX, ci, sx);
  lv_set(L + 1u, A_CY, ci, sy);
}

// Level L's residual summed over each aggregate is level L + 1's right side; its phi starts at 0.
fn ps_restrict(L: u32, id: vec3u) {
  let cd = lv_dim(L + 1u);
  if (any(id.xy >= cd)) {
    return;
  }
  let fd = lv_dim(L);
  var sum = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let x = 2u * id.x + (k & 1u);
    let y = 2u * id.y + (k >> 1u);
    if (x < fd.x && y < fd.y) {
      sum += lv_resid(L, vec2i(i32(x), i32(y)));
    }
  }
  let ci = id.y * cd.x + id.x;
  lv_set(L + 1u, A_F, ci, sum);
  lv_set(L + 1u, A_PHI, ci, 0.0);
}

fn ps_prolong(L: u32, id: vec3u) {
  let fd = lv_dim(L);
  if (any(id.xy >= fd)) {
    return;
  }
  let i = id.y * fd.x + id.x;
  if (L == 0u && ps_held(i)) {
    return;
  }
  let cd = lv_dim(L + 1u);
  let ci = (id.y >> 1u) * cd.x + (id.x >> 1u);
  lv_set(L, A_PHI, i, lv_get(L, A_PHI, i) + lv_get(L + 1u, A_PHI, ci));
}

// The coarsest level is at most 8 x 8 nodes: one workgroup relaxes it, a thread to a node.
fn ps_coarse(L: u32, li: u32, wg: vec3u) {
  if (wg.x != 0u || wg.y != 0u) {
    return;
  }
  let d = lv_dim(L);
  for (var sweep = 0u; sweep < 50u; sweep++) {
    for (var color = 0u; color < 2u; color++) {
      let x = li % 8u;
      let y = li / 8u;
      if (x < d.x && y < d.y && ((x + y) & 1u) == color) {
        ps_relax(L, x, y);
      }
      storageBarrier();
      workgroupBarrier();
    }
  }
}

// Conjugate gradients on the fine level.

fn ps_node(id: vec3u) -> u32 {
  return id.y * ps.shape.nodes.x + id.x;
}

fn ps_outside(id: vec3u) -> bool {
  return any(id.xy >= ps.shape.nodes);
}

// The face conductance between two nodes: the harmonic mean of their conductivities.
fn ps_face(a: f32, b: f32) -> f32 {
  return select(0.0, 2.0 * a * b / (a + b), a + b > 0.0);
}

// The start of a slice: phi from the last slice with held nodes at their potential, and the faces from the medium.
fn cg_begin(id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  third[4u * i] = select(current[4u * i], ps_held_value(i), ps_held(i));
  let nx = ps.shape.nodes.x;
  let ny = ps.shape.nodes.y;
  let wrap = ps.shape.edges == 1u;
  let k = 1.0 + medium[i];
  var cx = 0.0;
  var cy = 0.0;
  if (id.x + 1u < nx || wrap) {
    cx = ps_face(k, 1.0 + medium[id.y * nx + (id.x + 1u) % nx]);
  }
  if (id.y + 1u < ny || wrap) {
    cy = ps_face(k, 1.0 + medium[((id.y + 1u) % ny) * nx + id.x]);
  }
  previous[4u * i + 1u] = cx;
  previous[4u * i + 2u] = cy;
}

// Σ over the faces of the fine node at p of c (u_i - u_j), for the vector in component `comp` of `third`.
fn ps_apply(p: vec2i, comp: u32) -> f32 {
  let nx = ps.shape.nodes.x;
  let i = u32(p.y) * nx + u32(p.x);
  var sum = 0.0;
  for (var dir = 0u; dir < 4u; dir++) {
    let nb = lv_nb(0u, p, dir);
    sum += nb.c * (third[4u * i + comp] - third[4u * nb.idx + comp]);
  }
  return sum;
}

fn cg_residual(id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  third[4u * i + 1u] = select(
    ps.a.x * medium[ps_n() + i] - ps_apply(vec2i(id.xy), 0u),
    0.0,
    ps_held(i),
  );
}

fn cg_ap(id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  previous[4u * i] = select(ps_apply(vec2i(id.xy), 3u), 0.0, ps_held(i));
}

fn cg_axpy(id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  let a = scalars[PS_ALPHA];
  let phi = third[4u * i] + a * third[4u * i + 3u];
  third[4u * i] = phi;
  third[4u * i + 1u] -= a * previous[4u * i];
  if (grid_runaway(phi)) {
    atomicOr(&status, 1u);
  }
}

fn cg_update_p(id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  third[4u * i + 3u] = third[4u * i + 2u] + scalars[PS_BETA] * third[4u * i + 3u];
}

fn cg_copy_p(id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  third[4u * i + 3u] = third[4u * i + 2u];
}

fn cg_zero_z(id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  third[4u * ps_node(id) + 2u] = 0.0;
}

// With nothing held the problem is singular: subtract the mean of a vector (sum in scalars[slot]).
fn ps_shift(id: vec3u, comp: u32, slot: u32) {
  if (ps_outside(id) || scalars[PS_HELD] != 0.0) {
    return;
  }
  third[4u * ps_node(id) + comp] -= scalars[slot] / f32(ps_n());
}

// Sums: a workgroup adds its 64 nodes' values into one partial, one final workgroup adds the partials.

var<workgroup> ps_wsum: array<f32, 64>;

fn ps_reduce(value: f32, li: u32, wg: vec3u, nwg: vec3u) {
  ps_wsum[li] = value;
  workgroupBarrier();
  for (var s = 32u; s > 0u; s >>= 1u) {
    if (li < s) {
      ps_wsum[li] += ps_wsum[li + s];
    }
    workgroupBarrier();
  }
  if (li == 0u) {
    scalars[PS_PART + wg.y * nwg.x + wg.x] = ps_wsum[0];
  }
}

// The sum of the partials, in every thread of workgroup (0, 0) (the others return false).
fn ps_total(li: u32, wg: vec3u, nwg: vec3u) -> bool {
  if (wg.x != 0u || wg.y != 0u) {
    return false;
  }
  var sum = 0.0;
  for (var g = li; g < nwg.x * nwg.y; g += 64u) {
    sum += scalars[PS_PART + g];
  }
  ps_wsum[li] = sum;
  workgroupBarrier();
  for (var s = 32u; s > 0u; s >>= 1u) {
    if (li < s) {
      ps_wsum[li] += ps_wsum[li + s];
    }
    workgroupBarrier();
  }
  return true;
}

// The value a node adds to a sum, 0 outside the grid.
fn ps_term(id: vec3u, kind: u32) -> f32 {
  if (ps_outside(id)) {
    return 0.0;
  }
  let i = ps_node(id);
  switch (kind) {
    case 0u: { return select(0.0, 1.0, ps_held(i)); }
    case 1u: { return third[4u * i + 1u]; }
    case 2u: { return third[4u * i + 2u]; }
    case 3u: { return third[4u * i]; }
    case 4u: { return third[4u * i + 1u] * third[4u * i + 2u]; }
    default: { return third[4u * i + 3u] * previous[4u * i]; }
  }
}
