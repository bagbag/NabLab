// The closed test section of a wind tunnel, seen square on through its glass side (runtime/field-wind.ts), with a NACA 0012 or
// two model cars in it. The places are those of model/wind-lab.ts, whose constants stand before this file, as naca-wing.wgsl
// does: the unit is the grid's, y down, a centimetre is 0.015. Smoke, wing section and cars lie in the light sheet; what lies
// deeper shrinks a little towards EYE.
// Drawn only: the room, the strut and the rods under the wing, wheels and feet, the rake and the pitot tube. The air does not
// feel them.
struct View {
  origin: vec2f, // the section's corner and a unit, in pixels of the canvas
  scale: f32,
  fine: f32, // samples along each side of a pixel
  tilt: f32, // of the wing in radians, nose up
  cars: f32,
  pressure: f32, // 1 to show the pressure
  belt: f32, // how far the belt has run
  bodies: array<vec4f, 2>, // a car's middle on the road, its rotation, and 0 for none, 1 for the van, 2 for the Ahmed body
  nodes: vec4f, // the grid: the first word of its pressure, its columns and rows, nodes a unit
  push: vec4f, // the grid's left edge, the pressure of the oncoming wind, ½ U², in the outputs' unit, and the wing's chord
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> outputs: array<f32>;
@group(0) @binding(2) var room: texture_2d<f32>;

const LIGHT = vec3f(1.0, 0.985, 0.95);
const WALL = vec3f(0.0150, 0.0235, 0.0275);
const PAINT = vec3f(0.040, 0.052, 0.059);
const STEEL = vec3f(0.50, 0.52, 0.54);
const DEGREES = 57.29578;

fn square(x: f32) -> f32 { return x * x; }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += vec3f(dot(q, q.yzx + 33.33));
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
// Nothing is drawn finer than a pixel: a thinner line grows as wide and paler.
fn finest() -> f32 { return 0.6 / (view.scale * view.fine); }
fn soft(d: f32, wide: f32) -> f32 {
  let w = max(wide, finest());
  return smoothstep(w, -w, d);
}
fn line(d: f32, wide: f32) -> f32 {
  let w = max(wide, finest());
  return exp(-square(d / w)) * wide / w;
}
fn deeper(p: vec2f, s: f32) -> vec2f { return EYE + (p - EYE) / s; }
fn segment(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}
fn comb(x: f32, step_: f32) -> f32 { return abs(x / step_ - round(x / step_)) * step_; }

fn sbox(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
fn turned(p: vec2f, angle: f32) -> vec2f { return vec2f(cos(angle) * p.x + sin(angle) * p.y, cos(angle) * p.y - sin(angle) * p.x); }
// The Ahmed body with the 25 degree slant, 0.34 long, in the proportions of the original (1044 x 288 mm, 50 mm above the ground).
// Its origin lies on the ground under the middle, as the van's does. model/wind-scenes.ts builds the same shapes for the air.
fn ahmed_shape(p: vec2f) -> f32 {
  let k = 0.34 / 1.044;
  let q = p / k;
  let hull = max(sbox(q - vec2f(0.25, -0.194), vec2f(0.772, 0.144), 0.100), q.x - 0.522);
  let slant = dot(q - vec2f(0.522, -0.244), vec2f(0.4226, -0.9063));
  return k * max(hull, slant);
}
// A plain panel van, 0.36 long.
fn van_shape(p: vec2f) -> f32 {
  let hull = sbox(p - vec2f(0.0, -0.0885), vec2f(0.180, 0.0665), 0.012);
  let screen = dot(p - vec2f(-0.150, -0.085), vec2f(-0.841, -0.541));
  let hood = dot(p - vec2f(-0.150, -0.085), vec2f(-0.400, -0.917));
  return max(hull, min(screen, hood));
}

// ---- the wing
fn wing_shape(p: vec2f) -> f32 {
  let q = turned(p - WING, view.tilt) / view.push.z + vec2f(0.25, 0.0);
  let box = section_box(q);
  if (box > 0.25) {
    return view.push.z * box;
  }
  return -view.push.z * section_depth(q);
}
fn slope(q: vec2f) -> vec2f {
  let e = 0.0006;
  return normalize(vec2f(wing_shape(q + vec2f(e, 0.0)) - wing_shape(q - vec2f(e, 0.0)), wing_shape(q + vec2f(0.0, e)) - wing_shape(q - vec2f(0.0, e))) + vec2f(1e-6, 0.0));
}
fn chord_point(t: f32) -> vec2f { return WING + (t - 0.25) * view.push.z * vec2f(cos(view.tilt), sin(view.tilt)); }
// How much of the ceiling light passes the wing.
fn past_wing(q: vec2f) -> f32 {
  if (view.cars > 0.5) { return 1.0; }
  let a = chord_point(0.0);
  let b = chord_point(1.0);
  var seen = 0.0;
  for (var i = 0; i < 7; i++) {
    let d = vec2f(0.06 + 0.12 * f32(i), -0.03) - q;
    let e = b - a;
    let cr = d.x * e.y - d.y * e.x;
    let t = ((a.x - q.x) * e.y - (a.y - q.y) * e.x) / cr;
    let s = ((a.x - q.x) * d.y - (a.y - q.y) * d.x) / cr;
    seen += 1.0 - smoothstep(-0.02, 0.05, t) * smoothstep(-0.10, 0.08, s) * smoothstep(1.08, 0.90, s);
  }
  return 0.42 + 0.58 * seen / 7.0;
}

// ---- the section
// The measuring grid: a line each centimetre, stronger every five and ten.
fn back_wall(p: vec2f) -> vec3f {
  let q = deeper(p, FAR);
  let light = (0.72 + 0.42 * exp(-1.7 * q.y)) * (0.80 + 0.20 * exp(-square((q.x - 0.42) / 0.42))) * past_wing(q);
  let x = q.x - 0.225;
  let y = q.y - 0.43;
  let one = max(soft(comb(x, CM) - 0.00022, 0.00040), soft(comb(y, CM) - 0.00022, 0.00040));
  let five = max(soft(comb(x, 5.0 * CM) - 0.00035, 0.00045), soft(comb(y, 5.0 * CM) - 0.00035, 0.00045));
  let ten = max(soft(comb(x, 10.0 * CM) - 0.00060, 0.00050), soft(comb(y, 10.0 * CM) - 0.00060, 0.00050));
  var c = WALL * (0.97 + 0.06 * noise(q * 240.0));
  c += vec3f(0.0075, 0.0110, 0.0125) * one + vec3f(0.013, 0.018, 0.020) * five + vec3f(0.034, 0.044, 0.047) * ten;
  c *= 1.0 - 0.45 * smoothstep(0.05, 0.0, FLOOR - q.y);
  return c * light * LIGHT;
}
fn ground(p: vec2f, s: f32) -> vec3f {
  let x = deeper(p, s).x;
  let z = (1.0 / s - 1.0) / (1.0 / FAR - 1.0); // 0 at the glass, 1 at the wall
  let light = 0.55 + 0.45 * exp(-square((x - 0.42) / 0.5));
  if (view.cars > 0.5) {
    // The moving belt between two steel lips.
    let cloth = vec3f(0.040, 0.043, 0.046) * (0.85 + 0.35 * noise(vec2f(x * 2.0, z * 26.0)));
    var c = mix(cloth, STEEL * 0.42, soft(abs(z - 0.05) - 0.05, 0.02));
    c = mix(c, STEEL * 0.42, soft(abs(z - 0.95) - 0.05, 0.02));
    var shade = 0.0;
    for (var k = 0; k < 2; k++) {
      let body = view.bodies[k];
      if (body.w > 0.5) { shade = max(shade, exp(-square(max(abs(x - body.x) - 0.165, 0.0) / 0.02))); }
    }
    return c * light * (1.0 - 0.8 * shade) * 1.5;
  }
  var c = vec3f(0.062, 0.068, 0.072) * (0.94 + 0.12 * noise(vec2f(x * 14.0, z * 60.0)));
  // The round plate the balance stands on, and its slot.
  let edge = abs(length(vec2f((x - 0.36) / 0.24, (z - 0.5) / 0.95)) - 1.0);
  c *= 1.0 - 0.6 * soft(edge - 0.008, 0.006);
  return c * light * past_wing(vec2f(x, FLOOR)) * 1.15;
}
fn ceiling(p: vec2f, s: f32) -> vec3f {
  let x = deeper(p, s).x;
  let z = (1.0 / s - 1.0) / (1.0 / FAR - 1.0);
  let bar = sbox(vec2f(x - 0.42, 0.12 * (z - 0.5)), vec2f(0.42, 0.028), 0.004);
  let glow = vec3f(0.10, 0.11, 0.115) * (0.5 + 1.2 * exp(-max(bar, 0.0) * 26.0));
  // A row of white diodes behind a frosted cover.
  let dots = 0.82 + 0.18 * cos(x * 6.2832 / 0.020);
  return mix(glow, LIGHT * 2.6 * dots, soft(bar, 0.004));
}
fn side(p: vec2f, s: f32, right: bool) -> vec3f {
  let y = deeper(p, s).y;
  // Honeycomb seen edge on at the inlet, a plain bend at the outlet.
  let cell = 0.55 + 0.45 * smoothstep(0.0012, 0.0026, comb(y, 0.010));
  let light = 0.55 + 0.6 * exp(-2.0 * y);
  if (right) { return PAINT * 0.32 * light; }
  return STEEL * 0.20 * light * cell;
}
fn section_room(p: vec2f) -> vec3f {
  let below = (p.y - EYE.y) / (FLOOR - EYE.y);
  let above = (EYE.y - p.y) / EYE.y;
  let right = (p.x - EYE.x) / (EAST - EYE.x);
  let left = (EYE.x - p.x) / (EYE.x - WEST);
  let s = max(max(below, above), max(right, left));
  if (s <= FAR) { return back_wall(p); }
  if (s == below) { return ground(p, s); }
  if (s == above) { return ceiling(p, s); }
  return side(p, s, s == right);
}

// ---- the balance: strut, pitch rod, angle scale, two load cells
fn metal(across: f32, bright: f32) -> vec3f {
  return STEEL * bright * (0.20 + 0.95 * line(across + 0.35, 0.30) + 0.30 * line(across - 0.62, 0.20));
}
fn load_cell(p: vec2f, at: vec2f, half: vec2f, below: vec3f, light: f32) -> vec3f {
  let q = p - at;
  let d = sbox(q, half, 0.0016);
  if (d > 0.012) { return below; }
  var c = below * (1.0 - 0.45 * soft(d - 0.003, 0.005));
  let body = STEEL * light * (0.62 - 0.30 * q.y / half.y + 0.10 * noise(vec2f(q.x * 90.0, q.y * 1400.0)) + 0.5 * line(d + 0.0012, 0.0010) * smoothstep(0.2, -0.8, q.y / half.y));
  c = mix(c, body, soft(d, 0.0006));
  // The double hole that makes it bend, and the strain gauge over it.
  let hole = min(length(vec2f(abs(q.x) - 0.40 * half.x, q.y)) - 0.42 * half.y, sbox(q, vec2f(0.40 * half.x, 0.10 * half.y), 0.0));
  c = mix(c, vec3f(0.010, 0.012, 0.014), soft(hole, 0.0006));
  c += STEEL * 0.35 * light * line(hole - 0.0006, 0.0006) * smoothstep(-0.1, 0.4, q.y / half.y);
  let gauge = sbox(q - vec2f(0.0, -0.72 * half.y), vec2f(0.0055, 0.0016), 0.0004);
  return mix(c, vec3f(0.42, 0.24, 0.07) * light, soft(gauge, 0.0005));
}
fn mount(p: vec2f, below: vec3f) -> vec3f {
  let s = MOUNT;
  let q = deeper(p, s);
  let hub = WING;
  let aft = chord_point(0.72);
  if (q.x < 0.18 || q.x > 0.62) { return below; }
  var c = below;
  let light = (0.62 + 0.35 * exp(-1.6 * q.y)) * mix(past_wing(q), 1.0, 0.25);
  // Angle scale: a black ring plate fixed to the strut head; the tail points at it.
  let r = q - hub;
  let away = length(r);
  let angle = DEGREES * atan2(r.y, r.x);
  let tail = 0.75 * view.push.z;
  let mid = tail + 0.030;
  let ring = max(abs(away - mid) - 0.021, max(-8.5 - angle, angle - 31.5) * 0.0043);
  let plate = min(ring, sbox(turned(r, 0.5411) - vec2f(0.5 * mid, 0.0), vec2f(0.5 * mid, 0.0042), 0.0));
  c *= 1.0 - 0.40 * soft(plate - 0.004, 0.006);
  c = mix(c, vec3f(0.020, 0.023, 0.026) * (0.7 + 0.6 * light), soft(plate, 0.0006));
  c += STEEL * 0.30 * light * line(plate + 0.0006, 0.0006);
  if (ring < 0.0) {
    let n = round(angle);
    let five = abs(n / 5.0 - round(n / 5.0)) < 0.01;
    let off = abs(angle - n) * 0.01745 * away;
    let inner = tail + 0.0105;
    let tick = soft(off - 0.00040, 0.0004) * soft(abs(away - inner - 0.5 * select(0.0060, 0.0110, five)) - 0.5 * select(0.0060, 0.0110, five), 0.0005);
    c = mix(c, vec3f(0.95, 0.97, 0.97) * light, tick * smoothstep(-6.4, -5.6, angle) * smoothstep(30.4, 29.6, angle));
  }
  // Load cells on a base plate.
  let base = sbox(q - vec2f(0.36, 0.8535), vec2f(0.105, 0.0065), 0.001);
  c *= 1.0 - 0.4 * soft(base - 0.004, 0.006);
  c = mix(c, vec3f(0.05, 0.056, 0.060) * light * (1.3 + 2.0 * line(q.y - 0.848, 0.0012)), soft(base, 0.0006));
  // The strut in its streamlined sleeve, and the pitch rod.
  let sleeve = max(abs(q.x - hub.x) - 0.0066, max(hub.y + 0.10 - q.y, q.y - 0.812));
  let strut = max(abs(q.x - hub.x) - 0.0036, max(hub.y - q.y, q.y - 0.824));
  c *= 1.0 - 0.35 * soft(abs(q.x - hub.x - 0.004) - 0.008, 0.006) * step(hub.y, q.y) * step(q.y, 0.82);
  c = mix(c, metal((q.x - hub.x) / 0.0036, light), soft(strut, 0.0005));
  c = mix(c, metal((q.x - hub.x) / 0.0066, 0.72 * light), soft(sleeve, 0.0005));
  let foot = vec2f(hub.x + 0.12, 0.824);
  let rod = segment(q, aft, foot);
  let across = (q.x - mix(aft.x, foot.x, (q.y - aft.y) / (foot.y - aft.y))) / 0.0026;
  c = mix(c, metal(across, light), soft(rod - 0.0026, 0.0005));
  // Its drive: a threaded spindle nut.
  let nut = sbox(q - mix(aft, foot, 0.80), vec2f(0.0062, 0.016), 0.0012);
  c = mix(c, metal((q.x - mix(aft.x, foot.x, 0.80)) / 0.0062, 0.8 * light) * (0.85 + 0.15 * cos(q.y * 2600.0)), soft(nut, 0.0005));
  c = load_cell(q, vec2f(hub.x, 0.8345), vec2f(0.034, 0.0115), c, light);
  c = load_cell(q, foot + vec2f(0.0, 0.0105), vec2f(0.034, 0.0115), c, light);
  // Cables from the cells to the wall.
  for (var i = 0; i < 2; i++) {
    let a = select(vec2f(hub.x - 0.034, 0.836), vec2f(foot.x + 0.034, 0.836), i == 1);
    let u = select(a.x - q.x, q.x - a.x, i == 1);
    if (u > 0.0 && u < 0.09) {
      let sag = a.y + 0.020 * smoothstep(0.0, 0.05, u);
      c = mix(c, vec3f(0.012) + 0.05 * line(q.y - sag + 0.0008, 0.0006), soft(abs(q.y - sag) - 0.0016, 0.0005));
    }
  }
  return c;
}

// ---- the wing
fn wing(p: vec2f, below: vec3f) -> vec3f {
  let d = wing_shape(p);
  if (d > 0.06) { return below; }
  let body = turned(p - WING, view.tilt);
  if (d < 0.0) {
    // The section face: milled aluminium.
    let n = slope(p);
    let mill = 0.5 * noise(vec2f(body.x * 30.0, body.y * 2600.0)) + 0.5 * noise(vec2f(body.x * 8.0, body.y * 900.0));
    var c = vec3f(0.215, 0.232, 0.245) * (0.80 + 0.28 * mill) * (0.92 - 5.0 * body.y);
    let skin = smoothstep(-0.0030, -0.0022, d);
    c = mix(c, vec3f(0.62, 0.64, 0.65) * (0.55 + 0.60 * max(-n.y, 0.0)), skin);
    c *= 1.0 - 0.55 * line(d + 0.0028, 0.0005);
    c += LIGHT * 0.55 * smoothstep(0.2, 1.0, -n.y) * line(d + 0.0006, 0.0008);
    // The bolt it turns on, and the joint of the pitch rod.
    for (var i = 0; i < 2; i++) {
      let at = select(0.0, 0.47 * view.push.z, i == 1);
      let r = select(0.0074, 0.0034, i == 1);
      let q = turned(body - vec2f(at, 0.0), -view.tilt);
      let l = length(q);
      c *= 1.0 - 0.5 * soft(l - r - 0.0010, 0.0008);
      c = mix(c, STEEL * (0.95 - 0.5 * q.y / r), soft(l - r, 0.0005));
      let hex = max(abs(q.x), dot(abs(q), vec2f(0.5, 0.866))) - 0.46 * r;
      c = mix(c, vec3f(0.03), soft(hex, 0.0005));
    }
    return c;
  }
  // Into the depth, as far at a time as nothing can be in the way.
  let run = length(p - EYE) + 0.001;
  var s = 0.999;
  for (var k = 0; k < 24 && s > FAR; k++) {
    let q = deeper(p, s);
    let gap = wing_shape(q);
    if (gap < 0.0004) {
      let n = slope(q);
      let up = max(-n.y, 0.0);
      var c = vec3f(0.42, 0.44, 0.455) * (0.10 + 0.85 * up) * LIGHT + vec3f(0.05) * max(n.y, 0.0);
      return c * (1.0 - 0.30 * smoothstep(0.4, 1.0, (1.0 / s - 1.0) / (1.0 / FAR - 1.0)));
    }
    s -= clamp(0.85 * gap / run, 0.001, 0.02);
  }
  return below;
}

// ---- the two car models in one matt grey
fn model_shape(q: vec2f, van: bool) -> f32 { if (van) { return van_shape(q); } return ahmed_shape(q); }
fn model(p: vec2f, body: vec4f, below: vec3f) -> vec3f {
  if (body.w < 0.5) { return below; }
  let van = body.w < 1.5;
  let origin = body.xy;
  let q = turned(p - origin, body.z);
  if (abs(q.x) > 0.21 || q.y < -0.2 || q.y > 0.004) { return below; }
  var c = below;
  let grey = vec3f(0.27, 0.285, 0.295);
  let d = model_shape(q, van);
  // Plain wheels or feet, behind the light sheet.
  if (van) {
    for (var i = 0; i < 2; i++) {
      let l = length(q - vec2f(select(-0.112, 0.112, i == 1), -0.0235));
      c = mix(c, vec3f(0.030, 0.032, 0.034) * (1.0 + 2.2 * line(l - 0.0150, 0.0010)), soft(l - 0.0235, 0.0006));
      c = mix(c, vec3f(0.16, 0.17, 0.175), soft(l - 0.0135, 0.0006));
      c = mix(c, vec3f(0.03), soft(l - 0.0028, 0.0005));
    }
  } else {
    for (var i = 0; i < 2; i++) {
      let u = q.x - select(-0.102, 0.052, i == 1);
      c = mix(c, metal(u / 0.0049, 0.8), soft(max(abs(u) - 0.0049, -0.020 - q.y), 0.0005) * step(q.y, 0.0));
    }
  }
  if (d < 0.0) {
    let e = 0.0008;
    let n = normalize(vec2f(model_shape(q + vec2f(e, 0.0), van) - model_shape(q - vec2f(e, 0.0), van), model_shape(q + vec2f(0.0, e), van) - model_shape(q - vec2f(0.0, e), van)) + vec2f(1e-6, 0.0));
    let high = clamp(-q.y / 0.165, 0.0, 1.0);
    c = grey * (0.40 + 0.22 * high + 0.014 * noise(q * 900.0));
    let edge = exp(d * 420.0);
    c += grey * edge * (0.55 * max(-n.y, 0.0) - 0.22 * max(n.y, 0.0) + 0.10 * max(-n.x, 0.0));
    if (van) {
      // Engraved outlines: door, sliding door, side window.
      let pane = max(sbox(q - vec2f(-0.0990, -0.1130), vec2f(0.0330, 0.0230), 0.004), dot(q - vec2f(-0.1425, -0.085), vec2f(-0.841, -0.541)));
      c = mix(c, grey * 0.26, soft(pane, 0.0006));
      c *= 1.0 - 0.45 * line(sbox(q - vec2f(-0.0930, -0.0880), vec2f(0.0340, 0.0540), 0.004), 0.0005) * step(-0.841 * (q.x + 0.1475) - 0.541 * (q.y + 0.085), 0.0);
      c *= 1.0 - 0.45 * line(sbox(q - vec2f(-0.0060, -0.0880), vec2f(0.0480, 0.0540), 0.003), 0.0005);
    } else {
      c *= 1.0 - 0.45 * line(q.x - 0.0975, 0.0005) * step(q.y, -0.02);
      c *= 1.0 - 0.45 * line(q.x + 0.137, 0.0005);
    }
    return c;
  }
  for (var k = 1; k <= 45; k++) {
    let s = 1.0 - 0.001 * f32(k);
    let g = turned(deeper(p, s) - origin, body.z);
    if (model_shape(g, van) < 0.0005) {
      let e = 0.0008;
      let ny = model_shape(g + vec2f(0.0, e), van) - model_shape(g - vec2f(0.0, e), van);
      return grey * (0.14 + 0.80 * clamp(-ny / (2.0 * e), 0.0, 1.0));
    }
  }
  return c;
}

// ---- ahead of the model
fn pitot(p: vec2f, below: vec4f) -> vec4f {
  let at = PITOT;
  var c = below;
  let stem = max(abs(p.x - at.x) - 0.0026, p.y - at.y + 0.004);
  let bend = max(abs(length(p - at + vec2f(0.007, 0.007)) - 0.007) - 0.0022, max(at.x - 0.007 - p.x, at.y - 0.007 - p.y));
  let head = sbox(p - at + vec2f(0.034, 0.0), vec2f(0.027, 0.0022), 0.0021);
  c = mix(c, vec4f(metal((p.x - at.x) / 0.0026, 1.0), 1.0), soft(max(stem, p.y - at.y + 0.007), 0.0005));
  c = mix(c, vec4f(metal((p.y - at.y) / 0.0022, 1.1), 1.0), soft(min(head, bend), 0.0005));
  c = mix(c, vec4f(vec3f(0.01), 1.0), soft(length(vec2f(comb(p.x - at.x, 0.0028), p.y - at.y)) - 0.0005, 0.0004) * step(abs(p.x - at.x + 0.040), 0.0045));
  c = mix(c, vec4f(vec3f(0.05), 1.0), soft(abs(p.x - at.x + 0.0610) - 0.0006, 0.0004) * step(abs(p.y - at.y), 0.0010));
  let gland = sbox(p - vec2f(at.x, 0.008), vec2f(0.0085, 0.009), 0.001);
  return mix(c, vec4f(metal((p.x - at.x) / 0.0085, 0.8), 1.0), soft(gland, 0.0005));
}
fn rake(p: vec2f, below: vec4f) -> vec4f {
  let x = p.x - RAKE;
  if (abs(x) > 0.03) { return below; }
  var c = below;
  let tubes = select(WING_SMOKE, CAR_SMOKE, view.cars > 0.5);
  let first = tubes.x;
  let last_ = tubes.y;
  let many = tubes.z - 1.0;
  let n = clamp(round((p.y - first) / (last_ - first) * many), 0.0, many);
  let y = p.y - mix(first, last_, n / many);
  let light = 0.55 + 0.6 * exp(-1.8 * p.y);
  c = mix(c, vec4f(STEEL * light * (0.75 - 240.0 * y), 1.0), soft(sbox(vec2f(x - 0.009, y), vec2f(0.0085, 0.00095), 0.0003), 0.0004));
  let across = (x + 0.0015) / 0.0040;
  return mix(c, vec4f(metal(across, light), 1.0), soft(max(abs(x + 0.0015) - 0.0040, p.y - FLOOR), 0.0005));
}

// ---- the frame round the glass
fn screw(p: vec2f, r: f32, light: f32) -> vec4f {
  let l = length(p);
  let slot = max(abs(p.x), dot(abs(p), vec2f(0.5, 0.866))) - 0.5 * r;
  let tone = mix(STEEL * light * (0.62 - 0.45 * p.y / r), vec3f(0.012), soft(slot, 0.0005));
  return vec4f(tone, soft(l - r, 0.0005));
}
fn housing(p: vec2f) -> vec3f {
  let light = 0.60 + 0.75 * exp(-square((p.y + 0.10) / 0.60));
  var c = PAINT * light * (0.985 + 0.03 * noise(p * 700.0));
  // Sheet seams.
  let seam = min(abs(p.x - 1.014 - 0.001), abs(p.x + 0.144));
  c *= 1.0 - 0.55 * line(seam, 0.0008);
  if (p.x > EAST || p.x < WEST) {
    let across = min(abs(p.y - 0.8785), 1.0);
    c *= 1.0 - 0.55 * line(across, 0.0008);
    c += PAINT * 0.5 * line(p.y - 0.8800, 0.0007);
  }
  // The glass frame: anodised black, screwed every 9 cm.
  let q = p - vec2f(0.5 * (WEST + EAST), 0.43);
  let half = vec2f(0.5 * (EAST - WEST), 0.43);
  let d = sbox(q, half, 0.0);
  if (d < 0.0195) {
    c = vec3f(0.034, 0.038, 0.041) * light * (1.0 + 1.5 * line(d - 0.0190, 0.0007));
    c += STEEL * 0.30 * light * line(d - 0.0010, 0.0008);
    let u = vec2f(comb(q.x, 0.113), abs(q.y) - half.y - 0.0100);
    let v = vec2f(abs(q.x) - half.x - 0.0100, comb(q.y + 0.043, 0.086));
    let a = screw(u, 0.0034, light);
    c = mix(c, a.xyz, a.w * step(abs(q.x), half.x));
    let b = screw(v, 0.0034, light);
    c = mix(c, b.xyz, b.w * step(abs(q.y), half.y));
  } else {
    c *= 1.0 - 0.35 * soft(d - 0.0215, 0.006);
  }
  return c;
}
fn film(x: vec3f) -> vec3f {
  let v = max(x, vec3f(0.0)) * 1.25;
  return clamp(v * (2.51 * v + 0.03) / (v * (2.43 * v + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

// ---- what the page keeps until something moves
@vertex
fn all_vertex(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((id << 1u) & 2u), f32(id & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}
struct Layers {
  @location(0) back: vec4f, // behind the smoke
  @location(1) front: vec4f, // before it, premultiplied by how much it covers
}
fn outside(p: vec2f) -> bool { return p.x < WEST || p.x > EAST || p.y < 0.0 || p.y > FLOOR; }
fn body_shape(p: vec2f) -> f32 {
  if (view.cars < 0.5) { return wing_shape(p); }
  var d = 1.0;
  for (var k = 0; k < 2; k++) {
    let body = view.bodies[k];
    if (body.w > 0.5) { d = min(d, model_shape(turned(p - body.xy, body.z), body.w < 1.5)); }
  }
  return d;
}
fn layers(p: vec2f) -> Layers {
  var both: Layers;
  if (outside(p)) {
    both.front = vec4f(film(housing(p)), 1.0);
    return both;
  }
  var c = section_room(p);
  if (view.cars > 0.5) {
    c = model(p, view.bodies[0], c);
    c = model(p, view.bodies[1], c);
  } else {
    c = mount(p, c);
    c = wing(p, c);
  }
  both.back = vec4f(film(c), 1.0);
  let solid = soft(body_shape(p), 0.0004);
  var over = rake(p, pitot(p, vec4f(c, 1.0) * solid));
  // A faint broad reflection in the glass.
  over += vec4f(0.0022, 0.0028, 0.0030, 0.0) * smoothstep(0.10, 0.0, abs(p.x - 0.55 * (0.86 - p.y) - 0.62));
  both.front = vec4f(film(over.rgb / max(over.a, 1.0 / 255.0)) * max(over.a, 1.0 / 255.0), over.a);
  return both;
}
@fragment
fn layers_fragment(@builtin(position) at: vec4f) -> Layers {
  var sum: Layers;
  let many = i32(view.fine);
  for (var k = 0; k < many * many; k++) {
    let off = (vec2f(f32(k % many), f32(k / many)) + 0.5) / view.fine - 0.5;
    let one = layers((at.xy + off - view.origin) / view.scale);
    sum.back += one.back / f32(many * many);
    sum.front += one.front / f32(many * many);
  }
  return sum;
}

// ---- every frame
fn pressure_node(k: vec2i) -> f32 {
  let i = clamp(k, vec2i(0), vec2i(view.nodes.yz) - 1);
  return outputs[u32(view.nodes.x) + u32(i.y) * u32(view.nodes.y) + u32(i.x)];
}
fn node_at(p: vec2f) -> vec2f { return vec2f(p.x - view.push.x, p.y) * view.nodes.w - 0.5; }
struct Seen {
  @builtin(position) at: vec4f,
  @location(0) @interpolate(flat) still: f32, // the pressure at the pitot tube, from which all others count
}
@vertex
fn back_vertex(@builtin(vertex_index) id: u32) -> Seen {
  var sum = 0.0;
  let k = vec2i(node_at(PITOT));
  for (var i = 0; i < 25; i++) { sum += pressure_node(k + vec2i(i % 5, i / 5) - 2) / 25.0; }
  return Seen(vec4f(vec2f(f32((id << 1u) & 2u), f32(id & 2u)) * 2.0 - 1.0, 0.0, 1.0), sum);
}
// The pressure as a share of the oncoming wind's own, softly between the nodes, and its slope. The nodes in a body hold exactly
// none and are left out.
fn pressure(p: vec2f, still: f32) -> vec3f {
  let g = node_at(p);
  let i = floor(g);
  let f = g - i;
  let r = 1.0 - f;
  let a = r * r * r / 6.0;
  let b = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  let d = f * f * f / 6.0;
  let c = 1.0 - a - b - d;
  let da = -0.5 * r * r;
  let db = -2.0 * f + 1.5 * f * f;
  let dd = 0.5 * f * f;
  let dc = -da - db - dd;
  let wx = vec4f(a.x, b.x, c.x, d.x);
  let wy = vec4f(a.y, b.y, c.y, d.y);
  let sx = vec4f(da.x, db.x, dc.x, dd.x);
  let sy = vec4f(da.y, db.y, dc.y, dd.y);
  var sum = vec3f(0.0);
  var share = vec3f(0.0);
  for (var n = 0; n < 4; n++) {
    for (var m = 0; m < 4; m++) {
      let v = pressure_node(vec2i(i) + vec2i(m, n) - 1);
      if (v == 0.0) { continue; }
      let w = vec3f(wx[m] * wy[n], sx[m] * wy[n], wx[m] * sy[n]);
      sum += w * (v - still);
      share += w;
    }
  }
  let all_ = max(share.x, 1e-4);
  return vec3f(sum.x / all_, (sum.yz * all_ - sum.x * share.yz) / (all_ * all_) * view.nodes.w) / view.push.y;
}
// Suction blue, overpressure red, none dark.
fn pressure_colour(cp: f32) -> vec3f {
  if (cp < 0.0) {
    let t = clamp(-cp / 4.0, 0.0, 1.0);
    let a = mix(vec3f(0.020, 0.028, 0.033), vec3f(0.012, 0.120, 0.235), smoothstep(0.0, 0.16, t));
    let b = mix(a, vec3f(0.045, 0.400, 0.620), smoothstep(0.14, 0.50, t));
    return mix(b, vec3f(0.72, 0.92, 1.0), smoothstep(0.50, 1.0, t));
  }
  let t = clamp(cp, 0.0, 1.0);
  return mix(mix(vec3f(0.020, 0.028, 0.033), vec3f(0.30, 0.050, 0.026), smoothstep(0.0, 0.5, t)), vec3f(0.88, 0.36, 0.20), smoothstep(0.45, 1.0, t));
}
@fragment
fn back_fragment(seen: Seen) -> @location(0) vec4f {
  var c = textureLoad(room, vec2i(seen.at.xy), 0).rgb;
  let p = (seen.at.xy - view.origin) / view.scale;
  if (outside(p)) { return vec4f(c, 1.0); }
  let s = (p.y - EYE.y) / (FLOOR - EYE.y);
  if (view.cars > 0.5 && s > FAR) {
    // The seams of the belt, which runs with the wind.
    let z = (1.0 / s - 1.0) / (1.0 / FAR - 1.0);
    let seam = comb(deeper(p, s).x - view.belt, 0.24);
    c += vec3f(0.05) * soft(seam - 0.0012, 0.0008) * step(abs(z - 0.5), 0.4);
  }
  if (view.pressure > 0.5) {
    let v = pressure(p, seen.still);
    let steep = length(v.yz) + 0.02;
    let n = v.x / 0.1;
    let off = abs(n - round(n)) * 0.1 / steep;
    let strong = abs(v.x / 0.5 - round(v.x / 0.5)) < 0.05;
    let iso = soft(off - select(0.00018, 0.00040, strong), 0.0005) * smoothstep(0.05, 0.5, steep);
    let tone = 0.80 * pressure_colour(v.x);
    c = film(mix(tone, tone * 1.5 + vec3f(0.05, 0.06, 0.065), iso * select(0.40, 0.75, strong))) + c * 0.22;
  }
  return vec4f(c, 1.0);
}
@fragment
fn front_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  return textureLoad(room, vec2i(at.xy), 0);
}
