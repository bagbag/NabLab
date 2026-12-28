// A drop of glass that falls into a jar of water in a glassblower's workshop and then lies on an anvil (runtime/field-drop.ts).
// Millimetres; x to the right, y up from the bench's top, z to the eye. Light is mixed as light.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a picture's width right, one up, the picture's middle
  middle: vec2f, wide: f32, shown: f32, // what the picture shows, in millimetres; 0 the glass, 1 between crossed filters, 2 cut lengthwise
  at: vec2f, turn: vec2f, // the head's middle, and the way of the tail from it
  warmth: f32, // of all of the drop, or -1 where the net knows it
  hammer: f32, blades: f32, // how far they are over the glass
  cut: f32, // where the tail is cut, from the head's middle
  dropped: f32, // share of its fall that the loose end has behind it
  boils: f32, flown: f32, since: f32,
  torn: f32, runs: f32, // share of the glass; 1 while a crack runs through a quenched drop
}
struct Place { at: vec3f, volume: f32, outward: f32, stores: f32, blow: f32, first: u32, }
struct Cell { off: vec3f, heat: f32, vel: vec3f, frozen: f32, pull: vec3f, torn: f32, shear: vec3f, cracked: f32, crack: vec3f, spare: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> places: array<Place>;
@group(0) @binding(2) var<storage, read> cells: array<Cell>;
@group(0) @binding(3) var inside: texture_3d<f32>;
@group(0) @binding(4) var across: texture_3d<f32>;
@group(0) @binding(5) var smoothly: sampler;

const PI = 3.14159265;
const RIGHT = vec3f(1.0, 0.0, 0.0);
const UP = vec3f(0.0, cos(TILT), -sin(TILT));
const AHEAD = vec3f(0.0, -sin(TILT), -cos(TILT));
const WHITE = vec3f(0.86, 0.94, 1.0);
/** From the head's middle to the bench. */
const LIES = HEAD;

fn eye() -> vec3f { return vec3f(view.middle, 0.0) - AWAY * view.wide * AHEAD; }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn hash3(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  let low = mix(mix(hash3(i), hash3(i + vec3f(1.0, 0.0, 0.0)), w.x), mix(hash3(i + vec3f(0.0, 1.0, 0.0)), hash3(i + vec3f(1.0, 1.0, 0.0)), w.x), w.y);
  let high = mix(mix(hash3(i + vec3f(0.0, 0.0, 1.0)), hash3(i + vec3f(1.0, 0.0, 1.0)), w.x), mix(hash3(i + vec3f(0.0, 1.0, 1.0)), hash3(i + 1.0), w.x), w.y);
  return mix(low, high, w.z);
}
/** Share of light that a clear surface throws back, head on `least` of it. */
fn mirrors(facing: f32, least: f32) -> f32 { return least + (1.0 - least) * pow(1.0 - saturate(facing), 5.0); }
/** What glass shines with at a warmth in °C: nothing below 500, then dark red to yellow. */
fn glows(warmth: f32) -> vec3f {
  let much = saturate((warmth - 480.0) / 520.0);
  return vec3f(1.9, 1.7 * much, 1.0 * much * much) * much * much;
}
/** How warm the drop's skin shines on what stands round it. */
fn shine() -> f32 {
  if (view.warmth >= 0.0) { return saturate((view.warmth - 480.0) / 520.0); }
  return 0.55 * view.boils * view.boils;
}

// ---- The room ----
/** Behind the eye: a tall window to the left with the last daylight, and a small lamp to the right. */
fn lamps(way: vec3f) -> vec3f {
  let side = atan2(way.x, way.z);
  let left = smoothstep(-1.35, -1.25, side) * smoothstep(-0.50, -0.60, side) * smoothstep(-0.12, 0.0, way.y) * smoothstep(0.90, 0.80, way.y);
  let bars = 1.0 - 0.9 * max(smoothstep(0.03, 0.018, abs(side + 0.94)), smoothstep(0.03, 0.018, abs(way.y - 0.42)));
  let right = smoothstep(1.0, 1.06, side) * smoothstep(1.34, 1.28, side) * smoothstep(0.2, 0.26, way.y) * smoothstep(0.62, 0.55, way.y);
  return vec3f(3.6, 4.5, 5.6) * left * bars + vec3f(3.6, 2.1, 1.0) * right + mix(vec3f(0.040, 0.027, 0.022), vec3f(0.085, 0.098, 0.12), smoothstep(-0.5, 0.7, way.y));
}
fn box_gap(p: vec2f, half: vec2f) -> f32 {
  let q = abs(p) - half;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0);
}
/** Where the furnace's mouth is, by how steep one looks. It moves a little as one goes from the jar to the anvil. */
fn mouth() -> vec2f { return vec2f(0.118 - 0.00030 * view.middle.x, -0.078); }
/** The far side of the workshop, out of focus: bricks, the furnace's mouth, blowpipes and bottles on a shelf. */
fn wall_at(way: vec3f) -> vec3f {
  let g = way.xy / max(0.06, -way.z);
  let m = g - mouth();
  let flicker = 0.92 + 0.08 * sin(7.0 * view.since + 2.0 * sin(3.1 * view.since)) + 0.05 * sin(17.0 * view.since);
  let near = 1.0 / (1.0 + 75.0 * dot(m, m));
  // Bricks in rows, lit by the fire beside them.
  let row = floor(g.y / 0.026);
  let brick = vec2f(g.x / 0.066 + 0.5 * (row - 2.0 * floor(0.5 * row)), g.y / 0.026);
  let edge = abs(fract(brick) - 0.5);
  let joint = max(smoothstep(0.40, 0.5, edge.x), smoothstep(0.30, 0.5, edge.y));
  let own = hash(floor(brick) + 31.0);
  var c = vec3f(0.115, 0.050, 0.030) * (0.65 + 0.7 * own) * (1.0 - 0.45 * joint);
  c = c * (0.07 + 2.3 * near * near * flicker) + vec3f(0.010, 0.012, 0.017) * smoothstep(0.1, -0.35, g.x);
  // The mouth: an arch, white hot in its depth, with a rim of stones.
  let arch = length(vec2f(m.x, max(m.y, 0.0))) - 0.046;
  let stones = smoothstep(0.024, 0.014, arch) * (0.75 + 0.25 * smoothstep(0.1, 0.3, abs(fract(atan2(m.y, m.x) * 3.2) - 0.5)));
  c = mix(c, vec3f(0.20, 0.070, 0.028) * flicker * smoothstep(0.03, 0.0, arch), stones);
  let depth = smoothstep(0.004, -0.044, arch);
  let flames = noise(vec2f(m.x * 38.0, m.y * 17.0 - 1.7 * view.since));
  c = mix(c, vec3f(1.0, 0.33 + 0.30 * depth, 0.045 + 0.16 * depth * depth) * (0.50 + 0.42 * depth + 0.45 * (flames - 0.5)) * flicker, smoothstep(0.007, -0.007, arch));
  // Blowpipes lean at the wall, and bottles stand on a ledge: the fire gives them an edge.
  for (var k = 0; k < 3; k++) {
    let lean = g.x + 0.055 + 0.022 * f32(k) + (0.05 + 0.025 * f32(k)) * g.y;
    let pipe = smoothstep(0.0042, 0.0022, abs(lean));
    c = mix(c, vec3f(0.016, 0.012, 0.011) + vec3f(0.24, 0.095, 0.035) * smoothstep(0.0002, 0.0026, lean), pipe);
  }
  let ledge = -0.128;
  for (var k = 0; k < 3; k++) {
    let q = g - vec2f(-0.165 - 0.047 * f32(k), ledge + 0.028);
    let body = box_gap(q, vec2f(0.010 + 0.002 * f32(k), 0.021)) - 0.005;
    let neck = box_gap(q - vec2f(0.0, 0.042), vec2f(0.0025, 0.014)) - 0.002;
    let glass_ = smoothstep(0.0035, -0.0025, min(body, neck + 0.0005));
    let tint = select(select(vec3f(0.05, 0.11, 0.17), vec3f(0.13, 0.06, 0.02), k == 1), vec3f(0.035, 0.10, 0.055), k == 0);
    c = mix(c, tint * (0.35 + 0.4 * smoothstep(-0.01, 0.012, q.x)) + vec3f(0.30, 0.13, 0.05) * smoothstep(0.0055, 0.0015, abs(q.x - 0.0115)) * smoothstep(0.024, 0.016, abs(q.y)), glass_);
  }
  c = mix(c, vec3f(0.035, 0.018, 0.011) * (1.0 + 5.0 * near), smoothstep(ledge + 0.003, ledge - 0.001, g.y) * smoothstep(ledge - 0.011, ledge - 0.007, g.y) * smoothstep(-0.09, -0.10, g.x));
  // Smoke in the light, and the glow round the fire.
  c += vec3f(0.30, 0.105, 0.030) * near * near * near * flicker;
  // Embers rise from it.
  for (var k = 0; k < 7; k++) {
    let t = fract(view.since * (0.10 + 0.021 * f32(k)) + 0.37 * f32(k));
    let at = vec2f(0.05 * sin(2.4 * f32(k)) + 0.018 * sin(5.0 * t + f32(k)), 0.03 + 0.19 * t);
    c += vec3f(1.6, 0.55, 0.12) * smoothstep(0.0021, 0.0006, length(m - at)) * (1.0 - t) * t * 4.0;
  }
  return c;
}
fn around(way: vec3f) -> vec3f {
  if (way.z > 0.0) { return lamps(way); }
  // High over the wall a skylight: clear glass turns things upside down and shows it in its lower half.
  let sky = smoothstep(0.15, 0.60, way.y) * smoothstep(1.1, 0.75, way.y) * smoothstep(0.95, 0.35, abs(way.x + 0.1));
  return wall_at(way) + vec3f(0.27, 0.38, 0.51) * sky + vec3f(0.030, 0.026, 0.026) * smoothstep(0.05, 0.5, abs(way.y));
}
/** The same room as light that was thrown to and fro in the glass brings it: without any edge, or a thin neck shows it as hard rings. */
fn softly(way: vec3f) -> vec3f {
  let fire = pow(saturate(dot(way, vec3f(0.10, -0.06, -0.99))), 6.0);
  let window = pow(saturate(dot(way, vec3f(-0.62, 0.40, 0.67))), 3.0);
  return vec3f(0.050, 0.044, 0.046) + vec3f(0.13, 0.17, 0.22) * smoothstep(-0.6, 0.9, way.y) + vec3f(0.42, 0.18, 0.06) * fire + vec3f(0.42, 0.52, 0.64) * window;
}
/** Light on a dull face: the fire behind on the right, the evening from the window in front on the left. */
fn lit(out: vec3f) -> vec3f {
  return vec3f(1.0, 0.44, 0.17) * saturate(dot(out, vec3f(0.36, 0.40, -0.84)) + 0.12) + vec3f(0.26, 0.33, 0.44) * saturate(dot(out, vec3f(-0.62, 0.48, 0.62))) + vec3f(0.05, 0.036, 0.030);
}
struct Met { far: f32, out: vec3f, }
const NOWHERE = Met(1e9, vec3f(0.0));
fn meets_box(start: vec3f, way: vec3f, low: vec3f, high: vec3f) -> Met {
  let a = (low - start) / way;
  let b = (high - start) / way;
  let first = min(a, b);
  let last = max(a, b);
  let near = max(first.x, max(first.y, first.z));
  if (near > min(last.x, min(last.y, last.z)) || near < 0.001) { return NOWHERE; }
  return Met(near, -sign(way) * step(vec3f(near), first));
}
/** Where a ray crosses the round wall of the jar, going in or, from within, out; or -1. */
fn meets_jar(start: vec3f, way: vec3f, out: bool) -> f32 {
  let a = dot(way.xz, way.xz);
  let b = dot(start.xz, way.xz);
  let root = b * b - a * (dot(start.xz, start.xz) - JAR * JAR);
  if (root < 0.0) { return -1.0; }
  return (-b + select(-1.0, 1.0, out) * sqrt(root)) / a;
}
const BENCH_LOW = vec3f(BENCH + BENCH_AT - BENCH_X, -7.5, -BENCH_Z);
const BENCH_HIGH = vec3f(BENCH + BENCH_AT + BENCH_X, 0.0, BENCH_Z);
/** The anvil below its face: it draws in to a waist and spreads to a broad foot on the table. Seen from its middle. */
fn anvil_gap(p: vec3f) -> f32 {
  let down = -p.y / TABLE;
  let slim = pow(abs(down - 0.58) / 0.42, 2.6);
  let half = select(vec2f(17.0, 7.0) + vec2f(13.5, 6.0) * min(1.0, slim), vec2f(17.0, 7.0) + vec2f(12.0, 6.0) * min(1.0, slim), down > 0.58);
  let foot = box_gap(vec2f(abs(p.x), abs(p.z)), half - 0.8) - 0.8;
  return max(foot, max(-TABLE - p.y, p.y + 5.0));
}
/** The anvil: a hardened face, waist and foot, and a horn to the left. */
fn meets_bench(start: vec3f, way: vec3f) -> Met {
  var near = meets_box(start, way, BENCH_LOW, BENCH_HIGH);
  let middle = vec3f(BENCH + BENCH_AT, 0.0, 0.0);
  let around_ = meets_box(start, way, middle + vec3f(-31.0, -TABLE, -13.5), middle + vec3f(31.0, -5.0, 13.5));
  if (around_.far < near.far) {
    var far = around_.far;
    for (var k = 0; k < 40 && far < near.far; k++) {
      let p = start + far * way - middle;
      if (any(abs(p) > vec3f(31.5, TABLE + 0.5, 14.0))) { break; }
      let gap = anvil_gap(p);
      if (gap < 0.02) {
        let e = vec2f(0.15, 0.0);
        near = Met(far, normalize(vec3f(anvil_gap(p + e.xyy) - gap, anvil_gap(p + e.yxy) - gap, anvil_gap(p + e.yyx) - gap) + vec3f(0.0, 0.0, 1e-5)));
        break;
      }
      far += 0.6 * gap;
    }
  }
  let radii = vec3f(34.0, 4.6, 10.0);
  let q = (start - vec3f(BENCH_LOW.x, -4.7, 0.0)) / radii;
  let v = way / radii;
  let a = dot(v, v);
  let b = dot(q, v);
  let root = b * b - a * (dot(q, q) - 1.0);
  if (root > 0.0) {
    let far = (-b - sqrt(root)) / a;
    if (far > 0.001 && far < near.far && q.x + far * v.x < 0.0) { near = Met(far, normalize((q + far * v) / radii)); }
  }
  return near;
}

fn neck_radius(x: f32) -> f32 { return TAIL + (HEAD - TAIL) * pow(1.0 + x * x / (NECK * NECK), -1.5); }
/** How far a spot is from the drop's face, seen from the head's middle with the tail along x; less than 0 inside. */
fn outside(p: vec3f) -> f32 {
  if (p.x < 0.0) { return length(p) - HEAD; }
  if (p.x > TIP) { return length(p - vec3f(TIP, 0.0, 0.0)) - TIP_RADIUS; }
  let slope = -3.0 * (HEAD - TAIL) * p.x / (NECK * NECK) * pow(1.0 + p.x * p.x / (NECK * NECK), -2.5);
  return (length(p.yz) - neck_radius(p.x)) / sqrt(1.0 + slope * slope);
}
fn way_out(p: vec3f) -> vec3f {
  if (p.x < 0.0) { return normalize(p); }
  if (p.x > TIP) { return normalize(p - vec3f(TIP, 0.0, 0.0)); }
  let slope = -3.0 * (HEAD - TAIL) * p.x / (NECK * NECK) * pow(1.0 + p.x * p.x / (NECK * NECK), -2.5);
  return normalize(vec3f(-slope, p.yz / max(length(p.yz), 1e-4)));
}

fn steel(at: vec3f, out: vec3f, way: vec3f, fine: f32) -> vec3f {
  let brushed = noise(vec2f(at.x * 0.5, (at.y + at.z) * 17.0)) - 0.5;
  let seen = reflect(way, normalize(out + fine * brushed * vec3f(0.02, 0.05, 0.10)));
  // It is not polished: it mirrors a wide part of the room at once.
  var light = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let aside = 0.13 * vec3f(cos(f32(k) * 1.571 + 0.4), sin(f32(k) * 1.571 + 0.4), 0.3);
    light += 0.25 * min(around(normalize(seen + aside)), vec3f(2.0));
  }
  return vec3f(0.56, 0.57, 0.58) * (0.62 * light + 0.20 * lit(out)) * (0.94 + 0.35 * brushed);
}
/** The anvil's face under the drop: its shadow, and the light that the glass gathers. Both fall to the front, away from the fire. */
fn under(at: vec3f) -> vec2f {
  if (view.at.x < BENCH - 60.0) { return vec2f(1.0, 0.0); }
  let x = at.x - view.at.x;
  if (x < -12.0 || x > END + 6.0) { return vec2f(1.0, 0.0); }
  let radius = select(neck_radius(x), sqrt(max(0.4, HEAD * HEAD - x * x)), x < 0.0);
  let over = max(0.0, view.at.y - radius);
  let ends = smoothstep(-8.0, -3.0, x) * smoothstep(END + 3.0, END - 4.0, x);
  let still = 1.0 - smoothstep(0.0, 400.0, view.flown);
  let shade = exp(-pow((at.z - 0.5 * over) / (0.95 * radius + 0.30 * over + 0.3), 2.0)) / (1.0 + 0.08 * over);
  let line = exp(-pow((at.z - 0.55 * over - 0.45 * radius) / (0.20 * radius + 0.10 * over), 2.0)) * radius / (radius + 0.9 * over);
  return vec2f(1.0 - 0.70 * shade * ends * still, line * ends * still);
}
/** How far a spot is from a stick between two others, thick `a` at one end and `b` at the other. */
fn stick(p: vec2f, from_: vec2f, to: vec2f, a: f32, b: f32) -> f32 {
  let along = to - from_;
  let h = saturate(dot(p - from_, along) / dot(along, along));
  return length(p - from_ - h * along) - mix(a, b, h);
}
// The hammer swings round the hand far to the left. In its own space its face is at 0.
const HAND = vec2f(-105.0, 13.0);
fn at_hammer(p: vec3f) -> vec3f {
  let a = view.hammer / 105.0;
  let q = p - vec3f(BENCH + HAND.x, LIES + HEAD + HAND.y, 0.0);
  return vec3f(cos(a) * q.x + sin(a) * q.y + HAND.x, cos(a) * q.y - sin(a) * q.x + HAND.y, q.z);
}
fn hammer_iron(q: vec3f) -> f32 {
  let wide = 6.6 - 1.5 * smoothstep(3.6, 6.0, q.y) + 0.9 * smoothstep(9.0, 10.5, q.y) - 3.2 * smoothstep(16.0, 26.0, q.y);
  let side = vec2f(length(q.xz) - wide + 0.6, abs(q.y - 13.0) - 12.4);
  return min(max(side.x, side.y), 0.0) + length(max(side, vec2f(0.0))) - 0.6;
}
fn hammer_wood(q: vec3f) -> f32 {
  let grip = 2.5 + 0.9 * smoothstep(-30.0, -75.0, q.x);
  return max(length(vec2f(q.y - 13.0, 1.35 * q.z)) - grip, abs(q.x + 52.0) - 59.6) * 0.8;
}
// The pliers come from the right along the tail. In their own space the jaws meet at 0.
const PLIERS = 0.62;
fn at_pliers(p: vec3f) -> vec3f {
  let q = p - vec3f(BENCH + view.cut + 2.4 * view.blades, LIES + 0.35 * view.blades, 0.0);
  return vec3f(0.82 * q.x + 0.572 * q.y, 0.82 * q.y - 0.572 * q.x, q.z) / PLIERS;
}
/** Jaws and joint, and the grips. */
fn pliers(q: vec3f) -> vec2f {
  let open = 0.012 * view.blades;
  let p = vec2f(q.x, abs(q.y));
  let iron = min(stick(p, vec2f(0.0, 0.45 + 20.0 * open), vec2f(19.0, 2.4), 0.45, 3.1), min(length(p - vec2f(22.0, 0.0)) - 6.0, stick(p, vec2f(22.0, 2.0), vec2f(38.0, 6.2 + 16.0 * open), 3.0, 1.9)));
  let grip = min(stick(p, vec2f(37.0, 6.0 + 15.0 * open), vec2f(62.0, 9.4 + 40.0 * open), 2.9, 3.2), stick(p, vec2f(62.0, 9.4 + 40.0 * open), vec2f(100.0, 8.0 + 78.0 * open), 3.2, 2.9));
  let thick = abs(q.z);
  let edge = 0.4 * smoothstep(0.0, 8.0, q.x) + 0.05;
  return vec2f(length(max(vec2f(iron + edge, thick - 2.6 + edge), vec2f(0.0))) - edge + min(max(iron + edge, thick - 2.6 + edge), 0.0), length(max(vec2f(grip + 1.0, thick - 2.2), vec2f(0.0))) - 1.0 + min(max(grip + 1.0, thick - 2.2), 0.0));
}
fn tool_gap(p: vec3f, which: i32) -> vec2f {
  if (which == 3) {
    let q = at_hammer(p);
    return vec2f(hammer_iron(q), hammer_wood(q));
  }
  return PLIERS * pliers(at_pliers(p));
}
/** Which way a tool's face looks, and which of its two parts it is. */
fn tool_met(start: vec3f, way: vec3f, which: i32, low: vec3f, high: vec3f, most: f32) -> vec2f {
  let a = (low - start) / way;
  let b = (high - start) / way;
  let first = min(a, b);
  let last = max(a, b);
  var far = max(max(first.x, max(first.y, first.z)), 0.02);
  let end = min(most, min(last.x, min(last.y, last.z)));
  for (var k = 0; k < 60 && far < end; k++) {
    let gap = tool_gap(start + far * way, which);
    let near = min(gap.x, gap.y);
    if (near < 0.01) { return vec2f(far, select(0.0, 1.0, gap.y < gap.x)); }
    far += 0.9 * near;
  }
  return vec2f(1e9, 0.0);
}
fn tool_out(p: vec3f, which: i32) -> vec3f {
  let e = vec2f(0.05, -0.05);
  var out = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let way = select(select(select(e.xxx, e.yxy, k == 3), e.yyx, k == 2), e.xyy, k == 1);
    let gap = tool_gap(p + way, which);
    out += way * min(gap.x, gap.y);
  }
  return normalize(out);
}
fn wood(at: vec2f, light: vec3f) -> vec3f {
  let grain = noise(vec2f(at.x * 0.035, at.y * 0.8) + 2.2 * noise(at * vec2f(0.012, 0.07)));
  let fine = noise(at * vec2f(0.12, 5.0));
  return 1.25 * mix(vec3f(0.075, 0.034, 0.016), vec3f(0.27, 0.135, 0.062), 0.7 * grain + 0.3 * fine) * light;
}
/** What a ray sees of table, anvil, tools and wall, without the drop and the jar. */
fn room(start: vec3f, way: vec3f) -> vec4f {
  var near = NOWHERE;
  var what = -1;
  if (way.y < -1e-4) {
    let far = (-TABLE - start.y) / way.y;
    if (start.z + far * way.z > -110.0) { near = Met(far, vec3f(0.0, 1.0, 0.0)); what = 0; }
  }
  let bench = meets_bench(start, way);
  if (bench.far < near.far) { near = bench; what = 1; }
  let stand = meets_box(start, way, vec3f(BENCH + STAND - 0.9, 0.0, -3.2), vec3f(BENCH + STAND + 0.9, LIES - neck_radius(STAND) + 0.03, 3.2));
  if (stand.far < near.far) { near = stand; what = 2; }
  var part = 0.0;
  if (view.hammer < 39.0) {
    let met = tool_met(start, way, 3, vec3f(BENCH - 125.0, 8.0, -7.0), vec3f(BENCH + 8.0, 85.0, 7.0), near.far);
    if (met.x < near.far) { near = Met(met.x, tool_out(start + met.x * way, 3)); what = 3; part = met.y; }
  }
  if (view.blades < 25.0) {
    let met = tool_met(start, way, 4, vec3f(BENCH + view.cut - 2.0, 0.0, -3.4), vec3f(BENCH + 210.0, 75.0, 3.4), near.far);
    if (met.x < near.far) { near = Met(met.x, tool_out(start + met.x * way, 4)); what = 4; part = met.y; }
  }
  if (what < 0) { return vec4f(around(way), 1e9); }
  let at = start + near.far * way;
  let light = lit(near.out);
  var c = vec3f(0.0);
  if (what == 0) {
    c = wood(at.xz, light);
    // The gaps between the boards.
    c *= 1.0 - 0.8 * smoothstep(0.9, 0.2, abs(fract(at.z / 46.0 + 0.3) - 0.5) * 46.0);
    let off = max(vec2f(abs(at.x - BENCH - BENCH_AT) - 29.0, max(at.z - 13.0, -at.z - 13.0)), vec2f(0.0));
    c *= 1.0 - 0.85 * exp(-length(off * vec2f(1.0, 0.45)) / 9.0);
    // The jar's shadow, and the fire's light that it gathers before it.
    let r = length(at.xz);
    c *= 1.0 - 0.6 * smoothstep(JAR + 9.0, JAR - 1.0, length(at.xz - vec2f(-3.0, 6.0)));
    let fan = at.xz - vec2f(-7.0, 38.0);
    c += vec3f(1.3, 0.55, 0.17) * exp(-abs(fan.x) / (1.5 + 0.10 * abs(fan.y))) * exp(-fan.y * fan.y / 320.0) * step(JAR, r);
    c += 0.45 * mirrors(-way.y, 0.03) * around(vec3f(way.x, -way.y, way.z));
  } else if (what == 1) {
    let top = near.out.y > 0.9 && at.y > -0.01;
    c = steel(at, near.out, way, 1.0);
    if (top) {
      let marks = noise(at.xz * vec2f(0.6, 0.9)) * noise(at.xz * vec2f(2.7, 3.1) + 9.0);
      let below = under(at);
      c *= vec3f(1.9, 1.8, 1.75) * (0.7 + 0.9 * marks) * below.x;
      c += below.y * vec3f(1.5, 0.80, 0.33);
    } else {
      // Cast and dark below, worn bright at its edges.
      let rough = 0.6 * noise(at.xy * 0.5 + at.z) + 0.4 * noise(at.xy * 1.9 + at.z);
      c = 0.5 * c + 0.20 * mix(light, vec3f(dot(light, vec3f(0.33))), 0.6) * (0.55 + 0.8 * rough) * (0.55 + 0.45 * smoothstep(-24.0, 0.0, at.y));
      c += vec3f(0.10, 0.11, 0.12) * smoothstep(-2.2, -0.2, at.y) * max(0.0, near.out.z);
      c *= 1.0 - 0.6 * smoothstep(-11.0, -7.6, at.y) * step(at.y, -7.5) - 0.3 * smoothstep(-21.0, -TABLE, at.y);
    }
    let edge = min(BENCH_X - abs(at.x - BENCH - BENCH_AT), select(-at.y, BENCH_Z - abs(at.z), top));
    if (at.y > -7.4) { c += vec3f(0.30, 0.23, 0.18) * smoothstep(0.5, 0.0, abs(edge)) * (0.4 + 0.6 * noise(at.xz * 0.8)); }
  } else if (what == 2) {
    c = steel(at, near.out, way, 0.5) * vec3f(1.5, 1.05, 0.45);
  } else if (what == 3) {
    let q = at_hammer(at);
    if (part > 0.5) { c = wood(vec2f(q.x * 1.5, q.y * 2.0 + q.z), light) * 1.7 + 0.05 * around(reflect(way, near.out)); }
    else { c = steel(q.zyx, near.out, way, 1.0) * mix(0.62, 1.1, smoothstep(4.6, 3.6, q.y)); }
  } else {
    let q = at_pliers(at);
    if (part > 0.5) { c = vec3f(0.50, 0.035, 0.022) * light + 0.05 * around(reflect(way, near.out)); }
    else {
      c = steel(q, near.out, way, 0.6);
      let rivet = length(q.xy - vec2f(22.0, 0.0));
      c *= 1.0 - 0.65 * smoothstep(0.35, 0.1, abs(rivet - 2.6));
    }
  }
  let from_ = at - vec3f(view.at, 0.0);
  c += shine() * vec3f(1.1, 0.30, 0.05) * max(0.0, dot(near.out, -from_)) / (dot(from_, from_) + 60.0) * 6.0 * select(0.35, 0.12, what == 0);
  return vec4f(c, near.far);
}

// ---- The glass ----
/** The part of the drop that is traced: all of it, or what is before or behind a cut. */
struct Part { low: f32, high: f32, down: f32, }
fn local(p: vec3f, part: Part) -> vec3f {
  let q = p - vec3f(view.at, 0.0);
  return vec3f(view.turn.x * q.x + view.turn.y * q.y, view.turn.x * q.y - view.turn.y * q.x + part.down, q.z);
}
fn turned(way: vec3f) -> vec3f { return vec3f(view.turn.x * way.x + view.turn.y * way.y, view.turn.x * way.y - view.turn.y * way.x, way.z); }
fn back(way: vec3f) -> vec3f { return vec3f(view.turn.x * way.x - view.turn.y * way.y, view.turn.x * way.y + view.turn.y * way.x, way.z); }
fn body(p: vec3f, part: Part) -> f32 { return max(outside(p), max(part.low - p.x, p.x - part.high)); }
fn face(p: vec3f, part: Part) -> vec3f {
  if (part.low - p.x > -0.03) { return vec3f(-1.0, 0.0, 0.0); }
  if (p.x - part.high > -0.03) { return vec3f(1.0, 0.0, 0.0); }
  return way_out(p);
}
/** Where a ray in the drop's own space meets it, or -1. */
fn meets_drop(start: vec3f, way: vec3f, part: Part) -> f32 {
  let low = vec3f(max(part.low, -HEAD) - 0.05, vec2f(-HEAD - 0.05));
  let high = vec3f(min(part.high, END) + 0.05, vec2f(HEAD + 0.05));
  let a = (low - start) / way;
  let b = (high - start) / way;
  let first = min(a, b);
  let last = max(a, b);
  var far = max(max(first.x, max(first.y, first.z)), 0.0);
  let end = min(last.x, min(last.y, last.z));
  for (var k = 0; k < 72 && far < end; k++) {
    let gap = body(start + far * way, part);
    if (gap < 0.004) { return far; }
    far += 0.92 * gap;
  }
  // A ray along the tail may run out of steps just before it.
  if (far < end && body(start + far * way, part) < 0.03) { return far; }
  return -1.0;
}
/** Torn share, warmth in °C, mean pull, and how much is still in place. */
fn held(p: vec3f) -> vec4f {
  let at = (p - NET_LOW) / (NET_STEP * vec3f(textureDimensions(inside)));
  let raw = textureSampleLevel(inside, smoothly, at, 0.0);
  var torn = raw.x;
  if (view.torn > 0.0 && view.flown == 0.0) {
    // Cracks run ahead in fingers finer than the net.
    let ahead = 3.4 * (noise3(p * vec3f(0.35, 1.5, 1.5)) - 0.5) + 1.2 * (noise3(p * vec3f(0.9, 4.0, 4.0)) - 0.5);
    torn = textureSampleLevel(inside, smoothly, at + vec3f(ahead / (NET_STEP * f32(textureDimensions(inside).x)), 0.0, 0.0), 0.0).x;
  }
  return vec4f(torn, select(raw.y * 1000.0, view.warmth, view.warmth >= 0.0), raw.zw);
}
fn strained(p: vec3f) -> vec2f {
  return textureSampleLevel(across, smoothly, (p - NET_LOW) / (NET_STEP * vec3f(textureDimensions(across))), 0.0).xy;
}
/** How white the glass is at a spot: cracks run ahead in fingers. */
fn white(p: vec3f, torn: f32) -> f32 {
  let fingers = 0.6 * noise3(p * vec3f(1.1, 2.6, 2.6)) + 0.4 * noise3(p * vec3f(3.1, 6.0, 6.0) + 7.0);
  return smoothstep(0.55 * fingers + 0.02, 0.55 * fingers + 0.24, torn) * (0.45 + 0.9 * noise3(p * vec3f(2.2, 5.0, 5.0) + 3.0));
}
/** Fine cracks that fork: 1 on one, 0 between them. */
fn veins(p: vec3f) -> f32 {
  let bent = p + 0.35 * vec3f(noise3(p * 1.9) - 0.5, noise3(p * 1.9 + 11.0) - 0.5, 0.0);
  let wide = smoothstep(0.050, 0.008, abs(noise3(bent * vec3f(0.9, 1.9, 1.9)) - 0.5));
  let fine = smoothstep(0.075, 0.015, abs(noise3(bent * vec3f(2.1, 4.3, 4.3) + 5.0) - 0.5));
  return max(wide, 0.7 * fine);
}
/** The torn share so far to the tail's side: what runs to the head is there before it is here. */
fn comes(p: vec3f, far: f32) -> f32 {
  return textureSampleLevel(inside, smoothly, (p + vec3f(far, 0.0, 0.0) - NET_LOW) / (NET_STEP * vec3f(textureDimensions(inside))), 0.0).x;
}
/** A lengthwise cut or the pattern between crossed filters, in place of the clear glass. */
fn charted(start: vec3f, way: vec3f, part: Part, jitter: f32) -> vec3f {
  var c: vec3f;
  var warmth = 0.0;
  if (view.shown > 1.5) {
    let q = start + max(0.0, -start.z / way.z) * way;
    let here = held(q);
    warmth = here.y;
    c = push_colours(-here.z, 130.0);
    c = mix(c, vec3f(0.55, 0.58, 0.60) * (1.1 - 0.45 * veins(q * 0.8 + 3.0)), 0.95 * smoothstep(0.1, 0.6, white(q, here.x)));
  } else {
    var sum = vec2f(0.0);
    var fog = 0.0;
    var far = 0.02;
    for (var k = 0; k < 40; k++) {
      let q = start + far * way;
      if (body(q, part) > 0.0) { break; }
      let go = 0.3;
      let p = q + jitter * go * way;
      let here = held(p);
      warmth = max(warmth, here.y);
      sum += go * strained(p);
      fog += go * white(p, here.x);
      far += go;
    }
    // A whole round of colours for so much stress times millimetres: a third as often as in the real drop.
    let rounds = length(sum) / 600.0;
    c = 1.3 * fringes(rounds, fwidth_of(rounds)) + 0.012;
    c = mix(c, vec3f(0.60, 0.63, 0.66), 1.0 - exp(-0.8 * fog));
  }
  return mix(c, 0.3 * glows(warmth), smoothstep(520.0, 700.0, warmth));
}
/** Rounds of colour in a pixel, by how large the picture is: next to the skin they crowd. */
fn fwidth_of(rounds: f32) -> f32 { return rounds * view.wide / length(view.across) * 0.9; }

/** What one sees of the glass at a spot of its face, in its own space. */
fn glass(p: vec3f, way: vec3f, part: Part, jitter: f32) -> vec3f {
  let out = face(p, part);
  let world_way = back(way);
  let world = back(p - vec3f(0.0, part.down, 0.0)) + vec3f(view.at, 0.0);
  let wet = select(0.0, 1.0, world.y < WATER_TOP && length(world.xz) < JAR);
  let index = mix(1.5, 1.16, wet);
  let least = mix(0.04, 0.006, wet);
  let facing = -dot(way, out);
  let thrown = mirrors(facing, least);
  let away = back(reflect(way, out));
  var c = thrown * around(away) * (1.0 - 0.5 * wet);
  if (view.shown > 0.5) { return charted(p, way, part, jitter) + 0.35 * c; }
  var into = refract(way, out, 1.0 / index);
  var q = p + 0.02 * into;
  var left = vec3f(1.0 - thrown);
  if (view.runs > 0.0) {
    // Ahead of the white the first fine cracks shoot into clear glass, and the edge between catches the light.
    let deep = p - 0.35 * out;
    let here = held(deep).x;
    let ahead = saturate(1.5 * comes(deep, 1.2 + 3.0 * noise3(p * vec3f(0.5, 1.3, 1.3)))) * (1.0 - here);
    let edge = smoothstep(0.05, 0.35, here) * smoothstep(0.95, 0.5, here);
    let bright = saturate(ahead * 1.2 * veins(p) + 0.9 * edge);
    c += bright * vec3f(1.0, 1.06, 1.12);
    left *= 1.0 - 0.8 * bright;
  }
  for (var bounce = 0; bounce < 4; bounce++) {
    // First to the way out: a ray that grazes the neck takes many steps.
    var long = 0.0;
    for (var k = 0; k < 90; k++) {
      let deep = -body(q + long * into, part);
      if (deep < 0.003) { break; }
      long += max(0.015, 0.95 * deep);
    }
    // What is in between counts only where it glows or is torn.
    let parts = select(0, i32(clamp(long / 0.4, 2.0, 26.0)), view.torn > 0.0 || view.warmth >= 0.0 || view.boils > 0.0);
    let go = long / f32(max(1, parts));
    for (var k = 0; k < parts; k++) {
      let spot = q + (f32(k) + jitter) * go * into;
      let here = held(spot);
      let fog = 5.0 * white(spot, here.x) * here.w;
      if (fog > 0.01) {
        let lost = exp(-fog * go);
        // Crushed glass throws all light back, most where the window shines on it.
        let light = (1.55 * lit(back(way_out(spot))) + 0.36) * (0.62 + 0.75 * noise3(spot * vec3f(3.0, 8.0, 8.0))) * (0.42 + 0.58 * saturate(-dot(way_out(spot), way))) * (1.0 - 0.5 * veins(spot * 0.8 + 3.0));
        c += left * (1.0 - lost) * light * WHITE;
        left *= lost;
      }
      if (here.y > 485.0) {
        // Red comes from a thin layer already, yellow only from the thick: so the edges glow deeper than the middle.
        let lost = exp(-saturate((here.y - 480.0) / 400.0) * go * vec3f(0.55, 0.19, 0.085));
        c += left * (1.0 - lost) * glows(here.y);
        left *= lost;
      }
    }
    left *= exp(-long * vec3f(0.011, 0.003, 0.005));
    q += long * into;
    if (max(left.x, max(left.y, left.z)) < 0.02) { return c; }
    let rim = face(q, part);
    let leaves = refract(into, -rim, index);
    let throws = select(mirrors(dot(leaves, rim), least), 1.0, dot(leaves, leaves) == 0.0);
    if (throws < 0.999) {
      let gone = back(leaves);
      var seen = softly(gone);
      if (bounce == 0) {
        // In the neck, which bends light like a lens of many powers, the room blurs too.
        let blurs = 0.75 * smoothstep(2.0, 5.0, p.x) * smoothstep(20.0, 12.0, p.x);
        seen = mix(room(back(q - vec3f(0.0, part.down, 0.0)) + vec3f(view.at, 0.0) + 0.02 * gone, gone).xyz, seen, blurs);
      }
      if (wet > 0.0) { seen = seen * vec3f(0.62, 0.85, 0.88) + vec3f(0.004, 0.018, 0.022); }
      c += left * (1.0 - throws) * seen;
    }
    left *= throws;
    into = reflect(into, -rim);
    q -= 0.02 * rim;
    q += 0.01 * into;
  }
  return c + left * 0.03 * WHITE;
}
struct Seen { colour: vec3f, far: f32, }
/** The nearer of the drop and what else there is. */
fn scene(start: vec3f, way: vec3f, jitter: f32) -> Seen {
  let far = room(start, way);
  var seen = Seen(far.xyz * select(1.0, 0.3, view.shown > 0.5 && view.shown < 1.5), far.w);
  if (view.flown > 600.0) { return seen; }
  let apart = view.dropped > 0.0;
  for (var k = 0; k < 2; k++) {
    if (k == 1 && !apart) { break; }
    var part = Part(-1e3, 1e3, 0.0);
    if (apart && k == 0) { part.high = view.cut - 0.04; }
    if (k == 1) { part = Part(view.cut + 0.04, 1e3, view.dropped * (LIES - neck_radius(view.cut))); }
    let own = local(start, part);
    let along = turned(way);
    let hit = meets_drop(own, along, part);
    if (hit < 0.0 || hit > seen.far) { continue; }
    let p = own + hit * along;
    // Where the crumbs have left, nothing is any more.
    let there = select(held(p - 0.25 * way_out(p)).w, 1.0, view.flown == 0.0 && view.warmth >= 0.0);
    seen = Seen(mix(seen.colour, glass(p, along, part, jitter), there), hit);
  }
  return seen;
}

// ---- The jar ----
/** Bubbles and steam rise from the hot glass. */
fn bubbles(at: vec2f) -> f32 {
  var sum = 0.0;
  for (var k = 0; k < 3; k++) {
    let size = 1.5 + 1.1 * f32(k);
    let p = vec2f(at.x, at.y - view.since * (26.0 + 9.0 * f32(k))) / size;
    let i = floor(p);
    let own = hash(i + 17.0 * f32(k));
    let spot = p - i - 0.5 - 0.28 * vec2f(sin(own * 40.0 + 5.0 * view.since), cos(own * 71.0));
    let radius = 0.05 + 0.13 * fract(own * 17.0);
    let r = length(spot) / radius;
    let ring = smoothstep(1.0, 0.86, r) * (0.18 + 0.9 * smoothstep(0.55, 0.95, r)) + 0.9 * smoothstep(0.35, 0.1, length(spot / radius - vec2f(-0.35, 0.4)));
    sum += ring * step(own, 0.75 * view.boils);
  }
  // Only over and beside the drop.
  let low = view.at.y - 4.0;
  let spread = 3.6 + 0.10 * max(0.0, at.y - low);
  return sum * exp(-pow((at.x - view.at.x) / spread, 2.0)) * smoothstep(low - 5.0, low, at.y);
}
fn steam(at: vec2f) -> f32 {
  let up = at.y - WATER_TOP;
  if (view.boils <= 0.0 || up < -1.0 || up > 75.0) { return 0.0; }
  let t = view.since;
  let bent = at.x + 5.0 * (noise(vec2f(up * 0.05 - 0.8 * t, 3.0)) - 0.5) * (up / 14.0);
  let p = vec2f(bent * 0.10, up * 0.055 - 0.95 * t);
  let curls = p + 0.9 * vec2f(noise(p * 1.7 + 4.0), noise(p * 1.7 + 9.0));
  let cloud = 0.55 * noise(curls * 1.4) + 0.3 * noise(curls * 3.1) + 0.15 * noise(curls * 6.7);
  let wide = 8.0 + 0.30 * up;
  return view.boils * smoothstep(0.34, 0.8, cloud) * exp(-bent * bent / (wide * wide)) * smoothstep(-1.0, 5.0, up) * exp(-up / 30.0);
}
/** A jar of water on the table: what a ray sees that meets it at `far`. */
fn jar(start: vec3f, way: vec3f, far: f32, grain: f32) -> vec3f {
  let at = start + far * way;
  var p = at;
  var into = way;
  let round = vec3f(at.xz / JAR, 0.0).xzy;
  let facing = -dot(way, round);
  var added = mirrors(facing, 0.04) * around(reflect(way, round));
  var left = vec3f(1.0 - mirrors(facing, 0.04)) * mix(vec3f(0.55, 0.80, 0.74), vec3f(0.97), smoothstep(0.0, 0.42, facing));
  var wet = at.y < WATER_TOP;
  if (wet) {
    into = refract(way, round, 0.75);
  } else {
    // Over the water it goes straight on, and may meet the water from above.
    let down = (WATER_TOP - at.y) / way.y;
    let spot = at + down * way;
    if (down > 0.0 && length(spot.xz) < JAR) {
      let t = view.since;
      let rough = 0.02 + 0.16 * view.boils * exp(-dot(spot.xz, spot.xz) / 180.0);
      let out = normalize(vec3f(rough * (noise(spot.xz * 0.6 + 2.0 * t) - 0.5), 1.0, rough * (noise(spot.xz * 0.6 - 2.3 * t + 40.0) - 0.5)));
      // The drop over it is mirrored too.
      let up = reflect(way, out);
      let much = mirrors(-dot(way, out), 0.022);
      added += left * much * scene(spot + 0.05 * up, up, grain).colour;
      left *= 1.0 - much;
      into = refract(way, out, 0.75);
      p = spot;
      wet = true;
    }
  }
  p += 0.02 * into;
  let seen = scene(p, into, grain);
  let end = meets_jar(p, into, true);
  var c = seen.colour;
  // Through the bottom, or out at the back, where the round water turns the room about.
  let foot = select(1e9, (3.0 - TABLE - p.y) / into.y, into.y < 0.0);
  let last = min(end, foot);
  if (seen.far > last) {
    let q = p + last * into;
    if (foot < end) {
      // The thick foot blurs what it stands on.
      c = vec3f(0.115, 0.062, 0.034) * (0.75 + 0.35 * smoothstep(-JAR, JAR, q.z)) + vec3f(0.50, 0.22, 0.08) * exp(-pow((length(q.xz - vec2f(-3.0, 8.0)) - 9.0) / 4.0, 2.0));
    } else if (wet) {
      let back_ = vec3f(-q.xz / JAR, 0.0).xzy;
      let gone = refract(into, back_, 1.333);
      if (dot(gone, gone) > 0.0) {
        let far_ = room(q + 0.05 * gone, gone);
        // The table's grain is far too fine for what the round water makes of it.
        c = mix(far_.xyz, vec3f(0.125, 0.050, 0.024), select(0.0, 0.9, far_.w < 1e8 && q.y + far_.w * gone.y < 0.1 - TABLE));
      } else { c = around(reflect(into, back_)) * 0.6; }
      // The water's edge at the back.
      c += vec3f(0.16, 0.15, 0.14) * smoothstep(0.7, 0.1, abs(q.y - WATER_TOP));
    } else {
      c = room(q + 0.05 * into, into).xyz;
    }
  }
  if (wet) {
    let long = min(seen.far, last);
    let deep = p + clamp(-p.z / into.z, 0.0, long) * into;
    c *= exp(-long * vec3f(0.0085, 0.0030, 0.0028));
    c += (1.0 - exp(-0.02 * long)) * vec3f(0.012, 0.036, 0.042);
    let by = deep.xy - view.at;
    c += shine() * vec3f(1.0, 0.24, 0.03) * 0.8 / (1.0 + dot(by, by) / 90.0) * step(deep.y, WATER_TOP);
    if (view.boils > 0.0) { c += bubbles(deep.xy) * (vec3f(0.34, 0.42, 0.44) + shine() * vec3f(0.9, 0.35, 0.10)) * step(deep.y, WATER_TOP - 0.4); }
  }
  c = added + left * c;
  // The water's edge in front.
  let soft = view.wide / length(view.across);
  c += (vec3f(0.20, 0.23, 0.24) + 0.25 * around(vec3f(at.x / JAR, 0.3, -0.9))) * smoothstep(0.55 + soft, 0.1, abs(at.y - WATER_TOP)) * (0.35 + 0.65 * facing);
  return c;
}
/** The rim of the jar: light in thick glass. */
fn rim(start: vec3f, way: vec3f) -> vec2f {
  let far = (JAR_TOP - start.y) / way.y;
  let r = length((start + far * way).xz);
  let soft = 6.0 * view.wide / length(view.across);
  return vec2f(far, smoothstep(1.1 + soft, 0.5, abs(r - JAR + 0.9)));
}

struct Sheet { @builtin(position) at: vec4f, @location(0) spot: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let start = eye();
  let way = normalize(AWAY * AHEAD + in.spot.x * RIGHT + in.spot.y * UP);
  let grain = hash(in.at.xy);
  let far = meets_jar(start, way, false);
  let high = start.y + far * way.y;
  var c: vec3f;
  if (view.middle.x < BENCH - 60.0) {
    // The jar's wall in front, or over its rim the wall at the back.
    if (far > 0.0 && high > -TABLE && high < JAR_TOP) { c = jar(start, way, far, grain); }
    else { c = scene(start, way, grain).colour; }
    let ring = rim(start, way);
    let shiny = (start + ring.x * way).xz / JAR;
    c = mix(c, vec3f(0.16, 0.22, 0.21) + 0.9 * around(normalize(vec3f(shiny.x, 0.55, shiny.y))), 0.75 * ring.y);
    let plane = start + (-start.z / way.z) * way;
    let cloud = steam(plane.xy);
    let warm = 1.0 / (1.0 + 0.0009 * dot(plane.xy - vec2f(45.0, 20.0), plane.xy - vec2f(45.0, 20.0)));
    c = mix(c, vec3f(0.20, 0.23, 0.27) + warm * vec3f(0.50, 0.25, 0.11) + 0.35 * shine() * vec3f(1.0, 0.40, 0.14), 0.8 * cloud);
    // Hot glass in the air has a halo.
    if (plane.y > WATER_TOP) {
      let p = local(plane, Part(-1e3, 1e3, 0.0));
      c += shine() * vec3f(0.42, 0.12, 0.02) * exp(-max(0.0, outside(p)) / 7.0) * step(0.0, outside(p));
    }
  }
  else { c = scene(start, way, grain).colour; }
  return vec4f(max(c + (grain - 0.5) / 700.0, vec3f(0.0)), 1.0);
}

// ---- The crumbs ----
struct Crumb {
  @builtin(position) at: vec4f,
  @location(0) spot: vec3f,
  @location(1) @interpolate(flat) out: vec3f,
  @location(2) @interpolate(flat) own: f32,
}
fn placed(at: vec3f) -> vec4f {
  let by = at - vec3f(view.middle, 0.0);
  let away = AWAY * view.wide;
  // The share of its distance to the eye: what is behind the eye has none and is cut away.
  let far = 1.0 + dot(by, AHEAD) / away;
  let pixel = far * view.origin + (dot(by, RIGHT) * view.across + dot(by, UP) * view.up) / view.wide;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + far * vec2f(-1.0, 1.0), 0.0, far);
}
fn spun(v: vec3f, axis: vec3f, angle: f32) -> vec3f {
  return v * cos(angle) + cross(axis, v) * sin(angle) + axis * dot(axis, v) * (1.0 - cos(angle));
}
/** Six corners, each some way off its place: no two crumbs are alike. */
fn corner(k: u32, own: vec3f) -> vec3f {
  let axis = k / 2u;
  let sign = select(-1.0, 1.0, k % 2u == 1u);
  var p = vec3f(0.0);
  p[axis] = sign * (0.45 + 0.75 * fract(own.x * (7.0 + 5.0 * f32(k))));
  return p + 0.55 * (fract(own * (3.0 + 11.0 * f32(k))) - 0.5);
}
@vertex fn crumb_vertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) which: u32) -> Crumb {
  let i = which / CRUMBS;
  let part = which % CRUMBS;
  let cell = cells[i];
  let seed = vec2f(f32(i) * 0.37, f32(part) * 7.1 + 3.0);
  let own = vec3f(hash(seed), hash(seed + 19.7), hash(seed + 47.3));
  let far = length(cell.off);
  let shown = smoothstep(0.5, 1.6, far / SIZE);
  let sizes = SIZE * mix(0.20, 0.72, own.y * own.y * own.y) * shown;
  // Each octahedron's side has a corner on every axis.
  let side = vertex / 3u;
  let turn = select(vec3u(0u, 1u, 2u), vec3u(0u, 2u, 1u), countOneBits(side) % 2u == 0u);
  let axis = normalize(own - 0.5 + vec3f(1e-3, 0.0, 0.0));
  let angle = 40.0 * own.x + (1.5 + 3.0 * own.z) * far;
  var corners: array<vec3f, 3>;
  for (var k = 0u; k < 3u; k++) {
    let of_ = turn[k];
    corners[k] = spun(corner(2u * of_ + ((side >> of_) & 1u), own), axis, angle);
  }
  var at = vec3f(BENCH, LIES, 0.0) + places[i].at + cell.off + (own - 0.5) * (SIZE + 0.22 * far);
  let on = abs(at.x - BENCH - BENCH_AT) < BENCH_X && abs(at.z) < BENCH_Z && at.y > -5.0;
  at.y = max(at.y, select(-TABLE, 0.0, on) + 0.35 * sizes);
  let spot = at + sizes * corners[vertex % 3u];
  return Crumb(placed(spot), spot, normalize(cross(corners[1] - corners[0], corners[2] - corners[0])), own.x);
}
@fragment fn crumb_fragment(in: Crumb) -> @location(0) vec4f {
  let start = eye();
  let way = normalize(in.spot - start);
  if (in.spot.y < 0.0 && meets_bench(start, way).far < distance(in.spot, start) - 0.5) { discard; }
  let out = select(in.out, -in.out, dot(in.out, way) > 0.0);
  let facing = -dot(out, way);
  let thrown = mirrors(facing, 0.05);
  // Through the crumb one sees the lamps from somewhere else, brighter here and darker there: it glitters.
  let through = normalize(refract(way, out, 0.66) + 0.9 * (fract(in.own * vec3f(91.0, 57.0, 33.0)) - 0.5));
  let seen = around(through);
  // A side that turns the window or the fire to the eye flashes.
  let flash = pow(saturate(dot(reflect(way, out), vec3f(-0.62, 0.40, 0.67))), 12.0) * vec3f(6.0, 6.9, 8.0) + pow(saturate(dot(through, vec3f(0.10, 0.02, -0.99))), 60.0) * vec3f(1.5, 0.75, 0.28);
  let c = thrown * around(reflect(way, out)) + 0.40 * seen + 0.42 * lit(out) + vec3f(0.05, 0.06, 0.07) + flash;
  return vec4f(c, 0.55 + 0.4 * thrown);
}
