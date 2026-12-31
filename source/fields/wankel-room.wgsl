// The room in the Wankel's housing, cut across, in dm of the world (model/wankel-parts.ts, which puts the sizes in front):
// where the rotor is at the shaft's angle `a`, and which of the three chambers a place is in.
/** The middle of the eccentric, and of the rotor. */
fn wk_middle(a: f32) -> vec2f { return WK_E * vec2f(cos(a), sin(a)); }
/** A place as the rotor sees it: its first apex lies along x. */
fn wk_local(p: vec2f, a: f32) -> vec2f {
  let d = p - wk_middle(a);
  let turn = a / 3.0 - 1.0471976;
  let c = cos(turn);
  let s = sin(turn);
  return vec2f(c * d.x + s * d.y, c * d.y - s * d.x);
}
// The rotor's three apex directions, and the ones to its flanks' middles.
const WK_APEX = array<vec2f, 3>(vec2f(1.0, 0.0), vec2f(-0.5, 0.8660254), vec2f(-0.5, -0.8660254));
const WK_FLANK = array<vec2f, 3>(vec2f(0.5, 0.8660254), vec2f(-1.0, 0.0), vec2f(0.5, -0.8660254));
/** How far to the rotor, below 0 in it: its three flanks are arcs, each with its recess, and a seal at each apex. */
fn wk_rotor(p: vec2f, a: f32) -> f32 {
  let q = wk_local(p, a);
  var far = -1e9;
  var seal = 1e9;
  for (var k = 0; k < 3; k++) {
    let n = WK_FLANK[k];
    let t = (q.y * n.x - q.x * n.y) / (1.7320508 * WK_R) + 0.5;
    let dent = WK_RECESS.x * max(0.0, sin(3.1415927 * saturate((t - WK_RECESS.y) / (WK_RECESS.z - WK_RECESS.y))));
    far = max(far, length(q + WK_BACK * n) - WK_ROUND + dent);
    let u = WK_APEX[k];
    let along_ = dot(q, u);
    seal = min(seal, max(abs(q.y * u.x - q.x * u.y) - 0.022, max(WK_R - 0.13 - along_, along_ - WK_R - 0.012)));
  }
  return min(far, seal);
}
/** How far the housing's bore reaches from the eccentric, toward a place. */
fn wk_reach(p: vec2f) -> f32 {
  let at = fract(atan2(p.y, p.x) / 6.2831853) * f32(WK_ANGLES);
  let k = u32(at) % WK_ANGLES;
  return mix(WK_REACH[k], WK_REACH[(k + 1u) % WK_ANGLES], fract(at));
}
/** Whether a place is within the housing's bore. */
fn wk_inside(p: vec2f) -> bool { return length(p) < wk_reach(p); }
/** The chamber that a place is in (0 to 2, between apex k and the next), and how far from its trailing end to its leading
 * one, 0 to 1; a chamber of -1 outside the bore. */
fn wk_chamber(p: vec2f, a: f32) -> vec2f {
  if (!wk_inside(p)) { return vec2f(-1.0, 0.0); }
  let q = wk_local(p, a);
  let k = min(2.0, floor(fract(atan2(q.y, q.x) / 6.2831853) * 3.0));
  return vec2f(k, wk_along(q, k));
}
/** How far from its trailing end to its leading one a place, as the rotor sees it, lies along the chamber `k`. */
fn wk_along(q: vec2f, k: f32) -> f32 {
  let turn = 2.0943951 * k + 1.0471976;
  return saturate((q.y * cos(turn) - q.x * sin(turn)) / (1.7320508 * WK_R) + 0.5);
}
// The mean over a turn is kept in the picture's `field`, after its table (runtime/field-petrol.ts): so many cells a side
// over a square this wide about the eccentric, two vec2f each.
const WK_MAP = 192u;
const WK_MAP_AT = 128u;
const WK_MAP_WIDE = 2.5;
