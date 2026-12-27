// A wine glass on a dark table before a loudspeaker (runtime/field-wine.ts). Places are millimetres from the middle of the
// glass's foot, z up; x runs from the glass to the loudspeaker. Light is mixed as light.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a millimetre right, a millimetre up, the picture's middle
  swing: f32, // how far the rim is drawn out in the swing
  larger: f32, // millimetres drawn for each metre that a cell has moved
  level: f32, // of the water over the bowl's bottom
  sings: f32, // 1 while the loudspeaker is on
}
struct Place { at: vec3f, area: f32, out: vec3f, mass: f32, first: u32, fixed_: u32, }
struct Side { corner: u32, joint: i32, cell: u32, spare: u32, }
struct Spot { at: vec3f, out: vec3f, }
struct Cell { off: vec3f, vel: vec3f, turned: vec4f, spin: vec3f, }
struct Bond { force: vec3f, open: f32, turn_a: vec3f, turn_b: vec3f, }
struct Joint {
  from_a: vec3f, long: f32, from_b: vec3f, side: f32, across: vec3f, wall: f32, along: vec3f, bears: f32,
  a: u32, b: u32, ends: vec2u,
}
/** How a corner of the cells moves and turns for each metre that the rim goes out. */
struct Swing { moves: vec3f, turns: vec3f, }
struct Knot { z: f32, r: f32, out: f32, up: f32, round: f32, a: f32, b: f32, c: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> places: array<Place>;
@group(0) @binding(2) var<storage, read> sides: array<Side>;
@group(0) @binding(3) var<storage, read> cells: array<Cell>;
@group(0) @binding(4) var<storage, read> bonds: array<Bond>;
@group(0) @binding(5) var<storage, read> swings: array<Swing>;
@group(0) @binding(6) var<storage, read> knots: array<Knot>;
@group(0) @binding(7) var<storage, read> joints: array<Joint>;
/** Where the corners of the cells are in the whole bowl, once the cracks have their course. */
@group(0) @binding(8) var<storage, read> spots: array<Spot>;

const PI = 3.14159265;
const EYE = MIDDLE - AWAY * AHEAD;

fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
fn placed(at: vec3f) -> vec4f {
  let start = at - MIDDLE;
  // The share of its distance to the eye: what is behind the eye has none and is cut away.
  let far = 1.0 + dot(start, AHEAD) / AWAY;
  let pixel = far * view.origin + dot(start, RIGHT) * view.across + dot(start, UP) * view.up;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + far * vec2f(-1.0, 1.0), 0.0, far);
}
/** Millimetres a pixel is wide. */
fn pixel() -> f32 { return 1.0 / length(view.across); }
/** Share of light that a clear surface throws back. */
fn mirrors(facing: f32) -> f32 { return 0.04 + 0.96 * pow(1.0 - saturate(facing), 5.0); }

// ---- The room ----
/** Two tall lamps with soft edges, and the dim room behind the eye. */
fn lamps(way: vec3f) -> vec3f {
  let x = dot(way, RIGHT);
  let z = way.z;
  let back = dot(way, AHEAD);
  let turned = atan2(x, -back);
  let left = smoothstep(0.36, 0.42, -turned) * smoothstep(0.98, 0.92, -turned) * smoothstep(-0.34, -0.22, z) * smoothstep(0.86, 0.74, z);
  let bar = 1.0 - 0.85 * smoothstep(0.035, 0.02, abs(turned + 0.67));
  let right = smoothstep(1.75, 1.85, turned) * smoothstep(2.2, 2.1, turned) * smoothstep(-0.3, -0.15, z) * smoothstep(0.8, 0.6, z);
  return vec3f(5.2, 5.6, 6.0) * left * bar + vec3f(4.2, 3.1, 2.0) * right + vec3f(0.020, 0.026, 0.034) * (1.0 + z);
}
/** The wall far behind the table, with a pool of light on it. */
fn wall_at(way: vec3f) -> vec3f {
  let x = dot(way, RIGHT);
  let glow = exp(-dot(vec2f(x + 0.02, way.z - 0.02) * vec2f(2.6, 3.6), vec2f(x + 0.02, way.z - 0.02) * vec2f(2.6, 3.6)));
  return mix(vec3f(0.006, 0.010, 0.016), vec3f(0.060, 0.098, 0.118), glow);
}
struct Met { far: f32, out: vec3f, }
/** Where a ray meets the loudspeaker, or far -1. */
fn meets_box(start: vec3f, way: vec3f) -> Met {
  let a = (BOX_LOW - start) / way;
  let b = (BOX_HIGH - start) / way;
  let low = min(a, b);
  let high = max(a, b);
  let near = max(low.x, max(low.y, low.z));
  if (near > min(high.x, min(high.y, high.z)) || near < 0.01) { return Met(-1.0, vec3f(0.0)); }
  return Met(near, -sign(way) * step(vec3f(near), low));
}
/** Whether the loudspeaker stands before a spot. */
fn hidden(spot: vec3f) -> bool {
  let far = distance(spot, EYE);
  let box = meets_box(EYE, (spot - EYE) / far);
  return box.far > 0.0 && box.far < far - 0.2;
}
fn round_edge(at: vec2f, low: vec2f, high: vec2f) -> f32 {
  let rim = min(at - low, high - at);
  return min(rim.x, rim.y);
}
fn speaker(at: vec3f, out: vec3f, way: vec3f) -> vec3f {
  let sky = lamps(reflect(way, out));
  if (out.x < -0.5) {
    // The front: a cone in its rubber ring over a small one.
    let p = at.yz - vec2f(0.0, 49.0);
    let r = length(p);
    let toward = vec2f(-0.75, 0.55);
    var c = vec3f(0.028, 0.030, 0.034) * (0.8 + 0.5 * at.z / BOX_HIGH.z) + 0.004 * sky;
    let turn = dot(p / max(r, 0.01), toward);
    let soft = 1.5 * pixel();
    if (r < 35.0) {
      var d = vec3f(0.050, 0.053, 0.058) * (0.55 + 0.45 * turn) * smoothstep(35.0, 34.0, r);
      let ring = (r - 30.5) / 3.0;
      d = mix(d, vec3f(0.012) + vec3f(0.075, 0.085, 0.095) * pow(saturate(1.0 - abs(ring - 0.3 * turn)), 3.0), smoothstep(27.0, 27.0 + soft, r) * smoothstep(34.0, 34.0 - soft, r));
      let cone = vec3f(0.085, 0.082, 0.076) * (0.42 - 0.38 * turn) * (0.55 + 0.45 * r / 27.0) + 0.012 * pow(saturate(-turn), 8.0);
      d = mix(d, cone, smoothstep(27.0, 27.0 - soft, r));
      let cap = vec3f(0.035, 0.036, 0.040) * (0.9 + 0.9 * dot(p, toward) / 9.0) + vec3f(0.22, 0.24, 0.26) * exp(-dot(p - 3.5 * toward, p - 3.5 * toward) / 5.0);
      d = mix(d, cap, smoothstep(9.0, 9.0 - soft, r));
      c = mix(c, d, smoothstep(35.0, 35.0 - soft, r));
    }
    let t = at.yz - vec2f(0.0, 107.0);
    let s = length(t);
    let small = mix(vec3f(0.012), vec3f(0.10, 0.105, 0.115) * (0.6 + 0.5 * dot(t, toward) / 9.0) + vec3f(0.5, 0.53, 0.56) * exp(-dot(t - 3.0 * toward, t - 3.0 * toward) / 4.0), smoothstep(8.5, 8.5 - soft, s));
    c = mix(c, small, smoothstep(14.0, 14.0 - soft, s));
    // A lamp shows that it is on.
    let light = length(at.yz - vec2f(-33.0, 9.0));
    c = mix(c, mix(vec3f(0.02), vec3f(0.12, 2.2, 1.5), view.sings), smoothstep(1.7, 1.7 - soft, light));
    c += view.sings * vec3f(0.01, 0.16, 0.11) * exp(-light * light / 30.0);
    return c + vec3f(0.09, 0.10, 0.11) * smoothstep(1.6, 0.2, round_edge(at.yz, BOX_LOW.yz, BOX_HIGH.yz));
  }
  // Walnut round it.
  let grain = noise(vec2f(at.x * 0.05 + 3.0 * noise(at.xz * vec2f(0.02, 0.05)), at.z * 0.9 + at.y * 0.4));
  let wood = mix(vec3f(0.050, 0.024, 0.012), vec3f(0.115, 0.058, 0.028), grain);
  let shade = select(0.42, 1.25, out.z > 0.5) * (0.55 + 0.45 * at.z / BOX_HIGH.z);
  let rim = select(round_edge(at.xz, BOX_LOW.xz, BOX_HIGH.xz), round_edge(at.xy, BOX_LOW.xy, BOX_HIGH.xy), out.z > 0.5);
  return wood * shade + 0.03 * sky + vec3f(0.10, 0.08, 0.06) * smoothstep(1.4, 0.2, rim);
}
/** What a ray sees of table, loudspeaker and wall. */
fn room(start: vec3f, way: vec3f) -> vec3f {
  let box = meets_box(start, way);
  if (box.far > 0.0) { return speaker(start + box.far * way, box.out, way); }
  let wall = wall_at(way);
  if (way.z > -0.002) { return wall; }
  let far = -start.z / way.z;
  let at = start.xy + far * way.xy;
  let grain = noise(vec2f(at.x * 0.012 + at.y * 0.004, at.y * 0.33) + 2.0 * noise(at * vec2f(0.006, 0.03)));
  let fine = noise(vec2f(at.x * 0.05, at.y * 2.3));
  var c = mix(vec3f(0.024, 0.013, 0.008), vec3f(0.075, 0.040, 0.022), 0.75 * grain + 0.25 * fine);
  let light = exp(-dot((at - vec2f(-10.0, 0.0)) / 190.0, (at - vec2f(-10.0, 0.0)) / 190.0));
  c *= 0.12 + 1.25 * light;
  // Under the loudspeaker it is dark, and beside it the lamp does not reach.
  let off = max(max(BOX_LOW.xy - at, at - BOX_HIGH.xy), vec2f(0.0));
  c *= 1.0 - 0.85 * exp(-length(off) / 9.0);
  c += view.sings * vec3f(0.0, 0.030, 0.021) * exp(-dot(at - vec2f(BOX_LOW.x, -33.0), at - vec2f(BOX_LOW.x, -33.0)) / 260.0);
  // The polish mirrors what stands behind.
  let back = vec3f(way.xy, -way.z);
  let other = meets_box(vec3f(at, 0.0), back);
  var seen = wall_at(back);
  if (other.far > 0.0) { seen = speaker(vec3f(at, 0.0) + other.far * back, other.out, back); }
  c += seen * (0.10 + 0.9 * mirrors(-way.z));
  return mix(c, wall, smoothstep(350.0, 900.0, length(at)));
}
struct Sheet { @builtin(position) at: vec4f, @location(0) spot: vec2f, }
@vertex fn room_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}
@fragment fn room_fragment(in: Sheet) -> @location(0) vec4f {
  let way = normalize(AWAY * AHEAD + in.spot.x * RIGHT + in.spot.y * UP);
  let grey = (hash(in.at.xy) - 0.5) / 700.0;
  return vec4f(max(room(EYE, way) + grey, vec3f(0.0)), 1.0);
}

// ---- The bowl's wall, whole or in shards ----
fn swung(q: vec4f, v: vec3f) -> vec3f { return 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
struct Moved { by: vec3f, out: vec3f, }
/** Where a cell takes a spot of the wall: millimetres on, and how the way out of the wall turns. */
fn moved(i: u32, spot: vec3f, out: vec3f) -> Moved {
  let cell = cells[i];
  return Moved(view.larger * (cell.off + swung(cell.turned, spot - places[i].at)), min(view.larger / 1000.0, 8.0) * swung(cell.turned, out));
}
/** The cell across a side that still holds, or the cell itself. */
fn neighbour(s: u32) -> u32 {
  let i = sides[s].cell;
  let k = sides[s].joint;
  if (k < 0 || bonds[k].open >= 1.0) { return i; }
  return select(joints[k].a, joints[k].b, joints[k].a == i);
}
struct Wall {
  @builtin(position) at: vec4f,
  @location(0) spot: vec3f,
  @location(1) out: vec3f,
  @location(2) deep: f32, // millimetres from the side
  // How bright the side is where it is broken or the rim, or 0, and so the ones before and after it: a line has no gaps then.
  @location(3) @interpolate(flat) lit: vec3f,
  @location(4) one: vec3f, // millimetres from its two corners
  @location(5) two: vec3f,
}
/** The way out through a side. */
fn way_out(s: u32, next: u32, out: vec3f) -> vec3f {
  let way = cross(spots[sides[next].corner].at - spots[sides[s].corner].at, out);
  return way / max(length(way), 1e-9);
}
/** What the lamps make of a side where it is broken or the rim. */
fn lit(s: u32, next: u32, out: vec3f) -> f32 {
  let k = sides[s].joint;
  if (k == -1) { return 0.0; }
  if (k >= 0) { if (bonds[k].open < 1.0) { return 0.0; } }
  let way = way_out(s, next, out);
  let turned = way + swung(cells[sides[s].cell].turned, way);
  return 0.10 + 0.75 * pow(saturate(dot(turned, normalize(vec3f(-0.75, -0.35, 0.6)))), 2.0) + 0.35 * pow(saturate(dot(turned, vec3f(0.8, 0.2, 0.4))), 4.0);
}
/** One triangle for each side of a cell, from its middle. */
fn wall(vertex: u32) -> Wall {
  let s = vertex / 3u;
  let part = vertex % 3u;
  let i = sides[s].cell;
  let first = places[i].first;
  let count = places[i + 1u].first - first;
  let next = first + (s - first + 1u) % count;
  let last = first + (s - first + count - 1u) % count;
  let here = spots[sides[s].corner];
  let there = spots[sides[next].corner];
  // The middle goes with the corners.
  var spot = vec3f(0.0);
  var out = vec3f(0.0);
  var by = vec3f(0.0);
  var turn = vec3f(0.0);
  for (var k = first; k < first + count; k++) {
    let corner = sides[k].corner;
    spot += spots[corner].at / f32(count);
    out += spots[corner].out / f32(count);
    by += swings[corner].moves / f32(count);
    turn += swings[corner].turns / f32(count);
  }
  out = normalize(out);
  let lits = vec3f(lit(s, next, out), lit(last, s, out), lit(next, first + (next - first + 1u) % count, out));
  let deep = 1000.0 * dot(here.at - spot, way_out(s, next, out));
  var gone_to = moved(i, spot, out);
  if (part > 0u) {
    let corner = select(s, next, part == 2u);
    let before = select(last, s, part == 2u);
    spot = select(here.at, there.at, part == 2u);
    out = select(here.out, there.out, part == 2u);
    by = swings[sides[corner].corner].moves;
    turn = swings[sides[corner].corner].turns;
    // The mean of the cells that still meet there, so that no seam shows.
    let one = moved(i, spot, out);
    let two = moved(neighbour(corner), spot, out);
    let three = moved(neighbour(before), spot, out);
    gone_to = Moved((one.by + two.by + three.by) / 3.0, (one.out + two.out + three.out) / 3.0);
  }
  let at = 1000.0 * spot + vec3f(0.0, 0.0, STEM) + gone_to.by + view.swing * by;
  return Wall(placed(at), at, out + gone_to.out + 0.001 * view.swing * cross(turn, out), select(0.0, deep, part == 0u), lits,
    1000.0 * (spot - here.at), 1000.0 * (spot - there.at));
}
@vertex fn wall_vertex(@builtin(vertex_index) k: u32) -> Wall { return wall(k); }
@vertex fn mirrored_vertex(@builtin(vertex_index) k: u32) -> Wall {
  var seen = wall(k);
  seen.spot.z = -seen.spot.z;
  seen.out.z = -seen.out.z;
  seen.at = placed(seen.spot);
  return seen;
}
/** The shadow that the left lamp throws on the table. */
@vertex fn shadow_vertex(@builtin(vertex_index) k: u32) -> Wall {
  var seen = wall(k);
  let at = seen.spot;
  seen.spot = vec3f(at.xy + max(at.z, 0.0) * vec2f(0.62, 0.50), 0.0);
  seen.at = placed(seen.spot);
  return seen;
}
@fragment fn shadow_fragment(in: Wall) -> @location(0) vec4f {
  if (hidden(in.spot)) { discard; }
  // Glass takes light only where it goes the long way through the wall.
  let facing = abs(dot(normalize(in.out), normalize(vec3f(0.62, 0.50, -1.0))));
  return vec4f(vec3f(0.0), (0.03 + 0.22 * pow(1.0 - facing, 2.0)) * (1.0 - smoothstep(300.0, 750.0, length(in.spot.xy))));
}

/** What a thin wall adds to the light behind it, and how much of that it takes. */
fn glass(in: Wall) -> vec4f {
  let way = normalize(in.spot - EYE);
  let out = normalize(in.out);
  let toward = select(out, -out, dot(out, way) > 0.0);
  let facing = saturate(-dot(toward, way));
  let one = mirrors(facing);
  // Both faces of the wall throw light back.
  let back = 2.0 * one / (1.0 + one);
  var c = back * lamps(reflect(way, toward));
  // Along the outline one looks into the wall from its edge: lamps beside the glass light it up.
  let grazing = pow(1.0 - facing, 4.0);
  c += grazing * vec3f(0.13, 0.17, 0.185) + 0.0020 * vec3f(0.8, 1.0, 1.05);
  var takes = 0.012 + 0.55 * back;
  // A broken edge or the rim is a small lens of its own.
  let wide = max(0.45, 1.3 * pixel());
  let lines = select(vec3f(0.0), 1.0 - smoothstep(vec3f(0.35 * wide), vec3f(wide), vec3f(in.deep, length(in.one), length(in.two))), in.lit > vec3f(0.0));
  let edge = max(lines.x, max(lines.y, lines.z));
  let bright = lines * in.lit;
  c += max(bright.x, max(bright.y, bright.z)) * vec3f(0.62, 0.80, 0.80);
  takes = mix(takes, 0.6, 0.7 * edge);
  // Far off it is lost in the dark with the table.
  return vec4f(c, takes) * (1.0 - smoothstep(300.0, 750.0, length(in.spot.xy)));
}
@fragment fn far_fragment(in: Wall) -> @location(0) vec4f {
  if (dot(in.out, in.spot - EYE) < 0.0 || hidden(in.spot)) { discard; }
  return glass(in);
}
@fragment fn near_fragment(in: Wall) -> @location(0) vec4f {
  if (dot(in.out, in.spot - EYE) >= 0.0 || hidden(in.spot)) { discard; }
  return glass(in);
}
@fragment fn mirrored_fragment(in: Wall) -> @location(0) vec4f {
  if (hidden(in.spot)) { discard; }
  // Beneath the table's edge nothing is mirrored, and the polish fades what is far from it.
  let share = 0.16 * exp(in.spot.z / 90.0);
  return share * glass(in);
}

// ---- Smooth clear bodies: stem and foot, and water ----
/** Radius of a body at a height over its bottom: 0 the water, 1 stem and foot. */
fn radius(z: f32, body: u32) -> f32 {
  let high = select(BOWL, STEM, body == 1u);
  let at = clamp(z / high, 0.0, 1.0) * 127.0;
  let k = min(u32(at), 126u);
  return select(mix(INNER[k], INNER[k + 1u], at - f32(k)), mix(FOOT[k], FOOT[k + 1u], at - f32(k)), body == 1u);
}
/** The way out of its side. */
fn aside(p: vec3f, body: u32) -> vec3f {
  // Over some of the radii that are known, or the light that comes through shows their steps.
  let near = select(1.6, 0.9, body == 1u);
  let slope = (radius(p.z + near, body) - radius(p.z - near, body)) / (2.0 * near);
  return normalize(vec3f(normalize(p.xy + vec2f(1e-4, 0.0)), -slope));
}
/** The light that comes through a clear body of an index, seen at `at` on its face, whose way out is `out`. */
fn through(at: vec3f, out: vec3f, body: u32, index: f32, takes: vec3f) -> vec3f {
  let way = normalize(at - EYE);
  let low = select(STEM, 0.0, body == 1u);
  let top = select(view.level, STEM, body == 1u);
  var into = refract(way, out, 1.0 / index);
  var p = at - vec3f(0.0, 0.0, low) + 0.05 * into;
  // From its round shape: a spot that the swing has taken outwards would lie outside, and see nothing of the water.
  p = vec3f(p.xy * min(1.0, max(radius(p.z, body) - 0.05, 0.01) / max(length(p.xy), 0.01)), p.z);
  var gone = 0.0;
  for (var bounce = 0u; bounce < 3u; bounce++) {
    var face = vec3f(0.0, 0.0, 1.0);
    for (var step = 0u; step < 28u; step++) {
      let room_left = radius(p.z, body) - length(p.xy);
      if (room_left < 0.02 || p.z < 0.0 || p.z > top) { break; }
      // A wall that leans is nearer than it is far aside.
      let go = max(0.6 * room_left, 0.05);
      p += go * into;
      gone += go;
    }
    if (p.z >= top) { face = vec3f(0.0, 0.0, 1.0); p.z = top - 0.02; }
    else if (p.z <= 0.0) { face = vec3f(0.0, 0.0, -1.0); p.z = 0.02; }
    else { face = aside(p, body); p = vec3f(p.xy * (max(radius(p.z, body) - 0.05, 0.01) / max(length(p.xy), 0.01)), p.z); }
    let leaves = refract(into, -face, index);
    if (dot(leaves, leaves) > 0.0) {
      let seen = p + vec3f(0.0, 0.0, low);
      let light = room(max(seen, vec3f(-1e3, -1e3, 0.05)), leaves) + 0.10 * lamps(leaves);
      return light * exp(-takes * gone) * (1.0 - mirrors(dot(leaves, face)));
    }
    into = reflect(into, -face);
  }
  return wall_at(into) * exp(-takes * gone);
}
struct Body {
  @builtin(position) at: vec4f,
  @location(0) spot: vec3f,
  @location(1) out: vec3f,
  @location(2) round: f32, // the angle's cosine of the oval
}
/** A net of rings and strips; the last ring closes the water's surface. */
fn net(vertex: u32) -> vec2f {
  let cell = vertex / 6u;
  let corner = array<vec2u, 6>(vec2u(0u, 0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(1u, 1u), vec2u(0u, 1u))[vertex % 6u];
  return vec2f(f32(cell % STRIPS + corner.x) / f32(STRIPS) * 2.0 * PI, f32(cell / STRIPS + corner.y) / f32(RINGS));
}
@vertex fn stem_vertex(@builtin(vertex_index) k: u32) -> Body {
  let at = net(k);
  // Close together where the foot is flat.
  let z = STEM * pow(at.y, 2.5);
  let p = vec3f(radius(z, 1u) * vec2f(cos(at.x), sin(at.x)), z);
  return Body(placed(p), p, aside(p, 1u), 0.0);
}
@fragment fn stem_fragment(in: Body) -> @location(0) vec4f {
  let way = normalize(in.spot - EYE);
  let out = normalize(in.out);
  let facing = -dot(out, way);
  if (facing < 0.0) { discard; }
  let back = mirrors(facing);
  let c = through(in.spot, out, 1u, 1.52, vec3f(0.006, 0.002, 0.003)) * (1.0 - back) + back * lamps(reflect(way, out));
  return vec4f(c + 0.05 * pow(1.0 - facing, 3.0) * vec3f(0.7, 1.0, 1.0), 1.0);
}
@vertex fn water_vertex(@builtin(vertex_index) k: u32) -> Body {
  let at = net(k);
  let side = f32(RINGS - 8u) / f32(RINGS);
  let share = min(1.0, at.y / side);
  let z = view.level * pow(share, 1.6);
  // It gives way with the wall, less and less towards the middle.
  let inwards = 1.0 - saturate((at.y - side) / (1.0 - side));
  var knot = 0u;
  while (knot < arrayLength(&knots) - 2u && 1000.0 * knots[knot + 1u].z < z) { knot++; }
  let a = knots[knot];
  let b = knots[knot + 1u];
  let t = saturate((z / 1000.0 - a.z) / (b.z - a.z));
  let turned = vec2f(cos(at.x), sin(at.x));
  let r = inwards * (radius(z, 0u) + view.swing * mix(a.out, b.out, t) * cos(2.0 * at.x));
  let round = inwards * view.swing * mix(a.round, b.round, t) * sin(2.0 * at.x);
  let p = vec3f(r * turned + round * vec2f(-turned.y, turned.x), z + STEM);
  return Body(placed(p), p, select(aside(p - vec3f(0.0, 0.0, STEM), 0u), vec3f(0.0, 0.0, 1.0), at.y > side), inwards);
}
@fragment fn water_fragment(in: Body) -> @location(0) vec4f {
  let way = normalize(in.spot - EYE);
  // Its surface is level, and its side has the bowl's slope.
  var out = vec3f(0.0, 0.0, 1.0);
  let top = in.spot.z > STEM + view.level - 0.01;
  if (!top) { out = aside(in.spot - vec3f(0.0, 0.0, STEM), 0u); }
  let facing = -dot(out, way);
  if (facing < 0.0) { discard; }
  // Against glass water throws back next to nothing.
  let back = select(0.004, mirrors(facing), top);
  var c = through(in.spot, out, 0u, 1.333, vec3f(0.0060, 0.0016, 0.0009)) * (1.0 - back) + back * (lamps(reflect(way, out)) + wall_at(reflect(way, out)));
  // It climbs a little at the wall, a thin bright line.
  if (top) { c += vec3f(0.10, 0.13, 0.14) * smoothstep(0.94, 0.985, length(in.spot.xy) / radius(view.level, 0u)); }
  return vec4f(c, 1.0);
}
