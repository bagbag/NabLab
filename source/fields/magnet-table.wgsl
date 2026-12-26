// The pieces on a magnet table and the exact field of its bar magnets, shared by the solver (fields/grid-magnets.wgsl) and
// the filings (fields/field-filings.wgsl), each of which declares `magnets`. Packed by runtime/magnet-table.ts, which holds
// the same formula for the forces.
//
// Table units: the sheet is 2 high with its middle at 0, x right and y down as the grid lies. In 2D the field is
// B = (dA/dy, -dA/dx) of a potential A whose contours are the field lines.

struct MagnetPiece {
  at: vec2f,
  // Where local +x points: a magnet's north end.
  dir: vec2f,
  half: vec2f,
  // The field a magnet would have if it were endlessly long; the conductivity of a strip.
  strength: f32,
  kind: f32,
}
struct MagnetTable {
  count: u32,
  // Relative permeability of the iron; 1 is wood.
  permeability: f32,
  // Scene seconds this solve steps over; 0 only takes note of where the magnets are.
  seconds: f32,
  // Whether metal lies among the pieces.
  metal: f32,
  pieces: array<MagnetPiece, 32>,
}
const PIECE_MAGNET = 0.0;
const PIECE_DISC = 1.0;
const PIECE_BAR = 2.0;
const PIECE_COMPASS = 3.0;
// Strips, which conduct: from here on.
const PIECE_PLASTIC = 4.0;
const PIECE_ALUMINIUM = 5.0;
const PIECE_COPPER = 6.0;

fn magnet_side(dir: vec2f) -> vec2f {
  return vec2f(-dir.y, dir.x);
}
fn magnet_local(piece: MagnetPiece, p: vec2f) -> vec2f {
  let d = p - piece.at;
  return vec2f(dot(d, piece.dir), dot(d, magnet_side(piece.dir)));
}

// A uniformly magnetised bar is two current sheets on its long sides. The integral of ln(u² + v²) over u.
fn magnet_sheet(u: f32, v: f32) -> f32 {
  return u * log(max(u * u + v * v, 1e-12)) - 2.0 * u + 2.0 * abs(v) * atan2(u, abs(v));
}
fn magnet_bar_potential(piece: MagnetPiece, p: vec2f) -> f32 {
  let q = magnet_local(piece, p);
  let l = q.x + piece.half.x;
  let r = q.x - piece.half.x;
  let above = q.y - piece.half.y;
  let below = q.y + piece.half.y;
  return -0.07957747 * piece.strength *
    (magnet_sheet(l, above) - magnet_sheet(r, above) - magnet_sheet(l, below) + magnet_sheet(r, below));
}
fn magnet_angle(u: f32, v: f32) -> f32 {
  return atan2(u, abs(v)) * select(-1.0, 1.0, v >= 0.0);
}
fn magnet_bar_field(piece: MagnetPiece, p: vec2f) -> vec2f {
  let q = magnet_local(piece, p);
  let l = q.x + piece.half.x;
  let r = q.x - piece.half.x;
  let above = q.y - piece.half.y;
  let below = q.y + piece.half.y;
  let k = -0.07957747 * piece.strength;
  let along = 2.0 * k *
    (magnet_angle(l, above) - magnet_angle(r, above) - magnet_angle(l, below) + magnet_angle(r, below));
  let across = -k *
    log(((l * l + above * above + 1e-10) * (r * r + below * below + 1e-10)) /
      ((r * r + above * above + 1e-10) * (l * l + below * below + 1e-10)));
  return along * piece.dir + across * magnet_side(piece.dir);
}

fn magnets_potential(p: vec2f) -> f32 {
  var a = 0.0;
  for (var i = 0u; i < magnets.count; i++) {
    if (magnets.pieces[i].kind == PIECE_MAGNET) {
      a += magnet_bar_potential(magnets.pieces[i], p);
    }
  }
  return a;
}
fn magnets_field(p: vec2f) -> vec2f {
  var b = vec2f(0.0);
  for (var i = 0u; i < magnets.count; i++) {
    if (magnets.pieces[i].kind == PIECE_MAGNET) {
      b += magnet_bar_field(magnets.pieces[i], p);
    }
  }
  return b;
}
