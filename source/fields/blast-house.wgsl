// Beside blast-place.wgsl: what blasts did to the house, from model/blast-house.ts. things[4] to [14] are its windows, two
// each: the scene time one broke at, -1 while it is whole, and how fast its splinters went in, in m/s. things[15] to [24] are
// the rows of tiles that lift together, the left slope's from the eaves up and then the right one's: when, the share of them
// that is off, and how fast they went to the right and up.
//
// The pieces fly free from there, with gravity. They are only drawn: they push nothing, and they fly 8 times faster than the
// slow motion of the air, in which a tile would take half a minute to come down.

const PIECES_RUN = 0.36; // seconds of flight in a scene second
const ROOF_ROWS = 5.0; // of tiles that lift together, on a slope
const ROOF_TILE_ROWS = 20u; // of single tiles
const ROOF_TILE_COLUMNS = 36u;
const ROOF_TILES = 1440u;
const SPLINTERS = 24u; // of a window

fn house_window(k: u32) -> vec2f {
  let two = air.things[4u + k / 2u];
  return select(two.xy, two.zw, k % 2u == 1u);
}
/** A window by where it is: -1, 0 or 1 across the front, or 0 to 3 along a wall. */
fn house_pane(side: i32, high: bool, across: f32, attic: bool) -> u32 {
  if (side == 0) {
    if (attic) { return 5u; }
    return select(u32(0.5 + 0.5 * across), u32(3.0 + across), high);
  }
  return select(6u, 14u, side > 0) + select(0u, 4u, high) + u32(across);
}
/** Which share of a slope's tiles must be off for this one to be: rows from the eaves up, columns from the front. */
fn house_tile(slope: u32, row: u32, column: u32) -> f32 {
  return country_hash(vec2f(f32(column) + 60.0 * f32(slope), f32(row) + 3.0));
}
fn house_row(slope: u32, row: u32) -> vec4f { return air.things[15u + 5u * slope + u32(f32(row) * ROOF_ROWS / f32(ROOF_TILE_ROWS))]; }
/** Whether the tile is off at a place on a slope: metres from the front end, and from the ridge down of `long` in all. */
fn house_bare(right: bool, along: f32, down: f32, long: f32, deep: f32) -> bool {
  let row = u32(clamp((1.0 - down / long) * f32(ROOF_TILE_ROWS), 0.0, f32(ROOF_TILE_ROWS) - 1.0));
  let column = u32(clamp(along / deep * f32(ROOF_TILE_COLUMNS), 0.0, f32(ROOF_TILE_COLUMNS) - 1.0));
  let slope = select(0u, 1u, right);
  return house_tile(slope, row, column) < house_row(slope, row).y;
}
/** What lies under the tiles: battens on rafters, and the dark loft between. */
fn house_battens(along: f32, down: f32, n: vec3f, sun: f32, foot: f32) -> Lit {
  let batten = 1.0 - smoothstep(0.035, 0.05 + foot, abs(fract(down / 0.35) - 0.5) * 0.35);
  let rafter = 1.0 - smoothstep(0.05, 0.06 + foot, abs(fract(along / 0.72) - 0.5) * 0.72);
  let wood = vec3f(0.42, 0.30, 0.185) * (0.7 + 0.6 * country_noise(vec2f(along * 9.0, down * 40.0)));
  let loft = Lit(vec3f(0.012, 0.011, 0.011) + vec3f(0.05, 0.036, 0.022) * country_noise(vec2f(along, down) * 1.3), 0.3);
  let lit = place_face(wood * select(0.55, 1.0, batten > 0.5), n, sun, 0.8);
  let much = max(batten, 0.8 * rafter);
  return Lit(mix(loft.color, lit.color, much), mix(loft.bright, lit.bright, much));
}
/** An opening whose glass is gone: a dark room with a little of the evening on its floor, and splinters left in the frame. */
fn house_hole(q: vec2f, half_: vec2f, back: vec3f, seed: f32) -> vec4f {
  let edge = min(half_.x - abs(q.x), half_.y - abs(q.y)) - 0.065;
  let around = atan2(q.y / half_.y, q.x / half_.x) * 5.5;
  let teeth = 0.42 * pow(max(0.0, country_noise(vec2f(around, seed)) - 0.35 * country_noise(vec2f(3.7 * around, seed + 5.0))), 1.5);
  let left = step(edge, teeth);
  let room = vec3f(0.010, 0.010, 0.011) + vec3f(0.050, 0.036, 0.022) * smoothstep(0.2, -1.0, q.y / half_.y);
  let glass = mix(vec3f(0.12, 0.12, 0.09), vec3f(0.42, 0.40, 0.40), smoothstep(-0.05, 0.25, back.y + 0.3 * (country_noise(q * 9.0 + seed) - 0.5)));
  return vec4f(mix(room, glass, 0.8 * left), 0.5);
}

struct Piece {
  @builtin(position) at: vec4f,
  @location(0) place: vec3f, // metres
  @location(1) @interpolate(flat) n: vec3f,
  @location(2) @interpolate(flat) own: vec4f, // its color; alpha is 1 for glass
}
fn piece_none() -> Piece { return Piece(vec4f(2.0, 2.0, 0.0, 1.0), vec3f(0.0), vec3f(0.0), vec4f(0.0)); }
/** Where something is that set out so long ago, and how long it flew before it lay on the ground. */
fn piece_flies(from_: vec3f, speed: vec3f, seconds: f32) -> vec4f {
  let lands = (speed.y + sqrt(speed.y * speed.y + 19.6 * max(0.0, from_.y - 0.06))) / 9.8;
  let t = min(seconds, lands);
  return vec4f(from_ + t * speed - vec3f(0.0, 4.9 * t * t, 0.0), t);
}
fn piece_turned(v: vec3f, axis: vec3f, by: f32) -> vec3f {
  return v * cos(by) + cross(axis, v) * sin(by) + axis * dot(axis, v) * (1.0 - cos(by));
}
@vertex
fn blast_piece(@builtin(vertex_index) index: u32) -> Piece {
  let k = index / 6u;
  let corner = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0))[index % 6u];
  let house = place_box(air.things[1]);
  if (house.y <= 0.0) { return piece_none(); }
  let a = country_hash(vec2f(f32(k), 1.5));
  let b = country_hash(vec2f(f32(k), 7.0));
  let c = country_hash(vec2f(f32(k), 12.5));
  let axis = normalize(vec3f(a, b, c) - 0.5 + vec3f(0.001, 0.0, 0.0));
  var middle: vec4f;
  var one: vec3f;
  var other: vec3f;
  var own: vec4f;
  var tumbles: f32;
  if (k < ROOF_TILES) {
    let slope = k / (ROOF_TILE_ROWS * ROOF_TILE_COLUMNS);
    let row = (k / ROOF_TILE_COLUMNS) % ROOF_TILE_ROWS;
    let column = k % ROOF_TILE_COLUMNS;
    let off = house_row(slope, row);
    if (off.x < 0.0 || house_tile(slope, row, column) >= off.y) { return piece_none(); }
    let side = select(-1.0, 1.0, slope == 1u);
    let up = (f32(row) + 0.5) / f32(ROOF_TILE_ROWS) * (house.y + 0.3) - 0.3;
    let n = vec3f(0.7071 * side, 0.7071, 0.0);
    let deep = PLACE_HOUSE_LONG + 0.7;
    let from_ = vec3f(house.x + side * (house.y - up), house.z + up + 0.15, (f32(column) + 0.5) / f32(ROOF_TILE_COLUMNS) * deep - 0.35);
    // Each its own way; one that hardly lifts slips off all the same.
    let speed = vec3f(off.zw * (0.65 + 0.7 * a), 0.0) + n * (0.8 + 0.8 * b) + vec3f(0.0, 0.0, (c - 0.5) * (1.0 + 0.35 * length(off.zw)));
    let seconds = PIECES_RUN * (air.time - off.x) - 0.10 * b;
    if (seconds < 0.0) { middle = vec4f(from_, 0.0); } else { middle = piece_flies(from_, speed, seconds); }
    one = vec3f(0.0, 0.0, 0.19);
    other = 0.19 * vec3f(0.7071 * side, -0.7071, 0.0);
    own = vec4f(vec3f(0.215, 0.095, 0.058) * (0.7 + 0.6 * c), 0.0);
    tumbles = 2.0 + 7.0 * a;
  } else {
    let window = (k - ROOF_TILES) / SPLINTERS;
    if (window >= 22u) { return piece_none(); }
    let broke = house_window(window);
    if (broke.x < 0.0) { return piece_none(); }
    let at = vec2f(a - 0.5, b - 0.5) * vec2f(0.8, 1.15);
    var from_: vec3f;
    var in_: vec3f;
    if (window < 6u) {
      let across = array<f32, 6>(-2.95, 2.95, -2.95, 0.0, 2.95, 0.0)[window];
      from_ = vec3f(house.x + across + at.x, select(select(1.62, 4.55, window > 1u), 7.75, window == 5u) + at.y, -0.05);
      in_ = vec3f(0.0, 0.0, 1.0);
    } else {
      let w = window - 6u;
      let side = select(-1.0, 1.0, w >= 8u);
      from_ = vec3f(house.x + side * (house.y + 0.05), select(1.62, 4.55, (w / 4u) % 2u == 1u) + at.y, 1.5 + 3.0 * f32(w % 4u) + at.x);
      in_ = vec3f(-side, 0.0, 0.0);
    }
    // Most goes into the house, where the walls hide it; one piece in three springs back or falls out.
    let into = select(broke.y * (0.4 + 0.8 * c), -(0.6 + 0.10 * abs(broke.y) + 2.0 * c), k % 3u == 0u);
    let speed = into * in_ + (vec3f(b, c, a) - 0.5) * (0.8 + 0.08 * abs(broke.y));
    middle = piece_flies(from_, speed, PIECES_RUN * max(0.0, air.time - broke.x));
    let size = 0.05 + 0.13 * c * c;
    one = size * vec3f(0.0, 1.0, 0.0);
    other = 0.6 * size * vec3f(in_.z, 0.0, in_.x);
    own = vec4f(0.10, 0.125, 0.12, 1.0);
    tumbles = 5.0 + 14.0 * a;
  }
  // What lies on the ground lies flat on it.
  let lies = middle.y < 0.10;
  if (lies) {
    one = length(one) * vec3f(cos(6.3 * a), 0.0, sin(6.3 * a));
    other = length(other) * vec3f(-sin(6.3 * a), 0.12, cos(6.3 * a));
  } else {
    one = piece_turned(one, axis, tumbles * middle.w);
    other = piece_turned(other, axis, tumbles * middle.w);
  }
  let p = middle.xyz + corner.x * one + corner.y * other * select(1.0, 0.5 + 0.5 * corner.x, own.a > 0.0);
  // Back to the plane that the view shows.
  let eye = place_eye();
  let flat_ = eye + (p - eye) * (eye.z / (eye.z - p.z));
  let world = vec2f(flat_.x / PLACE_METRES + PLACE_EYE.x, air.ground - flat_.y / PLACE_METRES);
  return Piece(v_ndc(v_css(world)), p, normalize(cross(one, other)), own);
}
@fragment
fn blast_piece_lit(piece: Piece) -> @location(0) vec4f {
  if (air.knife > 0.5) { discard; }
  let eye = place_eye();
  let far = distance(eye, piece.place);
  let way = (piece.place - eye) / far;
  place_hit = Hit(far - 0.3, vec3f(0.0), vec3f(0.0), vec3f(1.0), 0);
  place_solids(eye, way);
  if (place_hit.id != 0) { discard; }
  let n = piece.n * -sign(dot(piece.n, way));
  let light = PLACE_SUNLIGHT * max(0.0, dot(n, PLACE_SUN)) + place_sky_light(n);
  var color = piece.own.rgb * light;
  if (piece.own.a > 0.0) {
    // A splinter flashes where it turns the low sun or the sky to the eye.
    let back = reflect(way, n);
    color += mix(vec3f(0.02), vec3f(0.42, 0.46, 0.52), smoothstep(-0.1, 0.5, back.y)) + 9.0 * PLACE_SUNLIGHT * pow(max(0.0, dot(back, PLACE_SUN)), 24.0);
  }
  return vec4f(place_tone(place_far(color, way, far)), 1.0);
}
