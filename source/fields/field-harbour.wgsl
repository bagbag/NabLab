// The bay of "Radar: harbour in fog" at night, seen from high up at a slant: what stands `h` high is drawn h * SLANT
// farther up, so the floor plan stays true. Places are in waves of the radar, as in model/harbour.ts, which says where
// things stand; how they look is only drawn, and so are the lighthouse, the fog and all light but two: the blue pulse is
// the wave of the grid, and the orange glow is what the antenna made of its voltages (model/harbour-glow.ts).
// The land is worked out once (`relief`, then `ground`), the fog and the waves for every picture in maps of their own.

const BOATS = 6;
struct View {
  middle: vec2f, // the antenna's middle in pixels
  size: vec2f,
  wave: f32, // pixels a wave
  time: f32,
  fog: f32,
  fast: f32, // 1 while the waves run too fast to show their crests
  goal: vec4f, // place, whether there is one
  bump: vec4f, // place, how far the fog is open around it
  sweep: vec4f, // where the last beam went, how bright its way is
  grid: vec4f, // the antenna's middle in nodes, nodes a wave, a bit for each boat on its way
  words: vec4u, // where the outgoing wave starts, nodes across and up
  boats: array<vec4f, 6>, // place, heading, half length; one's own first
}

const SLANT = 0.62;
const MOON = vec3f(-0.52, 0.46, 0.72);
const LAMP = vec2f(-13.5, -3.7); // the lighthouse
const LAMP_UP = 12.6;
const QUAY = -1.9;
const LAMPS = vec3f(0.95, 0.90, 0.80); // white: orange is left to the echoes

fn hash(p: vec2f) -> f32 {
  var h = u32(i32(floor(p.x))) * 747796405u + u32(i32(floor(p.y))) * 2891336453u + 1013904223u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  h = ((h >> 22u) ^ h) * 747796405u + 2891336453u;
  return f32((h ^ (h >> 15u)) >> 8u) / 16777216.0;
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
fn turned(a: f32, v: vec2f) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}
fn fbm(p: vec2f, n: i32) -> f32 {
  var q = p;
  var sum = 0.0;
  var share = 0.5;
  for (var k = 0; k < n; k++) {
    sum += share * noise(q);
    q = turned(0.6, q) * 2.03 + vec2f(7.1, 3.7);
    share *= 0.5;
  }
  return sum;
}
fn box2(p: vec2f, half: vec2f) -> f32 {
  let d = abs(p) - half;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
fn over(a: vec2f, b: vec2f) -> vec2f { return select(a, b, b.x > a.x); }

// ---- the land: how high it is and what it is ---------------------------------------------------------------------------

// A shed's middle, half its width, its number, and whether there is one.
fn shed_of(x: f32) -> vec4f {
  let k = floor(x / 12.8);
  return vec4f((k + 0.5) * 12.8, 4.6 + 1.1 * hash(vec2f(k, 5.0)), k, step(12.0, abs((k + 0.5) * 12.8)) * step(0.2, hash(vec2f(k, 33.0))));
}
fn port_up(p: vec2f) -> vec2f {
  var r = vec2f(0.75, 4.0);
  if (p.y > -5.6 || p.y < -11.0) { return r; }
  let c = shed_of(p.x);
  if (c.w > 0.0) {
    let q = vec2f(p.x - c.x, p.y + 7.6);
    let deep = 2.0;
    if (abs(q.x) < c.y && abs(q.y) < deep) { r = vec2f(3.0 + 0.6 * hash(vec2f(c.z, 2.0)) + 0.5 * (1.0 - abs(q.y) / deep), 5.0); }
  }
  return r;
}
fn tree_up(p: vec2f, dense: f32, ground_: f32) -> vec2f {
  var r = vec2f(-9.0, 13.0);
  let cell = floor(p / 2.3);
  for (var k = 0; k < 9; k++) {
    let c = cell + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
    if (hash(c + 17.0) > dense) { continue; }
    let at = (c + 0.2 + 0.6 * vec2f(hash(c + 5.0), hash(c + 9.0))) * 2.3;
    let wide = 0.75 + 0.6 * hash(c + 23.0);
    let d = length(p - at) / wide;
    let ragged = 0.12 * sin(9.0 * atan2(p.y - at.y, p.x - at.x) + 20.0 * hash(c));
    if (d + ragged < 1.0) { r = over(r, vec2f(ground_ + (1.0 - d) * (2.6 + 2.0 * hash(c + 41.0)) + 0.5, 13.0)); }
  }
  return r;
}
fn relief_at(p: vec2f) -> vec2f {
  var r = vec2f(0.0, 0.0);
  let land = land_at(p); // shoal, shore, mole, boulder: less than 0 inside
  if (land.x < 0.0) { r = vec2f(0.25 + 1.5 * sqrt(-land.x) * (0.55 + 0.7 * noise(p * 1.6)) + 0.35 * noise(p * 4.0), 1.0); }
  let shore = land.y;
  if (shore < 0.0) {
    let up = 0.35 + 2.6 * smoothstep(5.0, 13.0, -shore) + 2.6 * smoothstep(0.0, 9.0, -shore) + 0.9 * smoothstep(0.0, 1.2, -shore) * noise(p * 0.7) + 0.2 * noise(p * 3.1);
    r = vec2f(up, 2.0);
    if (shore < -2.6) { r = over(r, tree_up(p, 0.85 * smoothstep(-2.6, -7.0, shore), up)); }
  }
  if (land.w < 0.0) { r = over(r, vec2f(sqrt(-land.w * (1.1 + land.w)) * (0.85 + 0.4 * noise(p * 5.0)) + 0.1, 1.0)); }
  if (land.z < 0.0) { r = over(r, vec2f(1.05, 3.0)); }
  for (var k = 0; k < 2; k++) {
    let at = select(HEAD_FAR, HEAD_NEAR, k == 1);
    if (length(p - at) < 0.26) { r = vec2f(3.2, 21.0 + f32(k)); }
  }
  if (p.y < QUAY) { r = port_up(p); }
  if (abs(p.x) < 6.0 && p.y < 0.45 && p.y > QUAY - 0.1) { r = vec2f(0.62, 7.0); }
  if (abs(p.x) < 4.4 && abs(p.y + 0.4) < 0.15) { r = vec2f(0.95, 8.0); }
  if (abs(p.x) < 4.4 && abs(p.y) < 0.09) { r = vec2f(0.85, 8.0); }
  let e = abs(fract(p.x / 0.5) - 0.5) * 0.5;
  if (abs(p.x) < 4.0 && length(vec2f(0.25 - e, p.y)) < 0.10) { r = vec2f(1.6, 9.0); }
  let l = length(p - LAMP);
  if (l < 2.3) { r = vec2f(1.25, 4.5); }
  if (l < 1.35) { r = vec2f(min(11.2, 1.25 + (1.35 - l) * 18.0), 6.0); }
  if (l < 0.72) { r = vec2f(11.5, 6.3); }
  if (l < 0.52) { r = vec2f(LAMP_UP + (0.52 - l) * 1.2 + 0.5, 6.5); }
  return r;
}

fn shadow(p: vec3f) -> f32 {
  var light = 1.0;
  for (var k = 1; k < 60; k++) {
    let t = 0.06 * f32(k) + 0.0012 * f32(k * k);
    let q = p + MOON * t;
    light = min(light, 1.0 - smoothstep(-0.02, 0.05 + 0.10 * t, smooth_up(q.xy) - q.z));
  }
  return light;
}
// The colour that a place of the picture shows and how high up it is. Water moves, so of it only what lies on it is told,
// and instead of a height, less than 0, how much of the moon it gets.
fn ground(at: vec2f) -> vec4f {
  // Down along the line of sight until something is there.
  var h = select(10.5, 14.0, abs(at.x - LAMP.x) < 1.6 && at.y > -5.0 && at.y < 6.5);
  let down = 0.8 / GROUND_FINE / SLANT;
  var here = up_at(vec2f(at.x, at.y - h * SLANT));
  while (h > 0.0 && here.x < h) {
    h -= down;
    here = up_at(vec2f(at.x, at.y - h * SLANT));
  }
  h = max(h, 0.0);
  let p = vec2f(at.x, at.y - h * SLANT);
  let what = here.y;
  if (what < 0.5) {
    let land = land_at(p);
    let edge = min(min(land.x, land.y), min(land.z - 0.4, p.y - QUAY));
    let foam = vec3f(0.07, 0.10, 0.12) * smoothstep(0.9, 0.0, edge + 0.7 * (fbm(p * 3.0, 3) - 0.35)) * 0.7;
    return vec4f(foam, -(0.45 + 0.55 * shadow(vec3f(p, 0.05))));
  }
  let e = 1.2 / GROUND_FINE;
  let slope = vec2f(smooth_up(p + vec2f(e, 0.0)) - smooth_up(p - vec2f(e, 0.0)), smooth_up(p + vec2f(0.0, e)) - smooth_up(p - vec2f(0.0, e))) / (2.0 * e);
  let front = here.x - h > 0.12; // the side that looks at us
  var n = normalize(vec3f(-slope, 1.0));
  if (front) { n = normalize(vec3f(-clamp(slope.x, -3.0, 3.0) * 0.35, -1.0, 0.05)); }
  var c = vec3f(0.3);
  var glow = vec3f(0.0);
  let grain = fbm(p * 5.0 + h * 3.0, 4);
  if (what < 1.5) { // stone
    c = mix(vec3f(0.13, 0.13, 0.13), vec3f(0.36, 0.35, 0.33), grain) * mix(0.35, 1.0, smoothstep(0.1, 0.6, h));
  } else if (what < 2.5) { // land
    let rock = smoothstep(1.3, 0.7, n.z * 1.2 + 0.25 * grain) + smoothstep(1.4, 0.4, here.x);
    c = mix(mix(vec3f(0.09, 0.15, 0.07), vec3f(0.17, 0.21, 0.10), grain), mix(vec3f(0.16), vec3f(0.35, 0.33, 0.30), grain), clamp(rock, 0.0, 1.0));
  } else if (what < 3.5) { // a mole
    let q = abs(fract(p * vec2f(0.9, 1.2)) - 0.5);
    c = vec3f(0.34, 0.34, 0.33) * (0.7 + 0.5 * grain) * mix(0.65, 1.0, smoothstep(0.0, 0.05, 0.5 - max(q.x, q.y)));
  } else if (what < 4.8) { // the quay
    c = vec3f(0.075, 0.077, 0.085) * (0.75 + 0.4 * grain);
    if (p.y > QUAY - 0.35) { c = vec3f(0.30, 0.30, 0.29) * (0.8 + 0.3 * grain); }
    if (front) { c = vec3f(0.24, 0.23, 0.22) * (0.6 + 0.5 * grain); }
  } else if (what < 5.5) { // a shed of sheet metal, with gates and a strip of windows under its roof
    let shed = shed_of(p.x);
    let x = p.x - shed.x;
    let ribs = 0.8 + 0.2 * smoothstep(0.1, 0.4, abs(fract(p.x * 4.0) - 0.5));
    if (front) {
      c = mix(vec3f(0.17, 0.19, 0.20), vec3f(0.20, 0.21, 0.21), hash(vec2f(shed.z, 21.0))) * (0.8 + 0.3 * grain) * ribs;
      if (abs(abs(x) - 2.2) < 1.0 && h < 2.3) { c = vec3f(0.10, 0.12, 0.14) * (0.8 + 0.2 * step(0.12, fract(h * 3.0))); }
      if (h > 2.5 && h < 2.8 && abs(x) < shed.y - 0.4 && abs(fract(p.x * 1.4) - 0.5) < 0.44) {
        c = vec3f(0.03, 0.05, 0.07);
        glow = LAMPS * 0.10 * step(0.6, hash(vec2f(shed.z, 9.0)));
      }
    } else {
      c = vec3f(0.095, 0.105, 0.115) * (0.75 + 0.5 * grain) * ribs;
    }
  } else if (what < 6.9) { // the lighthouse
    let around = (p.x - LAMP.x) / 1.35;
    if (what < 6.2) {
      c = vec3f(0.62, 0.63, 0.62) * (0.80 + 0.3 * grain) * mix(0.8, 1.0, smoothstep(0.0, 0.05, abs(fract((h - 1.25) / 1.6) - 0.5)));
      n = normalize(vec3f(around * 1.25, -sqrt(max(1.0 - around * around, 0.05)), 0.12));
    } else if (what < 6.4) {
      c = vec3f(0.08, 0.08, 0.09);
    } else {
      c = vec3f(0.16, 0.17, 0.18);
      if (h < LAMP_UP) { glow = vec3f(1.5, 1.42, 1.25) * select(1.0, 0.25, abs(fract(around * 4.2) - 0.5) < 0.09); }
    }
  } else if (what < 7.5) { // the pier under the antenna
    let q = abs(fract(p * vec2f(0.5, 1.0)) - 0.5);
    c = vec3f(0.25, 0.26, 0.27) * (0.8 + 0.35 * grain) * mix(0.6, 1.0, smoothstep(0.0, 0.03, 0.5 - max(q.x, q.y)));
  } else if (what < 8.5) {
    c = vec3f(0.46, 0.49, 0.52) * (0.8 + 0.4 * fbm(vec2f(p.x * 0.6, h * 9.0), 3));
  } else if (what < 9.5) {
    c = vec3f(0.5);
    if (h > 1.3) { glow = vec3f(0.12, 0.34, 0.55); }
  } else if (what < 13.5) { // trees
    c = mix(vec3f(0.035, 0.075, 0.055), vec3f(0.10, 0.17, 0.11), grain) * (0.5 + 0.12 * min(h, 7.0));
  } else { // the lights on the moles' heads
    let near = what > 21.5;
    c = select(vec3f(0.60, 0.08, 0.06), vec3f(0.05, 0.42, 0.20), near);
    if (h > 2.6) { glow = select(vec3f(1.6, 0.3, 0.2), vec3f(0.3, 1.5, 0.6), near); }
  }
  let moon = max(dot(n, normalize(MOON)), 0.0) * shadow(vec3f(p, h) + n * 0.06 + vec3f(0.0, 0.0, 0.03));
  var open = 1.0;
  for (var k = 0; k < 6; k++) {
    let a = 1.05 * f32(k);
    open -= 0.13 * smoothstep(0.0, 0.9, up_at(p + 0.42 * vec2f(cos(a), sin(a))).x - h);
  }
  var light = vec3f(0.045, 0.070, 0.115) * (0.6 + 0.4 * n.z) * open + vec3f(0.62, 0.80, 1.08) * moon * 0.36;
  // The sheds' lamps on the quay.
  if (p.y < 0.0) { light += LAMPS * 0.05 * exp(-max(p.y + 6.0, 0.0) / 1.7) * open; }
  return vec4f(c * light + glow, h);
}

// ---- what moves: water and boats ----------------------------------------------------------------------------------------

// Ahead of a boat's middle and to its right.
fn boat_local(p: vec2f, b: vec4f) -> vec2f {
  let d = p - b.xy;
  let c = cos(b.z);
  let s = sin(b.z);
  return vec2f(d.x * s + d.y * c, d.x * c - d.y * s);
}
fn hull_width(t: f32) -> f32 { return select(1.0 - 0.16 * t * t, 1.0 - pow(max(t, 0.0), 2.2), t > 0.0); }
// How high a boat is at a place, and which part of it that is.
fn boat_up(q: vec2f, half: f32) -> vec2f {
  let wide = 0.17 * half + 0.42; // as `hullWidth` in model/harbour.ts
  let t = q.x / half;
  let d = max((abs(q.y) - wide * hull_width(clamp(t, -1.0, 1.0))) * 0.8, abs(q.x) - half);
  if (d > 0.0) { return vec2f(-9.0, 0.0); }
  let rail = 0.62 + 0.55 * smoothstep(0.1, 1.0, t) + 0.12 * smoothstep(-0.5, -1.0, t);
  var r = select(vec2f(0.42 + 0.3 * smoothstep(0.3, 0.9, t), 1.0), vec2f(rail, 0.0), d > -0.13);
  if (half > 4.0) {
    if (box2(q - vec2f(0.6, 0.0), vec2f(2.5, 0.68)) < 0.0) { r = vec2f(0.95, 4.0); }
    if (box2(q - vec2f(-3.35, 0.0), vec2f(0.75, 0.95)) < 0.0) { r = vec2f(2.7, 2.0); }
    if (length(q - vec2f(-3.9, 0.0)) < 0.28) { r = vec2f(3.3, 5.0); }
    if (length(q - vec2f(3.6, 0.0)) < 0.06) { r = vec2f(3.4, 3.0); }
  } else {
    if (box2(q - vec2f(-0.12 * half, 0.0), vec2f(0.29 * half, 0.5)) < 0.0) { r = vec2f(1.65, 2.0); }
    if (box2(q - vec2f(-0.12 * half, 0.0), vec2f(0.2 * half, 0.36)) < 0.0) { r = vec2f(1.85, 2.0); }
    if (length(q - vec2f(0.36 * half, 0.0)) < 0.06) { r = vec2f(3.3, 3.0); }
  }
  return r;
}
fn lantern(b: vec4f) -> vec2f { return b.xy + vec2f(sin(b.z), cos(b.z)) * b.w * 0.36; }
// The light of the boats' lanterns; one's own is the brightest.
fn lamps_at(p: vec3f, n: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  for (var k = 0; k < BOATS; k++) {
    let d = vec3f(lantern(view.boats[k]), 3.4) - p;
    let r = length(d);
    let own = select(0.0, 1.0, k == 0);
    if (r < 14.0) { sum += LAMPS * (0.35 + 0.65 * max(dot(n, d) / r, 0.0)) * mix(0.8, 5.0, own) / (1.0 + r * r * mix(0.8, 0.3, own)); }
  }
  return sum;
}
fn water_at(p: vec2f) -> vec3f {
  let t = view.time;
  let q = p * 0.8 + vec2f(0.12 * t, -0.2 * t);
  let e = 0.09;
  let n0 = fbm(vec2f(q.x, q.y * 1.7), 4);
  let slope = vec2f(fbm(vec2f(q.x + e, q.y * 1.7), 4) - n0, fbm(vec2f(q.x, (q.y + e) * 1.7), 4) - n0) / e;
  let n = normalize(vec3f(-slope * 0.34, 1.0));
  let eye = normalize(vec3f(0.0, -SLANT, 1.0));
  let shine = pow(max(dot(n, normalize(normalize(MOON) + eye)), 0.0), 60.0);
  let sky = 0.5 + 0.5 * dot(n, vec3f(-0.5, 0.6, 0.6));
  return mix(vec3f(0.004, 0.012, 0.020), vec3f(0.013, 0.034, 0.050), sky) * (0.75 + 0.5 * noise(p * vec2f(0.16, 0.3))) + vec3f(0.62, 0.74, 0.88) * shine * 0.026;
}
// What is there under the fog: the land, the water, or a boat.
fn below_at(p: vec2f) -> vec4f {
  var below = ground_at(p);
  if (below.w <= 0.0) {
    var c = water_at(p) * -below.w + below.rgb;
    for (var k = 0; k < BOATS; k++) { // the foam behind a boat on its way
      let b = view.boats[k];
      let q = boat_local(p, b);
      let back = -q.x - 0.2 * b.w;
      if (back > 0.0 && back < 9.0 && wake(k)) {
        let arm = abs(abs(q.y) - 0.3 - 0.27 * back);
        let foam = fbm(q * vec2f(2.0, 4.0), 3);
        c += vec3f(0.12, 0.16, 0.19) * exp(-back / 3.0) * (smoothstep(0.35, 0.0, arm) + 0.8 * smoothstep(0.75, 0.0, abs(q.y)) * step(0.8 * b.w, back)) * smoothstep(0.25, 0.6, foam);
      }
    }
    below = vec4f(c + lamps_at(vec3f(p, 0.0), vec3f(0.0, 0.0, 1.0)) * vec3f(0.05, 0.06, 0.055) * (0.6 + 1.6 * noise(p * vec2f(1.5, 4.0))), 0.0);
  }
  for (var k = 0; k < BOATS; k++) {
    let b = view.boats[k];
    let off = p - b.xy;
    if (abs(off.x) > b.w + 0.3 || off.y < -b.w - 0.3 || off.y > b.w + 2.4) { continue; }
    // Four looks a pixel, as its rails and mast are thinner than one.
    var sum = vec3f(0.0);
    var top = below.w;
    for (var turn = 0; turn < 4; turn++) {
      let at = p + (vec2f(f32(turn & 1), f32(turn >> 1)) - 0.5) * 0.5 / view.wave;
      var h = 3.5;
      var here = vec2f(-9.0, 0.0);
      while (h > below.w && here.x < h) {
        h -= 0.07;
        here = boat_up(boat_local(at - vec2f(0.0, h * SLANT), b), b.w);
      }
      let hit = h > below.w && here.x >= h;
      if (hit) {
        sum += boat_look(k, at - vec2f(0.0, h * SLANT), h, here);
        top = max(top, h);
      } else {
        sum += below.rgb;
      }
    }
    below = vec4f(sum / 4.0, top);
  }
  return below;
}
fn wake(k: i32) -> bool { return ((u32(view.grid.w) >> u32(k)) & 1u) == 1u; }
fn boat_look(k: i32, p: vec2f, h: f32, here: vec2f) -> vec3f {
  let b = view.boats[k];
  let q = boat_local(p, b);
  let part = here.y;
  var c = select(select(vec3f(0.10, 0.24, 0.42), vec3f(0.12, 0.34, 0.22), k == 3), vec3f(0.46, 0.07, 0.05), k == 0);
  var glow = vec3f(0.0);
  let front = here.x - h > 0.12;
  if (part < 0.5) {
    if (h > here.x - 0.16) { c = vec3f(0.75, 0.73, 0.68); }
    if (h < 0.16) { c = vec3f(0.09, 0.03, 0.03); }
  } else if (part < 1.5) {
    c = vec3f(0.17, 0.20, 0.20);
  } else if (part < 2.5) {
    c = vec3f(0.74, 0.73, 0.69);
    let deep = here.x - h;
    if (deep > 0.22 && deep < 0.72) {
      c = vec3f(0.05);
      if (abs(fract(q.x * 1.9) - 0.5) > 0.08) { glow = LAMPS * 0.35; }
    }
    if (deep < 0.08 && here.x > 1.75) { c = vec3f(0.50, 0.52, 0.52); }
  } else if (part < 3.5) {
    c = vec3f(0.45, 0.42, 0.38);
    if (h > 3.0) { glow = LAMPS * 1.9; }
  } else if (part < 4.5) {
    c = vec3f(0.20, 0.24, 0.22) * mix(0.6, 1.0, smoothstep(0.0, 0.05, abs(fract(q.x * 0.8) - 0.5)));
  } else {
    c = vec3f(0.12, 0.13, 0.14);
  }
  let n = select(vec3f(0.0, 0.0, 1.0), normalize(vec3f(0.0, -1.0, 0.25)), front);
  let light = vec3f(0.045, 0.070, 0.115) + vec3f(0.62, 0.80, 1.08) * max(dot(n, normalize(MOON)), 0.0) * 0.42 + lamps_at(vec3f(p, h), n);
  return c * light + glow;
}

// ---- the fog ------------------------------------------------------------------------------------------------------------

fn billow(p: vec2f) -> f32 {
  let q = p * vec2f(0.036, 0.052) + view.time * vec2f(0.013, 0.004);
  return 0.62 * noise(q) + 0.26 * noise(turned(0.7, q) * 2.1 + 3.1) + 0.12 * noise(turned(1.4, q) * 4.3 + 5.7);
}
// How thick the fog lies at a place, and how much of the moon it gets there.
fn fog_at(p: vec2f) -> vec2f {
  let b = billow(p);
  let lit = 0.5 + 1.1 * (b - billow(p + normalize(MOON.xy) * 4.0)) + 0.9 * (b - 0.5);
  return vec2f(b, smoothstep(0.1, 0.9, lit));
}

fn picture(p: vec2f) -> vec3f {
  let px = 1.0 / view.wave;
  let own = view.boats[0].xy + vec2f(0.0, 0.5);
  let far = length(p);
  let mist = fog_now(p);
  let shade = mist.y;
  let land = ground_at(p).w;
  // Thick over the water, thin over the quay; high trees stand out of it. One's own lantern reaches so far and no farther.
  let near = length(p - own);
  var veil = view.fog * smoothstep(-2.6, 7.0, p.y + 9.0 * (mist.x - 0.5)) * smoothstep(9.0, 5.6, land) * (1.0 - 0.97 * exp(-pow(near / 4.5, 4.0)));
  veil *= 1.0 - exp(-pow(length(p - view.bump.xy) / max(view.bump.z, 0.01), 4.0));
  var fog = mix(vec3f(0.0085, 0.0170, 0.0345), vec3f(0.027, 0.049, 0.087), shade);
  fog *= mix(1.0, 0.72, smoothstep(30.0, 66.0, length(p - vec2f(-4.0, 24.0))));
  fog += LAMPS * (0.075 * exp(-near * near / 34.0)) * (0.6 + 0.6 * shade);
  // The lights on the moles' heads, red on the far one and green on the near one. The fog swallows them too, until one's
  // own boat is near: finding the harbour is up to the radar.
  let red = length(p - HEAD_FAR - vec2f(0.0, 1.9));
  let green = length(p - HEAD_NEAR - vec2f(0.0, 1.9));
  fog += smoothstep(17.0, 11.0, length(own - HEAD_FAR)) * vec3f(0.42, 0.060, 0.045) * (0.42 * exp(-red * red / 0.9) + 0.13 * exp(-red / 1.5)) + smoothstep(17.0, 11.0, length(own - HEAD_NEAR)) * vec3f(0.045, 0.34, 0.15) * (0.42 * exp(-green * green / 0.9) + 0.13 * exp(-green / 1.5));
  // The lighthouse: its light is stuck in the fog after a few boat lengths.
  let d = p - LAMP - vec2f(0.0, LAMP_UP * SLANT);
  let r = length(d);
  let way = vec2f(-0.60, 0.80);
  let off = abs(dot(d, vec2f(way.y, -way.x)));
  let on = dot(d, way);
  let shaft = smoothstep(0.0, 0.6, on) * exp(-on / 6.5) * exp(-pow(off / (0.35 + 0.17 * max(on, 0.0)), 2.0));
  let shine = vec3f(0.92, 0.90, 0.80) * (0.45 * exp(-r / 0.7) + 0.06 * exp(-r / 4.2) + 0.16 * shaft) * (0.85 + 0.25 * shade);
  var under = vec3f(0.0);
  if (veil < 0.995) { under = below_at(p).rgb; }
  var c = mix(under, fog + 0.55 * shine, veil) + shine * (1.0 - veil) * mix(0.5, 0.8, view.fog);

  // What the antenna heard, as light in the fog where the echo's time and direction put it.
  let ear = ear_at(p); // the wave that runs out, how high it swings, how high the one that comes back does, the glow
  let inside = smoothstep(52.0, 45.0, abs(p.x)) * smoothstep(58.0, 53.0, p.y);
  let body = mix(0.8, 0.6 + 0.8 * shade, view.fog);
  let echo = clamp(ear.w * inside, 0.0, 1.0);
  let hot = mix(mix(vec3f(0.62, 0.15, 0.02), vec3f(1.0, 0.43, 0.08), smoothstep(0.08, 0.45, echo)), vec3f(1.0, 0.82, 0.50), smoothstep(0.5, 0.95, echo));
  // In the light of one's own lantern the glow hides nothing.
  let part = mix(0.42, 1.0, view.fog) * (1.0 - 0.8 * exp(-pow(near / 3.4, 4.0)));
  c = mix(c, hot * (0.18 + 1.05 * echo) * body, smoothstep(0.0, 0.32, echo) * part);

  // The pulse on its way out, and what already runs back. Too fast to follow, it has no crests.
  let share = inside * smoothstep(-1.0, 1.5, p.y) * sqrt(1.0 + far / 12.0);
  let push = max(1.75 * pow(max(ear.y * share, 0.0), 0.95) - mix(0.13, 0.4, view.fast), 0.0);
  let crest = mix(0.5 + 0.5 * clamp(ear.x / max(ear.y, 1e-4), -1.0, 1.0), 0.55, view.fast);
  let ice = mix(vec3f(0.10, 0.50, 0.95), vec3f(0.75, 0.97, 1.0), smoothstep(0.25, 1.1, push * (0.4 + 0.8 * crest)));
  c += ice * push * (0.30 + crest * crest) * mix(1.7, 1.0, view.fast);
  c += vec3f(1.0, 0.52, 0.16) * min(pow(max(ear.z * share * 7.0 - 0.3, 0.0), 1.8), 1.0) * 0.22 * (1.0 - view.fast);
  // In a sweep, the way of the beam that was heard last.
  let aside = (atan2(p.x, max(p.y, 0.01)) - view.sweep.x) / 0.05;
  c += vec3f(0.10, 0.42, 0.85) * view.sweep.y * exp(-aside * aside) * smoothstep(0.5, 4.0, p.y) * smoothstep(58.0, 20.0, far) * (0.7 + 0.5 * shade);

  // The way the hand has set for one's own boat.
  let cream = vec3f(1.0, 0.93, 0.80);
  let line = view.goal.xy - view.boats[0].xy;
  let long_ = max(length(line), 0.001);
  let s = dot(p - view.boats[0].xy, line) / long_;
  if (view.goal.z > 0.0 && s > 3.2 && s < long_ - 0.9) {
    let dash = smoothstep(0.32, 0.28, abs(fract(s / 1.1) - 0.5));
    c = mix(c, cream, 0.8 * dash * smoothstep(2.6 * px, 1.6 * px, abs(dot(p - view.boats[0].xy, vec2f(line.y, -line.x)) / long_)));
  }
  return mix(c, cream, view.goal.z * 0.9 * smoothstep(2.4 * px, 1.4 * px, abs(length(p - view.goal.xy) - 0.6)));
}
fn finish(c: vec3f, at: vec2f) -> vec3f {
  let v = (at / view.size - 0.5) * vec2f(1.0, 0.9);
  let x = max(c, vec3f(0.0)) * (1.0 - 0.75 * dot(v, v)) * 1.12;
  return clamp(vec3f(1.0) - exp(-x * 1.35), vec3f(0.0), vec3f(1.0));
}

// ---- passes -------------------------------------------------------------------------------------------------------------

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> land: array<vec4f>;
@group(0) @binding(2) var<storage, read> outputs: array<f32>;
@group(0) @binding(3) var<storage, read> glow: array<vec2f>;
@group(0) @binding(4) var relief: texture_2d<f32>;
@group(0) @binding(5) var grounds: texture_2d<f32>;
@group(0) @binding(6) var fogs: texture_2d<f32>;
@group(0) @binding(7) var ears: texture_2d<f32>;
@group(0) @binding(8) var smooth_: sampler;

fn land_at(p: vec2f) -> vec4f {
  let q = clamp((p - LAND_LOW) * LAND_FINE, vec2f(0.0), vec2f(LAND_NODES) - 1.001);
  let i = vec2u(q);
  let f = q - vec2f(i);
  let at = i.y * LAND_NODES.x + i.x;
  return mix(mix(land[at], land[at + 1u], f.x), mix(land[at + LAND_NODES.x], land[at + LAND_NODES.x + 1u], f.x), f.y);
}
fn up_at(p: vec2f) -> vec2f {
  return textureLoad(relief, vec2i(clamp((p - GROUND_LOW) * GROUND_FINE, vec2f(0.0), GROUND_NODES - 1.0)), 0).xy;
}
fn smooth_up(p: vec2f) -> f32 {
  let q = clamp((p - GROUND_LOW) * GROUND_FINE - 0.5, vec2f(0.0), GROUND_NODES - 2.0);
  let i = vec2i(q);
  let f = fract(q);
  return mix(
    mix(textureLoad(relief, i, 0).x, textureLoad(relief, i + vec2i(1, 0), 0).x, f.x),
    mix(textureLoad(relief, i + vec2i(0, 1), 0).x, textureLoad(relief, i + vec2i(1, 1), 0).x, f.x), f.y);
}
fn ground_at(p: vec2f) -> vec4f {
  return textureSampleLevel(grounds, smooth_, (p - GROUND_LOW) * GROUND_FINE / GROUND_NODES, 0.0);
}
fn fog_now(p: vec2f) -> vec2f {
  return textureSampleLevel(fogs, smooth_, (view.middle + vec2f(p.x, -p.y) * view.wave) / view.size, 0.0).xy;
}
// Smooth over 16 nodes, by four looks between them.
fn ear_at(p: vec2f) -> vec4f {
  let nodes = vec2f(view.words.yz);
  let q = view.grid.xy + vec2f(p.x, -p.y) * view.grid.z;
  let i = floor(q);
  let f = q - i;
  let u = 1.0 - f;
  let a = u * u * u / 6.0;
  let b = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  let c = (4.0 - 6.0 * u * u + 3.0 * u * u * u) / 6.0;
  let d = f * f * f / 6.0;
  let low = (i - 0.5 + b / (a + b)) / nodes;
  let high = (i + 1.5 + d / (c + d)) / nodes;
  let g = a + b;
  return mix(
    mix(textureSampleLevel(ears, smooth_, high, 0.0), textureSampleLevel(ears, smooth_, vec2f(low.x, high.y), 0.0), g.x),
    mix(textureSampleLevel(ears, smooth_, vec2f(high.x, low.y), 0.0), textureSampleLevel(ears, smooth_, low, 0.0), g.x), g.y);
}

@vertex
fn all_vertex(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  return vec4f(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment
fn relief_fragment(@builtin(position) at: vec4f) -> @location(0) vec2f {
  return relief_at(GROUND_LOW + at.xy / GROUND_FINE);
}
@fragment
fn ground_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  return ground(GROUND_LOW + at.xy / GROUND_FINE);
}
fn place_of(pixel: vec2f) -> vec2f {
  return (pixel - view.middle) / view.wave * vec2f(1.0, -1.0);
}
@fragment
fn fog_fragment(@builtin(position) at: vec4f) -> @location(0) vec2f {
  return fog_at(place_of(at.xy * FOG_COARSE));
}
fn wave_at(k: vec2i, plane: u32) -> f32 {
  let nodes = view.words.yz;
  let i = vec2u(clamp(k, vec2i(0), vec2i(nodes) - 1));
  return outputs[view.words.x + plane * nodes.x * nodes.y + i.y * nodes.x + i.x];
}
@fragment
fn ear_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let k = vec2i(at.xy);
  let p = (vec2f(k) - view.grid.xy) / view.grid.z * vec2f(1.0, -1.0);
  // A quarter wave farther out the wave is a quarter turn on: from both follows how high it swings.
  let on = k + vec2i(round(p / max(length(p), 0.01) * vec2f(1.0, -1.0) * 0.25 * view.grid.z));
  let q = clamp((p - GLOW_LOW) * GLOW_FINE, vec2f(0.0), vec2f(GLOW_NODES) - 1.001);
  let i = vec2u(q);
  let f = q - vec2f(i);
  let j = i.y * GLOW_NODES.x + i.x;
  return vec4f(
    wave_at(k, 0u),
    length(vec2f(wave_at(k, 0u), wave_at(on, 0u))),
    length(vec2f(wave_at(k, 1u), wave_at(on, 1u))),
    mix(mix(glow_of(j), glow_of(j + 1u), f.x), mix(glow_of(j + GLOW_NODES.x), glow_of(j + GLOW_NODES.x + 1u), f.x), f.y));
}
fn glow_of(k: u32) -> f32 { return glow[k].x * exp(-(view.time - glow[k].y) / GLOW_SECONDS); }
@fragment
fn picture_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  return vec4f(finish(picture(place_of(at.xy)), at.xy), 1.0);
}
