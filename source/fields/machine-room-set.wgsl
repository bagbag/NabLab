// The home, its furniture and the land round it as they stand still: a picture that is worked out once a season and kept
// (runtime/field-machine-room.ts). A ray goes from the eye through the cut plane, z = 0, which the room's section lies in.
// Metres from the room's lower left-hand corner; z runs into the picture. Colours are linear light. SUMMER is a const before it.

const PI = 3.14159265;
const DEEP = 4.0;
const WALL = 0.32;
const ROOF = 0.34;
const GROUND = -0.2;
/** The opal globe over the table, off by day. */
const LAMP = vec3f(1.86, 2.3, 1.25);
const GLOBE = 0.15;
/** Along the right-hand wall: where the window begins and ends. */
const PANE = vec2f(0.7, 3.5);
/** Where the machines stand: the middle of the one in the garden and of the one on the roof, and half their sizes. */
const GARDEN = vec3f(7.12, 0.45, 0.75);
const GARDEN_HALF = vec3f(0.68, 0.55, 0.2);
const TOP = vec3f(1.05, 4.03, 0.64);
const TOP_HALF = vec3f(0.6, 0.37, 0.2);
/** The way to the low sun, which shines in through the window. */
const SUN = vec3f(0.875, 0.39, 0.287);
/** The sun's light in the room and outdoors, and that of the sky: a clear winter day, and a late summer afternoon. */
const SUNLIGHT = select(vec3f(1.0, 0.86, 0.68), vec3f(1.0, 0.76, 0.48), SUMMER);
const SKY = select(vec3f(0.58, 0.7, 0.88), vec3f(0.6, 0.68, 0.78), SUMMER);

const WOOD = 1.0;
const SOFA = 2.0;
const PILLOW = 3.0;
const RUG = 4.0;
const TABLE = 5.0;
const CHINA = 6.0;
const POT = 7.0;
const LEAF = 8.0;
const CASE = 9.0;
const SHELF = 10.0;
const WOOL = 11.0;
const CLOTH = 12.0;
const BRASS = 13.0;
const BLANKET = 14.0;
const DARK = 15.0;
const BOOK = 16.0;
const PLASTER = 17.0;
const CEILING = 18.0;
const SNOW = 20.0;
const OPAL = 21.0;
const CHAIR = 22.0;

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
  b = nearer(b, stick(vec3f(abs(q.x) - 1.0, q.y, abs(q.z) - 0.36), vec3f(0.0, 0.0, 0.0), vec3f(-0.03, 0.16, 0.0), 0.014, 0.02), TABLE);
  b = nearer(b, block(leaning(turned(q - vec3f(-0.72, 0.69, 0.02), 0.25), 0.25), vec3f(0.2, 0.19, 0.055), 0.07), PILLOW);
  b = nearer(b, block(leaning(turned(q - vec3f(0.33, 0.68, 0.06), -0.2), -0.3), vec3f(0.18, 0.17, 0.05), 0.065), WOOL);
  // A blanket over the arm, in soft folds.
  let fold = 0.008 * sin(38.0 * q.z) + 0.006 * sin(17.0 * q.z + 2.0);
  b = nearer(b, 0.7 * block(vec3f(q.x - 1.09, q.y - 0.4, q.z + 0.1), vec3f(0.11 + fold, 0.226 + 0.5 * fold, 0.2), 0.07), BLANKET);
  return b;
}
fn leaningBack(p: vec3f) -> vec3f {
  let c = cos(0.16);
  let s = sin(0.16);
  let q = p - vec3f(0.0, 0.5, 0.3);
  return vec3f(p.x, 0.5 + c * q.y + s * q.z, 0.3 + c * q.z - s * q.y);
}

fn table(p: vec3f, best: vec2f) -> vec2f {
  let q = p - TABLE_AT;
  let whole = drum(q - vec3f(0.0, 0.3, 0.0), 0.5, 0.34, 0.0);
  if (whole > min(best.x, 0.2)) { return vec2f(min(best.x, max(whole, 0.15)), best.y); }
  var b = best;
  b = nearer(b, drum(q - vec3f(0.0, 0.4, 0.0), 0.44, 0.018, 0.012), TABLE);
  for (var k = 0; k < 3; k++) {
    let a = 0.5 + 2.0944 * f32(k);
    let out = vec3f(cos(a), 0.0, sin(a));
    b = nearer(b, stick(q, 0.36 * out, 0.22 * out + vec3f(0.0, 0.39, 0.0), 0.012, 0.019), TABLE);
  }
  let cup = q - vec3f(0.16, 0.475, -0.12);
  let round = drum(cup, 0.042, 0.047, 0.008);
  b = nearer(b, max(round, -drum(cup - vec3f(0.0, 0.03, 0.0), 0.036, 0.05, 0.004)), CHINA);
  let ear = vec2f(length(cup.xy - vec2f(0.05, 0.0)) - 0.026, cup.z);
  b = nearer(b, length(ear) - 0.006, CHINA);
  b = nearer(b, block(turned(q - vec3f(0.02, 0.432, 0.2), 0.4), vec3f(0.13, 0.013, 0.09), 0.003), BOOK);
  return b;
}

fn plant(p: vec3f, best: vec2f) -> vec2f {
  let q = p - vec3f(0.62, 0.0, 3.3);
  let whole = drum(q - vec3f(0.0, 0.85, 0.0), 0.55, 0.88, 0.0);
  if (whole > min(best.x, 0.2)) { return vec2f(min(best.x, max(whole, 0.15)), best.y); }
  var b = best;
  let r = 0.15 + 0.12 * (q.y - 0.2);
  b = nearer(b, 0.9 * drum(q - vec3f(0.0, 0.19, 0.0), r, 0.19, 0.015), POT);
  b = nearer(b, stick(q, vec3f(0.0, 0.3, 0.0), vec3f(0.05, 1.25, 0.02), 0.014, 0.008), TABLE);
  for (var k = 0; k < 15; k++) {
    let up = f32(k) / 14.0;
    let a = 2.4 * f32(k) + 0.6;
    let reach = 0.33 - 0.14 * up;
    let base = vec3f(0.05 * up, 0.55 + 0.75 * up, 0.0);
    let out = vec3f(cos(a), 0.45 + 0.7 * up, sin(a));
    var l = turned(q - base - reach * vec3f(out.x, out.y * 0.8, out.z), a);
    l = leaning(l, 0.35 + 0.5 * up);
    let bend = l.y + 1.6 * l.x * l.x;
    // A thin plate: the distance to an egg so flat is too rough for its shadow.
      let rim = (length(l.xz / vec2f(0.17, 0.085)) - 1.0) * 0.085;
      let plate = vec2f(rim + 0.004, abs(bend) - 0.001);
      b = nearer(b, 0.7 * (length(max(plate, vec2f(0.0))) + min(max(plate.x, plate.y), 0.0) - 0.004), LEAF);
    b = nearer(b, stick(q, base, base + reach * 0.7 * vec3f(out.x, out.y * 0.8, out.z), 0.006, 0.004), LEAF);
  }
  return b;
}

/** An armchair, turned to the table. */
fn chair(p: vec3f, best: vec2f) -> vec2f {
  let q = turned(p - vec3f(PERSON, 0.0, 1.9), 1.25);
  let whole = block(q - vec3f(0.0, 0.42, 0.0), vec3f(0.42, 0.46, 0.44), 0.0);
  if (whole > min(best.x, 0.3)) { return vec2f(min(best.x, max(whole, 0.25)), best.y); }
  var b = best;
  b = nearer(b, block(q - vec3f(0.0, 0.29, 0.0), vec3f(0.34, 0.07, 0.35), 0.03), CHAIR);
  b = nearer(b, block(q - vec3f(0.0, 0.41, -0.03), vec3f(0.29, 0.075, 0.33), 0.055), CHAIR);
  b = nearer(b, block(leaningBack(q) - vec3f(0.0, 0.62, 0.3), vec3f(0.33, 0.25, 0.075), 0.07), CHAIR);
  b = nearer(b, block(vec3f(abs(q.x) - 0.345, q.y - 0.42, q.z + 0.02), vec3f(0.05, 0.16, 0.34), 0.045), CHAIR);
  b = nearer(b, stick(vec3f(abs(q.x) - 0.27, q.y, abs(q.z) - 0.28), vec3f(0.03, 0.0, 0.03), vec3f(0.0, 0.24, 0.0), 0.012, 0.019), TABLE);
  return b;
}

fn hung(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  // The wall unit with its flap open, and what the globe hangs from.
  b = nearer(b, block(p - vec3f(0.15, 2.555, UNIT_AT), vec3f(0.15, 0.215, 0.46), 0.045), CASE);
  b = nearer(b, block(leaning(p - vec3f(0.262, 2.338, UNIT_AT), 0.75), vec3f(0.05, 0.005, 0.44), 0.004), CASE);
  b = nearer(b, stick(p, LAMP + vec3f(0.0, GLOBE, 0.0), vec3f(LAMP.x, HIGH, LAMP.z), 0.004, 0.004), DARK);
  b = nearer(b, drum(p - LAMP - vec3f(0.0, GLOBE, 0.0), 0.035, 0.022, 0.006), BRASS);
  b = nearer(b, drum(p - vec3f(LAMP.x, HIGH, LAMP.z), 0.05, 0.02, 0.01), BRASS);
  // The rail and a curtain on either side of the window.
  b = nearer(b, stick(p, vec3f(WIDE - 0.09, 2.4, 0.1), vec3f(WIDE - 0.09, 2.4, DEEP - 0.12), 0.011, 0.011), BRASS);
  let folds = p.x - WIDE + 0.1 + 0.028 * sin(52.0 * p.z);
  b = nearer(b, 0.45 * block(vec3f(folds, p.y - 1.24, p.z - 3.62), vec3f(0.01, 1.15, 0.24), 0.006), CLOTH);
  b = nearer(b, 0.45 * block(vec3f(folds, p.y - 1.24, p.z - 0.42), vec3f(0.01, 1.15, 0.24), 0.006), CLOTH);
  return b;
}
fn shelf(p: vec3f, best: vec2f) -> vec2f {
  let q = p - vec3f(4.55, 1.0, DEEP - 0.16);
  let whole = block(q, vec3f(0.52, 1.02, 0.17), 0.0);
  if (whole > min(best.x, 0.2)) { return vec2f(min(best.x, max(whole, 0.15)), best.y); }
  let cell = vec3f(q.x, q.y - 0.395 * round(q.y / 0.395), q.z + 0.045);
  let hollow = block(cell, vec3f(0.475, 0.178, 0.14), 0.004);
  return nearer(best, max(block(q, vec3f(0.5, 1.0, 0.155), 0.006), -hollow), SHELF);
}

fn inside(p: vec3f) -> vec2f {
  var b = vec2f(1e3, 0.0);
  b = nearer(b, block(p - vec3f(2.3, 0.004, 2.2), vec3f(1.15, 0.011, 0.78), 0.005), RUG);
  b = sofa(p, b);
  b = table(p, b);
  b = plant(p, b);
  b = chair(p, b);
  b = hung(p, b);
  return shelf(p, b);
}

/** An outdoor unit's case without its front: what is in it is drawn in every frame (machine-cutaway.wgsl). */
fn machine(p: vec3f, half: vec3f, best: vec2f) -> vec2f {
  var b = best;
  let whole = block(p, half + vec3f(0.05, 0.12, 0.05), 0.0);
  if (whole > min(best.x, 0.3)) { return vec2f(min(best.x, max(whole, 0.25)), best.y); }
  let open = block(p + vec3f(0.0, 0.0, half.z), vec3f(half.xy - 0.022, half.z), 0.012);
  b = nearer(b, max(block(p, half, 0.03), -open), CASE);
  b = nearer(b, block(vec3f(abs(p.x) - 0.7 * half.x, p.y + half.y + 0.045, p.z), vec3f(0.05, 0.05, half.z - 0.02), 0.01), DARK);
  return b;
}

fn outdoors(p: vec3f) -> vec2f {
  var b = vec2f(1e3, 0.0);
  b = machine(p - GARDEN, GARDEN_HALF, b);
  b = machine(p - TOP, TOP_HALF, b);
  if (SUMMER) { return b; }
  // Snow on both of them.
  let heap = 0.012 * sin(9.0 * p.x) + 0.01 * sin(21.0 * p.x + 1.0);
  b = nearer(b, 0.8 * egg(p - GARDEN - vec3f(0.02, GARDEN_HALF.y - 0.005, 0.0), vec3f(0.69, 0.07 + heap, 0.22)), SNOW);
  b = nearer(b, 0.8 * egg(p - TOP - vec3f(0.0, TOP_HALF.y - 0.005, 0.0), vec3f(0.61, 0.055 + heap, 0.22)), SNOW);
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

/** Sky, hills and trees by day, by the way one looks: under snow, or in full leaf. */
fn far(way: vec3f) -> vec3f {
  let u = way.x / way.z;
  let v = way.y / way.z;
  let up = clamp(v / 0.42, 0.0, 1.0);
  let sunward = smoothstep(-0.6, 0.9, u);
  // Paler and warmer low down and towards the sun.
  let low = mix(select(vec3f(0.62, 0.72, 0.84), vec3f(0.6, 0.72, 0.82), SUMMER), select(vec3f(0.98, 0.86, 0.72), vec3f(1.05, 0.84, 0.56), SUMMER), sunward);
  var c = mix(low, select(vec3f(0.17, 0.32, 0.6), vec3f(0.13, 0.3, 0.6), SUMMER), smoothstep(0.0, 1.0, sqrt(up)));
  let heap = cloudy(vec2f(3.1 * u + 2.0, 9.0 * v + 0.5 * u), 3u);
  let lit = cloudy(vec2f(3.1 * u + 2.16, 9.0 * v + 0.5 * u + 0.12), 3u);
  let veil = smoothstep(0.5, 0.74, heap) * smoothstep(0.02, 0.2, up);
  c = mix(c, mix(vec3f(0.5, 0.55, 0.64), vec3f(1.05, 1.0, 0.93), clamp(0.55 + 4.0 * (heap - lit), 0.0, 1.0)), 0.75 * veil);
  // Two ranges of hills, paler with distance.
  let first = 0.075 + 0.05 * (cloudy(vec2f(3.0 * u + 1.0, 0.3), 11u) - 0.5) + 0.03 * sin(2.6 * u + 0.4);
  let wooded = cloudy(vec2f(14.0 * u, 40.0 * v), 12u);
  c = mix(c, select(mix(vec3f(0.36, 0.45, 0.58), vec3f(0.66, 0.7, 0.78), wooded), mix(vec3f(0.2, 0.29, 0.33), vec3f(0.3, 0.38, 0.35), wooded), SUMMER), smoothstep(first + 0.002, first - 0.002, v));
  let second = 0.035 + 0.05 * (cloudy(vec2f(4.0 * u + 9.0, 0.7), 13u) - 0.5) - 0.02 * sin(2.0 * u + 2.0);
  let fields = smoothstep(0.35, 0.65, cloudy(vec2f(9.0 * u, 90.0 * v), 14u));
  c = mix(c, select(mix(vec3f(0.3, 0.37, 0.48), vec3f(0.8, 0.82, 0.86), fields), mix(vec3f(0.07, 0.13, 0.05), vec3f(0.34, 0.35, 0.12), fields), SUMMER), smoothstep(second + 0.002, second - 0.002, v));
  // Trees along the garden's end, the nearer the larger.
  for (var row = 0; row < 3; row++) {
    let wide = select(0.03 + 0.014 * f32(row), 0.05 + 0.02 * f32(row), SUMMER);
    let foot = 0.008 - 0.013 * f32(row);
    for (var k = -1; k < 2; k++) {
      let n = i32(floor(u / wide)) + k;
      let odd = chance(vec2i(n, row), 21u);
      if (odd < select(0.3, 0.12, SUMMER)) { continue; }
      let mid = (f32(n) + 0.5 + 0.6 * (chance(vec2i(n, row), 22u) - 0.5)) * wide;
      if (SUMMER) { c = broadleaf(vec2f(u - mid, v - foot), wide, odd, n + 40 * row, 0.4 - 0.16 * f32(row), c); } else { c = fir(vec2f(u, v), mid, foot, wide, odd, n + 40 * row, 0.5 - 0.2 * f32(row), c); }
    }
  }
  return c;
}
/** A crown of several domes on a short stem, paler the farther away it is: `haze`. */
fn broadleaf(from_foot: vec2f, wide: f32, odd: f32, n: i32, haze: f32, c: vec3f) -> vec3f {
  let r = wide * (0.4 + 0.42 * odd);
  let q = vec2f(from_foot.x, from_foot.y - 1.12 * r) / r;
  let own = vec2f(3.7 * f32(n), 1.9 * f32(n));
  var on = 0.0;
  var dome = 0.0;
  for (var k = 0; k < 6; k++) {
    let a = 1.05 * f32(k) + 6.0 * odd;
    let size = 0.42 + 0.22 * chance(vec2i(n, k), 26u);
    let d = q - vec2f(0.5 * cos(a), 0.42 * sin(a) + 0.08);
    let edge = size + 0.34 * (cloudy(5.0 * q + own, 23u) - 0.5) + 0.12 * (grain(24.0 * q + own, 24u) - 0.5);
    let inside_ = smoothstep(edge + 0.03, edge - 0.03, length(d));
    // Each dome is lit from above and from the right.
    dome = mix(dome, clamp(0.5 + 0.5 * dot(d / size, vec2f(0.6, 0.8)), 0.0, 1.0), inside_);
    on = max(on, inside_);
  }
  let trunk = smoothstep(0.07, 0.045, abs(q.x + 0.05 * sin(5.0 * q.y))) * step(-1.14, q.y) * step(q.y, 0.0);
  let leaves = cloudy(9.0 * q + own, 25u);
  let sunny = clamp(dome * (0.75 + 0.3 * q.y) + 1.1 * (leaves - 0.5), 0.0, 1.0);
  let green = mix(vec3f(0.02, 0.04, 0.018), mix(vec3f(0.17, 0.215, 0.06), vec3f(0.24, 0.23, 0.07), chance(vec2i(n, 9), 27u)), sunny * sunny);
  return mix(mix(c, vec3f(0.07, 0.052, 0.036), trunk), mix(green, vec3f(0.32, 0.42, 0.45), haze), on);
}
/** Boughs in uneven tiers, with snow on what faces up; paler the farther away it is. */
fn fir(at: vec2f, mid: f32, foot: f32, wide: f32, odd: f32, n: i32, haze: f32, c: vec3f) -> vec3f {
  let h = (at.y - foot) / min(wide * (2.1 + 2.2 * odd), 0.2);
  if (h < 0.0 || h > 1.0) { return c; }
  let x = at.x - mid;
  let bough = h * (10.0 + 7.0 * odd) + 0.35 * sin(9.0 * x / wide + f32(n)) + 3.0 * abs(x) / wide;
  let tier = i32(floor(bough));
  let down = 1.0 - fract(bough);
  let side = select(0, 50, x > 0.0);
  let ragged = grain(vec2f(900.0 * at.y + f32(n), 60.0 * at.x), 23u);
  let reach = 0.46 * wide * pow(1.0 - h, 0.85) * (0.66 + 0.4 * down) * (0.72 + 0.45 * chance(vec2i(n + side, tier), 28u)) * (0.75 + 0.45 * ragged);
  let on = max(smoothstep(reach + 0.0009, reach - 0.0009, abs(x)), smoothstep(0.0022, 0.0012, abs(x)) * step(h, 0.94));
  let sunny = clamp(0.45 + 0.6 * x / max(reach, 0.002), 0.0, 1.0);
  let clumps = grain(vec2f(420.0 * at.x, 700.0 * at.y), 24u);
  let snowy = smoothstep(0.35, 0.8, down * 0.7 + 0.6 * clumps - 0.12);
  let needles = mix(vec3f(0.018, 0.034, 0.032), vec3f(0.075, 0.095, 0.06), sunny * (0.4 + 0.6 * ragged));
  let tree = mix(needles, mix(vec3f(0.36, 0.44, 0.6), vec3f(0.92, 0.88, 0.82), sunny), 0.72 * snowy);
  return mix(c, mix(tree, vec3f(0.55, 0.63, 0.74), haze), on);
}
/** Mown grass. */
fn lawn(p: vec3f, near: f32) -> vec3f {
  let heave = cloudy(vec2f(0.8 * p.x, 0.6 * p.z), 41u);
  let blades = grain(vec2f(95.0 * p.x, 24.0 * p.z), 42u);
  let tufts = cloudy(vec2f(9.0 * p.x, 4.0 * p.z), 44u);
  var c = mix(vec3f(0.05, 0.085, 0.026), vec3f(0.2, 0.235, 0.07), clamp(0.55 * heave + 0.35 * tufts + 0.35 * (blades - 0.4) * near, 0.0, 1.0));
  return c;
}
fn snow(p: vec3f, near: f32) -> vec3f {
  let heave = cloudy(vec2f(0.9 * p.x, 0.5 * p.z), 41u);
  let slope = cloudy(vec2f(0.9 * p.x + 0.08, 0.5 * p.z), 41u) - heave;
  let fine = grain(vec2f(60.0 * p.x, 26.0 * p.z), 42u) - 0.5;
  var c = mix(vec3f(0.42, 0.5, 0.66), vec3f(0.86, 0.85, 0.84), clamp(0.2 + 0.6 * heave + 5.0 * slope, 0.0, 1.0));
  c *= 1.0 + 0.06 * fine * near;
  return c;
}

/** What a thing is made of: its colour, and how much it shines and how sharply. */
struct Stuff { colour: vec3f, shine: f32, sharp: f32 }
fn stuff(what: f32, p: vec3f, n: vec3f) -> Stuff {
  var s = Stuff(vec3f(0.5), 0.03, 20.0);
  let kind = floor(what);
  if (kind == WOOD) {
    let row = floor(p.z / 0.16);
    let start = 1.9 * chance(vec2i(i32(row), 0), 51u);
    let board = floor((p.x + start) / 1.35);
    let own = chance(vec2i(i32(board), i32(row)), 52u);
    let q = vec2f(1.7 * p.x + 13.0 * own, 24.0 * p.z + 40.0 * own);
    let rings = 0.5 + 0.5 * sin(9.0 * cloudy(q, 53u) + 3.0 * q.y * 0.35);
    let pores = grain(vec2f(26.0 * p.x, 420.0 * p.z), 54u);
    var c = mix(vec3f(0.36, 0.19, 0.085), vec3f(0.21, 0.1, 0.042), 0.55 * rings + 0.25 * pores);
    c *= 0.8 + 0.4 * own;
    let gap = min(abs(p.z / 0.16 - round(p.z / 0.16)) * 0.16, abs((p.x + start) / 1.35 - round((p.x + start) / 1.35)) * 1.35);
    s = Stuff(c * mix(0.35, 1.0, smoothstep(0.0008, 0.0035, gap)), 0.22, 60.0);
  } else if (kind == PLASTER) {
    s.colour = vec3f(0.2, 0.275, 0.27) * (0.93 + 0.14 * cloudy(3.0 * vec2f(p.x + p.z, p.y), 55u));
  } else if (kind == CEILING) {
    s.colour = vec3f(0.62, 0.58, 0.51);
  } else if (kind == SOFA) {
    let weave = 0.86 + 0.28 * grain(vec2f(260.0 * (p.x + 0.6 * p.z), 260.0 * (p.y + 0.4 * p.z)), 56u);
    s = Stuff(vec3f(0.062, 0.135, 0.15) * weave, 0.05, 6.0);
  } else if (kind == CHAIR) {
    let weave = 0.84 + 0.32 * grain(vec2f(240.0 * (p.x + 0.6 * p.z), 240.0 * (p.y + 0.4 * p.z)), 67u);
    s = Stuff(vec3f(0.34, 0.15, 0.06) * weave, 0.05, 6.0);
  } else if (kind == PILLOW) {
    let stripes = smoothstep(0.35, 0.5, abs(fract(11.0 * (p.x + 0.35 * p.y)) - 0.5));
    s.colour = mix(vec3f(0.62, 0.52, 0.38), vec3f(0.42, 0.17, 0.07), 0.8 * stripes);
  } else if (kind == RUG) {
    let q = abs(vec2f((p.x - 2.3) / 1.15, (p.z - 2.2) / 0.78));
    let edge = max(q.x, q.y);
    var c = vec3f(0.46, 0.4, 0.31) * (0.86 + 0.28 * cloudy(5.0 * p.xz, 58u));
    c = mix(c, vec3f(0.2, 0.17, 0.14), step(0.9, edge) * step(edge, 0.94));
    s.colour = c * (0.7 + 0.6 * grain(240.0 * p.xz, 57u));
  } else if (kind == TABLE) {
    let ring = 0.5 + 0.5 * sin(60.0 * p.x + 8.0 * cloudy(vec2f(3.0 * p.x, 20.0 * p.z), 58u));
    s = Stuff(mix(vec3f(0.2, 0.095, 0.04), vec3f(0.11, 0.05, 0.022), ring), 0.3, 80.0);
  } else if (kind == CHINA) {
    s = Stuff(vec3f(0.72, 0.7, 0.64), 0.35, 90.0);
  } else if (kind == POT) {
    s = Stuff(vec3f(0.5, 0.46, 0.4), 0.08, 20.0);
  } else if (kind == LEAF) {
    s = Stuff(vec3f(0.055, 0.15, 0.045) * (0.8 + 0.5 * grain(30.0 * p.xz, 59u)), 0.18, 24.0);
  } else if (kind == CASE) {
    s = Stuff(vec3f(0.68, 0.68, 0.66), 0.2, 50.0);
  } else if (kind == SHELF) {
    s = Stuff(vec3f(0.26, 0.135, 0.06) * (0.85 + 0.3 * grain(vec2f(5.0 * p.x, 90.0 * p.y), 60u)), 0.12, 40.0);
    let q = p - vec3f(4.55, 1.0, DEEP - 0.16);
    let y = q.y / 0.395 + 0.5;
    let high = fract(y) * 0.395 - 0.02;
    if (q.z > 0.08 && abs(q.x) < 0.474 && high > 0.0 && high < 0.356) { s = books(vec2f(q.x, high), i32(floor(y))); }
  } else if (kind == WOOL) {
    let knit = 0.75 + 0.5 * grain(vec2f(190.0 * p.x + 60.0 * p.z, 320.0 * p.y), 61u);
    s = Stuff(vec3f(0.55, 0.43, 0.27) * knit, 0.04, 5.0);
  } else if (kind == CLOTH) {
    s.colour = vec3f(0.58, 0.5, 0.4);
  } else if (kind == BRASS) {
    s = Stuff(vec3f(0.35, 0.2, 0.07), 0.9, 40.0);
  } else if (kind == BLANKET) {
    let check = step(0.5, fract(9.0 * p.z)) + step(0.5, fract(9.0 * (p.x + p.y)));
    s.colour = mix(vec3f(0.55, 0.47, 0.35), vec3f(0.3, 0.1, 0.05), 0.5 * check) * (0.8 + 0.4 * grain(280.0 * p.zy, 66u));
  } else if (kind == DARK) {
    s = Stuff(vec3f(0.03), 0.1, 20.0);
  } else if (kind == BOOK) {
    s = Stuff(select(vec3f(0.6, 0.56, 0.47), vec3f(0.07, 0.13, 0.2), abs(n.y) > 0.7), 0.1, 30.0);
  } else if (kind == OPAL) {
    s = Stuff(vec3f(0.0), 0.0, 1.0);
  } else if (kind == SNOW) {
    s = Stuff(vec3f(0.85, 0.88, 0.95), 0.0, 20.0);
  }
  return s;
}
/** The backs of books on a shelf, and here and there a thing between them. */
fn books(at: vec2f, row: i32) -> Stuff {
  var x = at.x + 0.474;
  var k = 0;
  var wide = 0.0;
  loop {
    wide = 0.017 + 0.028 * chance(vec2i(k, row), 71u);
    if (x < wide || k > 60) { break; }
    x -= wide;
    k++;
  }
  let own = chance(vec2i(k, row), 72u);
  let tall = 0.2 + 0.11 * chance(vec2i(k, row), 73u);
  let empty = chance(vec2i(k / 7, row), 74u) < 0.24;
  if (at.y > tall || empty) { return Stuff(vec3f(0.035, 0.018, 0.01), 0.0, 10.0); }
  let hue = 6.2832 * own;
  var c = vec3f(0.23, 0.165, 0.11) + vec3f(0.09, 0.05, 0.045) * vec3f(cos(hue), cos(hue + 2.4), cos(hue + 4.0));
  c = max(c, vec3f(0.02)) * mix(0.45, 1.0, smoothstep(0.0, 0.35, min(x, wide - x) / wide));
  let band = abs(at.y - 0.78 * tall);
  if (band < 0.008 && own > 0.35) { c = vec3f(0.5, 0.36, 0.15); }
  return Stuff(c, 0.1, 30.0);
}

/** The light that a place in the room sends to the eye: a low sun shines in, and what it hits lights the rest. */
fn roomLight(p: vec3f, n: vec3f, way: vec3f, s: Stuff) -> vec3f {
  let open = 0.45 + 0.55 * openness(p, n, true);
  let t = (WIDE + 0.12 - p.x) / SUN.x;
  let q = p + t * SUN;
  let soft = 0.006 + 0.011 * t;
  let mid = 0.5 * (PANE.x + PANE.y);
  let gap = min(min(q.y - SILL, HEAD - q.y), min(q.z - PANE.x, PANE.y - q.z)) - 0.06;
  var sun = smoothstep(-soft, soft, gap) * smoothstep(0.03 - soft, 0.03 + soft, abs(q.z - mid));
  let faces = max(dot(n, SUN), 0.0);
  if (sun * faces > 0.001) { sun *= seen(p + 0.008 * n, p + 6.0 * SUN, 0.08, true); }
  var light = SUNLIGHT * 3.4 * sun * faces;
  // The sky through the window, and the sunny floor and sofa.
  let out = vec3f(WIDE, 1.6, 2.1) - p;
  let o2 = dot(out, out);
  light += SKY * 3.3 * max(dot(n, out) / sqrt(o2) + 0.15, 0.0) * max(out.x, 0.0) / sqrt(o2) / (o2 + 1.8) * open;
  let patch_ = vec3f(2.3, 0.1, 1.7) - p;
  let p2 = dot(patch_, patch_);
  light += SUNLIGHT * vec3f(0.9, 0.72, 0.52) * 0.66 * max(dot(n, patch_) / sqrt(p2) + 0.25, 0.0) / (p2 + 1.6) * open;
  light += open * vec3f(0.33, 0.315, 0.29) * (1.0 + 0.6 * max(-n.z, 0.0));
  var c = s.colour * light;
  let h = normalize(SUN - way);
  c += SUNLIGHT * s.shine * sun * pow(max(dot(n, h), 0.0), s.sharp) * (s.sharp + 8.0) / 25.0 * 2.2;
  c += s.shine * pow(1.0 - max(dot(n, -way), 0.0), 4.0) * open * vec3f(0.2, 0.19, 0.18);
  return c;
}
/** The light of a thing outdoors. The sun stands a little behind: it catches the edges and what faces right. */
fn dayLight(p: vec3f, n: vec3f, way: vec3f, s: Stuff) -> vec3f {
  let open = openness(p, n, false);
  let to = normalize(vec3f(0.8, 0.45, -0.3));
  let light = SKY * 0.62 * (0.75 + 0.35 * n.y) * open + SUNLIGHT * 1.35 * max(dot(n, to), 0.0);
  return s.colour * light + s.shine * SUNLIGHT * 0.7 * pow(max(dot(n, normalize(to - way)), 0.0), s.sharp) * open;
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
        let lamella = 0.6 + 0.4 * smoothstep(0.0, 0.004, abs(deep - 0.012));
        c = mix(vec3f(0.46, 0.26, 0.115), vec3f(0.3, 0.15, 0.06), grain(vec2f(9.0 * p.x, 300.0 * p.y), 83u)) * lamella;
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
        // Bricks in the walls, concrete in the roof.
        let brick = vec2f(base - 0.018, p.y + 0.5);
        let joint = min(abs(fract(brick.y / 0.083) - 0.5) * 0.083, abs(brick.x - 0.086));
        c = mix(vec3f(0.27, 0.115, 0.07), vec3f(0.2, 0.085, 0.055), chance(vec2i(i32(brick.x > 0.086), i32(floor(brick.y / 0.083 + 0.5))), 80u)) * (0.8 + 0.4 * speck);
        c = mix(vec3f(0.33, 0.3, 0.26), c, smoothstep(0.003, 0.006, joint));
        if (p.y > HIGH) { c = vec3f(0.17, 0.165, 0.165) * (0.8 + 0.4 * speck); }
      } else if (edge > 0.014) {
        c = vec3f(0.42, 0.34, 0.22) * (0.8 + 0.25 * speck + 0.15 * rough);
      } else {
        c = vec3f(0.5, 0.48, 0.43);
      }
    }
    // The cut lies in the shade, brighter towards the room.
    return vec4f(c * (vec3f(0.62, 0.61, 0.6) + vec3f(0.45, 0.38, 0.3) * exp(-away / 0.05)), 1.0);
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
      let rise = clamp((p.y - HIGH - ROOF) / thick, 0.0, 1.0);
      return vec4f(mix(vec3f(0.36, 0.46, 0.64), vec3f(0.95, 0.92, 0.88), rise) * (0.93 + 0.14 * speck), 1.0);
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
    return vec4f(mix(vec3f(0.36, 0.46, 0.64), vec3f(0.9, 0.88, 0.85), rise) * (0.93 + 0.14 * speck), 1.0);
  }
  let stones = smoothstep(0.63, 0.67, cloudy(vec2f(7.0 * p.x, 11.0 * p.y), 87u));
  var soil = mix(vec3f(0.05, 0.034, 0.026), vec3f(0.024, 0.017, 0.016), smoothstep(0.1, 0.5, deep)) * (0.6 + 0.8 * rough);
  soil = mix(soil, vec3f(0.03, 0.026, 0.026) * (0.7 + 0.6 * rough), stones);
  soil *= 2.0;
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
    return vec4f(roomLight(p + 0.02 * way, n, way, Stuff(vec3f(0.6, 0.57, 0.52), 0.05, 20.0)), 1.0);
  }
  let bar = min(side, min(abs(q.z - mid) - 0.02, 10.0));
  if (bar < 0.055) {
    let edge = smoothstep(0.0, 0.012, abs(bar - 0.04));
    return vec4f(roomLight(p, vec3f(-1.0, 0.0, 0.0), way, Stuff(vec3f(0.62, 0.6, 0.56) * mix(0.6, 1.0, edge), 0.1, 30.0)), 1.0);
  }
  return vec4f(0.0);
}

/** What is far away, with the trees' feet where the ground ends. */
fn horizon(way: vec3f) -> vec3f { return far(vec3f(way.x, way.y - 0.018 * way.z, way.z)); }
fn garden(p: vec3f, way: vec3f) -> vec4f {
  // From a place on the way: the first machine, else the ground, else what is far away.
  var t = 0.0;
  let level = select(1e6, (GROUND - p.y) / way.y, way.y < 0.0);
  for (var k = 0; k < 90; k++) {
    let q = p + t * way;
    let hit = outdoors(q);
    if (hit.x < 0.0006 * (1.0 + 0.1 * t)) {
      let n = facing(q, false);
      return vec4f(dayLight(q, n, way, stuff(hit.y, q, n)), q.z);
    }
    t += hit.x;
    if (t > min(level, 5.0)) { break; }
  }
  if (level > 60.0) { return vec4f(horizon(way), 60.0); }
  let q = p + level * way;
  let shade = openness(q, vec3f(0.0, 1.0, 0.0), false);
  // Long shadows lie to the left of the machine, and those of trees that stand out of sight.
  let sunny = seen(q + vec3f(0.0, 0.01, 0.0), q + 4.0 * vec3f(0.875, 0.39, -0.29), 0.12, false)
    * smoothstep(0.42, 0.58, cloudy(vec2f(0.16 * q.x + 0.05 * q.z, 0.55 * q.z), 93u));
  let near = 1.0 / (1.0 + 0.15 * level);
  let haze = smoothstep(8.0, 60.0, level);
  if (SUMMER) {
    return vec4f(mix(lawn(q, near) * (0.5 + 0.5 * shade) * (0.75 * SKY + 1.0 * sunny * SUNLIGHT), vec3f(0.17, 0.215, 0.08), haze), q.z);
  }
  return vec4f(mix(snow(q, near) * (0.4 + 0.6 * shade) * (0.62 * SKY + 0.6 * sunny * SUNLIGHT), vec3f(0.7, 0.75, 0.82), haze), q.z);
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
  if (level < end) { end = level; n = vec3f(0.0, -sign(way.y), 0.0); kind = select(WOOD, CEILING, way.y > 0.0); }
  var t = 0.0;
  for (var k = 0; k < 140; k++) {
    let q = p + t * way;
    let hit = nearer(inside(q), length(q - LAMP) - GLOBE, OPAL);
    if (hit.x < 0.0005) {
      if (hit.y == OPAL) { return vec4f(vec3f(0.62, 0.58, 0.52) * (0.5 + 0.5 * max(dot(q - LAMP, -way) / GLOBE, 0.0)), q.z); }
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
    return vec4f(0.9 * garden(q + (WALL + 0.02) / way.x * way, way).xyz, q.z);
  }
  var s = stuff(kind, q, n);
  if (kind == PLASTER) {
    // A skirting board, and two pictures over the sofa.
    if (q.y < 0.09) { s = Stuff(vec3f(0.5, 0.47, 0.41) * mix(0.55, 1.0, smoothstep(0.0, 0.006, 0.09 - q.y)), 0.08, 30.0); }
    if (n.z < 0.0) { s = pictures(q, s); }
  }
  var c = roomLight(q, n, way, s);
  if (kind == WOOD) {
    // The boards are waxed: what stands on them shows in them, softly.
    let back = reflect(way, n);
    var r = 0.02;
    var mirrored = vec3f(0.19, 0.18, 0.17);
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
fn pictures(q: vec3f, bare: Stuff) -> Stuff {
  for (var k = 0; k < 2; k++) {
    let mid = select(vec2f(2.72, 1.62), vec2f(1.95, 1.56), k == 0);
    let half = select(vec2f(0.2, 0.26), vec2f(0.4, 0.3), k == 0);
    let d = abs(q.xy - mid) - half;
    let edge = max(d.x, d.y);
    if (edge < 0.0) {
      if (edge > -0.016) { return Stuff(vec3f(0.1, 0.05, 0.022), 0.25, 40.0); }
      if (edge > -0.065) { return Stuff(vec3f(0.6, 0.57, 0.5), 0.05, 20.0); }
      let u = (q.xy - mid) / half;
      if (k == 0) {
        // A lake with hills.
        let ridge = 0.1 + 0.3 * (cloudy(vec2f(2.4 * u.x + 3.0, 1.0), 91u) - 0.4);
        let low = -0.12 + 0.22 * (cloudy(vec2f(2.0 * u.x + 8.0, 5.0), 92u) - 0.4);
        var c = mix(vec3f(0.6, 0.42, 0.26), vec3f(0.35, 0.45, 0.5), smoothstep(0.0, 0.8, u.y));
        c = mix(c, vec3f(0.17, 0.25, 0.3), smoothstep(0.02, 0.0, u.y - ridge));
        c = mix(c, vec3f(0.07, 0.12, 0.11), smoothstep(0.02, 0.0, u.y - low));
        c = mix(c, vec3f(0.42, 0.38, 0.32) * (0.8 + 0.4 * grain(vec2f(6.0 * u.x, 60.0 * u.y), 93u)), step(u.y, -0.3));
        return Stuff(c, 0.05, 20.0);
      }
      let sun = length(u - vec2f(0.1, 0.18));
      var c = vec3f(0.5, 0.42, 0.32);
      c = mix(c, vec3f(0.5, 0.15, 0.06), smoothstep(0.37, 0.35, sun));
      c = mix(c, vec3f(0.08, 0.13, 0.15), smoothstep(0.02, 0.0, u.y + 0.22 - 0.12 * sin(3.0 * u.x)));
      return Stuff(c, 0.05, 20.0);
    }
  }
  return bare;
}
