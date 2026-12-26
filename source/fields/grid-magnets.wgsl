// The magnet table's iron (runtime/grid-solvers/magnets.ts). The magnets' own potential is a formula
// (fields/magnet-table.wgsl); the grid holds only what the iron adds, A, from
//   -div(1/mu grad A) = div((1/mu - 1) grad A_magnets),
// solved by fields/poisson-solve.wgsl, composed before this file. Without iron the right side is 0, and so is A.
// The open band's cells grow outwards, so the edge, where A is held at 0, lies about 0.5 table units off the sheet.
//
// `scalars` planes: 0 the solve's sums, 1 the depth inside iron (negative outside), 2 the magnets' potential.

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
}

@compute @workgroup_size(8, 8)
fn magnets_poke(@builtin(global_invocation_id) id: vec3u) {
}

fn ps_held(i: u32) -> bool {
  let n = ps.shape.nodes;
  let x = i % n.x;
  let y = i / n.x;
  return magnets.permeability <= 1.0 || x == 0u || y == 0u || x == n.x - 1u || y == n.y - 1u;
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
  return (previous[4 * i + 1] - 1.0) * (scalars[o + i + 1] - a) +
    (previous[4 * (i - 1) + 1] - 1.0) * (scalars[o + i - 1] - a) +
    (previous[4 * i + 2] - 1.0) * (scalars[o + i + n.x] - a) +
    (previous[4 * (i - n.x) + 2] - 1.0) * (scalars[o + i - n.x] - a);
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

// Published over the sheet: the potential, the field, then for the filings (`instruments`) what the iron adds to each.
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
}
