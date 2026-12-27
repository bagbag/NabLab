// The test house, its room and the land round it as they stand still: a picture that is worked out once a season and kept
// (runtime/field-machine-room.ts). A ray goes from the eye through the cut plane, z = 0, which the room's section lies in.
// Metres from the room's lower left-hand corner; z runs into the picture. Colours are linear light. SUMMER is a const before it.

const PI = 3.14159265;
const DEEP = 4.0;
const WALL = 0.32;
const ROOF = 0.34;
const GROUND = -0.2;
/** The luminaire under the ceiling, the room's one light: its middle, half its size, and how soft its shadows are. */
const LAMP = vec3f(2.9, 2.74, 1.5);
const LAMP_HALF = vec3f(0.62, 0.028, 0.11);
const SOFT = 0.17;
/** Along the right-hand wall: where the window begins and ends. */
const PANE = vec2f(0.7, 3.5);
/** Where the machines stand: the middle of the one in the garden and of the one on the roof, and half their sizes. */
const GARDEN = vec3f(7.0, 0.3, 0.75);
const GARDEN_HALF = vec3f(0.56, 0.42, 0.2);
const TOP = vec3f(1.0, 3.83, 0.6);
const TOP_HALF = vec3f(0.44, 0.29, 0.16);
/** The way to the evening sun in summer, which shines in through the window. */
const SUN = vec3f(0.875, 0.39, 0.287);
/** Where the figure stands, and the mast beside it. */
const STANDS = vec3f(PERSON - 0.22, 0.0, 1.35);

const TILES = 1.0;
const SOFA = 2.0;
const TABLE = 3.0;
const CASE = 4.0;
const RACK = 5.0;
const FIGURE = 6.0;
const STEEL = 7.0;
const DARK = 8.0;
const PLASTER = 9.0;
const CEILING = 10.0;
const GRILLE = 11.0;
const SNOW = 12.0;
const OPAL = 13.0;
const PAD = 14.0;

fn chance(p: vec2i, seed: u32) -> f32 {
  var h = (bitcast<u32>(p.x) * 0x8da6b343u) ^ (bitcast<u32>(p.y) * 0xd8163841u) ^ (seed * 0xcb1ab31fu);
  h = (h ^ (h >> 13u)) * 0x5bd1e995u;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32((h ^ (h >> 16u)) >> 8u) / 16777216.0;
}
fn grain(p: vec2f, seed: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = p - floor(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance(i, seed), chance(i + vec2i(1, 0), seed), w.x),
    mix(chance(i + vec2i(0, 1), seed), chance(i + vec2i(1, 1), seed), w.x), w.y);
}
fn cloudy(at: vec2f, seed: u32) -> f32 {
  var p = at;
  var sum = 0.0;
  var share = 0.5;
  for (var k = 0; k < 5; k++) {
    sum += share * grain(p, seed + u32(k));
    p = vec2f(1.6 * p.x + 1.2 * p.y, 1.6 * p.y - 1.2 * p.x) + 3.7;
    share *= 0.5;
  }
  return sum / 0.97;
}

fn block(p: vec3f, half: vec3f, r: f32) -> f32 {
  let q = abs(p) - half + vec3f(r);
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
fn stick(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 {
  let along = clamp(dot(p - a, b - a) / dot(b - a, b - a), 0.0, 1.0);
  return length(p - a - along * (b - a)) - mix(ra, rb, along);
}
fn drum(p: vec3f, r: f32, half: f32, edge: f32) -> f32 {
  let q = vec2f(length(p.xz) - r + edge, abs(p.y) - half + edge);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - edge;
}
fn egg(p: vec3f, r: vec3f) -> f32 {
  let near = length(p / r);
  return near * (near - 1.0) / max(length(p / (r * r)), 1e-4);
}
fn melt(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - 0.25 * h * h * k;
}
fn turned(p: vec3f, by: f32) -> vec3f {
  let c = cos(by);
  let s = sin(by);
  return vec3f(c * p.x + s * p.z, p.y, c * p.z - s * p.x);
}
fn leaning(p: vec3f, by: f32) -> vec3f {
  let c = cos(by);
  let s = sin(by);
  return vec3f(c * p.x + s * p.y, c * p.y - s * p.x, p.z);
}
fn nearer(a: vec2f, d: f32, what: f32) -> vec2f {
  if (d < a.x) { return vec2f(d, what); }
  return a;
}

fn sofa(p: vec3f, best: vec2f) -> vec2f {
  let q = p - vec3f(2.3, 0.0, 3.36);
  let whole = block(q - vec3f(0.0, 0.45, 0.0), vec3f(1.2, 0.5, 0.56), 0.0);
  if (whole > min(best.x, 0.3)) { return vec2f(min(best.x, max(whole, 0.25)), best.y); }
  var b = best;
  b = nearer(b, block(q - vec3f(0.0, 0.27, 0.02), vec3f(1.08, 0.13, 0.44), 0.04), SOFA);
  let side = vec3f(abs(q.x) - 0.51, q.y, q.z);
  b = nearer(b, block(side - vec3f(0.0, 0.46, -0.06), vec3f(0.5, 0.085, 0.4), 0.06), SOFA);
  b = nearer(b, block(leaningBack(side) - vec3f(0.0, 0.7, 0.3), vec3f(0.5, 0.24, 0.1), 0.09), SOFA);
  b = nearer(b, block(vec3f(abs(q.x) - 1.09, q.y - 0.37, q.z), vec3f(0.095, 0.24, 0.45), 0.07), SOFA);
  b = nearer(b, stick(vec3f(abs(q.x) - 1.0, q.y, abs(q.z) - 0.36), vec3f(0.0, 0.0, 0.0), vec3f(-0.03, 0.16, 0.0), 0.014, 0.02), STEEL);
  return b;
}
fn leaningBack(p: vec3f) -> vec3f {
  let c = cos(0.16);
  let s = sin(0.16);
  let q = p - vec3f(0.0, 0.5, 0.3);
  return vec3f(p.x, 0.5 + c * q.y + s * q.z, 0.3 + c * q.z - s * q.y);
}

/** A low table with the logger that reads the sensors. */
fn table(p: vec3f, best: vec2f) -> vec2f {
  let q = p - TABLE_AT;
  let whole = block(q - vec3f(0.0, 0.3, 0.0), vec3f(0.6, 0.32, 0.36), 0.0);
  if (whole > min(best.x, 0.2)) { return vec2f(min(best.x, max(whole, 0.15)), best.y); }
  var b = best;
  b = nearer(b, block(q - vec3f(0.0, 0.4, 0.0), vec3f(0.55, 0.014, 0.3), 0.006), TABLE);
  b = nearer(b, block(vec3f(abs(q.x) - 0.5, q.y - 0.195, abs(q.z) - 0.25), vec3f(0.014, 0.195, 0.014), 0.003), STEEL);
  b = nearer(b, block(q - vec3f(0.0, 0.46, 0.02), vec3f(0.17, 0.045, 0.12), 0.008), CASE);
  b = nearer(b, block(q - vec3f(-0.05, 0.462, -0.1), vec3f(0.08, 0.026, 0.003), 0.001), DARK);
  return b;
}

/** A thermal manikin: its shape is only drawn, the air is read beside it. */
fn figure(p: vec3f, best: vec2f) -> vec2f {
  let whole = block(p - STANDS - vec3f(0.0, 0.87, 0.0), vec3f(0.34, 0.89, 0.34), 0.1);
  if (whole > min(best.x, 0.25)) { return vec2f(min(best.x, max(whole, 0.2)), best.y); }
  let q = turned(p - STANDS, -0.62);
  let side = vec3f(q.x, q.y, abs(q.z) - 0.085);
  var body = melt(egg(side - vec3f(0.055, 0.045, 0.012), vec3f(0.125, 0.045, 0.045)), stick(side, vec3f(-0.01, 0.05, 0.0), vec3f(0.0, 0.16, 0.0), 0.04, 0.043), 0.04);
  body = min(body, stick(side, vec3f(0.0, 0.13, 0.0), vec3f(0.025, 0.49, 0.0), 0.045, 0.056));
  body = melt(body, stick(side, vec3f(0.025, 0.49, 0.0), vec3f(0.0, 0.9, 0.0), 0.056, 0.082), 0.05);
  body = melt(body, egg(q - vec3f(-0.01, 0.93, 0.0), vec3f(0.11, 0.12, 0.16)), 0.05);
  body = melt(body, egg(q - vec3f(0.0, 1.24, 0.0), vec3f(0.112, 0.27, 0.17)), 0.06);
  body = melt(body, stick(vec3f(q.x, q.y, abs(q.z)), vec3f(-0.005, 1.425, 0.0), vec3f(-0.005, 1.385, 0.155), 0.055, 0.056), 0.07);
  let elbow = vec3f(-0.02, 1.1, 0.235);
  var arm = stick(vec3f(q.x, q.y, abs(q.z)), vec3f(-0.005, 1.385, 0.17), elbow, 0.05, 0.042);
  arm = melt(arm, stick(vec3f(q.x, q.y, abs(q.z)), elbow, vec3f(0.05, 0.86, 0.245), 0.042, 0.03), 0.02);
  arm = melt(arm, egg(vec3f(q.x, q.y, abs(q.z)) - vec3f(0.062, 0.79, 0.24), vec3f(0.036, 0.085, 0.022)), 0.03);
  body = melt(body, arm, 0.02);
  body = melt(body, stick(q, vec3f(0.0, 1.42, 0.0), vec3f(0.015, 1.56, 0.0), 0.054, 0.047), 0.03);
  body = melt(body, egg(q - vec3f(0.02, 1.64, 0.0), vec3f(0.095, 0.115, 0.078)), 0.03);
  body = melt(body, egg(q - vec3f(0.066, 1.57, 0.0), vec3f(0.03, 0.03, 0.036)), 0.03);
  return nearer(best, 0.88 * body, FIGURE);
}
/** Air probes at the ankles' and the head's height, and between them a black globe that feels air and walls alike (ISO 7726). */
fn mast(p: vec3f, best: vec2f) -> vec2f {
  let q = p - AT_MAST;
  let whole = block(q - vec3f(0.0, 0.9, 0.0), vec3f(0.22, 0.92, 0.22), 0.0);
  if (whole > min(best.x, 0.2)) { return vec2f(min(best.x, max(whole, 0.15)), best.y); }
  var b = best;
  b = nearer(b, stick(q, vec3f(0.0, 0.06, 0.0), vec3f(0.0, 1.76, 0.0), 0.011, 0.009), STEEL);
  for (var k = 0; k < 3; k++) {
    let a = 0.6 + 2.0944 * f32(k);
    b = nearer(b, stick(q, vec3f(0.0, 0.16, 0.0), vec3f(0.19 * cos(a), 0.012, 0.19 * sin(a)), 0.009, 0.009), STEEL);
  }
  for (var k = 0; k < 2; k++) {
    let at = vec3f(-0.1, select(0.1, 1.7, k == 1), 0.0);
    b = nearer(b, stick(q, at, vec3f(0.0, at.y, 0.0), 0.006, 0.006), STEEL);
    b = nearer(b, drum(q - at, 0.024, 0.034, 0.006), PAD);
  }
  b = nearer(b, length(q - vec3f(0.0, 1.1, 0.0)) - 0.075, DARK);
  return b;
}
/** Flat sensors on the floor, the outer wall and the glass, with their cables to the rack. */
fn pads(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  b = nearer(b, drum(p - AT_FLOOR - vec3f(0.0, 0.006, 0.0), 0.05, 0.006, 0.003), PAD);
  b = nearer(b, stick(p, AT_FLOOR, vec3f(4.75, 0.005, 3.7), 0.006, 0.006), DARK);
  b = nearer(b, block(p - AT_WALL, vec3f(0.01, 0.05, 0.05), 0.004), PAD);
  b = nearer(b, stick(p, AT_WALL, vec3f(0.006, 0.01, AT_WALL.z), 0.006, 0.006), DARK);
  b = nearer(b, block(p - AT_GLASS, vec3f(0.01, 0.045, 0.045), 0.004), PAD);
  b = nearer(b, stick(p, AT_GLASS, vec3f(WIDE - 0.006, 0.01, AT_GLASS.z), 0.006, 0.006), DARK);
  return b;
}

fn hung(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  // The wall unit with its flap open, and what the luminaire hangs from.
  b = nearer(b, block(p - vec3f(0.112, 2.535, UNIT_AT), vec3f(0.112, 0.15, 0.46), 0.045), CASE);
  b = nearer(b, block(leaning(p - vec3f(0.245, 2.352, UNIT_AT), 0.75), vec3f(0.05, 0.005, 0.42), 0.004), CASE);
  let wire = vec3f(abs(p.x - LAMP.x) - 0.45, p.y, p.z - LAMP.z);
  b = nearer(b, stick(wire, vec3f(0.0, LAMP.y, 0.0), vec3f(0.0, HIGH, 0.0), 0.003, 0.003), DARK);
  return b;
}
/** A rack with the instruments. */
fn rack(p: vec3f, best: vec2f) -> vec2f {
  return nearer(best, block(p - RACK_AT, vec3f(0.36, 0.95, 0.3), 0.008), RACK);
}
const RACK_AT = vec3f(4.55, 0.95, DEEP - 0.32);

fn inside(p: vec3f) -> vec2f {
  var b = vec2f(1e3, 0.0);
  b = sofa(p, b);
  b = table(p, b);
  b = figure(p, b);
  b = mast(p, b);
  b = pads(p, b);
  b = hung(p, b);
  return rack(p, b);
}

fn machine(p: vec3f, half: vec3f, fan: f32, best: vec2f) -> vec2f {
  var b = best;
  let whole = block(p, half + vec3f(0.05, 0.12, 0.05), 0.0);
  if (whole > min(best.x, 0.3)) { return vec2f(min(best.x, max(whole, 0.25)), best.y); }
  let hole = length(vec3f(p.x - fan, p.y, 0.0)) - 0.8 * half.y;
  b = nearer(b, max(block(p, half, 0.035), -max(hole, p.z + half.z - 0.14)), CASE);
  // The guard before the fan: rings and spokes.
  let r = length(p.xy - vec2f(fan, 0.0));
  let step = half.y / 11.0;
  let ring = vec2f(r - step * round(r / step), p.z + half.z - 0.004);
  let spoke = vec2f(abs(p.y) * step_away(p.x - fan), p.z + half.z - 0.01);
  b = nearer(b, max(min(length(ring) - 0.0035, min(length(vec2f(p.y, spoke.y)), length(vec2f(p.x - fan, spoke.y))) - 0.005), hole), GRILLE);
  b = nearer(b, length(vec3f(p.x - fan, p.y, (p.z + half.z) * 2.0)) - 0.16 * half.y, GRILLE);
  b = nearer(b, block(vec3f(abs(p.x) - 0.7 * half.x, p.y + half.y + 0.045, p.z), vec3f(0.05, 0.05, half.z - 0.02), 0.01), DARK);
  return b;
}
fn step_away(x: f32) -> f32 { return 1.0 + abs(x); }

fn outdoors(p: vec3f) -> vec2f {
  var b = vec2f(1e3, 0.0);
  b = machine(p - GARDEN, GARDEN_HALF, -0.14, b);
  b = machine(p - TOP, TOP_HALF, -0.11, b);
  if (SUMMER) { return b; }
  // Snow on both of them.
  let heap = 0.012 * sin(9.0 * p.x) + 0.01 * sin(21.0 * p.x + 1.0);
  b = nearer(b, 0.8 * egg(p - GARDEN - vec3f(0.02, GARDEN_HALF.y - 0.005, 0.0), vec3f(0.57, 0.075 + heap, 0.22)), SNOW);
  b = nearer(b, 0.8 * egg(p - TOP - vec3f(0.0, TOP_HALF.y - 0.005, 0.0), vec3f(0.45, 0.06 + heap, 0.18)), SNOW);
  return b;
}

fn thing(p: vec3f, home: bool) -> vec2f {
  if (home) { return inside(p); }
  return outdoors(p);
}
fn facing(p: vec3f, home: bool) -> vec3f {
  let e = 0.0012;
  let a = thing(p + vec3f(e, -e, -e), home).x;
  let b = thing(p + vec3f(-e, -e, e), home).x;
  let c = thing(p + vec3f(-e, e, -e), home).x;
  let d = thing(p + vec3f(e, e, e), home).x;
  return normalize(vec3f(a - b - c + d, c + d - a - b, b + d - a - c));
}
/** How much of a round light of radius `wide` one sees from a place. */
fn seen(base: vec3f, to: vec3f, wide: f32, home: bool) -> f32 {
  let far = length(to - base);
  let way = (to - base) / far;
  var t = 0.02;
  var open = 1.0;
  // Short steps: a leaf is thin, and longer ones leave rings.
  for (var k = 0; k < 120; k++) {
    let d = thing(base + t * way, home).x;
    open = min(open, 0.5 + 0.5 * d * far / (wide * t));
    t += clamp(0.5 * d, 0.004, 0.2);
    if (open <= 0.0 || t > far - wide) { break; }
  }
  let s = clamp(open, 0.0, 1.0);
  return s * s * (3.0 - 2.0 * s);
}
/** How open it is round a place, out to about 40 cm. */
fn openness(p: vec3f, n: vec3f, home: bool) -> f32 {
  var shut = 0.0;
  var share = 1.0;
  for (var k = 1; k < 21; k++) {
    let h = 0.012 + 0.019 * f32(k);
    let q = p + h * n;
    var d = thing(q, home).x;
    if (home) {
      d = min(d, min(min(q.y, HIGH - q.y), min(min(q.x, WIDE - q.x), DEEP - q.z)));
    } else {
      d = min(d, q.y - select(GROUND, HIGH + ROOF, p.y > HIGH));
    }
    shut += share * max(h - d, 0.0) / h;
    share *= 0.93;
  }
  return clamp(1.0 - 0.081 * shut, 0.0, 1.0);
}

/** A summer evening: a low sun from the right on clouds, hills and round trees. */
fn far_summer(u: f32, v: f32) -> vec3f {
  let up = clamp(v / 0.42, 0.0, 1.0);
  let sunward = smoothstep(-0.4, 0.8, u);
  var c = mix(mix(vec3f(0.95, 0.55, 0.3), vec3f(1.5, 0.82, 0.34), sunward), vec3f(0.62, 0.43, 0.38), smoothstep(0.05, 0.5, up));
  c = mix(c, vec3f(0.13, 0.2, 0.36), smoothstep(0.3, 1.05, up));
  let heap = cloudy(vec2f(3.1 * u + 2.0, 9.0 * v + 0.5 * u), 3u);
  let lit = cloudy(vec2f(3.1 * u + 2.16, 9.0 * v + 0.5 * u + 0.12), 3u);
  let veil = smoothstep(0.5, 0.72, heap) * smoothstep(0.02, 0.2, up);
  c = mix(c, mix(vec3f(0.3, 0.24, 0.31), vec3f(1.15, 0.62, 0.34), clamp(0.5 + 5.0 * (heap - lit), 0.0, 1.0)), 0.7 * veil);
  let first = 0.075 + 0.05 * (cloudy(vec2f(3.0 * u + 1.0, 0.3), 11u) - 0.5) + 0.03 * sin(2.6 * u + 0.4);
  c = mix(c, mix(vec3f(0.27, 0.22, 0.22), vec3f(0.42, 0.3, 0.21), cloudy(vec2f(14.0 * u, 40.0 * v), 12u)), smoothstep(first + 0.002, first - 0.002, v));
  let second = 0.035 + 0.05 * (cloudy(vec2f(4.0 * u + 9.0, 0.7), 13u) - 0.5) - 0.02 * sin(2.0 * u + 2.0);
  let fields = cloudy(vec2f(9.0 * u, 90.0 * v), 14u);
  c = mix(c, mix(vec3f(0.09, 0.11, 0.045), vec3f(0.34, 0.24, 0.08), smoothstep(0.35, 0.65, fields)), smoothstep(second + 0.002, second - 0.002, v));
  for (var row = 0; row < 3; row++) {
    let wide = 0.05 + 0.02 * f32(row);
    let foot = 0.008 - 0.013 * f32(row);
    for (var k = -1; k < 2; k++) {
      let n = i32(floor(u / wide)) + k;
      let odd = chance(vec2i(n, row), 21u);
      if (odd < 0.3) { continue; }
      let mid = (f32(n) + 0.5 + 0.5 * (chance(vec2i(n, row), 22u) - 0.5)) * wide;
      let r = wide * (0.42 + 0.34 * odd);
      let q = vec2f(u - mid, v - foot - 1.45 * r) / r;
      let edge = 0.86 + 0.3 * (cloudy(vec2f(5.0 * q.x + f32(n), 5.0 * q.y), 23u) - 0.5) + 0.1 * (grain(vec2f(26.0 * q.x, 26.0 * q.y), 24u) - 0.5);
      let on = smoothstep(edge + 0.03, edge - 0.03, length(q * vec2f(1.0, 0.85)));
      let trunk = smoothstep(0.075, 0.05, abs(q.x)) * step(-1.5, q.y) * step(q.y, 0.0);
      let leaves = cloudy(vec2f(8.0 * q.x + 3.0 * f32(n), 8.0 * q.y), 25u);
      let sunny = clamp(0.45 + 0.5 * q.x + 0.35 * q.y + 1.5 * (leaves - 0.5), 0.0, 1.0);
      c = mix(c, vec3f(0.09, 0.055, 0.035), trunk);
      c = mix(c, mix(vec3f(0.018, 0.034, 0.018), vec3f(0.42, 0.27, 0.055), sunny * sunny), on);
    }
  }
  return c;
}
/** The winter evening: sky, hills and trees, by the way one looks. */
fn far(way: vec3f) -> vec3f {
  let u = way.x / way.z;
  let v = way.y / way.z;
  if (SUMMER) { return far_summer(u, v); }
  let up = clamp(v / 0.42, 0.0, 1.0);
  var c = mix(vec3f(0.44, 0.2, 0.13), vec3f(0.1, 0.085, 0.17), smoothstep(0.02, 0.36, up));
  c = mix(c, vec3f(0.014, 0.026, 0.075), smoothstep(0.15, 0.9, up));
  let streaks = cloudy(vec2f(2.6 * u + 4.0, 17.0 * v + 0.9 * u), 3u);
  let veil = smoothstep(0.46, 0.78, streaks) * (1.0 - 0.6 * up);
  c = mix(c, mix(vec3f(0.55, 0.23, 0.15), vec3f(0.05, 0.05, 0.11), smoothstep(0.1, 0.6, up)), 0.6 * veil);
  let cell = vec2i(floor(vec2f(u, v) * 190.0));
  let star = fract(vec2f(u, v) * 190.0) - vec2f(0.5);
  c += vec3f(0.5, 0.55, 0.7) * smoothstep(0.3, 0.9, up) * step(0.985, chance(cell, 5u)) * smoothstep(0.16, 0.0, length(star));
  // Two ranges of hills under snow, paler with distance.
  let first = 0.075 + 0.05 * (cloudy(vec2f(3.0 * u + 1.0, 0.3), 11u) - 0.5) + 0.03 * sin(2.6 * u + 0.4);
  c = mix(c, mix(vec3f(0.095, 0.09, 0.165), vec3f(0.16, 0.12, 0.18), cloudy(vec2f(14.0 * u, 40.0 * v), 12u)), smoothstep(first + 0.002, first - 0.002, v));
  let second = 0.035 + 0.05 * (cloudy(vec2f(4.0 * u + 9.0, 0.7), 13u) - 0.5) - 0.02 * sin(2.0 * u + 2.0);
  c = mix(c, mix(vec3f(0.045, 0.06, 0.12), vec3f(0.085, 0.092, 0.16), cloudy(vec2f(22.0 * u, 60.0 * v), 14u)), smoothstep(second + 0.002, second - 0.002, v));
  // A wood along the garden's end: rows of firs, the nearer the darker.
  for (var row = 0; row < 3; row++) {
    let wide = 0.03 + 0.014 * f32(row);
    let foot = 0.008 - 0.013 * f32(row);
    for (var k = -1; k < 2; k++) {
      let n = i32(floor(u / wide)) + k;
      let odd = chance(vec2i(n, row), 21u);
      if (odd < 0.25) { continue; }
      let mid = (f32(n) + 0.5 + 0.7 * (chance(vec2i(n, row), 22u) - 0.5)) * wide;
      let tall = wide * (2.1 + 2.2 * odd);
      let h = (v - foot) / tall;
      if (h < 0.0 || h > 1.0) { continue; }
      let steps = fract(7.0 * h);
      let reach = 0.5 * wide * (1.0 - h) * (0.62 + 0.5 * (1.0 - steps)) * (0.92 + 0.3 * grain(vec2f(400.0 * v, f32(n)), 23u));
      let on = smoothstep(reach + 0.0012, reach - 0.0012, abs(u - mid));
      let snowy = smoothstep(0.55, 0.05, steps) * (0.35 + 0.65 * grain(vec2f(500.0 * u, 300.0 * v), 24u)) * smoothstep(-1.0, 0.6, (mid - u) / reach + 0.7);
      let dark = mix(vec3f(0.026, 0.038, 0.068), vec3f(0.006, 0.011, 0.02), 0.5 * f32(row));
      c = mix(c, mix(dark, vec3f(0.095, 0.125, 0.225) * (1.0 - 0.18 * f32(row)), 0.7 * snowy), on);
    }
  }
  return c;
}
/** Where the lamp shines out through the window onto a place in the garden. */
fn spill(p: vec3f) -> f32 {
  let way = LAMP - p;
  let t = (WIDE + WALL - p.x) / way.x;
  let q = p + t * way;
  let soft = 0.02 + 0.07 * length(p - vec3f(WIDE, 1.0, 2.0)) * 0.6;
  let on = smoothstep(-soft, soft, min(q.y - SILL, HEAD - q.y)) * smoothstep(-soft, soft, min(q.z - PANE.x, PANE.y - q.z));
  // The bars of the window.
  let bar = smoothstep(0.02, 0.02 + soft, abs(q.z - 0.5 * (PANE.x + PANE.y)));
  return on * bar * 9.0 / dot(way, way);
}
/** Mown grass. */
fn lawn(p: vec3f, near: f32) -> vec3f {
  let heave = cloudy(vec2f(0.8 * p.x, 0.6 * p.z), 41u);
  let blades = grain(vec2f(95.0 * p.x, 24.0 * p.z), 42u);
  let tufts = cloudy(vec2f(9.0 * p.x, 4.0 * p.z), 44u);
  var c = mix(vec3f(0.03, 0.055, 0.016), vec3f(0.24, 0.2, 0.045), clamp(0.55 * heave + 0.35 * tufts + 0.35 * (blades - 0.4) * near, 0.0, 1.0));
  return c;
}
fn snow(p: vec3f, near: f32) -> vec3f {
  let heave = cloudy(vec2f(0.9 * p.x, 0.5 * p.z), 41u);
  let slope = cloudy(vec2f(0.9 * p.x + 0.08, 0.5 * p.z), 41u) - heave;
  let fine = grain(vec2f(60.0 * p.x, 26.0 * p.z), 42u) - 0.5;
  var c = mix(vec3f(0.036, 0.056, 0.125), vec3f(0.088, 0.106, 0.19), heave + 2.2 * slope);
  c *= 1.0 + 0.06 * fine * near;
  return c;
}

/** What a thing is made of: its colour, and how much it shines and how sharply. */
struct Stuff { colour: vec3f, shine: f32, sharp: f32 }
fn stuff(what: f32, p: vec3f, n: vec3f) -> Stuff {
  var s = Stuff(vec3f(0.5), 0.03, 20.0);
  let kind = floor(what);
  if (kind == TILES) {
    // Tiles of 60 cm.
    let q = p.xz / 0.6;
    let gap = 0.6 * min(abs(q.x - round(q.x)), abs(q.y - round(q.y)));
    let own = chance(vec2i(floor(q)), 51u);
    let c = vec3f(0.27, 0.28, 0.285) * (0.94 + 0.1 * own) * (0.92 + 0.16 * cloudy(9.0 * p.xz, 53u));
    s = Stuff(c * mix(0.5, 1.0, smoothstep(0.0015, 0.004, gap)), 0.2, 60.0);
  } else if (kind == PLASTER) {
    s.colour = vec3f(0.27, 0.3, 0.315) * (0.96 + 0.08 * cloudy(3.0 * vec2f(p.x + p.z, p.y), 55u));
  } else if (kind == CEILING) {
    s.colour = vec3f(0.56, 0.57, 0.57);
  } else if (kind == SOFA) {
    let weave = 0.86 + 0.28 * grain(vec2f(260.0 * (p.x + 0.6 * p.z), 260.0 * (p.y + 0.4 * p.z)), 56u);
    s = Stuff(vec3f(0.075, 0.09, 0.105) * weave, 0.05, 6.0);
  } else if (kind == TABLE) {
    s = Stuff(vec3f(0.4, 0.4, 0.39), 0.2, 60.0);
  } else if (kind == CASE) {
    s = Stuff(vec3f(0.68, 0.68, 0.66), 0.2, 50.0);
  } else if (kind == RACK) {
    s = Stuff(vec3f(0.075, 0.08, 0.088), 0.15, 40.0);
    let q = p - RACK_AT;
    if (q.z < -0.29 && abs(q.x) < 0.33 && abs(q.y) < 0.9) { s = unit(vec2f(q.x, q.y + 0.9)); }
  } else if (kind == FIGURE) {
    // Its parts are heated one by one: seams lie between them.
    let y = p.y;
    let seam = min(min(abs(y - 0.49), abs(y - 0.88)), min(min(abs(y - 1.12), abs(y - 1.47)), abs(y - 0.13)));
    s = Stuff(vec3f(0.4, 0.415, 0.42) * mix(0.45, 1.0, smoothstep(0.002, 0.006, seam)), 0.12, 20.0);
  } else if (kind == STEEL) {
    s = Stuff(vec3f(0.36, 0.37, 0.38), 0.6, 40.0);
  } else if (kind == PAD) {
    s = Stuff(vec3f(0.74, 0.74, 0.72), 0.2, 30.0);
  } else if (kind == DARK) {
    s = Stuff(vec3f(0.03), 0.1, 20.0);
  } else if (kind == GRILLE) {
    s = Stuff(vec3f(0.13, 0.135, 0.14), 0.5, 40.0);
  } else if (kind == OPAL) {
    s = Stuff(vec3f(0.0), 0.0, 1.0);
  } else if (kind == SNOW) {
    s = Stuff(vec3f(0.85, 0.88, 0.95), 0.0, 20.0);
  }
  return s;
}
/** The front of an instrument in the rack, three to a run of 40 cm. */
fn unit(at: vec2f) -> Stuff {
  let high = 0.1334;
  let row = i32(floor(at.y / high));
  let y = at.y - high * f32(row);
  let own = chance(vec2i(row, 0), 71u);
  if (min(y, high - y) < 0.004) { return Stuff(vec3f(0.02), 0.0, 10.0); }
  var c = mix(vec3f(0.15, 0.16, 0.17), vec3f(0.27, 0.28, 0.28), own);
  if (own < 0.35) { // air slots
    return Stuff(c * mix(0.25, 1.0, smoothstep(0.2, 0.3, abs(fract(at.y / 0.022) - 0.5))), 0.1, 30.0);
  }
  // A dark display, and a row of sockets.
  if (abs(at.x + 0.17) < 0.1 && abs(y - 0.5 * high) < 0.036) { return Stuff(vec3f(0.02, 0.035, 0.045), 0.4, 60.0); }
  let q = vec2f(abs(fract((at.x + 0.02) / 0.045) - 0.5) * 0.045, y - 0.5 * high);
  if (at.x > -0.02 && at.x < 0.29 && length(vec2f(0.0225 - q.x, abs(q.y) - 0.022)) < 0.009) { c = vec3f(0.03); }
  return Stuff(c, 0.15, 40.0);
}

/** The light that a place in the room sends to the eye. */
fn roomLight(p: vec3f, n: vec3f, way: vec3f, s: Stuff) -> vec3f {
  if (SUMMER) { return eveningLight(p, n, way, s); }
  let to = LAMP - p;
  let d2 = dot(to, to);
  let l = to / sqrt(d2);
  let white = vec3f(1.0, 0.92, 0.80);
  let open = openness(p, n, true);
  let lit = seen(p + 0.006 * n, LAMP, SOFT, true);
  var light = white * 5.6 * lit * max(0.12 + dot(n, l), 0.0) / 1.12 / (d2 + 0.35) * select(1.0, 0.4, n.y < -0.5);
  // The evening through the window, and what floor and walls send back.
  let out = vec3f(WIDE, 1.55, 2.1) - p;
  let o2 = dot(out, out);
  light += vec3f(0.26, 0.34, 0.60) * 1.5 * max(dot(n, out) / sqrt(o2) + 0.1, 0.0) * max(out.x, 0.0) / sqrt(o2) / (o2 + 1.6) * open;
  let high = p.y / HIGH;
  light += open * (vec3f(0.155, 0.15, 0.14) * (1.15 - 0.4 * n.y) + vec3f(0.08, 0.075, 0.07) * max(-n.y, 0.0) * (1.0 - high));
  // Through the open side comes a little light back too.
  light += open * vec3f(0.14, 0.135, 0.125) * max(-n.z, 0.0);
  light *= 1.0 - 0.18 * smoothstep(0.75, 1.0, high);
  var c = s.colour * light;
  let h = normalize(l - way);
  let rim = pow(1.0 - max(dot(n, -way), 0.0), 4.0);
  c += white * s.shine * lit * pow(max(dot(n, h), 0.0), s.sharp) * (s.sharp + 8.0) / 25.0 * 6.0 / (d2 + 0.35);
  c += s.shine * rim * open * vec3f(0.12, 0.1, 0.1);
  return c;
}
/** In summer the lamp is off: a low sun shines in, and what it hits lights the rest. */
fn eveningLight(p: vec3f, n: vec3f, way: vec3f, s: Stuff) -> vec3f {
  let open = 0.45 + 0.55 * openness(p, n, true);
  let gold = vec3f(1.0, 0.6, 0.29);
  let t = (WIDE + 0.12 - p.x) / SUN.x;
  let q = p + t * SUN;
  let soft = 0.006 + 0.011 * t;
  let mid = 0.5 * (PANE.x + PANE.y);
  let gap = min(min(q.y - SILL, HEAD - q.y), min(q.z - PANE.x, PANE.y - q.z)) - 0.06;
  var sun = smoothstep(-soft, soft, gap) * smoothstep(0.03 - soft, 0.03 + soft, abs(q.z - mid));
  let faces = max(dot(n, SUN), 0.0);
  if (sun * faces > 0.001) { sun *= seen(p + 0.008 * n, p + 6.0 * SUN, 0.08, true); }
  var light = gold * 3.4 * sun * faces;
  // The sky through the window, and the sunny floor and sofa.
  let out = vec3f(WIDE, 1.6, 2.1) - p;
  let o2 = dot(out, out);
  light += vec3f(0.62, 0.66, 0.72) * 3.1 * max(dot(n, out) / sqrt(o2) + 0.15, 0.0) * max(out.x, 0.0) / sqrt(o2) / (o2 + 1.8) * open;
  let patch_ = vec3f(2.3, 0.1, 1.7) - p;
  let p2 = dot(patch_, patch_);
  light += vec3f(0.95, 0.52, 0.24) * 0.62 * max(dot(n, patch_) / sqrt(p2) + 0.25, 0.0) / (p2 + 1.6) * open;
  light += open * vec3f(0.31, 0.265, 0.22) * (1.0 + 0.6 * max(-n.z, 0.0));
  var c = s.colour * light;
  let h = normalize(SUN - way);
  c += gold * s.shine * sun * pow(max(dot(n, h), 0.0), s.sharp) * (s.sharp + 8.0) / 25.0 * 2.2;
  c += s.shine * pow(1.0 - max(dot(n, -way), 0.0), 4.0) * open * vec3f(0.2, 0.19, 0.18);
  return c;
}
fn dusk(p: vec3f, n: vec3f, way: vec3f, s: Stuff) -> vec3f {
  let open = openness(p, n, false);
  if (SUMMER) {
    // The sun stands a little behind: it catches the edges and what faces right.
    let from_right = max(dot(n, normalize(vec3f(0.8, 0.45, -0.3))), 0.0);
    let lit = vec3f(0.24, 0.255, 0.31) * (0.75 + 0.35 * n.y) * open + vec3f(1.0, 0.68, 0.38) * 1.25 * from_right;
    let h = normalize(normalize(vec3f(0.8, 0.45, -0.3)) - way);
    return s.colour * lit + s.shine * vec3f(1.0, 0.75, 0.5) * 0.7 * pow(max(dot(n, h), 0.0), s.sharp) * open;
  }
  // A last glow low on the right, the sky above, the snow below, and the window's light.
  let glow = max(dot(n, normalize(vec3f(0.75, 0.32, -0.55))), 0.0);
  var light = vec3f(0.1, 0.14, 0.29) * (0.65 + 0.45 * n.y) * open + vec3f(0.2, 0.17, 0.18) * glow * open;
  light += vec3f(1.0, 0.9, 0.76) * 0.8 * spill(p) * max(dot(n, normalize(LAMP - p)), 0.0);
  let h = normalize(normalize(vec3f(0.6, 0.45, -0.6)) - way);
  return s.colour * light + s.shine * vec3f(0.36, 0.25, 0.23) * pow(max(dot(n, h), 0.0), s.sharp) * open;
}

/** The cut through house and ground, and whether a place in it is there at all. */
fn cut(p: vec2f) -> vec4f {
  let house = p.x > -WALL && p.x < WIDE + WALL && p.y < HIGH + ROOF && p.y > -0.44;
  let room = p.x > 0.0 && p.x < WIDE && p.y > 0.0 && p.y < HIGH;
  if (room) { return vec4f(0.0); }
  let speck = grain(vec2f(150.0 * p.x, 150.0 * p.y), 81u);
  let rough = cloudy(9.0 * p, 82u);
  if (house) {
    let edge = min(min(p.x + WALL, WIDE + WALL - p.x), HIGH + ROOF - p.y);
    // How far from the lit room.
    let q = max(vec2f(-p.x, -p.y), vec2f(p.x - WIDE, p.y - HIGH));
    let away = length(max(q, vec2f(0.0)));
    var c = vec3f(0.0);
    if (p.y < 0.0 && p.x > 0.0 && p.x < WIDE) {
      let deep = -p.y;
      if (deep < 0.034) {
        let joint = abs(fract(p.x / 0.6 + 0.5) - 0.5) * 0.6;
        c = vec3f(0.36, 0.37, 0.37) * (0.9 + 0.2 * speck) * select(1.0, 0.45, joint < 0.004 || deep > 0.026);
      } else if (deep < 0.17) {
        let stone = smoothstep(0.62, 0.7, grain(vec2f(46.0 * p.x, 46.0 * p.y), 84u));
        c = mix(vec3f(0.17, 0.165, 0.155), vec3f(0.215, 0.205, 0.19), stone) * (0.86 + 0.28 * speck);
      } else if (deep < 0.27) {
        c = mix(vec3f(0.3, 0.215, 0.1), vec3f(0.36, 0.27, 0.13), speck);
        c *= 0.8 + 0.2 * smoothstep(0.0, 0.004, abs(fract(p.x / 0.6) - 0.5) * 0.6 - 0.001);
      } else {
        c = vec3f(0.12, 0.12, 0.125) * (0.8 + 0.4 * speck);
      }
    } else {
      let base = select(max(-p.x, p.x - WIDE), p.y - HIGH, p.y > HIGH);
      if (base < 0.018) {
        c = vec3f(0.3, 0.27, 0.225);
      } else if (base < 0.19) {
        // Hollow bricks in the walls, concrete in the roof.
        let brick = vec2f(base - 0.018, p.y + 0.5);
        let joint = abs(fract(brick.y / 0.24) - 0.5) * 0.24;
        let hole = abs(fract(brick.x / 0.0573) - 0.5) * 0.0573 < 0.018 && abs(fract(brick.y / 0.06) - 0.5) * 0.06 < 0.021;
        c = select(vec3f(0.16, 0.095, 0.072), vec3f(0.085, 0.05, 0.04), hole) * (0.8 + 0.4 * speck);
        if (joint > 0.114) { c = vec3f(0.14, 0.13, 0.12); }
        if (p.y > HIGH) { c = vec3f(0.17, 0.165, 0.165) * (0.8 + 0.4 * speck); }
      } else if (edge > 0.014) {
        let wave = abs(fract(p.y / 0.11 + 0.15 * sin(44.0 * base)) - 0.5);
        c = mix(vec3f(0.23, 0.185, 0.115), vec3f(0.16, 0.125, 0.075), smoothstep(0.36, 0.5, wave) + 0.3 * speck);
      } else {
        c = vec3f(0.13, 0.13, 0.135);
      }
    }
    // Little evening light on the cut, and a bright rim towards the room.
    if (SUMMER) { return vec4f(c * (vec3f(0.62, 0.56, 0.5) + vec3f(0.6, 0.4, 0.22) * exp(-away / 0.05)), 1.0); }
    let light = vec3f(0.27, 0.29, 0.39) + vec3f(0.9, 0.83, 0.72) * 0.8 * exp(-away / 0.03) + vec3f(0.4, 0.37, 0.33) * exp(-away / 0.2);
    return vec4f(c * light, 1.0);
  }
  // Snow lies on the roof and on the ground, deepest away from the wall.
  if (p.y > HIGH + ROOF - 0.02 && p.x > -WALL - 0.03 && p.x < WIDE + WALL + 0.03) {
    let over = min(p.x + WALL + 0.03, WIDE + WALL + 0.03 - p.x);
    let thick = 0.1 * sqrt(clamp(over / 0.12, 0.0, 1.0)) * (0.8 + 0.5 * cloudy(vec2f(1.3 * p.x, 2.0), 85u));
    if (SUMMER) {
      // Stonecrop grows on the flat roof.
      let high = 0.045 * sqrt(clamp(over / 0.06, 0.0, 1.0)) * (0.6 + 0.8 * grain(vec2f(70.0 * p.x, 1.0), 85u));
      if (p.y > HIGH + ROOF + high) { return vec4f(0.0); }
      let tone = grain(vec2f(38.0 * p.x, 60.0 * p.y), 88u);
      return vec4f(mix(vec3f(0.1, 0.13, 0.035), mix(vec3f(0.3, 0.3, 0.08), vec3f(0.4, 0.17, 0.12), step(0.62, cloudy(vec2f(2.0 * p.x, 3.0), 89u))), tone), 1.0);
    }
    if (p.y < HIGH + ROOF + thick) {
      let rise = (p.y - HIGH - ROOF) / thick;
      return vec4f(mix(vec3f(0.06, 0.085, 0.18), vec3f(0.2, 0.21, 0.33), rise * rise) * (0.93 + 0.14 * speck), 1.0);
    }
    return vec4f(0.0);
  }
  let base = max(-WALL - p.x, p.x - WIDE - WALL);
  let top = GROUND + 0.035 * (cloudy(vec2f(1.1 * p.x, 7.0), 86u) - 0.5) + 0.05 * exp(-base / 0.12);
  if (p.y > top) { return vec4f(0.0); }
  let deep = top - p.y;
  if (SUMMER) {
    let blade = 0.03 + 0.05 * grain(vec2f(150.0 * p.x, 2.0), 90u);
    if (deep < blade) { return vec4f(mix(vec3f(0.3, 0.32, 0.07), vec3f(0.05, 0.085, 0.02), deep / blade) * (0.75 + 0.5 * speck), 1.0); }
  } else if (deep < 0.11) {
    let rise = 1.0 - deep / 0.11;
    return vec4f(mix(vec3f(0.05, 0.075, 0.16), vec3f(0.18, 0.2, 0.32), rise * rise) * (0.93 + 0.14 * speck), 1.0);
  }
  let stones = smoothstep(0.63, 0.67, cloudy(vec2f(7.0 * p.x, 11.0 * p.y), 87u));
  var soil = mix(vec3f(0.05, 0.034, 0.026), vec3f(0.024, 0.017, 0.016), smoothstep(0.1, 0.5, deep)) * (0.6 + 0.8 * rough);
  soil = mix(soil, vec3f(0.03, 0.026, 0.026) * (0.7 + 0.6 * rough), stones);
  if (SUMMER) { soil *= 1.7; }
  return vec4f(soil * (0.8 + 0.4 * speck) * mix(1.0, 0.45, smoothstep(0.2, 1.6, deep)), 1.0);
}

/** The panes, the frame round them and its depth, as one looks at them from the room. */
fn pane(p: vec3f, way: vec3f) -> vec4f {
  let t = 0.2 / way.x;
  let q = p + t * way;
  let mid = 0.5 * (PANE.x + PANE.y);
  let side = min(min(q.y - SILL, HEAD - q.y), min(q.z - PANE.x, PANE.y - q.z));
  if (side < 0.0) {
    // The reveal.
    var n = vec3f(0.0, 1.0, 0.0);
    if (q.y > HEAD) { n = vec3f(0.0, -1.0, 0.0); }
    if (q.z > PANE.y) { n = vec3f(0.0, 0.0, -1.0); }
    if (q.z < PANE.x) { n = vec3f(0.0, 0.0, 1.0); }
    return vec4f(roomLight(p + 0.02 * way, n, way, Stuff(vec3f(0.5, 0.51, 0.51), 0.05, 20.0)), 1.0);
  }
  let bar = min(side, min(abs(q.z - mid) - 0.02, 10.0));
  if (bar < 0.055) {
    let edge = smoothstep(0.0, 0.012, abs(bar - 0.04));
    return vec4f(roomLight(p, vec3f(-1.0, 0.0, 0.0), way, Stuff(vec3f(0.55, 0.56, 0.56) * mix(0.6, 1.0, edge), 0.1, 30.0)), 1.0);
  }
  return vec4f(0.0);
}

fn garden(p: vec3f, way: vec3f) -> vec4f {
  // From a place on the way: the first machine, else the ground, else what is far away.
  var t = 0.0;
  let level = select(1e6, (GROUND - p.y) / way.y, way.y < 0.0);
  for (var k = 0; k < 90; k++) {
    let q = p + t * way;
    let hit = outdoors(q);
    if (hit.x < 0.0006 * (1.0 + 0.1 * t)) {
      let n = facing(q, false);
      return vec4f(dusk(q, n, way, stuff(hit.y, q, n)), q.z);
    }
    t += hit.x;
    if (t > min(level, 5.0)) { break; }
  }
  if (level > 60.0) { return vec4f(far(way), 60.0); }
  let q = p + level * way;
  let shade = openness(q, vec3f(0.0, 1.0, 0.0), false);
  if (SUMMER) {
    var g = lawn(q, 1.0 / (1.0 + 0.15 * level)) * (0.4 + 0.6 * shade) * 1.25;
    // Long shadows lie to the left of the machine.
    g *= 0.42 + 0.58 * seen(q + vec3f(0.0, 0.01, 0.0), q + 4.0 * vec3f(0.875, 0.39, -0.29), 0.12, false);
    // So do those of trees that stand out of sight.
    g *= mix(0.45, 1.15, smoothstep(0.42, 0.58, cloudy(vec2f(0.16 * q.x + 0.05 * q.z, 0.55 * q.z), 93u)));
    g = mix(g, vec3f(0.42, 0.28, 0.11), smoothstep(8.0, 60.0, level));
    return vec4f(g, q.z);
  }
  var c = snow(q, 1.0 / (1.0 + 0.1 * level)) * shade;
  c += vec3f(1.0, 0.9, 0.76) * 0.4 * spill(q) * (0.9 + 0.2 * grain(30.0 * q.xz, 43u)) * seen(q + vec3f(0.0, 0.01, 0.0), LAMP, 0.2, false);
  c = mix(c, vec3f(0.105, 0.105, 0.185), smoothstep(6.0, 60.0, level));
  return vec4f(c, q.z);
}

/** What one sees through a place of the cut plane: linear light, and how deep it lies in metres. */
fn view_set(at: vec2f) -> vec4f {
  let front = cut(at);
  if (front.w > 0.0) { return vec4f(front.xyz, 0.0); }
  let p = vec3f(at, 0.0);
  let way = normalize(p - EYE);
  if (!(at.x > 0.0 && at.x < WIDE && at.y > 0.0 && at.y < HIGH)) { return garden(p, way); }
  // The room's shell, straight.
  var end = DEEP / way.z;
  var n = vec3f(0.0, 0.0, -1.0);
  var kind = PLASTER;
  let side = select(-p.x / way.x, (WIDE - p.x) / way.x, way.x > 0.0);
  if (side < end) { end = side; n = vec3f(-sign(way.x), 0.0, 0.0); }
  let level = select(-p.y / way.y, (HIGH - p.y) / way.y, way.y > 0.0);
  if (level < end) { end = level; n = vec3f(0.0, -sign(way.y), 0.0); kind = select(TILES, CEILING, way.y > 0.0); }
  var t = 0.0;
  for (var k = 0; k < 140; k++) {
    let q = p + t * way;
    let hit = nearer(inside(q), block(q - LAMP, LAMP_HALF, 0.012), OPAL);
    if (hit.x < 0.0005) {
      if (hit.y == OPAL) { return vec4f(select(vec3f(2.6, 2.45, 2.2), vec3f(0.55, 0.54, 0.52), SUMMER) * select(1.0, 0.35, q.y > LAMP.y + 0.5 * LAMP_HALF.y), q.z); }
      let m = facing(q, true);
      return vec4f(roomLight(q, m, way, stuff(hit.y, q, m)), q.z);
    }
    t += 0.95 * hit.x;
    if (t > end) { break; }
  }
  let q = p + end * way;
  if (n.x < 0.0 && q.y > SILL && q.y < HEAD && q.z > PANE.x && q.z < PANE.y) {
    let frame = pane(q, way);
    if (frame.w > 0.0) { return vec4f(frame.xyz, q.z); }
    let out = garden(q + (WALL + 0.02) / way.x * way, way);
    // The lamp in the glass.
    let back = reflect(way, n);
    let to = LAMP - q;
    let miss = to - dot(to, back) * back;
    let near = length(max(abs(miss) - LAMP_HALF, vec3f(0.0)));
    return vec4f(0.9 * out.xyz + select(vec3f(1.0, 0.93, 0.82), vec3f(0.0), SUMMER) * (0.4 * smoothstep(0.05, 0.0, near) + 0.02 / (1.0 + 20.0 * near * near)), q.z);
  }
  var s = stuff(kind, q, n);
  if (kind == PLASTER) {
    // Lines every half metre on the back wall, and a skirting board.
    if (n.z < 0.0) {
      let g = abs(q.xy * 2.0 - round(q.xy * 2.0)) * 0.5;
      s.colour *= mix(0.72, 1.0, smoothstep(0.002, 0.006, min(g.x, g.y)));
    }
    if (q.y < 0.09) { s = Stuff(vec3f(0.4, 0.41, 0.41) * mix(0.55, 1.0, smoothstep(0.0, 0.006, 0.09 - q.y)), 0.08, 30.0); }
  }
  var c = roomLight(q, n, way, s);
  if (kind == TILES) {
    // The tiles are glazed: what stands on them shows in them, softly.
    let back = reflect(way, n);
    var r = 0.02;
    var mirrored = select(vec3f(0.12, 0.085, 0.055), vec3f(0.19, 0.17, 0.15), SUMMER);
    for (var k = 0; k < 40; k++) {
      let m = q + r * back;
      let hit = inside(m);
      if (hit.x < 0.004) {
        let e = facing(m, true);
        mirrored = roomLight(m, e, back, stuff(hit.y, m, e));
        break;
      }
      r += hit.x;
      if (m.z > DEEP || r > 4.0) { break; }
    }
    let grazing = 0.05 + 0.5 * pow(1.0 - abs(way.y), 5.0);
    c = mix(c, mirrored, grazing * exp(-0.8 * r) + 0.03);
  }
  return vec4f(c, q.z);
}
