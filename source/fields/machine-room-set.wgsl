// The house, its furniture and the land round it as they stand still: a picture that is worked out once a season and kept
// (runtime/field-machine-room.ts). A ray goes from the eye through the cut plane, z = 0, which the room's section lies in.
// Metres from the room's lower left-hand corner; z runs into the picture. Colours are linear light. SUMMER is a const before it.

const PI = 3.14159265;
const DEEP = 4.0;
const EYE = vec3f(2.35, 1.72, -9.0);
const WALL = 0.32;
const ROOF = 0.34;
const GROUND = -0.2;
/** The opal globe over the table, the room's one light. */
const LAMP = vec3f(1.86, 2.3, 1.25);
const GLOBE = 0.15;
/** Along the right-hand wall: where the window begins and ends. */
const PANE = vec2f(0.7, 3.5);
/** Where the machines stand: the middle of the one in the garden and of the one on the roof, and half their sizes. */
const GARDEN = vec3f(7.0, 0.3, 0.75);
const GARDEN_HALF = vec3f(0.56, 0.42, 0.2);
const TOP = vec3f(1.0, 3.83, 0.6);
const TOP_HALF = vec3f(0.44, 0.29, 0.16);
/** The way to the evening sun in summer, which shines in through the window. */
const SUN = vec3f(0.875, 0.39, 0.287);
const STANDS = vec3f(PERSON, 0.0, 1.35);

const WOOD = 1.0;
const SOFA = 2.0;
const PILLOW = 3.0;
const RUG = 4.0;
const TABLE = 5.0;
const WAX = 6.0;
const CHINA = 7.0;
const POT = 8.0;
const LEAF = 9.0;
const CASE = 10.0;
const SHELF = 11.0;
const SKIN = 12.0;
const WOOL = 13.0;
const TROUSERS = 14.0;
const HAIR = 15.0;
const CLOTH = 16.0;
const BRASS = 17.0;
const CAT = 18.0;
const BLANKET = 19.0;
const DARK = 20.0;
const BOOK = 21.0;
const PLASTER = 22.0;
const CEILING = 23.0;
const GRILLE = 24.0;
const SNOW = 25.0;
const OPAL = 26.0;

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
  b = nearer(b, drum(q - vec3f(-0.17, 0.422, -0.02), 0.075, 0.006, 0.004), BRASS);
  b = nearer(b, drum(q - vec3f(-0.17, 0.485, -0.02), 0.032, 0.06, 0.006), WAX);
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

/** Someone who stands there with a mug and looks towards the window. */
fn person(p: vec3f, best: vec2f) -> vec2f {
  let whole = block(p - STANDS - vec3f(0.05, 0.87, 0.0), vec3f(0.36, 0.89, 0.34), 0.1);
  if (whole > min(best.x, 0.25)) { return vec2f(min(best.x, max(whole, 0.2)), best.y); }
  let q = turned(p - STANDS, -0.62);
  var b = best;
  // Warm socks, trousers, a thick pullover.
  let side = vec3f(q.x, q.y, abs(q.z) - 0.085);
  let front = select(0.0, 0.05, q.z < 0.0);
  let foot = melt(egg(side - vec3f(0.055 + front, 0.045, 0.012), vec3f(0.125, 0.045, 0.045)), stick(side, vec3f(-0.01 + front, 0.05, 0.0), vec3f(front, 0.16, 0.0), 0.04, 0.043), 0.04);
  b = nearer(b, foot, WOOL + 0.5);
  var legs = stick(side, vec3f(front, 0.13, 0.0), vec3f(0.035 + 0.6 * front, 0.49, 0.0), 0.05, 0.062);
  legs = melt(legs, stick(side, vec3f(0.035 + 0.6 * front, 0.49, 0.0), vec3f(0.0, 0.9, 0.0), 0.062, 0.087), 0.05);
  legs = melt(legs, egg(q - vec3f(-0.02, 0.93, 0.0), vec3f(0.115, 0.12, 0.165)), 0.05);
  b = nearer(b, 0.9 * legs, TROUSERS);
  var top = egg(q - vec3f(0.0, 1.24, 0.0), vec3f(0.118, 0.27, 0.175));
  top = melt(top, egg(q - vec3f(0.005, 0.99, 0.0), vec3f(0.128, 0.09, 0.172)), 0.08);
  top = melt(top, stick(vec3f(q.x, q.y, abs(q.z)), vec3f(-0.005, 1.425, 0.0), vec3f(-0.005, 1.385, 0.155), 0.06, 0.062), 0.07);
  let knits = 0.0025 * sin(230.0 * q.y);
  let elbow = vec3f(0.05, 1.1, 0.225);
  let hand = vec3f(0.25, 1.2, 0.05);
  var arm = stick(vec3f(q.x, q.y, abs(q.z)), vec3f(-0.005, 1.385, 0.17), elbow, 0.057, 0.05);
  arm = melt(arm, stick(vec3f(q.x, q.y, abs(q.z)), elbow, mix(elbow, hand, 0.82), 0.05, 0.041), 0.03);
  top = melt(top, arm, 0.035);
  top = melt(top, stick(q, vec3f(0.0, 1.44, 0.0), vec3f(0.012, 1.485, 0.0), 0.062, 0.056), 0.03);
  b = nearer(b, 0.85 * (top + knits), WOOL);
  b = nearer(b, egg(vec3f(q.x, q.y, abs(q.z)) - hand - vec3f(0.012, 0.0, 0.0), vec3f(0.045, 0.05, 0.03)), SKIN);
  let mug = drum(q - vec3f(0.285, 1.215, 0.0), 0.041, 0.048, 0.008);
  b = nearer(b, max(mug, -drum(q - vec3f(0.285, 1.25, 0.0), 0.034, 0.05, 0.004)), CHINA + 0.5);
  var head = stick(q, vec3f(0.005, 1.45, 0.0), vec3f(0.02, 1.56, 0.0), 0.046, 0.044);
  head = melt(head, egg(q - vec3f(0.026, 1.63, 0.0), vec3f(0.086, 0.112, 0.076)), 0.03);
  head = melt(head, egg(q - vec3f(0.105, 1.615, 0.0), vec3f(0.022, 0.02, 0.012)), 0.02);
  head = melt(head, egg(q - vec3f(0.066, 1.56, 0.0), vec3f(0.032, 0.026, 0.034)), 0.03);
  b = nearer(b, 0.9 * head, SKIN);
  let cap = max(egg(q - vec3f(0.006, 1.65, 0.0), vec3f(0.106, 0.112, 0.093)), 0.75 * (q.x - 0.045) + 0.6 * (1.66 - q.y));
  var hair = melt(cap, egg(q - vec3f(-0.085, 1.715, 0.0), vec3f(0.052, 0.05, 0.05)), 0.02);
  hair = min(hair, max(egg(q - vec3f(-0.02, 1.61, 0.0), vec3f(0.085, 0.1, 0.09)), q.x - 0.018));
  b = nearer(b, 0.85 * hair, HAIR);
  return b;
}

fn cat(p: vec3f, best: vec2f) -> vec2f {
  let q = turned(p - vec3f(2.72, 0.012, 1.95), 0.25);
  let whole = length(q) - 0.4;
  if (whole > min(best.x, 0.2)) { return vec2f(min(best.x, max(whole, 0.15)), best.y); }
  // It lies on its belly, the head up and turned to the eye.
  var body = egg(q - vec3f(0.03, 0.082, 0.0), vec3f(0.19, 0.085, 0.1));
  body = melt(body, egg(q - vec3f(0.12, 0.09, -0.01), vec3f(0.105, 0.092, 0.105)), 0.04);
  body = melt(body, egg(q - vec3f(-0.13, 0.1, -0.02), vec3f(0.07, 0.085, 0.07)), 0.05);
  let h = turned(q - vec3f(-0.19, 0.178, -0.045), 0.55);
  body = melt(body, egg(h, vec3f(0.062, 0.053, 0.058)), 0.025);
  body = melt(body, egg(h - vec3f(0.0, -0.016, -0.045), vec3f(0.028, 0.021, 0.025)), 0.015);
  body = min(body, stick(vec3f(abs(h.x) - 0.036, h.y - 0.036, h.z), vec3f(0.0), vec3f(0.008, 0.036, 0.0), 0.02, 0.003));
  body = melt(body, stick(vec3f(q.x, q.y, abs(q.z + 0.01) - 0.045), vec3f(-0.14, 0.025, 0.0), vec3f(-0.255, 0.02, 0.0), 0.024, 0.02), 0.02);
  body = melt(body, stick(q, vec3f(0.21, 0.035, 0.0), vec3f(0.13, 0.022, -0.13), 0.02, 0.02), 0.02);
  body = min(body, stick(q, vec3f(0.13, 0.022, -0.13), vec3f(-0.02, 0.02, -0.14), 0.02, 0.013));
  return nearer(best, 0.85 * body, CAT);
}

fn hung(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  // The wall unit with its flap open, and what the globe hangs from.
  b = nearer(b, block(p - vec3f(0.112, 2.535, UNIT_AT), vec3f(0.112, 0.15, 0.46), 0.045), CASE);
  b = nearer(b, block(leaning(p - vec3f(0.245, 2.352, UNIT_AT), 0.75), vec3f(0.05, 0.005, 0.42), 0.004), CASE);
  b = nearer(b, stick(p, LAMP + vec3f(0.0, GLOBE, 0.0), vec3f(LAMP.x, HIGH, LAMP.z), 0.004, 0.004), DARK);
  b = nearer(b, drum(p - LAMP - vec3f(0.0, GLOBE, 0.0), 0.035, 0.022, 0.006), BRASS);
  b = nearer(b, drum(p - vec3f(LAMP.x, HIGH, LAMP.z), 0.05, 0.02, 0.01), BRASS);
  // The rail and the far curtain; the near one moves (field-machine-room.wgsl).
  b = nearer(b, stick(p, vec3f(WIDE - 0.09, 2.4, 0.1), vec3f(WIDE - 0.09, 2.4, DEEP - 0.12), 0.011, 0.011), BRASS);
  let far = vec3f(p.x - WIDE + 0.1 + 0.028 * sin(52.0 * p.z), p.y - 1.24, p.z - 3.62);
  b = nearer(b, 0.45 * block(far, vec3f(0.01, 1.15, 0.24), 0.006), CLOTH);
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
  b = person(p, b);
  b = cat(p, b);
  b = hung(p, b);
  return shelf(p, b);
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
      let clear = smoothstep(0.1, 0.22, abs(u - NEIGHBOUR.x));
      if (odd < 0.3 + 0.5 * (1.0 - clear) * f32(row)) { continue; }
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
/** The winter evening: sky, hills, trees and the lights of the neighbours, by the way one looks. */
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
      let clear = smoothstep(0.1, 0.22, abs(u - NEIGHBOUR.x));
      if (odd < 0.25 + 0.4 * (1.0 - clear) * f32(row)) { continue; }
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
/** Where it stands: the way there, across and up. */
const NEIGHBOUR = vec2f(0.55, -0.034);
/** The neighbour's house at the garden's end, with its windows lit. */
fn neighbour(way: vec3f, c: vec3f) -> vec3f {
  let q = vec2f(way.x, way.y) / way.z - NEIGHBOUR;
  let w = 0.068;
  let eaves = 0.052;
  let ridge = eaves + 0.05 * (1.0 - abs(q.x) / (w + 0.012));
  var o = c;
  let chimney = abs(q.x - 0.036) < 0.007 && q.y > 0.06 && q.y < 0.103;
  if (chimney) { o = select(select(vec3f(0.035, 0.03, 0.045), vec3f(0.3, 0.14, 0.09), SUMMER), vec3f(0.2, 0.22, 0.34), q.y > 0.099 && !SUMMER); }
  if (abs(q.x) < w && q.y > 0.0 && q.y < eaves + 0.001) {
    o = vec3f(0.03, 0.026, 0.04) * (0.8 + 0.4 * grain(vec2f(300.0 * q.y, 4.0), 31u));
    let pane = vec2f(abs(q.x) - 0.032, q.y - 0.029);
    let glow = max(abs(pane.x) - 0.0115, abs(pane.y) - 0.0095);
    let bars = min(abs(pane.x), abs(pane.y + 0.002));
    if (SUMMER) {
      o = vec3f(0.5, 0.4, 0.27) * (0.85 + 0.3 * grain(vec2f(300.0 * q.y, 4.0), 31u)) * mix(0.6, 1.0, smoothstep(-w, w, q.x));
      if (glow < 0.0) { o = mix(vec3f(0.1, 0.13, 0.17), vec3f(0.5, 0.47, 0.4), smoothstep(0.0016, 0.0006, bars)); }
      return o;
    }
    o += vec3f(0.22, 0.1, 0.03) * exp(-90.0 * max(glow, 0.0));
    if (glow < 0.0) { o = mix(vec3f(1.5, 0.72, 0.24), vec3f(0.12, 0.07, 0.05), smoothstep(0.0016, 0.0006, bars)) * (0.8 + 0.3 * grain(120.0 * q, 32u)); }
  }
  if (q.y > eaves && q.y < ridge && abs(q.x) < w + 0.012) {
    o = mix(vec3f(0.085, 0.105, 0.2), vec3f(0.15, 0.155, 0.26), grain(vec2f(60.0 * q.x, 90.0 * q.y), 33u));
    if (SUMMER) { o = mix(vec3f(0.26, 0.1, 0.06), vec3f(0.46, 0.2, 0.1), 0.6 * grain(vec2f(260.0 * q.x, 300.0 * q.y), 33u) + 0.4 * step(0.0, q.x)); }
    o = mix(o, vec3f(0.04, 0.035, 0.05), smoothstep(0.0022, 0.0012, q.y - eaves));
  }
  return o;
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
/** Mown grass with daisies. */
fn lawn(p: vec3f, near: f32) -> vec3f {
  let heave = cloudy(vec2f(0.8 * p.x, 0.6 * p.z), 41u);
  let blades = grain(vec2f(95.0 * p.x, 24.0 * p.z), 42u);
  let tufts = cloudy(vec2f(9.0 * p.x, 4.0 * p.z), 44u);
  var c = mix(vec3f(0.03, 0.055, 0.016), vec3f(0.24, 0.2, 0.045), clamp(0.55 * heave + 0.35 * tufts + 0.35 * (blades - 0.4) * near, 0.0, 1.0));
  let cell = vec2i(floor(p.xz * 7.0));
  let q = fract(p.xz * 7.0) - vec2f(0.2) - 0.6 * vec2f(chance(cell, 45u), chance(cell, 46u));
  if (chance(cell, 47u) > 0.86) { c = mix(c, vec3f(0.85, 0.78, 0.6), smoothstep(0.13, 0.07, length(q)) * near); }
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
  let half = fract(what) > 0.25;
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
  } else if (kind == PILLOW) {
    let stripes = smoothstep(0.35, 0.5, abs(fract(11.0 * (p.x + 0.35 * p.y)) - 0.5));
    s.colour = mix(vec3f(0.62, 0.52, 0.38), vec3f(0.42, 0.17, 0.07), 0.8 * stripes);
  } else if (kind == RUG) {
    let q = abs(vec2f((p.x - 2.3) / 1.15, (p.z - 2.2) / 0.78));
    let edge = max(q.x, q.y);
    let zig = abs(fract(9.0 * q.x + 0.0) - 0.5) + abs(fract(5.0 * q.y) - 0.5);
    var c = mix(vec3f(0.44, 0.36, 0.25), vec3f(0.24, 0.075, 0.045), smoothstep(0.46, 0.5, zig) * step(edge, 0.8));
    c = mix(c, vec3f(0.2, 0.065, 0.045), step(0.86, edge) * step(edge, 0.94));
    s.colour = c * (0.7 + 0.6 * grain(240.0 * p.xz, 57u));
  } else if (kind == TABLE) {
    let ring = 0.5 + 0.5 * sin(60.0 * p.x + 8.0 * cloudy(vec2f(3.0 * p.x, 20.0 * p.z), 58u));
    s = Stuff(mix(vec3f(0.2, 0.095, 0.04), vec3f(0.11, 0.05, 0.022), ring), 0.3, 80.0);
  } else if (kind == WAX) {
    s = Stuff(vec3f(0.85, 0.74, 0.56), 0.1, 20.0);
  } else if (kind == CHINA) {
    s = Stuff(select(vec3f(0.72, 0.7, 0.64), vec3f(0.5, 0.17, 0.07), half), 0.35, 90.0);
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
  } else if (kind == SKIN) {
    s = Stuff(vec3f(0.6, 0.33, 0.22), 0.08, 16.0);
  } else if (kind == WOOL) {
    let knit = 0.75 + 0.5 * grain(vec2f(190.0 * p.x + 60.0 * p.z, 320.0 * p.y), 61u);
    s = Stuff(select(vec3f(0.55, 0.43, 0.27), vec3f(0.5, 0.13, 0.08), half) * knit, 0.04, 5.0);
  } else if (kind == TROUSERS) {
    s.colour = vec3f(0.055, 0.075, 0.14) * (0.85 + 0.3 * grain(260.0 * p.xy, 62u));
  } else if (kind == HAIR) {
    s = Stuff(vec3f(0.075, 0.032, 0.016) * (0.7 + 0.6 * grain(vec2f(300.0 * p.z + 90.0 * p.x, 20.0 * p.y), 63u)), 0.25, 18.0);
  } else if (kind == CLOTH) {
    s.colour = vec3f(0.58, 0.5, 0.4);
  } else if (kind == BRASS) {
    s = Stuff(vec3f(0.35, 0.2, 0.07), 0.9, 40.0);
  } else if (kind == CAT) {
    let stripes = smoothstep(0.3, 0.7, grain(vec2f(26.0 * p.x + 4.0 * p.y, 5.0 * p.z), 64u));
    s.colour = mix(vec3f(0.5, 0.22, 0.07), vec3f(0.24, 0.09, 0.03), stripes) * (0.8 + 0.4 * grain(330.0 * p.xy, 65u));
  } else if (kind == BLANKET) {
    let check = step(0.5, fract(9.0 * p.z)) + step(0.5, fract(9.0 * (p.x + p.y)));
    s.colour = mix(vec3f(0.55, 0.47, 0.35), vec3f(0.3, 0.1, 0.05), 0.5 * check) * (0.8 + 0.4 * grain(280.0 * p.zy, 66u));
  } else if (kind == DARK) {
    s = Stuff(vec3f(0.03), 0.1, 20.0);
  } else if (kind == BOOK) {
    s = Stuff(select(vec3f(0.6, 0.56, 0.47), vec3f(0.07, 0.13, 0.2), abs(n.y) > 0.7), 0.1, 30.0);
  } else if (kind == GRILLE) {
    s = Stuff(vec3f(0.13, 0.135, 0.14), 0.5, 40.0);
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
  var c = vec3f(0.23, 0.165, 0.11) + vec3f(0.12, 0.075, 0.06) * vec3f(cos(hue), cos(hue + 2.4), cos(hue + 4.0));
  c = max(c, vec3f(0.02)) * mix(0.45, 1.0, smoothstep(0.0, 0.35, min(x, wide - x) / wide));
  let band = abs(at.y - 0.78 * tall);
  if (band < 0.008 && own > 0.35) { c = vec3f(0.5, 0.36, 0.15); }
  return Stuff(c, 0.1, 30.0);
}

/** The light that a place in the room sends to the eye. */
fn roomLight(p: vec3f, n: vec3f, way: vec3f, s: Stuff) -> vec3f {
  if (SUMMER) { return eveningLight(p, n, way, s); }
  let to = LAMP - p;
  let d2 = dot(to, to);
  let l = to / sqrt(d2);
  let warm = vec3f(1.0, 0.66, 0.36);
  let open = openness(p, n, true);
  let lit = seen(p + 0.006 * n, LAMP, GLOBE, true);
  var light = warm * 6.4 * lit * max(0.12 + dot(n, l), 0.0) / 1.12 / (d2 + 0.35);
  // The evening through the window, and what floor and walls send back.
  let out = vec3f(WIDE, 1.55, 2.1) - p;
  let o2 = dot(out, out);
  light += vec3f(0.22, 0.32, 0.72) * 1.7 * max(dot(n, out) / sqrt(o2) + 0.1, 0.0) * max(out.x, 0.0) / sqrt(o2) / (o2 + 1.6) * open;
  let high = p.y / HIGH;
  light += open * (vec3f(0.17, 0.1, 0.055) * (1.15 - 0.4 * n.y) + vec3f(0.12, 0.065, 0.03) * max(-n.y, 0.0) * (1.0 - high));
  // Through the open side comes a little light back too.
  light += open * vec3f(0.17, 0.125, 0.09) * max(-n.z, 0.0);
  light *= 1.0 - 0.18 * smoothstep(0.75, 1.0, high);
  var c = s.colour * light;
  let h = normalize(l - way);
  let rim = pow(1.0 - max(dot(n, -way), 0.0), 4.0);
  c += warm * s.shine * lit * pow(max(dot(n, h), 0.0), s.sharp) * (s.sharp + 8.0) / 25.0 * 6.0 / (d2 + 0.35);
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
  // A last glow low on the right, the sky above, the snow below, and the window's warm light.
  let glow = max(dot(n, normalize(vec3f(0.75, 0.32, -0.55))), 0.0);
  var light = vec3f(0.1, 0.14, 0.29) * (0.65 + 0.45 * n.y) * open + vec3f(0.3, 0.16, 0.12) * glow * open;
  light += vec3f(1.0, 0.6, 0.3) * spill(p) * max(dot(n, normalize(LAMP - p)), 0.0);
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
    // Little evening light on the cut, and a warm rim towards the room.
    if (SUMMER) { return vec4f(c * (vec3f(0.62, 0.56, 0.5) + vec3f(0.6, 0.4, 0.22) * exp(-away / 0.05)), 1.0); }
    let light = vec3f(0.27, 0.29, 0.39) + vec3f(1.0, 0.62, 0.34) * 1.1 * exp(-away / 0.03) + vec3f(0.5, 0.33, 0.2) * exp(-away / 0.2);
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
    return vec4f(roomLight(p + 0.02 * way, n, way, Stuff(vec3f(0.6, 0.57, 0.52), 0.05, 20.0)), 1.0);
  }
  let bar = min(side, min(abs(q.z - mid) - 0.02, 10.0));
  if (bar < 0.055) {
    let edge = smoothstep(0.0, 0.012, abs(bar - 0.04));
    return vec4f(roomLight(p, vec3f(-1.0, 0.0, 0.0), way, Stuff(vec3f(0.62, 0.6, 0.56) * mix(0.6, 1.0, edge), 0.1, 30.0)), 1.0);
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
  if (level > 60.0) { return vec4f(neighbour(way, far(way)), 60.0); }
  let q = p + level * way;
  let shade = openness(q, vec3f(0.0, 1.0, 0.0), false);
  if (SUMMER) {
    var g = lawn(q, 1.0 / (1.0 + 0.15 * level)) * (0.4 + 0.6 * shade) * 1.25;
    // Long shadows lie to the left of the machine.
    g *= 0.42 + 0.58 * seen(q + vec3f(0.0, 0.01, 0.0), q + 4.0 * vec3f(0.875, 0.39, -0.29), 0.12, false);
    // So do those of trees that stand out of sight.
    g *= mix(0.45, 1.15, smoothstep(0.42, 0.58, cloudy(vec2f(0.16 * q.x + 0.05 * q.z, 0.55 * q.z), 93u)));
    g = mix(g, vec3f(0.42, 0.28, 0.11), smoothstep(8.0, 60.0, level));
    return vec4f(neighbour(way, g), q.z);
  }
  var c = snow(q, 1.0 / (1.0 + 0.1 * level)) * shade;
  c += vec3f(1.0, 0.6, 0.3) * 0.55 * spill(q) * (0.9 + 0.2 * grain(30.0 * q.xz, 43u)) * seen(q + vec3f(0.0, 0.01, 0.0), LAMP, 0.2, false);
  c = mix(c, vec3f(0.105, 0.105, 0.185), smoothstep(6.0, 60.0, level));
  return vec4f(neighbour(way, c), q.z);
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
      if (hit.y == OPAL) { return vec4f(select(vec3f(2.6, 1.9, 1.1), vec3f(0.62, 0.55, 0.46), SUMMER) * (0.5 + 0.5 * max(dot(q - LAMP, -way) / GLOBE, 0.0)), q.z); }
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
    let near = length(to - dot(to, back) * back);
    return vec4f(0.9 * out.xyz + select(vec3f(1.0, 0.7, 0.42), vec3f(0.0), SUMMER) * (0.5 * smoothstep(1.2 * GLOBE, 0.8 * GLOBE, near) + 0.03 / (1.0 + 20.0 * near * near)), q.z);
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
