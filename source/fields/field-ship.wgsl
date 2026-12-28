// The freighter cut open, her cargo, the crane, the quay, the harbour and the sea (runtime/field-ship.ts). Lengths of
// model/ship.ts from the tank's upper left corner, y down; `s` is a place of the far shore, which has its own corner.
// Hull, plates, crates, rope, floor, water, pressure and both forces are where the solver has them. Drawn only: sky,
// shore, wheelhouse, mast, rails, tide staff, silt, rain and the light. Colours are as the eye sees them until `light_of`.
// The harbour across the water is drawn at about an eighth of the scale of what is near.
// Three passes: `still` holds what does not move, painted once a view; `soft` holds, on fewer pixels, what has no edges;
// `sea` lays them together and draws the water's edge and the ship.
struct View {
  across: vec2f, down: vec2f, origin: vec2f, raster: vec2f, // pixels: a length right, a length down, the upper left corner
  cells: vec2f, trolley: f32, rope: f32, held: f32, storm: f32, time: f32, pressed: f32, // `pressed`: 1 to show the pressure
  weight: vec4f, lift: vec4f, // where each arrow starts, and how far it goes down
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> scalars: array<f32>;
@group(0) @binding(2) var<storage, read> more: array<f32>;
@group(0) @binding(3) var grains: texture_2d<f32>; // chance values, `GRAINS` a side
@group(0) @binding(4) var again: sampler;
@group(1) @binding(0) var still: texture_2d<f32>; // over the sky; the quay hides all behind it
@group(1) @binding(1) var soft_sky: texture_2d<f32>; // and how much spray
@group(1) @binding(2) var soft_water: texture_2d<f32>; // and the water nearby: 0 none, 1 nothing else, between them an edge
@group(1) @binding(3) var soft_more: texture_2d<f32>; // the water above a place, foam, pressure
@group(1) @binding(4) var smoothly: sampler;

const SHORE = vec2f(0.9, 0.25);
const SUN = vec2f(7.70, 1.78);
const HORIZON = 2.45;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }

fn hash(a: f32, b: f32) -> f32 {
  var h = u32(i32(floor(a * 4.0))) * 747796405u + u32(i32(floor(b * 4.0))) * 2891336453u + 1013904223u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  h = ((h >> 22u) ^ h) * 747796405u + 2891336453u;
  return f32((h ^ (h >> 15u)) >> 8u) / 16777216.0;
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  return textureSampleLevel(grains, again, (i + 0.5 + f * f * (3.0 - 2.0 * f)) / GRAINS, 0.0).x;
}
fn turned(a: f32, v: vec2f) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}
fn fbm(p: vec2f) -> f32 {
  var q = p;
  var sum = 0.0;
  var share = 0.5;
  for (var k = 0; k < 5; k++) { sum += share * noise(q); q = turned(0.6, q) * 2.03 + vec2f(7.1, 3.7); share *= 0.5; }
  return sum;
}
fn body(k: u32, what: u32) -> f32 { return more[BODY + 16u * k + what]; }
fn pixels() -> f32 { return length(view.across); }
/** How much of a pixel lies inside, for a distance that is negative inside. */
fn within(d: f32) -> f32 { return clamp(0.5 - d * pixels(), 0.0, 1.0); }
fn line(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let way = b - a;
  return length(p - a - way * clamp(dot(p - a, way) / dot(way, way), 0.0, 1.0));
}
fn plane(k: u32, p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), vec2i(view.cells) - 1);
  return scalars[k * u32(view.cells.x) * u32(view.cells.y) + u32(q.y) * u32(view.cells.x) + u32(q.x)];
}
fn plain(k: u32, cell: vec2f) -> f32 {
  let f = floor(cell - 0.5);
  let i = vec2i(f);
  let t = cell - 0.5 - f;
  return mix(mix(plane(k, i), plane(k, i + vec2i(1, 0)), t.x), mix(plane(k, i + vec2i(0, 1)), plane(k, i + vec2i(1, 1)), t.x), t.y);
}
/** The water, smooth through the cells, and its slope a cell. */
fn cover(cell: vec2f) -> vec3f {
  let i = floor(cell);
  let t = cell - i - 0.5;
  let wx = vec3f(0.5 * (0.5 - t.x) * (0.5 - t.x), 0.75 - t.x * t.x, 0.5 * (0.5 + t.x) * (0.5 + t.x));
  let wy = vec3f(0.5 * (0.5 - t.y) * (0.5 - t.y), 0.75 - t.y * t.y, 0.5 * (0.5 + t.y) * (0.5 + t.y));
  let sx = vec3f(t.x - 0.5, -2.0 * t.x, t.x + 0.5);
  let sy = vec3f(t.y - 0.5, -2.0 * t.y, t.y + 0.5);
  var out = vec3f(0.0);
  for (var k = 0; k < 9; k++) {
    let a = k % 3;
    let d = k / 3;
    out += plane(FILLED, vec2i(i) + vec2i(a - 1, d - 1)) * vec3f(wx[a] * wy[d], sx[a] * wy[d], wx[a] * sy[d]);
  }
  return out;
}

// The place, in the shore's own frame.
fn sky(p: vec2f) -> vec3f {
  let up = clamp((HORIZON - p.y) / 2.8, 0.0, 1.0);
  // An overcast morning: pale over the water, slate above.
  var c = mix(vec3f(0.80, 0.85, 0.87), vec3f(0.61, 0.72, 0.79), smoothstep(0.0, 0.30, up));
  c = mix(c, vec3f(0.36, 0.50, 0.62), smoothstep(0.20, 1.0, up));
  c += vec3f(0.10, 0.09, 0.06) * exp(-1.3 * length((p - SUN) * vec2f(0.55, 1.2)));
  let q = vec2f(p.x * 0.30 + 0.02 * view.time, p.y * 1.7);
  let thick = fbm(q * 1.5 + 3.0);
  let cloud = smoothstep(mix(0.42, 0.28, view.storm), 0.78, thick) * smoothstep(0.02, 0.30, up);
  c = mix(c, mix(vec3f(0.54, 0.62, 0.68), vec3f(0.13, 0.17, 0.22), view.storm), 0.55 * cloud);
  return mix(c, mix(vec3f(0.40, 0.46, 0.50), vec3f(0.13, 0.17, 0.22), smoothstep(0.0, 0.7, up)), 0.80 * view.storm);
}
fn windows(q: vec2f, step_: vec2f, half: vec2f, seed: f32) -> f32 {
  let i = floor(q / step_);
  let d = box_distance(q - (i + 0.5) * step_, half);
  return within(d) * step(0.45, hash(i.x + seed, i.y + 3.0 * seed));
}
/** A thing across the harbour: its colour under the haze of its distance, 0 near to 1 gone. */
fn distant(c: vec3f, paint: vec3f, haze: vec3f, away: f32, d: f32) -> vec3f { return mix(c, mix(paint, haze, away), within(d)); }
/** A warehouse on the far quay: brick walls, rows of windows, a pitched roof. `q` from the middle of its foot. */
fn warehouse(c: vec3f, q: vec2f, half: f32, high: f32, brick: vec3f, haze: vec3f, away: f32) -> vec3f {
  if (abs(q.x) > half + 0.03 || q.y > 0.01 || q.y < -high - 0.16) { return c; }
  var out = distant(c, brick, haze, away, max(abs(q.x) - half, max(-high - q.y, q.y)));
  let pane = max(abs(fract(q.x / 0.085 + 0.5) - 0.5) * 0.085 - 0.014, abs(fract(q.y / 0.085) - 0.5) * 0.085 - 0.020);
  if (abs(q.x) < half - 0.03 && q.y < -0.01 && q.y > -high + 0.01) { out = distant(out, brick * 0.45, haze, away, pane); }
  let roof = max(-high - q.y - 0.14 * min(1.0, 2.5 * (1.0 - abs(q.x) / (half + 0.02))), q.y + high);
  return distant(out, vec3f(0.22, 0.25, 0.29), haze, away, max(roof, abs(q.x) - half - 0.02));
}
/** A level-luffing crane on its portal, 35 m to the jib's head. `q` from the middle of its foot; `way` to which side it reaches. */
fn luffing(c: vec3f, q_: vec2f, way: f32, haze: vec3f, away: f32) -> vec3f {
  let q = vec2f(q_.x * way, q_.y);
  if (q.x < -0.35 || q.x > 1.05 || q.y > 0.01 || q.y < -1.45) { return c; }
  let paint = vec3f(0.50, 0.37, 0.19);
  var d = min(line(q, vec2f(-0.17, 0.0), vec2f(-0.07, -0.34)), line(q, vec2f(0.17, 0.0), vec2f(0.07, -0.34))) - 0.018;
  d = min(d, box_distance(q - vec2f(0.0, -0.355), vec2f(0.11, 0.022)));
  d = min(d, box_distance(q - vec2f(0.0, -0.53), vec2f(0.035, 0.16)));
  var out = distant(c, paint, haze, away, d);
  // Machine house with its counterweight, and the cab.
  out = distant(out, paint * 1.1, haze, away, box_distance(q - vec2f(-0.04, -0.74), vec2f(0.15, 0.075)));
  out = distant(out, vec3f(0.20, 0.26, 0.30), haze, away, box_distance(q - vec2f(0.075, -0.755), vec2f(0.03, 0.030)));
  out = distant(out, paint * 0.55, haze, away, box_distance(q - vec2f(-0.20, -0.71), vec2f(0.035, 0.05)));
  // The jib, latticed, its tie and the rope.
  let foot = vec2f(0.08, -0.80);
  let head = vec2f(0.80, -1.36);
  let along = dot(q - foot, normalize(head - foot));
  let off = dot(q - foot, normalize(vec2f(head.y - foot.y, foot.x - head.x)));
  let brace = abs(off - 0.022 * (abs(fract(along / 0.09) - 0.5) * 4.0 - 1.0)) - 0.004;
  d = max(min(brace, abs(abs(off) - 0.024) - 0.006), max(-along, along - length(head - foot)));
  d = min(d, min(line(q, vec2f(-0.03, -0.81), vec2f(-0.02, -1.14)), line(q, vec2f(-0.02, -1.14), head)) - 0.006);
  d = min(d, line(q, head, vec2f(head.x + 0.01, -0.52)) - 0.003);
  d = min(d, box_distance(q - vec2f(head.x + 0.01, -0.50), vec2f(0.022, 0.022)));
  return distant(out, paint * 0.8, haze, away, d);
}
/** A coaster moored at the far quay, seen from the side. `q` from her stern at the waterline. */
fn moored(c: vec3f, q: vec2f, long_: f32, side: vec3f, haze: vec3f, away: f32) -> vec3f {
  if (q.x < -0.05 || q.x > long_ + 0.08 || q.y > 0.03 || q.y < -0.75) { return c; }
  let x = q.x / long_;
  let sheer = -0.17 - 0.07 * smoothstep(0.80, 1.0, x) - 0.03 * smoothstep(0.25, 0.0, x);
  let hull_ = max(max(sheer - q.y, q.y - 0.012), max(-q.x - 0.25 * q.y * 0.3, q.x - long_ + 0.35 * q.y));
  var out = distant(c, side, haze, away, hull_);
  out = distant(out, vec3f(0.40, 0.15, 0.11), haze, away, max(hull_, -q.y - 0.05));
  let house = box_distance(q - vec2f(0.30, -0.28), vec2f(0.19, 0.11));
  out = distant(out, vec3f(0.84, 0.85, 0.83), haze, away, min(house, box_distance(q - vec2f(0.33, -0.43), vec2f(0.12, 0.05))));
  let pane = max(abs(fract(q.x / 0.055) - 0.5) * 0.055 - 0.011, min(abs(q.y + 0.44), abs(q.y + 0.31)) - 0.016);
  if (abs(q.x - 0.32) < 0.10 || (q.y > -0.37 && house < -0.02)) { out = distant(out, vec3f(0.20, 0.26, 0.31), haze, away, pane); }
  out = distant(out, vec3f(0.16, 0.18, 0.20), haze, away, box_distance(q - vec2f(0.16, -0.54), vec2f(0.04, 0.085)));
  out = distant(out, vec3f(0.55, 0.20, 0.14), haze, away, box_distance(q - vec2f(0.16, -0.55), vec2f(0.042, 0.022)));
  // Hatches and masts.
  out = distant(out, side * 1.8, haze, away, box_distance(q - vec2f(0.60 * long_, -0.19), vec2f(0.25 * long_, 0.025)));
  let masts = min(line(q, vec2f(0.42, -0.45), vec2f(0.42, -0.72)), line(q, vec2f(long_ - 0.16, -0.22), vec2f(long_ - 0.16, -0.60))) - 0.005;
  return distant(out, vec3f(0.25, 0.29, 0.32), haze, away, masts);
}
/** The harbour across the water, some 8 times as far off as she lies: hills with a town, sheds, cranes and ships. */
fn far(p: vec2f, sky_: vec3f, gale: f32) -> vec3f {
  var c = sky_;
  let haze = mix(vec3f(0.69, 0.75, 0.78), vec3f(0.22, 0.28, 0.33), gale);
  let range = 2.02 - 0.42 * noise(vec2f(p.x * 0.42 + 1.3, 7.0)) - 0.07 * noise(vec2f(p.x * 1.7, 9.0));
  c = distant(c, vec3f(0.34, 0.45, 0.53), haze, 0.55, range - p.y);
  // The nearer slope is wooded, with houses on it.
  let ridge = 2.33 - 0.36 * noise(vec2f(p.x * 0.75 + 4.0, 2.0)) - 0.05 * noise(vec2f(p.x * 3.1, 5.0)) - 0.016 * noise(vec2f(p.x * 26.0, 3.0));
  let wood = mix(vec3f(0.19, 0.29, 0.27), vec3f(0.27, 0.37, 0.31), noise(p * vec2f(14.0, 22.0))) * (0.9 + 0.2 * noise(p * 55.0));
  c = distant(c, wood, haze, 0.45, ridge - p.y);
  if (p.y > ridge + 0.04 && p.y < 2.36) {
    let cell = floor(p / vec2f(0.10, 0.065));
    let own = hash(cell.x + 17.0, cell.y + 5.0);
    if (own > 0.74) {
      let q = p - (cell + vec2f(0.5 + 0.3 * (hash(cell.x, cell.y) - 0.5), 0.6)) * vec2f(0.10, 0.065);
      let wall = select(vec3f(0.85, 0.83, 0.77), vec3f(0.66, 0.44, 0.34), own > 0.90);
      c = distant(c, wall, haze, 0.38, box_distance(q, vec2f(0.022, 0.014)));
      c = distant(c, vec3f(0.30, 0.20, 0.18), haze, 0.38, max(-q.y - 0.030 + 0.6 * abs(q.x), max(q.y + 0.014, abs(q.x) - 0.027)));
    }
  }
  // A church tower among them.
  let tower = p - vec2f(4.85, 2.30);
  c = distant(c, vec3f(0.55, 0.47, 0.40), haze, 0.42, box_distance(tower + vec2f(0.0, 0.16), vec2f(0.035, 0.16)));
  c = distant(c, vec3f(0.28, 0.42, 0.38), haze, 0.42, max(abs(tower.x) - 0.042 * clamp((tower.y + 0.55) / 0.23, 0.0, 1.0), max(-0.55 - tower.y, tower.y + 0.32)));
  if (p.y < 1.0 || p.y > 2.5) { return c; }
  // The far quay: a silo, warehouses, cranes and what lies there.
  let silo = p - vec2f(1.55, 2.43);
  let drums = abs(fract(silo.x / 0.13) - 0.5) * 2.0;
  c = distant(c, vec3f(0.74, 0.72, 0.66) * (1.06 - 0.22 * drums * drums), haze, 0.30, max(abs(silo.x) - 0.39, max(-0.62 - silo.y, silo.y)));
  c = distant(c, vec3f(0.55, 0.55, 0.53), haze, 0.30, box_distance(silo - vec2f(-0.20, -0.68), vec2f(0.10, 0.07)));
  let brick = vec3f(0.55, 0.33, 0.26);
  c = warehouse(c, p - vec2f(2.75, 2.43), 0.55, 0.30, vec3f(0.58, 0.58, 0.55), haze, 0.32);
  c = warehouse(c, p - vec2f(4.15, 2.43), 0.50, 0.34, brick, haze, 0.32);
  c = warehouse(c, p - vec2f(5.35, 2.43), 0.55, 0.26, vec3f(0.56, 0.60, 0.63), haze, 0.34);
  c = warehouse(c, p - vec2f(7.05, 2.43), 0.70, 0.32, brick * 0.95, haze, 0.32);
  c = warehouse(c, p - vec2f(9.05, 2.43), 0.55, 0.40, vec3f(0.60, 0.59, 0.54), haze, 0.30);
  c = luffing(c, p - vec2f(5.95, 2.43), 1.0, haze, 0.28);
  c = luffing(c, p - vec2f(9.15, 2.43), -1.0, haze, 0.28);
  c = moored(c, p - vec2f(1.05, 2.45), 1.9, vec3f(0.14, 0.24, 0.22), haze, 0.24);
  c = moored(c, p - vec2f(7.75, 2.47), 2.3, vec3f(0.13, 0.17, 0.24), haze, 0.18);
  // The quay wall under them all.
  return distant(c, vec3f(0.26, 0.29, 0.30), haze, 0.28, box_distance(p - vec2f(5.2, 2.448), vec2f(5.0, 0.014)));
}
fn far_water(p: vec2f) -> vec3f {
  let t = clamp((p.y - HORIZON) / 0.45, 0.0, 1.0);
  let ripple = noise(vec2f(p.x * 5.0 / (0.25 + t), p.y * 90.0 / (0.6 + 1.5 * t) + 0.6 * view.time));
  let c = mix(vec3f(0.62, 0.69, 0.72), vec3f(0.34, 0.45, 0.51), smoothstep(0.0, 0.7, t + 0.45 * (ripple - 0.5)));
  return mix(c, vec3f(0.15, 0.21, 0.26), 0.8 * view.storm);
}
// The ship, in her own frame: the keel at 0, the stern at the left.
fn poly(q: vec2f, a: vec2f, b: vec2f) -> f32 {
  let n = normalize(vec2f(b.y - a.y, a.x - b.x));
  return dot(q - a, n);
}
/** How far a place is outside the middle of her plates; negative inside. */
fn hull(q: vec2f) -> f32 {
  var d = -9.0;
  for (var k = 0u; k < 5u; k++) { d = max(d, -poly(q, OUTLINE[k], OUTLINE[k + 1u])); }
  return d;
}
/** The rim of her side as it is painted, never below the deck that the water meets. */
fn sheer(x: f32) -> f32 {
  if (x < AFT) { return mix(RAIL, OUTLINE[0].y, smoothstep(0.75, 0.05, x)); }
  if (x < FORE) { return RAIL; }
  return mix(DECK_FORE, OUTLINE[5].y, smoothstep(FORE, OUTLINE[5].x, x));
}
/** How far a place is from the plates that the water meets, but for the decks and the wheelhouse. */
fn plates(q: vec2f) -> f32 {
  var d = 9.0;
  let first = u32(body(HULL, B_FIRST));
  for (var k = 0u; k < u32(body(HULL, B_SLABS)); k++) {
    if (k == 6u || k == 7u || k == 11u) { continue; }
    let o = SLAB + 8u * (first + k);
    if (more[o + 2u] > 0.0) { d = min(d, box_distance(turned(-more[o + 4u], q - CENTRE - vec2f(more[o], more[o + 1u])), vec2f(more[o + 2u], more[o + 3u]))); }
  }
  return d;
}
fn rail(q: vec2f, from_: f32, to: f32, base: f32) -> f32 {
  let x = clamp(q.x, from_, to);
  let post = abs(fract((x - from_) / 0.11 + 0.5) - 0.5) * 0.11;
  let upright = max(max(post - 0.0035, abs(q.x - 0.5 * (from_ + to)) - 0.5 * (to - from_)), max(base - 0.13 - q.y, q.y - base));
  let bar = min(abs(q.y - base + 0.128), abs(q.y - base + 0.07)) - 0.0035;
  return min(upright, max(bar, abs(q.x - 0.5 * (from_ + to)) - 0.5 * (to - from_)));
}
/** Figures on her side: how far off their strokes are, for one high about its middle. */
fn marks(q: vec2f, x: f32) -> f32 {
  // A tick every 20 cm, and the metres as figures, as they are read off a real hull.
  if (abs(q.x - x) > 0.09 || q.y > 0.0 || q.y < -0.66) { return 9.0; }
  let step_ = abs(fract(q.y / 0.04 + 0.5) - 0.5) * 0.04;
  let whole = round(-q.y / 0.2);
  var d = max(step_ - 0.0032, abs(q.x - x - 0.028) - 0.016);
  if (whole >= 1.0) { d = min(d, figure((q - vec2f(x - 0.026, -0.2 * whole)) / 0.062, u32(whole)) * 0.062 - 0.0052); }
  return d;
}
/** Far things first. */
fn freighter(q: vec2f, under: vec3f, sea: f32, d: f32) -> vec3f {
  var c = under;
  if (q.y < -0.60) {
    let grey = vec3f(0.60, 0.64, 0.65);
    // Exhaust, mast with lamp and radar, forward light.
    c = mix(c, vec3f(0.20, 0.23, 0.25) * (0.8 + 0.5 * smoothstep(0.05, -0.02, abs(q.x - 0.36))), within(box_distance(q - vec2f(0.34, -1.20), vec2f(0.055, 0.11))));
    c = mix(c, grey * 0.55, within(min(line(q, vec2f(0.70, -1.10), vec2f(0.70, -1.74)) - 0.007, line(q, vec2f(0.62, -1.52), vec2f(0.78, -1.52)) - 0.005)));
    c = mix(c, grey * 0.8, within(box_distance(q - vec2f(0.70, -1.60), vec2f(0.075, 0.012))));
    c = mix(c, grey * 0.55, within(line(q, vec2f(4.46, -0.80), vec2f(4.46, -1.22)) - 0.006));
    c = mix(c, vec3f(0.95, 0.93, 0.84), within(min(length(q - vec2f(0.70, -1.75)), length(q - vec2f(4.46, -1.23))) - 0.011));
    c = mix(c, grey * 0.85, within(min(rail(q, 0.03, 0.24, -0.79), rail(q, 4.02, 4.72, -0.76))));
    let h = q - HOUSE.xy;
    let house = box_distance(h, HOUSE.zw);
    var white = vec3f(0.70, 0.73, 0.73) * (0.80 + 0.20 * smoothstep(-HOUSE.z, HOUSE.z, h.x));
    white *= 0.96 + 0.05 * noise(h * vec2f(18.0, 6.0));
    white *= mix(0.82, 1.0, smoothstep(0.001, 0.005, abs(h.y - 0.02)));
    let pane = abs(fract((h.x + 0.26) / 0.13) - 0.5) * 0.13;
    let glass = max(max(pane - 0.049, abs(h.x) - 0.255), abs(h.y + 0.105) - 0.052);
    white = mix(white, vec3f(0.30, 0.34, 0.36), within(glass - 0.007));
    white = mix(white, mix(vec3f(0.10, 0.15, 0.18), vec3f(0.34, 0.44, 0.48), smoothstep(0.02, -0.03, h.y + 0.105 + 0.25 * (pane - 0.03))), within(glass));
    let door = box_distance(h - vec2f(0.19, 0.115), vec2f(0.042, 0.085)) - 0.010;
    white = mix(white, vec3f(0.46, 0.51, 0.53), within(door));
    white = mix(white, vec3f(0.30, 0.34, 0.36), within(abs(door) - 0.002));
    white = mix(white, vec3f(0.12, 0.16, 0.19), within(length(h - vec2f(-0.12, 0.11)) - 0.030));
    c = mix(c, white, within(house));
    c = mix(c, vec3f(0.34, 0.38, 0.40), within(box_distance(h + vec2f(0.0, HOUSE.w + 0.010), vec2f(0.335, 0.013))));
  }
  let above = sheer(q.x) - q.y;
  let body = max(d, above);
  if (body < 0.06) {
    var shell: vec3f;
    if (q.x > AFT && q.x < FORE) {
      // The hold: far plates with their frames, in even grey, so that water and cargo stand out.
      let up = clamp(-q.y / -RAIL, 0.0, 1.0);
      var in_ = mix(vec3f(0.155, 0.175, 0.19), vec3f(0.29, 0.32, 0.335), up);
      let rib = abs(fract((q.x - AFT) / 0.20 + 0.5) - 0.5) * 0.20;
      in_ *= mix(1.25, 1.0, smoothstep(0.008, 0.012, rib)) * mix(0.72, 1.0, smoothstep(0.012, 0.030, rib));
      in_ *= mix(0.85, 1.0, smoothstep(0.002, 0.008, abs(q.y + 0.40)));
      in_ *= 0.92 + 0.14 * fbm(q * vec2f(9.0, 14.0));
      in_ = mix(in_, in_ * vec3f(0.42, 0.75, 0.82) + vec3f(0.01, 0.06, 0.08), sea);
      shell = in_;
    } else {
      // Outside: slate above the load line, red lead below it; welded plates.
      var out = vec3f(0.165, 0.205, 0.235);
      let sweep = q.y + 0.43;
      out = mix(out, vec3f(0.36, 0.150, 0.125), within(-sweep));
      out = mix(out, vec3f(0.78, 0.80, 0.79), within(abs(sweep) - 0.006));
      let seam = min(abs(fract(q.x / 0.40 + 0.21) - 0.5) * 0.40, abs(fract(q.y / 0.22 + 0.3) - 0.5) * 0.22);
      out *= mix(0.84, 1.0, smoothstep(0.001, 0.005, seam));
      out *= 0.90 + 0.18 * fbm(q * vec2f(6.0, 10.0));
      out = mix(out, vec3f(0.27, 0.20, 0.17), 0.35 * smoothstep(0.62, 0.85, fbm(vec2f(q.x * 13.0, q.y * 2.6))));
      out *= 1.0 + 0.35 * smoothstep(0.03, 0.0, -above);
      // Draught marks at both ends, and the load line: a ring with a bar through it.
      let white_ = vec3f(0.88, 0.90, 0.88);
      out = mix(out, white_, within(min(marks(q, 0.33), marks(q, 4.12))));
      let ring = q - vec2f(0.74, -0.43);
      out = mix(out, white_, within(min(abs(length(ring) - 0.046) - 0.0055, box_distance(ring, vec2f(0.075, 0.0055)))));
      out = mix(out, vec3f(0.07, 0.09, 0.10), within(length(q - vec2f(4.56, -0.60)) - 0.024));
      out = mix(out, out * vec3f(0.50, 0.80, 0.86) + vec3f(0.0, 0.03, 0.05), sea);
      shell = out;
    }
    c = mix(c, shell, within(body - 0.5 * PLATE));
    // The plates themselves where she is cut open: hatched, as a section is drawn.
    if (abs(d) > 0.05 && min(abs(q.x - AFT), min(abs(q.x - FORE), abs(q.x - MIDDLE))) > 0.05) { return c; }
    let cut = plates(q);
    var metal = vec3f(0.66, 0.70, 0.71) * mix(0.74, 1.0, step(0.45, fract((q.x + q.y) * 34.0)));
    metal = mix(metal, vec3f(0.80, 0.84, 0.84), smoothstep(-0.007, -0.003, cut));
    c = mix(c, metal, within(cut));
  }
  return c;
}
/** The crane is a gantry on rails that stands over the stock: two legs with wheels, and a beam that reaches out over the ship. */
fn crane(p: vec2f, under: vec3f) -> vec3f {
  var c = under;
  if (p.x < 1.1 || p.x > 6.8 || p.y > QUAY_TOP + 0.01 || p.y < ARM - 0.10) { return c; }
  let paint = vec3f(0.50, 0.47, 0.36);
  for (var k = 0u; k < 2u; k++) {
    let u = vec2f(p.x - LEGS[k], p.y);
    let mast = max(abs(u.x) - 0.055, max(ARM - p.y, p.y - QUAY_TOP + 0.10));
    if (mast < 0.02) {
      let t = abs(fract((p.y - ARM) / 0.17) - 0.5) * 2.0;
      let brace = abs(u.x - 0.055 * (2.0 * t - 1.0)) * 0.8 - 0.005;
      let posts = abs(abs(u.x) - 0.046) - 0.009;
      c = mix(c, paint * (0.62 + 0.36 * step(0.0, u.x)), within(max(min(brace, posts), mast)));
    }
    c = mix(c, paint * 0.66, within(box_distance(u - vec2f(0.0, QUAY_TOP - 0.085), vec2f(0.115, 0.024)) - 0.006));
    c = mix(c, vec3f(0.12, 0.14, 0.15), within(length(vec2f(abs(u.x) - 0.075, u.y - QUAY_TOP + 0.030)) - 0.028));
  }
  let arm = max(abs(p.y - ARM) - 0.050, max(1.20 - p.x, p.x - 6.60));
  if (arm < 0.02) {
    let t = abs(fract(p.x / 0.18) - 0.5) * 2.0;
    let brace = abs(p.y - ARM - 0.050 * (2.0 * t - 1.0)) * 0.8 - 0.0045;
    let chords = abs(abs(p.y - ARM) - 0.043) - 0.0075;
    c = mix(c, paint * (0.72 + 0.4 * step(p.y, ARM - 0.03)), within(max(min(brace, chords), arm)));
  }
  let cab = box_distance(p - vec2f(LEGS.y + 0.15, ARM + 0.135), vec2f(0.070, 0.075)) - 0.008;
  c = mix(c, paint * 0.9, within(cab));
  c = mix(c, vec3f(0.24, 0.32, 0.36), within(box_distance(p - vec2f(LEGS.y + 0.16, ARM + 0.120), vec2f(0.050, 0.038))));
  return c;
}
/** Trolley, rope and hook: the rope leans as its load swings. */
fn hook(p: vec2f, under: vec3f) -> vec3f {
  var c = under;
  let trolley = vec2f(view.trolley, ARM + 0.045);
  var end_ = vec2f(view.trolley, ARM + view.rope);
  if (view.held >= 0.0) {
    let k = u32(view.held);
    end_ = vec2f(body(k, B_X), body(k, B_Y)) + turned(body(k, B_TURN), vec2f(0.0, -more[SLAB + 8u * u32(body(k, B_FIRST)) + 3u]));
  }
  if (p.x < min(trolley.x, end_.x) - 0.2 || p.x > max(trolley.x, end_.x) + 0.2 || p.y < ARM - 0.05 || p.y > end_.y + 0.05) { return c; }
  let top = vec2f(0.0, -0.105);
  c = mix(c, vec3f(0.20, 0.17, 0.19), within(min(line(p, trolley + vec2f(-0.02, 0.0), end_ + top + vec2f(-0.012, 0.0)), line(p, trolley + vec2f(0.02, 0.0), end_ + top + vec2f(0.012, 0.0))) - 0.0045));
  c = mix(c, vec3f(0.22, 0.20, 0.23), within(box_distance(p - trolley, vec2f(0.095, 0.026)) - 0.006));
  c = mix(c, vec3f(0.62, 0.55, 0.30), within(box_distance(p - end_ + vec2f(0.0, 0.085), vec2f(0.028, 0.030)) - 0.010));
  c = mix(c, vec3f(0.16, 0.15, 0.17), within(max(abs(length(p - end_ + vec2f(0.0, 0.022)) - 0.024) - 0.007, p.x - end_.x - 0.016)));
  return c;
}
fn quay(p: vec2f, under: vec3f, gale: f32) -> vec3f {
  let d = max(p.x - QUAY, QUAY_TOP - p.y);
  if (d > 0.02) { return under; }
  // Cast blocks of 3 m by 2, and a coping.
  let row = floor((p.y - QUAY_TOP - 0.10) / 0.40);
  let x = p.x / 0.60 + 0.5 * row + 0.33;
  let cell = vec2f(fract(x), fract((p.y - QUAY_TOP - 0.10) / 0.40));
  var c = vec3f(0.37, 0.40, 0.41) * (0.94 + 0.10 * hash(floor(x), row));
  c *= 0.88 + 0.22 * fbm(p * 7.0 + 20.0 * hash(floor(x), row));
  let edge = min(min(cell.x, 1.0 - cell.x) * 0.60, min(cell.y, 1.0 - cell.y) * 0.40);
  c *= mix(0.60, 1.0, smoothstep(0.001, 0.008, edge));
  if (p.y < QUAY_TOP + 0.10) { c = vec3f(0.50, 0.53, 0.53) * (0.90 + 0.16 * fbm(p * 12.0)) * mix(0.6, 1.0, smoothstep(0.0, 0.012, QUAY_TOP + 0.10 - p.y)); }
  c = mix(c, vec3f(0.74, 0.78, 0.78), 0.8 * within(p.y - QUAY_TOP - 0.008));
  let wet = smoothstep(LEVEL - 0.20, LEVEL - 0.02, p.y + 0.05 * noise(vec2f(p.x * 9.0, 1.0)));
  c = mix(c, c * vec3f(0.48, 0.60, 0.56), wet);
  c = mix(c, vec3f(0.04, 0.12, 0.16), 0.78 * smoothstep(LEVEL, BED + 0.2, p.y));
  c *= 1.0 - 0.35 * gale;
  // The tide staff: black and white by the half metre.
  let staff = box_distance(p - vec2f(QUAY - 0.075, 0.5 * (QUAY_TOP + 0.10 + BED)), vec2f(0.032, 0.5 * (BED - QUAY_TOP - 0.10)));
  // Its left half has the metres, its right half a tick every 20 cm.
  let dark = select(step(fract((p.y - LEVEL) / 0.04), 0.35), step(0.5, fract(0.5 * floor((p.y - LEVEL) / 0.2))), p.x < QUAY - 0.075);
  c = mix(c, mix(vec3f(0.80, 0.83, 0.82), vec3f(0.12, 0.14, 0.15), dark) * mix(1.0, 0.30, smoothstep(LEVEL - 0.02, LEVEL + 0.5, p.y)), within(staff));
  return mix(under, c, within(d));
}
/** The water over a place, as a length. */
fn above_of(cell: vec2f) -> f32 { return plain(LIGHT, cell) * CELL; }

struct Sheet { @builtin(position) at: vec4f, @location(0) place: vec2f, }
@vertex fn sea_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.down.y - view.across.y * view.down.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.down.y - away.y * view.down.x, away.y * view.across.x - away.x * view.across.y) / area);
}
fn rain(p: vec2f) -> f32 {
  let x = 40.0 + p.x + 0.35 * p.y;
  let y = 40.0 + p.y;
  // Starts again after a while: far along, the noise would lose its fineness.
  let fall = 9.0 * fract(view.time / 16.0) * 16.0 - 100.0;
  return smoothstep(0.50, 0.85, noise(vec2f(x * 95.0, y * 3.0 - fall)) * noise(vec2f(x * 41.0, y * 1.7 - 0.6 * fall)) * 1.35);
}
/** Dark towards the edges, and the veil of rain. */
fn finish(p: vec2f, c: vec3f) -> vec3f {
  let edge = (p - vec2f(4.3, 1.75)) / vec2f(6.2, 3.8);
  return c * (1.0 - mix(0.22, 0.45, view.storm) * dot(edge, edge)) + (hash(p.x * 91.0, p.y * 57.0) - 0.5) * 0.008;
}
/** The water's pressure as the solver has it, in kPa. */
fn pressure(p: vec2f) -> f32 { return max(plain(PRESSURE, p / CELL), 0.0); }
fn scale_of(kpa: f32) -> vec3f {
  let t = clamp(kpa / 70.0, 0.0, 1.0);
  var c = mix(vec3f(0.10, 0.17, 0.33), vec3f(0.12, 0.45, 0.55), smoothstep(0.0, 0.33, t));
  c = mix(c, vec3f(0.55, 0.70, 0.38), smoothstep(0.30, 0.66, t));
  return mix(c, vec3f(0.96, 0.82, 0.34), smoothstep(0.62, 1.0, t));
}
/** How hard the water presses on each stretch of her plates, drawn as long as it is great, from outside. */
fn pressing(q: vec2f, under: vec3f) -> vec3f {
  var c = under;
  let pose = vec3f(body(HULL, B_X), body(HULL, B_Y), body(HULL, B_TURN));
  for (var k = 0u; k < 5u; k++) {
    let a = OUTLINE[k];
    let way = normalize(OUTLINE[k + 1u] - a);
    let n = vec2f(-way.y, way.x);
    let long_ = length(OUTLINE[k + 1u] - a);
    let along = dot(q - a, way);
    let off = dot(q - a, n) - 0.5 * PLATE;
    if (along < 0.0 || along > long_ || off < -0.01 || off > 0.6) { continue; }
    let at = (floor(along / 0.10) + 0.5) * 0.10;
    let here = pressure(pose.xy + turned(pose.z, a + way * along + n * 0.06 - CENTRE)) * 0.014;
    let there = pressure(pose.xy + turned(pose.z, a + way * min(at, long_) + n * 0.06 - CENTRE)) * 0.014;
    if (here < 0.01) { continue; }
    let ink = vec3f(0.95, 0.98, 0.98);
    c = mix(c, mix(c, ink, 0.20), within(off - here));
    c = mix(c, ink, within(abs(off - here) - 0.004));
    let side = abs(along - at);
    c = mix(c, ink, within(max(min(side - 0.004, max((side - off * 0.45) * 0.91, off - 0.045)), off - there)));
  }
  return c;
}
/** What does not move: far shore, crane and quay. The quay's edge to the water is left to `sea`. */
fn at_rest(p: vec2f, under: vec3f) -> vec3f {
  let s = p + SHORE;
  let gale = round(24.0 * view.storm) / 24.0;
  var c = under;
  if (s.y <= HORIZON + 0.02) { c = crane(p, far(s, c, gale)); }
  if (p.x < QUAY - 0.04) { c = quay(p, c, gale); }
  return c;
}
@fragment fn still_fragment(in: Sheet) -> @location(0) vec4f {
  let dark = at_rest(in.place, vec3f(0.0));
  return vec4f(dark, 1.0 - (at_rest(in.place, vec3f(1.0)) - dark).x);
}

struct Soft { @location(0) sky: vec4f, @location(1) water: vec4f, @location(2) more: vec4f, }
@fragment fn soft_fragment(in: Sheet) -> Soft {
  let p = in.place;
  let cell = p / CELL;
  // The tank ends below the picture's upper edge: nothing of its top row reaches up from there.
  let tank = smoothstep(0.02, 0.2, p.y);
  var out: Soft;
  if (p.y < LEVEL + 0.7) {
    out.sky = vec4f(sky(p + SHORE), 0.0);
    let thin = plain(COVER, cell) * tank;
    if (thin > 0.03) {
      // Spray, too thin to have a surface: only away from one.
      let much = max(max(plain(FILLED, cell + vec2f(5.0, 0.0)), plain(FILLED, cell - vec2f(5.0, 0.0))), max(plain(FILLED, cell + vec2f(0.0, 5.0)), plain(FILLED, cell - vec2f(0.0, 5.0))));
      out.sky.a = 0.5 * smoothstep(0.03, 0.5, thin) * (1.0 - smoothstep(0.15, 0.5, much));
    }
  }
  let above = above_of(cell) * tank;
  let down = max(p.y - LEVEL, 0.0);
  var w = mix(mix(vec3f(0.21, 0.52, 0.57), vec3f(0.045, 0.19, 0.27), 1.0 - exp(-0.95 * above)), mix(vec3f(0.105, 0.31, 0.40), vec3f(0.022, 0.096, 0.163), 1.0 - exp(-1.05 * above)), view.storm);
  // Beams of the pale sky, bent steeper by the surface, and broken up by its ripples.
  let along = p.x + 0.42 * down;
  let beam = noise(vec2f(along * 2.6 + 0.1 * view.time, 1.0)) * noise(vec2f(along * 7.5 - 0.15 * view.time, 5.0));
  w += vec3f(0.07, 0.11, 0.10) * smoothstep(0.24, 0.72, beam) * exp(-0.75 * down) * smoothstep(0.0, 0.12, above) * (1.0 - 0.8 * view.storm);
  var least = 9.0;
  var most = 0.0;
  for (var k = 0; k < 25; k++) {
    let here = plane(FILLED, vec2i(floor(cell)) + vec2i(k % 5, k / 5) - 2);
    least = min(least, here);
    most = max(most, here);
  }
  out.water = vec4f(w, select(select(0.5, 0.0, most < 0.04), 1.0, least > 0.8));
  out.more = vec4f(above, plain(FOAM, cell), 0.0, 0.0);
  if (view.pressed > 0.0) { out.more.z = pressure(p); }
  return out;
}

/** The water and its slope as `cover` has them; away from an edge it is known without. */
fn water_at(cell: vec2f, near: f32) -> vec3f {
  if (near < 0.001) { return vec3f(0.0); }
  if (near > 0.999) { return vec3f(1.0, 0.0, 0.0); }
  return cover(cell);
}
/** All but quay, hook and rain; how deep in the sea, 0 to 1, comes last. */
fn harbour(p: vec2f, uv: vec2f, rest: vec4f) -> vec4f {
  let air = textureSampleLevel(soft_sky, smoothly, uv, 0.0);
  let water = textureSampleLevel(soft_water, smoothly, uv, 0.0);
  let extra = textureSampleLevel(soft_more, smoothly, uv, 0.0);
  let s = p + SHORE;
  var c = air.rgb * (1.0 - rest.a) + rest.rgb;
  let cell = p / CELL;
  let full = water_at(cell, water.a);
  let steep = max(length(full.yz), 0.02);
  let deep = (full.x - 0.5) / steep * CELL;
  let wet = within(-deep) * smoothstep(0.02, 0.2, p.y);
  if (s.y > HORIZON + 0.02 && wet < 1.0) { c = far_water(s); }
  let above = extra.x;
  let sea = smoothstep(0.02, 0.16, above) * step(QUAY, p.x);
  let ship = vec3f(body(HULL, B_X), body(HULL, B_Y), body(HULL, B_TURN));
  let q = turned(-ship.z, p - ship.xy) + CENTRE;
  let boxed = q.x > -0.15 && q.x < OUTLINE[5].x + 0.15 && q.y < 0.1 && q.y > -1.95;
  // How far outside her plates and her rim, and outside her hold.
  var d = 9.0;
  var outside = 9.0;
  if (boxed) {
    d = hull(q);
    outside = max(d, sheer(q.x) - q.y);
  }
  let inside_ = max(outside, max(AFT - q.x, q.x - FORE));
  // The sea before the ship is drawn: what lies behind it is far down and dark.
  if (inside_ > 0.0 && (wet > 0.0 || above > 0.04)) {
    var w = water.rgb;
    let motes = noise(p * 70.0) * noise(p * 31.0 + 5.0);
    w += 0.10 * smoothstep(0.66, 0.85, motes) * vec3f(0.7, 0.8, 0.7);
    // The line of light belongs to the surface under the sky, not to air below it; close to her plates there is none.
    let up = smoothstep(0.03, 0.09, outside) * clamp(full.z / steep * 0.85 + full.y / steep * 0.25 + 0.1, 0.0, 1.0) * (1.0 - smoothstep(0.04, 0.12, above));
    w = mix(w, mix(vec3f(0.68, 0.82, 0.85), vec3f(0.55, 0.68, 0.72), view.storm), 0.50 * up * smoothstep(0.050, 0.0, deep));
    w = mix(w, mix(vec3f(0.95, 0.98, 0.98), vec3f(0.86, 0.92, 0.94), view.storm), 0.90 * up * smoothstep(0.013, 0.003, deep));
    w = mix(w, mix(vec3f(0.62, 0.72, 0.74), vec3f(0.90, 0.94, 0.94), exp(-3.0 * above)), 0.85 * smoothstep(0.12, 0.60, extra.y));
    if (view.pressed > 0.0) {
      w = scale_of(extra.z);
      // A line at every 10 kPa: a metre of water.
      w = mix(w, vec3f(0.95), 0.45 * within(abs(fract(extra.z / 10.0 + 0.5) - 0.5) * 10.0 / 49.0 - 0.003));
    }
    c = mix(c, w, wet);
    if (above > 0.04) {
      // Air on its way up: clear in the middle, silvery towards its edge.
      let bubble = mix(w * 1.25 + vec3f(0.03, 0.06, 0.06), vec3f(0.60, 0.76, 0.75), smoothstep(0.05, 0.5, full.x) * (0.45 + 0.4 * clamp(-full.z / steep, 0.0, 1.0)));
      c = mix(c, mix(bubble, w, smoothstep(0.35, 0.75, full.x)), smoothstep(0.04, 0.12, above));
    }
  }
  if (boxed) { c = freighter(q, c, sea, d); }
  if (inside_ < 0.0) {
    // Close to the plates it looks further in: the sea outside must not show through them.
    let aside = turned(ship.z, vec2f(0.0, max(0.07 + d, 0.0)));
    let near = textureSampleLevel(soft_water, smoothly, uv - (aside.x * view.across + aside.y * view.down) / view.raster, 0.0).a;
    let inner = water_at(cell - aside / CELL, near);
    let sharp = max(length(inner.yz), 0.02);
    // Water in the hold: clear enough to see the plates and the cargo through it, lighter towards its surface, and
    // white only where it is foam.
    let shine = smoothstep(0.075, 0.0, (inner.x - 0.5) / sharp * CELL) * clamp(inner.z / sharp, 0.0, 1.0);
    var w = c * vec3f(0.35, 0.70, 0.76) + vec3f(0.03, 0.14, 0.16) + shine * mix(vec3f(0.16, 0.20, 0.18), vec3f(0.08, 0.15, 0.17), view.storm);
    w = mix(w, vec3f(0.80, 0.86, 0.86), 0.65 * smoothstep(0.15, 0.70, extra.y));
    c = mix(c, w, smoothstep(0.42, 0.62, inner.x));
  }
  if (wet < 0.9 && p.x > QUAY && (inside_ < 0.0 || outside > 0.0)) { c = mix(c, mix(vec3f(0.88, 0.93, 0.94), vec3f(0.74, 0.80, 0.84), view.storm), air.a); }
  if (p.y > BED - 0.03) {
    // Silt with ripples.
    let bed = BED + 0.010 * noise(vec2f(p.x * 0.9, 4.0)) - 0.012 * noise(vec2f(p.x * 6.0, 2.0));
    let below = p.y - bed;
    var silt = mix(vec3f(0.24, 0.31, 0.31), vec3f(0.06, 0.13, 0.17), smoothstep(0.0, 0.34, below));
    silt *= 0.84 + 0.30 * noise(vec2f(p.x * 18.0 + 4.0 * noise(p * 4.0), p.y * 60.0));
    let net = abs(noise(vec2f(p.x * 5.0 + 0.2 * view.time, 3.0 + 14.0 * below)) - 0.5);
    silt += vec3f(0.10, 0.12, 0.10) * smoothstep(0.10, 0.0, net) * smoothstep(0.12, 0.0, below) * (1.0 - 0.7 * view.storm);
    c = mix(c, silt, within(-below));
  }
  if (view.pressed > 0.0) { c = pressing(q, c); }
  // The quay's edge, a rubber fender down its wall, a bollard, and the line to the ship.
  let post = vec2f(QUAY - 0.07, QUAY_TOP);
  if (p.x < QUAY + 0.1 && p.y > QUAY_TOP - 0.2) {
    c = quay(p, c, view.storm);
    let fender = box_distance(p - vec2f(QUAY + 0.022, QUAY_TOP + 0.36), vec2f(0.022, 0.26)) - 0.006;
    c = mix(c, vec3f(0.085, 0.095, 0.10) * (1.0 + 0.8 * step(0.5, fract(p.y / 0.13))), within(fender));
    let bollard = min(box_distance(p - post + vec2f(0.0, 0.05), vec2f(0.034, 0.05)), box_distance(p - post + vec2f(0.0, 0.105), vec2f(0.055, 0.012)) - 0.007);
    c = mix(c, vec3f(0.12, 0.14, 0.15), within(bollard));
  }
  let rim = ship.xy + turned(ship.z, OUTLINE[0] - CENTRE + vec2f(0.05, 0.05));
  let way = rim - post + vec2f(0.0, 0.08);
  let t = (p.x - post.x) / max(way.x, 0.05);
  if (t > 0.0 && t < 1.0) {
    let slack = clamp(0.75 - length(way), 0.02, 0.22);
    let y = post.y - 0.08 + t * way.y + slack * 2.0 * t * (1.0 - t);
    let slope = (way.y + 2.0 * slack * (1.0 - 2.0 * t)) / way.x;
    c = mix(c, vec3f(0.62, 0.58, 0.48) * (0.75 + 0.35 * step(0.5, fract(p.x * 60.0 + p.y * 24.0))), within(abs(p.y - y) / sqrt(1.0 + slope * slope) - 0.0095));
  }
  return vec4f(c, sea);
}
@fragment fn sea_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.place;
  let rest = textureLoad(still, vec2i(in.at.xy), 0);
  var c = vec4f(rest.rgb, 0.0);
  if (p.x > QUAY - 0.13 || p.y < QUAY_TOP + 0.01) { c = harbour(p, in.at.xy / view.raster, rest); }
  c = vec4f(hook(p, c.rgb), c.a);
  if (view.storm > 0.01 && p.y < LEVEL) { c += 0.11 * view.storm * rain(p) * vec4f(0.7, 0.8, 0.9, 0.0) * (1.0 - c.a) * smoothstep(LEVEL, LEVEL - 0.5, p.y); }
  return vec4f(light_of(finish(p, c.rgb)), 1.0);
}

struct Thing { @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) @interpolate(flat) id: u32, @location(2) place: vec2f, }
@vertex fn thing_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Thing {
  var out: Thing;
  out.at = vec4f(2.0, 2.0, 0.0, 1.0);
  if (i <= HULL || body(i, B_ON) == 0.0) { return out; }
  let o = SLAB + 8u * u32(body(i, B_FIRST));
  let half = vec2f(more[o + 2u], more[o + 3u]) + 1.0 / pixels();
  out.local = (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0) * half;
  out.place = vec2f(body(i, B_X), body(i, B_Y)) + turned(body(i, B_TURN), out.local);
  let pixel = view.origin + out.place.x * view.across + out.place.y * view.down;
  out.at = vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
  out.id = i;
  return out;
}
fn crate_of(q: vec2f, half: vec2f, seed: f32) -> vec3f {
  let board = half.x / 3.5;
  let row = floor((q.y + half.y) / board);
  var c = mix(vec3f(0.52, 0.42, 0.30), vec3f(0.60, 0.49, 0.36), hash(row, seed));
  c *= 0.86 + 0.24 * noise(vec2f(q.x * 9.0 + 20.0 * row, q.y * 120.0 + seed));
  c *= mix(0.45, 1.0, smoothstep(0.001, 0.006, abs(fract((q.y + half.y) / board + 0.5) - 0.5) * board));
  let rim = min(half.x - abs(q.x), half.y - abs(q.y));
  let frame = min(rim - 0.046, abs(q.x + q.y) / 1.4142 - 0.024);
  let lath = vec3f(0.66, 0.55, 0.41) * (0.86 + 0.22 * noise(vec2f((q.x - q.y) * 9.0, (q.x + q.y) * 70.0) + seed));
  c = mix(c * mix(0.55, 1.0, smoothstep(0.0, 0.022, frame)), lath, within(frame));
  c = mix(c, vec3f(0.24, 0.20, 0.17), within(length(abs(q) - half + 0.023) - 0.006));
  return c;
}
fn steel_of(q: vec2f, half: vec2f) -> vec3f {
  let rim = min(half.x - abs(q.x), half.y - abs(q.y));
  let wave = sin(q.x / 0.030 * 3.14159);
  var c = vec3f(0.17, 0.29, 0.38) * (0.94 + 0.22 * wave);
  c = mix(c, vec3f(0.36, 0.19, 0.11), 0.55 * smoothstep(0.62, 0.80, fbm(q * vec2f(16.0, 7.0) + 9.0)));
  let frame = rim - 0.028;
  c = mix(c * mix(0.55, 1.0, smoothstep(0.0, 0.016, frame)), vec3f(0.13, 0.27, 0.37), within(frame));
  return c;
}
/** The figures 0, 1, 2 and 5 and a t, one high about their middle; how far off their strokes are. */
fn figure(q: vec2f, which: u32) -> f32 {
  switch (which) {
    case 0u: { return abs(box_distance(q, vec2f(0.06, 0.26)) - 0.19); }
    case 1u: { return min(line(q, vec2f(0.06, -0.45), vec2f(0.06, 0.45)), line(q, vec2f(0.06, -0.45), vec2f(-0.14, -0.27))); }
    case 2u: {
      let bow = select(9.0, abs(length(q - vec2f(0.0, -0.21)) - 0.24), q.y < -0.21 || (q.x > 0.0 && q.y < -0.06));
      return min(bow, min(line(q, vec2f(0.20, -0.08), vec2f(-0.24, 0.45)), line(q, vec2f(-0.24, 0.45), vec2f(0.26, 0.45))));
    }
    case 3u: {
      let bow = select(9.0, abs(length(q - vec2f(0.0, -0.22)) - 0.22), q.x > 0.0 || q.y < -0.30);
      return min(bow, select(9.0, abs(length(q - vec2f(0.0, 0.22)) - 0.24), q.x > 0.0 || q.y > 0.30));
    }
    case 5u: {
      let bow = select(9.0, abs(length(q - vec2f(-0.03, 0.17)) - 0.28), q.x > -0.03 || q.y > 0.30);
      return min(bow, min(line(q, vec2f(-0.20, -0.45), vec2f(0.22, -0.45)), min(line(q, vec2f(-0.20, -0.45), vec2f(-0.22, -0.09)), line(q, vec2f(-0.22, -0.09), vec2f(-0.03, -0.11)))));
    }
    default: { return min(line(q, vec2f(-0.02, -0.40), vec2f(-0.02, 0.45)), min(line(q, vec2f(-0.17, -0.16), vec2f(0.15, -0.16)), line(q, vec2f(-0.02, 0.45), vec2f(0.12, 0.45)))); }
  }
}
/** The weight on a plate, as written on it. */
fn weight_of(q: vec2f, tonnes: u32, under: vec3f) -> vec3f {
  let plate = box_distance(q, vec2f(0.112, 0.062)) - 0.008;
  if (plate > 0.01) { return under; }
  let high = 0.082;
  let d = min(min(figure((q - vec2f(-0.068, 0.0)) / high, tonnes / 10u), figure((q - vec2f(-0.012, 0.0)) / high, tonnes % 10u)), figure((q - vec2f(0.064, 0.0)) / high, 10u)) * high;
  let c = mix(under, vec3f(0.86, 0.88, 0.86) * mix(0.72, 1.0, smoothstep(0.0, 0.006, -plate)), within(plate));
  return mix(c, vec3f(0.10, 0.10, 0.13), within(d - 0.0062));
}
@fragment fn thing_fragment(in: Thing) -> @location(0) vec4f {
  let o = SLAB + 8u * u32(body(in.id, B_FIRST));
  let half = vec2f(more[o + 2u], more[o + 3u]);
  let q = in.local;
  let light = u32(body(in.id, B_THING)) == LIGHT_CRATE;
  let bright = 1.0 - 0.75 * view.storm;
  let d = box_distance(q, half - 0.008) - 0.008;
  var c = steel_of(q, half);
  if (light) { c = crate_of(q, half, f32(in.id)); }
  c = weight_of(q, select(HEAVY_TONNES, LIGHT_TONNES, light), c);
  // The sky is brightest on the right: that edge and the top are lit, the left side falls away; in the hold less so.
  let place = turned(-body(HULL, B_TURN), in.place - vec2f(body(HULL, B_X), body(HULL, B_Y))) + CENTRE;
  let shade = select(1.0, 0.25, hull(place) < 0.0 && place.y > RAIL);
  let right = smoothstep(0.030, 0.004, half.x - q.x);
  let top = smoothstep(0.022, 0.003, q.y + half.y);
  c *= 0.78 + 0.30 * (q.x / half.x * 0.5 + 0.5) - 0.10 * (q.y / half.y);
  c += vec3f(0.30, 0.32, 0.32) * (0.35 * right + 0.55 * top) * shade * bright * abs(cos(body(in.id, B_TURN)));
  c *= mix(0.55, 1.0, smoothstep(0.0, 0.007, -d));
  c = mix(c, c * vec3f(0.42, 0.72, 0.80) + vec3f(0.0, 0.03, 0.05), smoothstep(0.02, 0.16, above_of(in.place / CELL)) * step(QUAY, in.place.x));
  if (view.held == f32(in.id)) { c = mix(c, vec3f(1.0, 0.93, 0.76), 0.55 * smoothstep(0.014, 0.004, -d)); }
  let alpha = within(d);
  return vec4f(light_of(finish(in.place, c)) * alpha, alpha);
}

struct Force { @builtin(position) at: vec4f, @location(0) place: vec2f, @location(1) @interpolate(flat) up: u32, }
/** The weight first, then the water's push, each in a box of its own. */
@vertex fn force_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Force {
  let from_ = select(view.weight, view.lift, i == 1u);
  let room = 0.12;
  let high = vec2f(min(from_.z, 0.0) - room, max(from_.z, 0.0) + room);
  let place = from_.xy + vec2f(room * (f32(k & 1u) * 2.0 - 1.0), select(high.x, high.y, k > 1u));
  let pixel = view.origin + place.x * view.across + place.y * view.down;
  return Force(vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), place, i);
}
fn over(under: vec4f, c: vec3f, share: f32) -> vec4f { return mix(under, vec4f(c, 1.0), share); }
/** How far off an arrow along y is, as long as the force is great. */
fn arrow(q: vec2f, long_: f32) -> f32 {
  let shaft = max(abs(q.x) - 0.020, max(-q.y, q.y - long_ + 0.11));
  let head = max((abs(q.x) - (long_ - q.y) * 0.50) * 0.894, long_ - 0.12 - q.y);
  return min(shaft, head);
}
/** Weight down from the centre of gravity, the water's push up along the line it acts on. */
@fragment fn force_fragment(in: Force) -> @location(0) vec4f {
  let from_ = select(view.weight, view.lift, in.up == 1u);
  let q = in.place - from_.xy;
  let d = arrow(vec2f(q.x, q.y * sign(from_.z)), abs(from_.z));
  let ink = select(vec3f(0.99, 0.72, 0.24), vec3f(0.36, 0.84, 0.98), in.up == 1u);
  var c = vec4f(0.0, 0.0, 0.0, 0.56 * smoothstep(0.030, 0.0, d));
  c = over(c, ink, within(d));
  let far_ = length(q);
  if (in.up == 1u) {
    c = over(c, vec3f(0.06, 0.10, 0.12), within(far_ - 0.036));
    c = over(c, ink, within(abs(far_ - 0.030) - 0.007));
  } else {
    // The mark of a centre of mass: quarters of black and white.
    c = over(c, mix(vec3f(0.98), vec3f(0.06), step(0.0, q.x * q.y)), within(far_ - 0.050));
    c = over(c, vec3f(0.06), within(abs(far_ - 0.050) - 0.005));
  }
  return vec4f(light_of(c.rgb / max(c.a, 1e-4)) * c.a, c.a);
}
