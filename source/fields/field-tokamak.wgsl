// A tokamak cut in half (runtime/field-tokamak.ts), metres: x to the right and y up in the plane of the cut, z towards the
// eye. The machine and its hall stand still: they are drawn once for a view and kept, with what each place would throw back
// of the ring's light. A frame draws only the ring, small, then lays both together.
struct View {
  middle: vec2f, scale: f32, time: f32, // the pixel of the plane's middle, pixels a metre, seconds
  raster: vec2f, fine: f32, small: f32, // the picture's size; how many of its pixels one of the kept picture's and of the ring's is, each way
  ring: vec4f, // middle of the ring, then the crossing of the field (0 when it ends at the wall)
  contact: vec4f, // where it lies on the wall, how hard, 0 to 1, and how bright all of it is
  gas: vec4f, // how much of it is cold enough to glow all through, the safety factor, the pair's mega-ampere, upper and lower
  shown: vec4f, // 1 with the field's lines, rays a pixel each way
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var smooth_: sampler;
@group(0) @binding(2) var<storage, read> lines: array<vec2f>;
@group(0) @binding(3) var<storage, read> flux: array<f32>;
@group(0) @binding(4) var<storage, read> kernel: array<f32>;
@group(0) @binding(5) var<storage, read> warmth: array<f32>;
// First wall, shell, middle line of the D-shaped coils, all other coils: how far outside each a place is.
@group(1) @binding(0) var outlines: texture_2d<f32>;
@group(1) @binding(1) var alongs: texture_2d<f32>;
@group(2) @binding(0) var glows: texture_2d<f32>;
@group(3) @binding(0) var first: texture_2d<f32>;
@group(3) @binding(1) var second: texture_2d<f32>;
@group(3) @binding(2) var third: texture_2d<f32>;
@group(3) @binding(3) var walls: texture_2d<f32>;
@group(3) @binding(4) var plasma: texture_2d<f32>;
@group(3) @binding(5) var halo: texture_2d<f32>;

const EYE = vec3f(5.6, 3.8, 30.0);
const FLOOR = -9.6;
const BACK = -15.5;
const TABLE = vec2f(14.0, 20.0); // metres of the outlines, from x 0 and y -10.5
const LOW = -10.5;
const PI = 3.14159265;

@vertex fn whole_vertex(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((id << 1u) & 2u), f32(id & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
fn cloudy(p: vec2f) -> f32 { return 0.55 * noise(p) + 0.28 * noise(2.1 * p + 7.0) + 0.17 * noise(4.3 * p + 3.0); }
fn line(x: f32, wide: f32, soft: f32) -> f32 { return 1.0 - smoothstep(wide - soft, wide + soft, abs(x - round(x))); }
fn plane_at(pixel: vec2f) -> vec2f { return vec2f(pixel.x - view.middle.x, view.middle.y - pixel.y) / view.scale; }

// ---- outlines, worked out once -------------------------------------------------------------------------------------------
fn nearest(p: vec2f, start: u32, count: u32) -> vec2f { // how far outside a closed line, and how far along it, 0 to 1
  var far = 1e9;
  var run = 0.0;
  var along = 0.0;
  var within = false;
  for (var k = 0u; k < count; k++) {
    let a = lines[start + k];
    let b = lines[start + (k + 1u) % count];
    let way = b - a;
    let t = clamp(dot(p - a, way) / max(dot(way, way), 1e-9), 0.0, 1.0);
    let d = distance(p, a + t * way);
    if (d < far) { far = d; along = run + t * length(way); }
    run += length(way);
    if ((a.y > p.y) != (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) { within = !within; }
  }
  return vec2f(select(far, -far, within), along / run);
}
fn block(p: vec2f, half: vec2f) -> f32 {
  let q = abs(p) - half;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0);
}
struct Outlines { @location(0) far: vec4f, @location(1) along: vec4f }
@fragment fn outline_fragment(@builtin(position) at: vec4f) -> Outlines {
  let p = vec2f(0.0, LOW) + at.xy * TABLE / vec2f(700.0, 1000.0);
  let wall = nearest(p, 0u, WALL);
  let shell = nearest(p, WALL, SHELL);
  let arch = nearest(p, WALL + SHELL, ARCH);
  var packs = block(p - vec2f(1.75, 0.0), vec2f(0.42, 6.05));
  for (var k = 0u; k < 6u; k++) { packs = min(packs, block(p - PACKS[k].xy, PACKS[k].zw)); }
  return Outlines(vec4f(wall.x, shell.x, arch.x, packs), vec4f(wall.y, 0.0, 0.0, 0.0));
}
fn outline(p: vec2f) -> vec4f { return textureSampleLevel(outlines, smooth_, (p - vec2f(0.0, LOW)) / TABLE, 0.0); }
/** How far along the first wall, 0 to 1: the line's two ends meet at the divertor, where nothing may be mixed. */
fn along(p: vec2f) -> f32 {
  let size = vec2f(textureDimensions(alongs));
  let q = (p - vec2f(0.0, LOW)) / TABLE * size - 0.5;
  let i = vec2i(floor(q));
  let f = q - floor(q);
  let a = textureLoad(alongs, i, 0).x;
  var v = vec3f(textureLoad(alongs, i + vec2i(1, 0), 0).x, textureLoad(alongs, i + vec2i(0, 1), 0).x, textureLoad(alongs, i + vec2i(1, 1), 0).x);
  v = select(v, vec3f(a), abs(v - a) > vec3f(0.02));
  return mix(mix(a, v.x, f.x), mix(v.y, v.z, f.x), f.y);
}

// ---- the machine and its hall --------------------------------------------------------------------------------------------
const THICK = 0.42; // half of a D-shaped coil across its line
const DEEP = 0.48; // and round the ring
fn vessel(o: vec4f) -> f32 { return max(-o.x, o.y - 0.17); }
fn machine(p: vec3f) -> f32 {
  let r = length(p.xz);
  let o = outline(vec2f(r, p.y));
  let turn = atan2(-p.z, p.x);
  var body = vessel(o);
  if (r > 6.5 && body < 1.2) { // ports with rounded corners
    let a = turn - 0.5 - round((turn - 0.5) / 0.6981) * 0.6981;
    body = max(body, -max(block(vec2f(r * sin(a), p.y - 0.35), vec2f(0.42, 0.62)) - 0.38, 7.4 - r));
  }
  let b = turn - round(turn / 0.349066) * 0.349066;
  var d = max(abs(textureSampleLevel(outlines, smooth_, vec2f(r * cos(b), p.y - LOW) / TABLE, 0.0).z) - THICK, abs(r * sin(b)) - DEEP);
  d = min(d, min(o.w, body));
  let c = turn - 0.1745 - round((turn - 0.1745) / 0.349066) * 0.349066;
  return min(d, max(block(vec2f(r * cos(c) - 9.6, r * sin(c)), vec2f(0.22)), max(p.y + 4.2, FLOOR - p.y)));
}
fn brick(p: vec3f, half: vec3f) -> f32 {
  let q = abs(p) - half;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}
const MACHINE = 1.0;
const GROUND = 2.0;
const WALLS = 3.0;
const DECK = 4.0;
const RAIL = 5.0;
fn nearer(a: vec2f, d: f32, what: f32) -> vec2f { return select(a, vec2f(d, what), d < a.x); }
fn hall(p: vec3f) -> vec2f {
  var a = vec2f(p.y - FLOOR, GROUND);
  let column = p.x - round(p.x / 6.5) * 6.5;
  a = nearer(a, min(p.z - BACK, brick(vec3f(column, 0.0, p.z - BACK), vec3f(0.45, 40.0, 0.5))), WALLS);
  if (abs(p.x) > 12.5) { // a gallery on each side
    let q = vec3f(abs(p.x), p.yz);
    let top = -3.2;
    a = nearer(a, brick(q - vec3f(17.3, top, -4.5), vec3f(2.9, 0.09, 5.5)), DECK);
    let z = q.z - round(q.z / 2.2) * 2.2;
    if (q.z < 1.2 && q.z > -10.5) {
      a = nearer(a, brick(vec3f(q.x - 14.5, q.y - top - 0.56, z), vec3f(0.025, 0.56, 0.025)), RAIL);
      a = nearer(a, brick(vec3f(q.x - 14.7, q.y - 0.5 * (top + FLOOR), z), vec3f(0.11, 0.5 * (top - FLOOR), 0.11)), DECK);
    }
    let x = q.x - 14.5 - round((q.x - 14.5) / 1.9) * 1.9;
    if (q.x < 20.4) { a = nearer(a, brick(vec3f(x, q.y - top - 0.56, q.z - 0.98), vec3f(0.025, 0.56, 0.025)), RAIL); }
    let rails = min(abs(q.y - top - 1.12), abs(q.y - top - 0.6));
    a = nearer(a, max(length(vec2f(q.x - 14.5, rails)) - 0.028, abs(q.z + 4.5) - 5.5), RAIL);
    a = nearer(a, max(length(vec2f(q.z - 0.98, rails)) - 0.028, abs(q.x - 17.3) - 2.8), RAIL);
    if (q.y < top + 1.2) { // its ladder
      let l = q.x - 15.9;
      a = nearer(a, brick(vec3f(abs(l) - 0.24, q.y - 0.5 * (FLOOR + top + 1.1), q.z - 1.12), vec3f(0.03, 0.5 * (top + 1.1 - FLOOR), 0.03)), DECK);
      if (q.y < top) { a = nearer(a, max(length(vec2f(q.y - round(q.y / 0.3) * 0.3, q.z - 1.12)) - 0.016, abs(l) - 0.24), DECK); }
    }
  }
  return a;
}
fn world(p: vec3f) -> vec2f {
  var a = hall(p);
  if (p.z > -13.5 && abs(p.x) < 13.3) { return nearer(a, max(machine(p), p.z), MACHINE); }
  return nearer(a, max(length(p.xz) - 12.4, 0.3), MACHINE);
}
fn facing(p: vec3f) -> vec3f {
  let e = vec2f(0.006, -0.006);
  return normalize(e.xyy * world(p + e.xyy).x + e.yyx * world(p + e.yyx).x + e.yxy * world(p + e.yxy).x + e.xxx * world(p + e.xxx).x);
}
fn shadow(o: vec3f, way: vec3f) -> f32 {
  var t = 0.06;
  var light = 1.0;
  for (var k = 0; k < 60 && t < 34.0; k++) {
    let d = world(o + way * t).x;
    if (d < 0.002) { return 0.0; }
    light = min(light, 9.0 * d / t);
    t += clamp(0.85 * d, 0.04, 1.4);
  }
  return light * light * (3.0 - 2.0 * light);
}
fn openness(p: vec3f, n: vec3f) -> f32 {
  var shut = 0.0;
  var weight = 0.35;
  for (var k = 1; k <= 5; k++) {
    let h = 0.05 * f32(k * k);
    shut += (h - world(p + n * h).x) / h * weight;
    weight *= 0.62;
  }
  return clamp(1.0 - shut, 0.06, 1.0);
}

struct Stuff { color: vec3f, metal: f32, rough: f32, n: vec3f, glows: vec3f }
fn steel(p: vec2f, much: f32) -> vec3f { return vec3f(0.45, 0.47, 0.50) * much * (0.86 + 0.28 * cloudy(vec2f(p.x * 1.1, p.y * 34.0))); }
/** The flat cut through the machine. */
fn cut(p: vec2f, foot: f32) -> Stuff {
  let q = vec2f(abs(p.x), p.y);
  let o = outline(q);
  var s = Stuff(steel(p, 0.8), 1.0, 0.36, vec3f(0.0, 0.0, 1.0), vec3f(0.0));
  let fade = 1.0 - smoothstep(0.02, 0.06, foot); // what is finer than a pixel only tints
  if (o.w < 0.004) { // windings: square copper with a channel for the coolant
    if (o.w > -0.055) { s.color = select(steel(p, 0.75), vec3f(0.33, 0.30, 0.27), q.x < 2.3); return s; }
    var c = vec2f(q.x - 1.75, q.y) / 0.12;
    if (q.x > 2.3) {
      var best = 1e9;
      for (var k = 0u; k < 6u; k++) {
        let d = distance(q, PACKS[k].xy);
        if (d < best) { best = d; c = (q - PACKS[k].xy) / 0.13 + 0.5; }
      }
    }
    let u = abs(c - round(c));
    let copper = mix(vec3f(0.62, 0.33, 0.16), vec3f(0.09, 0.07, 0.055), smoothstep(0.40, 0.46, max(u.x, u.y)));
    s.color = mix(vec3f(0.40, 0.22, 0.12), mix(copper, vec3f(0.05), 1.0 - smoothstep(0.10, 0.16, length(u))), fade);
    s.rough = 0.3;
    return s;
  }
  if (vessel(o) < 0.004) {
    let run = along(q) * ROUND;
    s.color = steel(p, 0.62);
    if (o.x < 0.06) { // tungsten
      s.color = vec3f(0.16, 0.16, 0.175) * (1.0 - 0.7 * line(run / 0.36, 0.03, 0.012));
      s.rough = 0.4;
    } else if (o.x < 0.125) { // copper plates, with their gaps
      s.color = vec3f(0.80, 0.42, 0.24);
      s.rough = 0.28;
      if (min(distance(q, PAIR[0]), distance(q, PAIR[1])) < 0.6) { s.color = vec3f(0.30, 0.31, 0.33); }
    } else if (o.y > -0.17) { // two shells of steel, water and ribs between
      s.color = steel(p, 1.05);
      if (abs(o.y) < 0.105) {
        s.color = mix(vec3f(0.035, 0.05, 0.065), vec3f(0.42, 0.44, 0.47), line(run / 0.62, 0.05, 0.012));
        s.metal = 0.6;
      }
    } else {
      let hole = length(vec2f((run / 0.19 - round(run / 0.19)) * 0.19, o.x - 0.215));
      s.color *= (1.0 - 0.85 * (1.0 - smoothstep(0.028, 0.036, hole))) * (1.0 - 0.9 * line(run / 0.95, 0.012, 0.005)) * select(1.0, 0.3, o.y > -0.2);
    }
    for (var k = 0; k < 2; k++) { // the pair of coils that steers
      let d = distance(q, PAIR[k]);
      if (d < 0.21) {
        s.color = select(select(vec3f(0.95, 0.52, 0.26), vec3f(0.05, 0.07, 0.09), d < 0.05), vec3f(0.10, 0.10, 0.11), d > 0.17);
        s.rough = 0.25;
        s.metal = 1.0;
      }
    }
    return s;
  }
  let inner = THICK - abs(o.z);
  if (inner > -0.004) { // a D-shaped coil: its case, and the winding in plates
    if (inner < 0.13) {
      s.color = steel(p, 1.12) * (1.0 - 0.8 * (1.0 - smoothstep(0.004, 0.010, abs(inner - 0.128))));
    } else {
      let u = o.z / 0.115;
      s.color = mix(vec3f(0.55, 0.42, 0.27), vec3f(0.12, 0.10, 0.085), smoothstep(0.30, 0.42, abs(u - round(u)))) * (0.8 + 0.3 * cloudy(p * vec2f(1.1, 34.0)));
      s.rough = 0.32;
    }
  }
  return s;
}
fn surface(p: vec3f, n: vec3f, what: f32, foot: f32) -> Stuff {
  var s = Stuff(vec3f(0.40, 0.41, 0.43), 1.0, 0.42, n, vec3f(0.0));
  let r = length(p.xz);
  if (what == GROUND) {
    let c = cloudy(p.xz * 0.8);
    let joint = max(line(p.x / 4.0, 0.004, 0.002 + foot * 0.2), line(p.z / 4.0, 0.004, 0.002 + foot * 0.2));
    s = Stuff(vec3f(0.21, 0.215, 0.225) * (0.75 + 0.5 * c) * (1.0 - 0.45 * joint), 0.0, 0.32 + 0.2 * c, n, vec3f(0.0));
    s.color = mix(s.color, vec3f(0.62, 0.43, 0.07), 0.8 * (1.0 - smoothstep(0.05, 0.07, abs(r - 13.0))));
    return s;
  }
  if (what == WALLS) {
    let joint = max(line(p.y / 2.6, 0.004, 0.004), line(p.x / 3.25, 0.003, 0.003));
    s = Stuff(vec3f(0.20, 0.215, 0.235) * (0.75 + 0.45 * cloudy(p.xy * vec2f(0.5, 0.7))) * (1.0 - 0.35 * joint), 0.0, 0.7, n, vec3f(0.0));
    // A door of 0.95 by 2.1 m on each gallery, with a lamp over it.
    let q = vec2f(p.x - sign(p.x) * 17.6, p.y + 3.1);
    let door = block(q - vec2f(0.0, 1.05), vec2f(0.475, 1.05));
    if (door < 0.07) {
      s.color = select(vec3f(0.32, 0.12, 0.05), vec3f(0.33), door > 0.0);
      if (distance(q, vec2f(0.36, 1.0)) < 0.04) { s.color = vec3f(0.8); }
    }
    s.glows = s.color * vec3f(0.6, 0.8, 0.6) * 0.8 * exp(-1.1 * length(q - vec2f(0.0, 2.3)));
    if (block(q - vec2f(0.0, 2.42), vec2f(0.22, 0.06)) < 0.0) { s.glows = vec3f(1.1, 1.6, 1.2); }
    return s;
  }
  if (what == DECK) { return Stuff(vec3f(0.15, 0.17, 0.19), 0.3, 0.5, n, vec3f(0.0)); }
  if (what == RAIL) { return Stuff(vec3f(0.68, 0.50, 0.09), 0.0, 0.4, n, vec3f(0.0)); }
  let q = vec2f(r, p.y);
  let o = outline(q);
  let turn = atan2(-p.z, p.x);
  if (abs(o.x) < 0.045) { // tiles of tungsten, each a little askew
    var cell = vec2f(along(q) * TILES, turn * 91.0 / (2.0 * PI));
    let which = floor(cell);
    cell -= which;
    let near = min(cell, 1.0 - cell) * vec2f(0.36, 0.42);
    let rim = min(near.x, near.y);
    let odd = vec2f(hash(which + 0.5), hash(which + 41.5));
    s.color = vec3f(0.235, 0.232, 0.240) * (0.80 + 0.40 * odd.x) * (0.9 + 0.2 * cloudy(cell * vec2f(9.0, 3.0) + which)) * (1.0 - 0.9 * (1.0 - smoothstep(0.006, 0.012 + 0.5 * foot, rim)));
    s.rough = 0.3 + 0.14 * odd.y;
    let round_ = vec3f(-sin(turn), 0.0, -cos(turn));
    let up = normalize(cross(n, round_));
    let edge = 0.35 * smoothstep(0.035, 0.0, rim) * select(vec2f(0.0, sign(cell.y - 0.5)), vec2f(sign(cell.x - 0.5), 0.0), near.x < near.y);
    s.n = normalize(n + up * (0.05 * (odd.x - 0.5) + edge.x) + round_ * (0.05 * (odd.y - 0.5) + edge.y));
    return s;
  }
  if (o.w < 0.03) {
    s = Stuff(select(vec3f(0.44, 0.30, 0.20), vec3f(0.42, 0.33, 0.22), r < 2.4), 0.35, 0.45, n, vec3f(0.0));
    s.color *= 1.0 - 0.3 * line(p.y / 0.13, 0.05, 0.03) * (1.0 - smoothstep(0.02, 0.05, foot));
    if (r > 2.4) { s.color = mix(s.color, vec3f(0.50, 0.52, 0.55), line(turn * 9.0, 0.02, 0.006)); }
    return s;
  }
  s.color = vec3f(0.43, 0.45, 0.48) * (0.8 + 0.35 * cloudy(vec2f(p.y * 2.0, turn * 60.0)));
  return s;
}
const LAMP = vec3f(-0.3884, 0.7213, 0.5733);
fn shine(n: vec3f, v: vec3f, rough: f32) -> f32 {
  let h = normalize(v + LAMP);
  let a = max(rough * rough, 0.12);
  let nh = max(dot(n, h), 0.0);
  let d = nh * nh * (a * a - 1.0) + 1.0;
  let nl = max(dot(n, LAMP), 0.0);
  let nv = max(dot(n, v), 0.05);
  let k = 0.5 * a;
  return a * a / (PI * d * d) * nl / (4.0 * (nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
}
struct Kept { @location(0) color: vec4f, @location(1) throws: vec4f, @location(2) place: vec4f }
struct Place { color: vec3f, throws: vec3f, along: f32, share: f32 }
/** What is seen along the ray through a place of the cut's plane: its own colour, how it throws the ring's light back and where it is lit from. */
fn seen(at: vec2f) -> Place {
  let way = normalize(vec3f(at, 0.0) - EYE);
  var t = (8.0 - EYE.z) / way.z;
  var what = 0.0;
  for (var k = 0; k < 150 && t < 70.0; k++) {
    let d = world(EYE + way * t);
    if (d.x < 0.0025 + 0.00012 * t) { what = d.y; break; }
    t += max(0.92 * d.x, 0.003);
  }
  let p = EYE + way * t;
  if (what == 0.0) { return Place(vec3f(0.006, 0.008, 0.012), vec3f(0.0), -1.0, 0.0); }
  let foot = 1.3 / view.scale * t / 30.0;
  let flat_ = what == MACHINE && p.z > -0.012;
  var n = vec3f(0.0, 0.0, 1.0);
  if (!flat_) { n = facing(p); }
  var s: Stuff;
  if (flat_) { s = cut(p.xy, foot); } else { s = surface(p, n, what, foot); }
  let q = vec2f(length(p.xz), p.y);
  let o = outline(q);
  let within = what == MACHINE && !flat_ && o.x < 0.25 && q.x > 3.5 && q.x < 9.2 && o.y < 0.3;
  let open = openness(p, n);
  let mirror = mix(vec3f(0.04), s.color, s.metal);
  let matt = s.color * (1.0 - 0.75 * s.metal);
  // One lamp high on the left, dim, and what the hall throws back.
  let lamp = vec3f(0.80, 0.68, 0.53) * select(select(1.0, 0.5, what == GROUND), 0.22, what == WALLS) * shadow(p + n * 0.012, LAMP);
  let back = way - 2.0 * dot(s.n, way) * s.n;
  let air = vec3f(0.028, 0.036, 0.050) * (0.65 + 0.5 * s.n.y) * select(1.0, 0.12, within) * open * 1.6;
  let bright = 0.35 + 0.8 * smoothstep(-0.2, 0.9, back.y) + 1.1 * pow(clamp(dot(back, vec3f(0.503, 0.553, 0.664)), 0.0, 1.0), 6.0);
  let rim = pow(1.0 - max(-dot(s.n, way), 0.0), 5.0);
  var out = Place(s.glows, matt, -1.0, 0.0);
  out.color += (matt * max(dot(s.n, LAMP), 0.0) * 0.5 + mirror * shine(s.n, -way, s.rough) * 0.9) * lamp;
  out.color += (matt + mirror * bright * 0.8 + 0.12 * rim) * air;
  if (within) {
    let r = max(q.x, 0.1);
    let to = normalize(vec3f(6.2 * p.x / r - p.x, -p.y, 6.2 * p.z / r - p.z));
    out.along = along(q);
    // Metal throws it back more evenly than chalk would: `matt` and half of its mirror.
    out.throws = matt + 0.5 * mirror;
    out.share = max(1.0 + 1.6 * (dot(s.n, to) - dot(n, to)), 0.0) * (0.5 + 0.5 * open) * select(1.0, 0.12, o.x > 0.06);
  } else if (flat_) {
    // Drawn: the half that was cut away would light the edge of the cut, less the farther from the chamber.
    out.throws = matt + 0.35 * mirror;
    out.share = 0.10 / (1.0 + pow(max(o.x, 0.0) / 0.34, 2.0));
  } else if (p.z > 0.0) {
    for (var side = -1.0; side < 2.0; side += 2.0) {
      let to = vec3f(6.1 * side, -0.6, -0.4) - p;
      let d = length(to);
      out.share += 9.0 * max(dot(n, to) / d, 0.0) * p.z / d / (d * d);
    }
  }
  return out;
}
@fragment fn kept_fragment(@builtin(position) at: vec4f) -> Kept {
  let rays = view.shown.y;
  var color = vec3f(0.0);
  var throws = vec3f(0.0);
  var place = vec2f(-1.0, 0.0);
  for (var k = 0.0; k < rays * rays; k += 1.0) {
    let part = (vec2f(k % rays, floor(k / rays)) + 0.5) / rays;
    let one = seen(plane_at((floor(at.xy) + part) * view.fine));
    color += min(one.color, vec3f(1.0)) / (rays * rays);
    throws += one.throws * one.share / (rays * rays);
    place = select(place, vec2f(one.along, 1.0), k == 0.0 || one.along >= 0.0);
  }
  let much = max(1e-3, max(throws.x, max(throws.y, throws.z)));
  return Kept(vec4f(sqrt(color) + (hash(at.xy) - 0.5) / 1023.0, 1.0), vec4f(sqrt(throws / much), 1.0), vec4f(place.x, much, 0.0, 0.0));
}

// ---- the ring ------------------------------------------------------------------------------------------------------------
fn cubic(t: f32) -> vec4f { // of a smooth curve through four neighbours
  let s = 1.0 - t;
  return vec4f(s * s * s, 4.0 - 6.0 * t * t + 3.0 * t * t * t, 4.0 - 6.0 * s * s + 3.0 * s * s * s, t * t * t) / 6.0;
}
fn share_at(p: vec2f) -> f32 { // of the flux: 0 in the ring's middle, 1 where it ends
  let q = clamp((p - BOX.xy) / BOX.zw * vec2f(64.0, 128.0), vec2f(1.0), vec2f(62.99, 126.99));
  let i = vec2i(floor(q));
  let x = cubic(fract(q.x));
  let y = cubic(fract(q.y));
  var sum = 0.0;
  for (var a = 0; a < 4; a++) {
    for (var b = 0; b < 4; b++) { sum += x[a] * y[b] * flux[(i.x + a - 1) * 129 + i.y + b - 1]; }
  }
  return sum;
}
/** What the gas sends out in each place of the cross-section, and how many metres off its edge is. Colours and strength are drawn, the lines are the field's. */
@fragment fn glow_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = BOX.xy + at.xy * vec2f(0.02, 0.02);
  let n = share_at(p);
  let slope = length(vec2f(share_at(p + vec2f(0.04, 0.0)) - share_at(p - vec2f(0.04, 0.0)), share_at(p + vec2f(0.0, 0.04)) - share_at(p - vec2f(0.0, 0.04)))) / 0.08;
  let far = clamp(abs(n - 1.0) / max(slope, 0.05), 0.0, 1.0);
  let o = outline(p);
  let alive = view.contact.w;
  if (o.x > 0.03 || alive <= 0.0) { return vec4f(0.0, 0.0, 0.0, select(far, 1.0, alive <= 0.0)); }
  let crossed = view.ring.z > 0.0;
  let beyond = crossed && dot(p - view.ring.zw, view.ring.xy - view.ring.zw) < 0.0;
  let pink = vec3f(1.0, 0.22, 0.50);
  let violet = vec3f(0.42, 0.20, 1.0);
  let cold = view.gas.x;
  let inner = 1.0 - n;
  var edge = select(exp(-(n - 1.0) * 45.0), exp(-inner * inner / 0.0004), n < 1.0);
  if (beyond) { edge = 1.5 * exp(-abs(inner) * select(48.0, 75.0, inner > 0.0)); }
  // Towards the divertor it is cold enough to shine.
  let low = select(0.0, smoothstep(view.ring.w + 1.0, view.ring.w - 0.4, p.y), crossed) * select(0.2, 1.0, beyond || n > 0.97);
  var c = mix(violet, pink, select(smoothstep(0.93, 1.03, n), 0.9, beyond)) * edge * (0.21 + 0.75 * low);
  if (n < 1.0 && !beyond) {
    c += vec3f(0.42, 0.50, 1.0) * 0.0012 * inner * (1.0 - cold);
    c += mix(pink, violet, 0.35 + 0.5 * inner) * cold * 0.055 * (1.0 - 0.6 * inner);
  }
  let hard = view.contact.z;
  if (hard > 0.0) {
    let d = distance(p, view.contact.xy);
    c += vec3f(1.0, 0.50, 0.36) * hard * exp(-d * d / 0.12 - 3.0 * abs(n - 1.0)) * 3.0;
    c += vec3f(1.0, 0.36, 0.44) * hard * exp(-d * d / 0.8) * smoothstep(0.30, 0.0, -o.x) * exp(-9.0 * abs(n - 1.0)) * 0.35;
  }
  return vec4f(c * alive * (1.0 - smoothstep(-0.01, 0.03, o.x)), far);
}
/** The same for coarse cells, whose light reaches the wall. */
@fragment fn cell_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  var sum = vec3f(0.0);
  for (var a = 0; a < 9; a++) {
    for (var b = 0; b < 11; b++) {
      let p = CELLS.xy + (floor(at.xy) + (vec2f(f32(a), f32(b)) + 0.5) / vec2f(9.0, 11.0)) * CELLS.zw;
      sum += textureSampleLevel(glows, smooth_, (p - BOX.xy) / BOX.zw, 0.0).rgb;
    }
  }
  return vec4f(sum / 99.0 * CELLS.z * CELLS.w, 1.0);
}
/** Its light on each piece of the first wall, all round the ring; the last pixel is all of it. */
@fragment fn wall_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let place = u32(at.x);
  var sum = vec3f(0.0);
  for (var k = 0u; k < 240u; k++) {
    let one = textureLoad(glows, vec2u(k % 12u, k / 12u), 0).rgb;
    if (place < 240u) { sum += one * kernel[place * 240u + k]; } else { sum += one; }
  }
  return vec4f(sum, 1.0);
}
/** Through the ring along each ray, from the cut to the wall behind it. */
@fragment fn ring_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let start = plane_at(at.xy * view.small);
  if (view.contact.w <= 0.0 || abs(start.x) < 3.7 || abs(start.x) > 8.7 || abs(start.y) > 4.9) { return vec4f(0.0); }
  let way = normalize(vec3f(start, 0.0) - EYE);
  var t = 0.03 * fract(52.9829189 * fract(dot(floor(at.xy), vec2f(0.06711056, 0.00583715))));
  var sum = vec3f(0.0);
  let streaks = mix(0.35, 0.95, max(view.gas.x, view.contact.z));
  for (var k = 0; k < 110 && t < 12.0; k++) {
    let p = vec3f(start, 0.0) + way * t;
    let q = vec2f(length(p.xz), p.y);
    if (outline(q).x > 0.05) { break; }
    let g = textureSampleLevel(glows, smooth_, (q - BOX.xy) / BOX.zw, 0.0);
    let step = clamp(0.45 * g.a, 0.028, 0.22);
    if (g.r + g.b > 0.002) {
      // Streaks lie along the field lines, which wind round the ring.
      let turn = (atan2(-p.z, p.x) * view.gas.y - atan2(q.y - view.ring.y, q.x - view.ring.x)) * 9.0;
      let s = 0.55 * noise(vec2f(turn, 40.0 * g.a + view.time * 5.0)) + 0.45 * noise(vec2f(turn * 2.7, view.time * 9.0));
      sum += g.rgb * step * mix(1.0, 0.35 + 2.3 * s * s, streaks);
    }
    t += step;
  }
  return vec4f(sum, 1.0);
}
@fragment fn halo_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(glows));
  let middle = at.xy * 8.0 / size;
  var sum = vec3f(0.0);
  var weight = 0.0;
  for (var a = -6; a <= 6; a++) {
    for (var b = -6; b <= 6; b++) {
      let w = exp(-f32(a * a + b * b) / 11.0);
      sum += w * textureSampleLevel(glows, smooth_, middle + vec2f(f32(a), f32(b)) * 0.011 * vec2f(size.y / size.x, 1.0), 0.0).rgb;
      weight += w;
    }
  }
  return vec4f(sum / weight, 1.0);
}

// ---- all together --------------------------------------------------------------------------------------------------------
fn wall_light(place: f32) -> vec3f {
  let x = clamp(place * 240.0 - 0.5, 0.0, 239.0);
  let i = i32(x);
  return mix(textureLoad(walls, vec2i(i, 0), 0).rgb, textureLoad(walls, vec2i(min(i + 1, 239), 0), 0).rgb, fract(x));
}
/** What metal so hot sends out, by Planck's law in three colours, as an eye used to the dim hall would see it. */
fn red_hot(celsius: f32) -> vec3f {
  let k = celsius + 273.0;
  return min(vec3f(2.2), 0.09 * exp(vec3f(18.2, 19.4, 20.4) - vec3f(22100.0, 26100.0, 31000.0) / k));
}
@fragment fn whole_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(at.xy / view.fine);
  let own = textureLoad(first, pixel, 0).rgb;
  let throws = textureLoad(second, pixel, 0).rgb;
  let place = textureLoad(third, pixel, 0).xy;
  var c = own * own;
  var light = textureLoad(walls, vec2i(240, 0), 0).rgb;
  if (place.x >= 0.0) { light = 0.30 * wall_light(place.x); }
  c += throws * throws * place.y * light;
  let p = plane_at(at.xy);
  let q = vec2f(abs(p.x), p.y);
  let uv = at.xy / view.raster;
  let o = outline(q);
  if (place.x >= 0.0) {
    let x = place.x * 240.0 - 0.5;
    let i = i32(floor(x));
    c += red_hot(mix(warmth[(i + 240) % 240], warmth[(i + 1) % 240], fract(x)));
  }
  let opening = clamp(0.5 - o.x * view.scale, 0.0, 1.0);
  if (q.x < 9.0 && opening > 0.0) {
    c += opening * textureSampleLevel(plasma, smooth_, uv, 0.0).rgb;
    if (view.shown.x > 0.0) {
      let n = share_at(q);
      let v = 9.0 * sqrt(max(n, 0.0));
      let wide = 9.0 * length(vec2f(share_at(q + vec2f(0.03, 0.0)) - share_at(q - vec2f(0.03, 0.0)), share_at(q + vec2f(0.0, 0.03)) - share_at(q - vec2f(0.0, 0.03)))) / 0.06 / (2.0 * sqrt(max(n, 0.02)));
      let away = abs(v - round(v)) / max(wide, 1e-3) * view.scale;
      c = mix(c, select(vec3f(0.10, 0.24, 0.55), vec3f(0.75, 0.36, 0.04), n < 1.0), 0.75 * opening * step(n, 6.0) * (1.0 - smoothstep(0.6, 1.8, away)));
    }
  }
  c += 0.22 * textureSampleLevel(halo, smooth_, uv, 0.0).rgb;
  for (var k = 0; k < 2; k++) { // the pair lights up as it pulls (warm) or pushes (blue)
    let amps = view.gas[2 + k];
    let d = distance(q, PAIR[k]);
    let much = smoothstep(0.01, 0.4, abs(amps));
    c += select(vec3f(0.15, 0.45, 1.3), vec3f(1.5, 0.55, 0.10), amps > 0.0) * much * (0.8 * (1.0 - smoothstep(0.15, 0.18, d)) + 0.22 * exp(-d * d / 0.10));
  }
  let from_middle = uv - 0.5;
  c *= 1.35 * (1.0 - 0.5 * dot(from_middle, from_middle));
  return vec4f(min((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(1.0)), 1.0);
}

// ---- sparks off the wall, drawn where the ring touches it and as many as the heat that goes in there -----------------------
struct Spark { @builtin(position) at: vec4f, @location(0) across: vec2f, @location(1) c: vec3f, @location(2) plane: vec2f }
@vertex fn spark_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) id: u32) -> Spark {
  let lasts = 0.35 + 0.5 * hash(vec2f(f32(id), 3.0));
  let turns = view.time / lasts + hash(vec2f(f32(id), 9.0));
  let age = fract(turns) * lasts;
  let seed = vec2f(f32(id), floor(turns) % 977.0);
  let turn = select(0.0, PI, hash(seed + 5.0) < 0.5) + (hash(seed + 11.0) - 0.5) * 1.6;
  // Only the half behind the cut is there.
  let around = vec2f(cos(turn), -abs(sin(turn)) - 0.02);
  let inward = normalize(vec2f(6.1, 0.0) - view.contact.xy + 0.001);
  let out = inward * (1.0 + 4.5 * hash(seed + 17.0)) + vec2f(-inward.y, inward.x) * 4.0 * (hash(seed + 23.0) - 0.5);
  let along_ = 5.0 * (hash(seed + 29.0) - 0.5);
  var ends: array<vec3f, 2>;
  for (var k = 0; k < 2; k++) {
    let t = max(age - 0.022 * f32(k), 0.0);
    let q = view.contact.xy + out * t - vec2f(0.0, 4.9 * t * t);
    let p = vec3f(around.x * q.x - around.y * along_ * t, q.y, min(around.y * q.x + around.x * along_ * t, -0.01));
    ends[k] = p;
  }
  let a = EYE + (ends[0] - EYE) * (EYE.z / (EYE.z - ends[0].z));
  let b = EYE + (ends[1] - EYE) * (EYE.z / (EYE.z - ends[1].z));
  let way = normalize(a.xy - b.xy + vec2f(1e-5, 0.0));
  let wide = max(0.012, 1.1 / view.scale);
  let side = vec2f(f32(corner & 1u) * 2.0 - 1.0, f32(corner >> 1u) * 2.0 - 1.0);
  let plane = select(b.xy, a.xy, side.y > 0.0) + wide * (vec2f(-way.y, way.x) * side.x + way * side.y);
  let pixel = vec2f(view.middle.x + plane.x * view.scale, view.middle.y - plane.y * view.scale);
  let lit = select(0.0, 1.0, hash(vec2f(f32(id), 31.0)) < view.contact.z);
  let cools = 1.0 - age / lasts;
  let c = vec3f(1.0, 0.30 + 0.45 * cools, 0.08 + 0.35 * cools * cools) * 1.4 * cools * lit;
  return Spark(vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, select(0.0, 1.0, lit > 0.0)), side, c, plane);
}
@fragment fn spark_fragment(in: Spark) -> @location(0) vec4f {
  let inside = clamp(0.5 - outline(vec2f(abs(in.plane.x), in.plane.y)).x * view.scale, 0.0, 1.0);
  return vec4f(in.c * inside * smoothstep(1.0, 0.2, abs(in.across.x)) * smoothstep(1.0, 0.6, abs(in.across.y)), 0.0);
}
