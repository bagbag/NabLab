// The magnet table's iron (runtime/grid-solvers/magnets.ts). The magnets' own potential is a formula
// (fields/magnet-table.wgsl); the grid holds only what the iron adds, A, from
//   -div(1/mu grad A) = div((1/mu - 1) grad A_magnets),
// solved by fields/poisson-solve.wgsl, composed before this file. Without iron the right side is 0, and so is A.
// The open band's cells grow outwards, so the edge, where A is held at 0, lies about 0.5 table units off the sheet.
//
// Beside metal strips the row `brake` runs the same solve, one backward step in time with kappa = mu0 * conductivity:
//   ... + kappa d/dt (A + A_magnets) = ...
// so that a moving magnet drives the current J = -kappa d/dt (A + A_magnets) in them, and J pushes back on it.
//
// `scalars` planes: 0 the solve's sums, then the pushes; 1 the depth inside iron (negative outside); 2 the magnets'
// potential; and with metal 3 kappa h²/dt during the solve and J after it, 4 A + A_magnets a step ago.

struct MagnetGrid {
  shape: GridShape,
  a: vec4f,
  b: vec4f,
  fill: u32,
}
@group(0) @binding(0) var<uniform> ps: MagnetGrid;
@group(0) @binding(8) var<storage, read> magnets: MagnetTable;

const MAGNET_GROWTH = 1.15;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

// Table units a cell.
fn mg_cell() -> f32 {
  return 2.0 / f32(ps.shape.nodes.y - 2u * ps.shape.band);
}

fn mg_place(p: vec2f) -> vec2f {
  return (p - 0.5 * (vec2f(ps.shape.nodes) - 1.0)) * mg_cell();
}

fn mg_iron_depth(p: vec2f) -> f32 {
  var depth = -1e3;
  for (var i = 0u; i < magnets.count; i++) {
    let piece = magnets.pieces[i];
    let q = magnet_local(piece, p);
    if (piece.kind == PIECE_DISC) {
      depth = max(depth, piece.half.x - length(q));
    } else if (piece.kind == PIECE_BAR) {
      let d = abs(q) - piece.half;
      depth = max(depth, -length(max(d, vec2f(0.0))) - min(max(d.x, d.y), 0.0));
    }
  }
  return depth;
}

@compute @workgroup_size(8, 8)
fn magnets_prepare(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= ps.shape.nodes)) {
    return;
  }
  let p = mg_place(vec2f(id.xy));
  let i = id.y * ps.shape.nodes.x + id.x;
  scalars[ps_n() + i] = mg_iron_depth(p);
  scalars[2u * ps_n() + i] = magnets_potential(p);
  if (magnets.metal != 0.0) {
    scalars[3u * ps_n() + i] = select(0.0, mg_metal(p) * mg_cell() * mg_cell() / magnets.seconds, magnets.seconds > 0.0);
  }
}

@compute @workgroup_size(8, 8)
fn magnets_poke(@builtin(global_invocation_id) id: vec3u) {
}

// The share of a cell that conducts, times how well.
fn mg_metal(p: vec2f) -> f32 {
  var sum = 0.0;
  for (var i = 0u; i < magnets.count; i++) {
    let piece = magnets.pieces[i];
    if (piece.kind >= PIECE_PLASTIC) {
      let cover = clamp((piece.half - abs(magnet_local(piece, p))) / mg_cell() + 0.5, vec2f(0.0), vec2f(1.0));
      sum += piece.strength * cover.x * cover.y;
    }
  }
  return sum;
}

fn ps_ground(i: u32) -> f32 {
  if (magnets.metal == 0.0) {
    return 0.0;
  }
  return scalars[3u * ps_n() + i];
}

fn ps_held(i: u32) -> bool {
  let n = ps.shape.nodes;
  let x = i % n.x;
  let y = i / n.x;
  return (magnets.permeability <= 1.0 && magnets.metal == 0.0) || x == 0u || y == 0u || x == n.x - 1u || y == n.y - 1u;
}

fn ps_held_value(i: u32) -> f32 {
  return 0.0;
}

fn mg_depth(p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), vec2i(ps.shape.nodes) - 1);
  return scalars[ps_n() + u32(q.y) * ps.shape.nodes.x + u32(q.x)];
}

// 1/mu averaged along a line between two depths, a part of which lies in iron.
fn mg_line(a: f32, b: f32) -> f32 {
  let hi = max(a, b);
  let lo = min(a, b);
  let inside = select(select(hi / max(hi - lo, 1e-12), 1.0, lo >= 0.0), 0.0, hi <= 0.0);
  return 1.0 / (1.0 + inside * (magnets.permeability - 1.0));
}

// The conductance of the face from p along e: the mean over four lines across its width, so slanted iron has no steps.
fn mg_face(p: vec2i, e: vec2i) -> f32 {
  let s = e.yx;
  let a = mg_depth(p);
  let b = mg_depth(p + e);
  let a0 = mg_depth(p - s);
  let a1 = mg_depth(p + s);
  let b0 = mg_depth(p + e - s);
  let b1 = mg_depth(p + e + s);
  if (max(max(max(a0, a1), max(b0, b1)), max(a, b)) <= 0.0) {
    return 1.0;
  }
  var sum = 0.0;
  for (var k = 0; k < 4; k++) {
    let t = (f32(k) - 1.5) * 0.25;
    sum += mg_line(mix(a, select(a0, a1, t > 0.0), abs(t)), mix(b, select(b0, b1, t > 0.0), abs(t)));
  }
  return 0.25 * sum;
}

// A cell's width against one on the sheet.
fn mg_width(i: i32, n: u32) -> f32 {
  let band = i32(ps.shape.band);
  return pow(MAGNET_GROWTH, f32(max(0, max(band - i, i - (i32(n) - 1 - band)))));
}

fn ps_faces(p: vec2i) -> vec2f {
  let n = ps.shape.nodes;
  let x = mg_width(p.x, n.x);
  let y = mg_width(p.y, n.y);
  var faces = vec2f(0.0);
  if (p.x + 1 < i32(n.x)) {
    faces.x = 2.0 * y / (x + mg_width(p.x + 1, n.x)) * mg_face(p, vec2i(1, 0));
  }
  if (p.y + 1 < i32(n.y)) {
    faces.y = 2.0 * x / (y + mg_width(p.y + 1, n.y)) * mg_face(p, vec2i(0, 1));
  }
  return faces;
}

// Iron lies on the sheet, so the band has no source.
fn ps_source(p: vec2i) -> f32 {
  let n = vec2i(ps.shape.nodes);
  let band = i32(ps.shape.band);
  if (any(p <= vec2i(band)) || any(p >= n - 1 - band)) {
    return 0.0;
  }
  let i = p.y * n.x + p.x;
  let o = 2 * n.x * n.y;
  let a = scalars[o + i];
  var metal = 0.0;
  if (magnets.metal != 0.0) {
    metal = scalars[o + n.x * n.y + i] * (scalars[o + 2 * n.x * n.y + i] - a);
  }
  return metal + (previous[4 * i + 1] - 1.0) * (scalars[o + i + 1] - a) +
    (previous[4 * (i - 1) + 1] - 1.0) * (scalars[o + i - 1] - a) +
    (previous[4 * i + 2] - 1.0) * (scalars[o + i + n.x] - a) +
    (previous[4 * (i - n.x) + 2] - 1.0) * (scalars[o + i - n.x] - a);
}

// The current in each cell after the solve, and what it does to the first eight pieces: each magnet's own field pulls on
// it with J x B, and the magnet gets the opposite. `scalars` holds the sums from PS_PART on, x and y a piece.
const MG_PUSHED = 8u;
var<workgroup> mg_push: array<array<vec2f, 8>, 64>;

fn mg_push_sum(li: u32) {
  workgroupBarrier();
  for (var s = 32u; s > 0u; s >>= 1u) {
    if (li < s) {
      for (var m = 0u; m < MG_PUSHED; m++) {
        mg_push[li][m] += mg_push[li + s][m];
      }
    }
    workgroupBarrier();
  }
}

@compute @workgroup_size(8, 8)
fn magnets_push(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wg: vec3u,
  @builtin(num_workgroups) nwg: vec3u,
) {
  var push = array<vec2f, 8>();
  if (all(id.xy < ps.shape.nodes)) {
    let i = id.y * ps.shape.nodes.x + id.x;
    let n = ps_n();
    let total = third[4u * i] + scalars[2u * n + i];
    let ground = scalars[3u * n + i];
    let current_ = ground * (scalars[4u * n + i] - total);
    scalars[3u * n + i] = current_ / (mg_cell() * mg_cell());
    scalars[4u * n + i] = total;
    if (ground > 0.0) {
      let at = mg_place(vec2f(id.xy));
      for (var m = 0u; m < min(MG_PUSHED, magnets.count); m++) {
        if (magnets.pieces[m].kind == PIECE_MAGNET) {
          let b = magnet_bar_field(magnets.pieces[m], at);
          push[m] = current_ * vec2f(b.y, -b.x);
        }
      }
    }
  }
  mg_push[li] = push;
  mg_push_sum(li);
  if (li == 0u) {
    for (var m = 0u; m < MG_PUSHED; m++) {
      let o = PS_PART + 2u * (MG_PUSHED * (1u + wg.y * nwg.x + wg.x) + m);
      scalars[o] = mg_push[0][m].x;
      scalars[o + 1u] = mg_push[0][m].y;
    }
  }
}

@compute @workgroup_size(64)
fn magnets_push_total(@builtin(local_invocation_index) li: u32) {
  let groups = (ps.shape.nodes + 7u) / 8u;
  var push = array<vec2f, 8>();
  for (var g = li; g < groups.x * groups.y; g += 64u) {
    for (var m = 0u; m < MG_PUSHED; m++) {
      let o = PS_PART + 2u * (MG_PUSHED * (1u + g) + m);
      push[m] += vec2f(scalars[o], scalars[o + 1u]);
    }
  }
  mg_push[li] = push;
  mg_push_sum(li);
  if (li == 0u) {
    for (var m = 0u; m < MG_PUSHED; m++) {
      scalars[PS_PART + 2u * m] = mg_push[0][m].x;
      scalars[PS_PART + 2u * m + 1u] = mg_push[0][m].y;
    }
  }
}

struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

fn mg_added(p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), vec2i(ps.shape.nodes) - 1);
  return current[4u * (u32(q.y) * ps.shape.nodes.x + u32(q.x))];
}

// Published over the sheet: the potential, the field, then for the picture (`instruments`) what the iron
// and the currents add to each, and the current in the metal.
@compute @workgroup_size(8, 8)
fn magnets_output(@builtin(global_invocation_id) id: vec3u) {
  let size = ps.shape.nodes - 2u * ps.shape.band;
  if (any(id.xy >= size)) {
    return;
  }
  let n = size.x * size.y;
  let i = output.offset + id.y * size.x + id.x;
  let p = vec2i(id.xy + ps.shape.band);
  let at = mg_place(vec2f(p));
  let per = 0.5 / mg_cell();
  let added = vec2f(
    per * (mg_added(p + vec2i(0, 1)) - mg_added(p - vec2i(0, 1))),
    -per * (mg_added(p + vec2i(1, 0)) - mg_added(p - vec2i(1, 0))),
  );
  let field = magnets_field(at) + added;
  gridOutputs[i] = magnets_potential(at) + mg_added(p);
  gridOutputs[i + n + id.y * size.x + id.x] = field.x;
  gridOutputs[i + n + id.y * size.x + id.x + 1u] = field.y;
  gridOutputs[i + 3u * n] = mg_added(p);
  gridOutputs[i + 4u * n] = added.x;
  gridOutputs[i + 5u * n] = added.y;
  if (magnets.metal != 0.0) {
    gridOutputs[i + 6u * n] = scalars[3u * ps_n() + u32(p.y) * ps.shape.nodes.x + u32(p.x)];
  }
}
