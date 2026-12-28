// An optical bench by a window: a glass cylinder with an aluminium piston on posts, a heater plate and a cooling block on a
// rail under it, a gauge, a thermometer, and a screen behind (runtime/field-piston.ts). The liquid and the haze of the vapour come from
// a small layer into which every atom is splatted; one pass over the picture draws all but the atoms, which follow as beads.
// The chart on the screen and all numbers are app/piston-instrument.tsx.
// Lengths are atom sizes from where the atoms' centres begin, x from the closed end along the cylinder, y down.
struct Bench {
  // Device pixels of that corner, then of one atom size along and down.
  corner: vec2f, along: vec2f, down: vec2f,
  raster: vec2f,
  // An atom size and the corner in cells, and how far the picture lags an atom, in cells per unit of velocity.
  sigma: f32, first: f32, behind: f32,
  height: f32, longest: f32, length: f32,
  thick: f32, rod: f32,
  // Where the heater and the cooler stand, how much frost the cooler has grown, the gauge's pressure in bar, and scene seconds.
  heater: f32, cooler: f32, frost: f32, pressure: f32, time: f32,
  // Pixels of an atom size.
  scale: f32,
  atoms: f32,
}
@group(0) @binding(0) var<uniform> bench: Bench;

const SUN = vec3f(1.0, 0.93, 0.82);
const GLOW = vec3f(1.0, 0.30, 0.06);
// A bead's radius: larger than an atom, so that a lone one is seen. The kinetic energy of a middling atom.
const BEAD = 0.8;
const MIDDLING = 0.45;
// The table's far edge; what stands on it is drawn for a cylinder 104 high.
const TABLE = 131.0;

fn hash(p: vec2f) -> f32 {
  let q = fract(p * vec2f(0.1031, 0.1147));
  let r = q + dot(q, q.yx + 33.33);
  return fract((r.x + r.y) * r.x * 7.13);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn px() -> f32 { return 1.0 / bench.scale; }
fn inside(d: f32) -> f32 { return clamp(0.5 - d * bench.scale, 0.0, 1.0); }
fn soft(d: f32, w: f32) -> f32 { return 1.0 - smoothstep(-w, w, d); }
fn box(p: vec2f, low: vec2f, high: vec2f, r: f32) -> f32 {
  let q = abs(p - 0.5 * (low + high)) - 0.5 * (high - low) + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn bell(x: f32, at: f32, w: f32) -> f32 { let q = (x - at) / w; return exp(-q * q); }
fn segment(p: vec2f, a: vec2f, c: vec2f) -> f32 {
  let d = c - a; let t = sat(dot(p - a, d) / dot(d, d));
  return length(p - a - t * d);
}
// Turned or milled metal: t from its lit edge to the far one.
fn bar(t: f32, base: vec3f, along: f32) -> vec3f {
  let brushed = 0.92 + 0.16 * noise(vec2f(along * 0.05, t * 90.0));
  let body = 0.10 + 0.50 * bell(t, 0.27, 0.19) + 0.16 * bell(t, 0.62, 0.14) + 0.16 * bell(t, 0.93, 0.07);
  return base * body * brushed + SUN * (0.55 * bell(t, 0.22, 0.045) + 0.07 * bell(t, 0.36, 0.03));
}
fn aluminium(t: f32, along: f32) -> vec3f { return bar(t, vec3f(0.62, 0.64, 0.66), along); }
fn steel(t: f32, along: f32) -> vec3f { return bar(t, vec3f(0.44, 0.45, 0.47), along); }
// Black anodised: only its edges take light.
fn black(t: f32) -> vec3f { return vec3f(0.018, 0.019, 0.021) + SUN * (0.055 * bell(t, 0.06, 0.05) + 0.022 * bell(t, 0.3, 0.3)); }
// The head of a socket screw.
fn screw(p: vec2f, at: vec2f, r: f32, under: vec3f) -> vec3f {
  let q = p - at; let d = length(q);
  var c = under * (1.0 - 0.5 * soft(length(q - vec2f(0.2, 0.3)) - r, 0.3));
  c = mix(c, vec3f(0.20, 0.205, 0.21) * (0.7 - 0.5 * dot(q, vec2f(0.6, 0.8)) / r), inside(d - r));
  return mix(c, vec3f(0.015), inside(max(abs(q.x) * 0.87 + abs(q.y) * 0.5, abs(q.y)) - 0.45 * r));
}

// The window's light on the wall: slanting panes, soft with distance.
fn sunlit(p: vec2f) -> f32 {
  let q = vec2f(p.x - 0.62 * (p.y + 60.0), p.y + 0.16 * p.x);
  let along = (q.x + 16.0) / 46.0;
  let pane = fract(along);
  let panes = smoothstep(0.03, 0.09, pane) * smoothstep(0.97, 0.91, pane) * smoothstep(-0.03, 0.05, along) * smoothstep(3.03, 2.95, along);
  let bars = smoothstep(1.4, 3.4, abs(q.y - 12.0)) * smoothstep(1.4, 3.4, abs(q.y + 34.0));
  return panes * bars * smoothstep(-84.0, -78.0, q.y) * smoothstep(74.0, 62.0, q.y);
}
fn wall_at(p: vec2f) -> vec3f {
  let sun = sunlit(p);
  let gloom = 0.5 + 0.5 * smoothstep(250.0, 20.0, length(p - vec2f(60.0, -10.0)));
  var c = vec3f(0.082, 0.098, 0.112) * (0.96 + 0.08 * noise(p * 0.12)) * gloom;
  c += SUN * vec3f(0.27, 0.29, 0.30) * 0.75 * sun;
  // A trunk for cables along the wall, with sockets.
  let trunk = box(p, vec2f(-400.0, 112.0), vec2f(500.0, 124.0), 0.3);
  let u = (p.y - 112.0) / 12.0;
  c *= 1.0 - 0.45 * soft(abs(p.y - 126.0) - 1.0, 2.5);
  var case_ = vec3f(0.15, 0.158, 0.165) * (0.62 + 0.3 * bell(u, 0.05, 0.12) + 0.12 * u) * gloom;
  let cell = vec2f(fract((p.x + 20.0) / 74.0) * 74.0 - 37.0, p.y - 118.0);
  case_ *= 1.0 - 0.45 * inside(abs(box(cell, vec2f(-4.4, -4.4), vec2f(4.4, 4.4), 0.8)) - 0.12);
  case_ *= 1.0 - 0.5 * inside(length(cell) - 3.1);
  case_ = mix(case_, vec3f(0.008), inside(length(vec2f(abs(cell.x) - 1.3, cell.y)) - 0.42));
  c = mix(c, case_, inside(trunk));
  // The screen that the chart is on.
  let screen = box(p, vec2f(141.0, -34.0), vec2f(238.0, 33.0), 1.0);
  c *= 1.0 - 0.5 * soft(box(p - vec2f(3.0, 5.0), vec2f(139.0, -36.0), vec2f(240.0, 35.0), 2.0), 5.0);
  c = mix(c, vec3f(0.014, 0.015, 0.017) + SUN * 0.05 * bell(screen, 1.5, 0.25) * step(p.y, 0.0), inside(screen - 1.8));
  let glass = vec3f(0.0055, 0.0105, 0.0145) + SUN * 0.012 * sunlit(p + vec2f(20.0, 0.0));
  return mix(c, glass, inside(screen));
}
// Bench: a steel plate from its far edge down to the picture's lower edge, with threaded holes every 25 mm.
fn bench_at(p: vec2f) -> vec3f {
  let far = sat((p.y - TABLE) / 40.0);
  let wide = 0.75 + 0.55 * far;
  let q = vec2f((p.x - 100.0) / wide, 14.0 * log(1.0 + 3.0 * far) * 2.2);
  var c = vec3f(0.082, 0.087, 0.092) * (0.86 + 0.28 * noise(vec2f(q.x * 0.03, q.y * 2.6)));
  let slant = p.x - 1.5 * (p.y - TABLE);
  let light = smoothstep(34.0, 60.0, slant) * smoothstep(236.0, 190.0, slant) * (0.35 + 0.65 * smoothstep(1.5, 5.0, abs(fract((slant - 40.0) / 52.0) * 52.0 - 26.0)));
  c *= vec3f(0.62, 0.66, 0.70) + SUN * 2.1 * light;
  // The bright wall lies on the far part.
  c += SUN * 0.035 * (1.0 - far) * (0.7 + 0.3 * noise(vec2f(q.x * 0.08, q.y * 2.0)));
  // The nearest hole, worked out where it is seen, or a row would slant.
  let row = (floor(q.y / 9.0) + 0.5) * 9.0;
  let deep = (exp(row / 30.8) - 1.0) / 3.0;
  let large = 0.75 + 0.55 * deep;
  let column = (floor((p.x - 100.0) / large / 9.0) + 0.5) * 9.0;
  let hole = length((p - vec2f(100.0 + column * large, TABLE + 40.0 * deep)) * vec2f(1.0, 2.2)) - 0.95 * large;
  c = mix(c, c * 2.0 + vec3f(0.02), 0.5 * soft(abs(hole - 0.15) - 0.1, 0.25));
  return mix(c, vec3f(0.006), soft(hole, 0.2));
}
// What the hot plate sheds on the things about it.
fn glow_at(p: vec2f) -> f32 {
  let d = length((p - vec2f(bench.heater, 111.0)) * vec2f(0.55, 1.0));
  return 0.22 * exp(-d / 7.0) + 0.05 * exp(-d / 26.0);
}
fn room_at(p: vec2f) -> vec3f {
  var c = wall_at(p);
  if (p.y > TABLE) {
    c = bench_at(p);
  }
  c *= 1.0 - 0.5 * bell(p.y, TABLE, 4.0) * smoothstep(-2.0, 0.5, TABLE - p.y);
  return c + (c * 5.0 + 0.02) * GLOW * glow_at(p);
}

fn gauge_at(p: vec2f, under: vec3f) -> vec3f {
  let at = vec2f(15.0, -29.0);
  var c = under;
  // Its pipe down into the glass.
  let pipe = box(p, vec2f(at.x - 1.7, at.y), vec2f(at.x + 1.7, -3.0), 0.3);
  c = mix(c, steel((p.x - at.x + 1.7) / 3.4, p.y), inside(pipe));
  let nut = box(p, vec2f(at.x - 3.6, -9.5), vec2f(at.x + 3.6, -4.0), 0.3);
  c = mix(c, steel((p.x - at.x + 3.6) / 7.2, p.y) * (0.75 + 0.35 * step(0.5, fract((p.x - at.x) / 2.4))), inside(nut));
  let q = p - at; let r = length(q);
  c *= 1.0 - 0.5 * soft(length(q - vec2f(1.5, 2.5)) - 16.0, 3.0);
  let out = q / max(r, 0.01);
  let lit = dot(out, vec2f(-0.6, -0.8));
  let rim = (r - 14.0) / 2.0;
  let ring = vec3f(0.40, 0.41, 0.43) * (0.25 + 0.45 * sat(lit * (1.0 - 2.0 * rim) * 1.4 + 0.2)) + SUN * 0.55 * pow(sat(lit), 6.0) * bell(rim, 0.3, 0.2) + SUN * 0.2 * pow(sat(-lit), 6.0) * bell(rim, 0.8, 0.15);
  c = mix(c, ring, inside(r - 16.0));
  var face = vec3f(0.66, 0.67, 0.66) * (0.84 + 0.16 * dot(q, vec2f(-0.6, -0.8)) / 13.0);
  face *= 1.0 - 0.5 * smoothstep(12.2, 14.2, r);
  // Three quarters of a turn from 0 to 50 bar: a mark every 2, longer ones every 10, red from 40 on.
  let turn = atan2(q.x, -q.y);
  let sweep = (turn / 2.356 + 1.0) * 12.5;
  if (sweep > -0.3 && sweep < 25.3) {
    let one = abs(fract(sweep + 0.5) - 0.5) / 12.5 * 2.356 * r;
    let five = abs(fract(sweep / 5.0 + 0.5) - 0.5) / 2.5 * 2.356 * r;
    face = mix(face, vec3f(0.55, 0.05, 0.03), step(20.0, sweep) * inside(abs(r - 12.7) - 0.35));
    face = mix(face, vec3f(0.02), 0.9 * inside(one - 0.08) * inside(abs(r - 12.1) - 0.8));
    face = mix(face, vec3f(0.02), 0.95 * inside(five - 0.17) * inside(abs(r - 11.6) - 1.3));
  }
  let angle = 2.356 * clamp(bench.pressure / 25.0 - 1.0, -1.03, 1.05);
  let way = vec2f(sin(angle), -cos(angle));
  let needle = segment(p, at - 3.2 * way, at + 10.6 * way);
  face *= 1.0 - 0.3 * soft(segment(p - vec2f(0.4, 0.7), at - 3.2 * way, at + 10.6 * way) - 0.35, 0.5);
  face = mix(face, vec3f(0.02, 0.02, 0.025), inside(needle - 0.36 * (1.1 - 0.06 * max(dot(q, way), 0.0))));
  face = mix(face, vec3f(0.03), inside(r - 1.3));
  return mix(c, face, inside(r - 14.0));
}
// A thermometer clamped to the glass: a small screen, and its probe down through the wall.
fn thermometer_at(p: vec2f, under: vec3f) -> vec3f {
  var c = under;
  let probe = box(p, vec2f(56.2, -14.0), vec2f(57.8, -0.4), 0.4);
  c = mix(c, steel((p.x - 56.2) / 1.6, p.y), inside(probe));
  let clamp_ = box(p, vec2f(52.0, -8.0), vec2f(62.0, -4.0), 0.4);
  c = mix(c, black((p.y + 8.0) / 4.0), inside(clamp_));
  let low = vec2f(41.0, -29.0); let high = vec2f(73.0, -12.0);
  c *= 1.0 - 0.5 * soft(box(p - vec2f(1.5, 2.5), low, high, 1.5), 2.5);
  let case_ = box(p, low, high, 1.5);
  c = mix(c, vec3f(0.12, 0.124, 0.128) * (0.8 + 0.4 * bell(case_, -0.3, 0.4) * step(p.y, -20.0)), inside(case_));
  let screen = box(p, low + 2.0, high - 2.0, 0.5);
  return mix(c, vec3f(0.006, 0.0105, 0.014), inside(screen));
}
// What slides on the rail: its foot, and the shadow under it.
fn slide_at(q: vec2f, half: f32, under: vec3f) -> vec3f {
  var c = under * (1.0 - 0.55 * soft(length((q - vec2f(6.0, 146.5)) * vec2f(6.0 / half, 1.6)) - 6.0, 3.0));
  let foot = box(q, vec2f(-half + 3.0, 136.0), vec2f(half - 3.0, 143.5), 0.5);
  c = mix(c, aluminium((q.y - 136.0) / 7.5, q.x), inside(foot));
  return screw(q, vec2f(half - 6.0, 140.2), 1.2, screw(q, vec2f(6.0 - half, 140.2), 1.2, c));
}
fn heater_at(p: vec2f, under: vec3f) -> vec3f {
  let q = vec2f(p.x - bench.heater, p.y);
  var c = slide_at(q, 16.0, under);
  let body = box(q, vec2f(-15.0, 119.0), vec2f(15.0, 137.0), 0.8);
  var case_ = black((q.y - 119.0) / 18.0);
  // Slots that let its own warmth out.
  case_ = mix(case_, vec3f(0.004), inside(abs(fract(q.x / 2.0) - 0.5) * 2.0 - 0.45) * inside(box(q, vec2f(-12.0, 121.0), vec2f(12.0, 124.5), 0.2)));
  c = mix(c, case_, inside(body));
  // The hot plate, brighter in its middle, and the air shimmering over it.
  let plate = box(q, vec2f(-16.0, 113.5), vec2f(16.0, 119.0), 0.5);
  let v = (q.y - 113.5) / 5.5;
  let hot = 1.0 - 0.5 * pow(abs(q.x) / 16.0, 2.0);
  c = mix(c, vec3f(0.10, 0.085, 0.08) * (0.5 + 0.5 * bell(v, 0.15, 0.2)) + GLOW * hot * (0.55 * (1.0 - v) + 1.5 * bell(v, 0.05, 0.12)), inside(plate));
  let up = (113.5 - q.y) / 5.0;
  if (up > 0.0 && up < 1.6) {
    let wave = 0.6 + 0.4 * noise(vec2f(q.x * 0.5, up * 2.0 + 3.0 * bench.time));
    c += GLOW * 0.35 * wave * exp(-2.2 * up) * smoothstep(17.0, 12.0, abs(q.x));
  }
  return c;
}
fn cooler_at(p: vec2f, under: vec3f) -> vec3f {
  let q = vec2f(p.x - bench.cooler, p.y);
  var c = under;
  // Two lines for the coolant, off to the back.
  for (var k = 0; k < 2; k++) {
    let y = 126.0 + 6.0 * f32(k);
    let x = q.x - 22.0;
    let line = y + 13.0 * smoothstep(0.0, 20.0, x) - 3.0 * f32(k) * smoothstep(0.0, 20.0, x);
    let d = abs(q.y - line) / sqrt(1.0 + 0.6 * bell(x, 10.0, 7.0)) - 1.5;
    let hose = vec3f(0.03, 0.075, 0.12) + SUN * 0.13 * bell(q.y - line, -0.7, 0.35);
    c = mix(c, hose, inside(max(d, -x)));
  }
  c = slide_at(q, 24.0, c);
  // A finned block of aluminium, white with rime on top.
  let body = box(q, vec2f(-23.0, 113.5), vec2f(23.0, 137.0), 0.6);
  let v = (q.y - 113.5) / 23.5;
  var m = aluminium(0.2 + 0.7 * v, q.x) * vec3f(0.78, 0.86, 0.93);
  let fin = inside(abs(fract(q.x / 3.0) - 0.5) * 3.0 - 0.7) * inside(box(q, vec2f(-19.5, 121.0), vec2f(19.5, 134.0), 0.2));
  m = mix(m, vec3f(0.012, 0.016, 0.021), 0.9 * fin);
  let rime = smoothstep(6.0, 1.0, q.y - 113.5 + 3.0 * noise(vec2f(q.x * 0.6, 4.0)));
  m = mix(m, vec3f(0.50, 0.58, 0.63) * (0.8 + 0.3 * noise(q * 1.7)), 0.85 * rime);
  c = mix(c, m, inside(body));
  for (var k = 0; k < 2; k++) {
    let nut = box(q, vec2f(20.5, 123.7 + 6.0 * f32(k)), vec2f(26.0, 128.3 + 6.0 * f32(k)), 0.4);
    c = mix(c, steel((q.y - 123.7 - 6.0 * f32(k)) / 4.6, q.x), inside(nut));
  }
  return c;
}

// Rime on the glass over the cooler, white at its lower edge and grainy above.
fn frost_at(p: vec2f, low: f32, under: vec3f) -> vec3f {
  let up = low - p.y; let q = abs(p.x - bench.cooler);
  if (up > 20.0 || q > 42.0) { return under; }
  let grain = 0.6 * noise(p * 1.3) + 0.4 * noise(p * 3.7);
  let rime = bench.frost * exp(-up / 5.0) * smoothstep(38.0, 14.0, q + 6.0 * noise(vec2f(p.x * 0.3, up * 0.3)));
  return mix(under, vec3f(0.55, 0.63, 0.68), sat(rime * (0.35 + 0.9 * grain)));
}

fn picture(p: vec2f) -> vec3f {
  let shell = 0.56; let wall = 3.6; let H = bench.height;
  let top = -shell; let low = H + shell; let middle = 0.5 * H;
  let face = bench.length + shell; let mouth = bench.longest + 13.0;
  var c = room_at(p);
  // Shadows on the wall and the bench.
  c *= 1.0 - 0.45 * soft(box(p - vec2f(9.0, 13.0), vec2f(-10.0, top - wall), vec2f(mouth + 6.0, low + wall), 5.0), 9.0) * step(p.y, TABLE);
  let rod = 2.6; let rod_end = face + bench.thick + bench.rod;
  c *= 1.0 - 0.4 * soft(box(p - vec2f(9.0, 13.0), vec2f(mouth, middle - rod), vec2f(rod_end, middle + rod), 1.0), 5.0);
  // The rail that heater and cooler slide on.
  let rail = box(p, vec2f(-24.0, 141.0), vec2f(250.0, 146.5), 0.4);
  c *= 1.0 - 0.55 * soft(rail - 0.5 - 1.5 * step(146.0, p.y), 1.5);
  c = mix(c, black((p.y - 141.0) / 5.5) + SUN * 0.05 * bell(p.y, 143.4, 0.25), inside(rail));

  // Posts of aluminium with a slot, clamped to the bench, under the closed end and under the collar.
  for (var k = 0; k < 2; k++) {
    let x = select(-5.0, mouth + 1.0, k == 1); let q = p - vec2f(x, 9.0);
    let post = box(q, vec2f(-4.0, 97.0), vec2f(4.0, 135.0), 0.3);
    let t = (q.x + 4.0) / 8.0;
    var m = aluminium(t, q.y) * 0.9;
    m = mix(m, vec3f(0.015), inside(abs(q.x) - 0.9));
    c = mix(c, m, inside(post));
    let foot = box(q, vec2f(-10.0, 131.0), vec2f(10.0, 137.5), 0.5);
    c *= 1.0 - 0.5 * soft(foot - 0.5, 1.5) * step(137.0, q.y);
    c = mix(c, black((q.y - 131.0) / 6.5), inside(foot));
    c = screw(q, vec2f(-7.0, 134.0), 1.3, screw(q, vec2f(7.0, 134.0), 1.3, c));
  }
  c = cooler_at(p, c);

  // Inside the glass.
  let within = box(p, vec2f(-shell, top), vec2f(mouth, low), 0.5);
  if (within < px()) {
    let t = (p.y - top) / (low - top); let s = 2.0 * t - 1.0;
    // The tube is a lens: what stands behind shows squeezed at its edges.
    let bent = vec2f(p.x, middle + (p.y - middle) * (1.0 - 0.35 * s * s));
    var g = room_at(bent) * vec3f(0.8, 0.84, 0.8);
    g *= 1.0 - 0.35 * smoothstep(0.7, 1.0, abs(s));
    if (p.x < face) {
      // Vapour: light from the window and the flame hangs in it.
      let haze = layer_at(p).y;
      let beam = 0.35 + 0.65 * smoothstep(-0.25, 0.25, sin((p.x + 0.62 * p.y) * 0.105 + 0.8));
      let veil = 1.0 - exp(-0.5 * haze);
      g = mix(g, vec3f(0.26, 0.29, 0.31) * (0.35 + 0.9 * SUN * beam) + GLOW * 1.2 * glow_at(p), 0.55 * veil);
      // The liquid: clear blue, round at its edge, where it takes the window's light; the wall shows in it, shifted.
      let wet = layer_at(p).x; let e = 1.1;
      let slope = vec2f(layer_at(p + vec2f(e, 0.0)).x - layer_at(p - vec2f(e, 0.0)).x, layer_at(p + vec2f(0.0, e)).x - layer_at(p - vec2f(0.0, e)).x) / (2.0 * e);
      // How far inside, in atom sizes, by the field's own slope.
      let deep = (wet - 0.62) / max(length(slope), 0.09);
      let body = clamp(deep * bench.scale + 0.5, 0.0, 1.0);
      if (body > 0.0) {
        let round_ = 1.0 - sat(deep / 3.2); let lean = round_ * round_;
        let out = -slope / max(length(slope), 0.02);
        let n = out * lean * 0.96; let normal = vec3f(n, sqrt(1.0 - dot(n, n)));
        // However bright the flame, it stays blue.
        let behind = room_at(p - out * lean * 14.0);
        var water = behind / (1.0 + 2.5 * max(behind.r, max(behind.g, behind.b))) * vec3f(0.42, 0.95, 1.5);
        water += vec3f(0.012, 0.105, 0.235) * (1.0 - 0.45 * lean);
        // Light that has gone through gathers on the far side; the near rim mirrors the window.
        water += vec3f(0.16, 0.5, 0.62) * lean * sat(0.35 + dot(out, vec2f(0.6, 0.8)));
        water += vec3f(0.75, 0.9, 1.0) * 0.55 * bell(deep, 0.55, 0.4) * sat(0.25 + dot(out, vec2f(-0.6, -0.8)));
        let half = normalize(normalize(vec3f(-0.55, -0.62, 0.56)) + vec3f(0.0, 0.0, 1.0));
        water += vec3f(1.0, 0.93, 0.8) * 1.5 * pow(max(0.0, dot(normal, half)), 60.0) * smoothstep(0.1, 0.4, lean);
        water += GLOW * (1.6 * lean * sat(out.y)) * glow_at(p) * 1.5;
        g = mix(g, water, body);
      }
    }
    // Behind the piston only air.
    c = mix(c, g, inside(within));
  }
  // The rod.
  let rd = box(p, vec2f(face + bench.thick - 1.0, middle - rod), vec2f(rod_end, middle + rod), 0.2);
  c = mix(c, steel((p.y - middle + rod) / (2.0 * rod), p.x), inside(rd));
  // The piston: aluminium with two black rings.
  let plug = box(p, vec2f(face, top + 0.2), vec2f(face + bench.thick, low - 0.2), 0.5);
  if (plug < px()) {
    let t = (p.y - top) / (low - top); let u = p.x - face;
    var m = aluminium(t, p.x * 5.0) * 0.85 + GLOW * 0.3 * glow_at(p);
    let ring = min(abs(u - 3.2), abs(u - 6.8)) - 0.8;
    m = mix(m, vec3f(0.014) + SUN * 0.05 * bell(t, 0.27, 0.15), inside(ring));
    m *= 1.0 - 0.45 * bell(ring, 0.25, 0.25);
    m += SUN * 0.22 * bell(u, 0.35, 0.3) * bell(t, 0.3, 0.35);
    c = mix(c, m, inside(plug));
  }
  // The glass itself: thick walls above and below, long lights along it.
  let above = p.y < middle; let into = select(p.y - low, top - p.y, above) / wall;
  if (into > -0.05 && into < 1.05 && p.x > -6.0 && p.x < mouth + 2.0) {
    var g = room_at(p + vec2f(0.0, select(9.0, -9.0, above))) * vec3f(0.62, 0.72, 0.66) + vec3f(0.01, 0.022, 0.018);
    g += SUN * select(0.5, 1.0, above) * (0.75 * bell(into, 0.78, 0.09) + 0.28 * bell(into, 0.1, 0.07)) * (0.55 + 0.45 * noise(vec2f(p.x * 0.03, 2.0)));
    g += GLOW * 2.2 * glow_at(p) * bell(into, 0.45, 0.4);
    c = mix(c, g, inside(max(-into, into - 1.0) * wall));
  }
  if (within < 0.0) {
    let t = (p.y - top) / (low - top);
    let ends = smoothstep(-1.0, 3.0, p.x) * smoothstep(mouth + 1.0, mouth - 3.0, p.x);
    c += SUN * ends * (0.2 * bell(t, 0.085, 0.014) + 0.1 * bell(t, 0.12, 0.006) + 0.05 * bell(t, 0.2, 0.05) + 0.07 * bell(t, 0.93, 0.012));
    // The window's bright panes on the round of the glass.
    let w = box(p, vec2f(20.0, 9.0), vec2f(52.0, 17.0), 1.0);
    let bars = smoothstep(0.3, 0.8, abs(p.x - 36.0));
    c += vec3f(0.5, 0.44, 0.36) * 0.16 * soft(w, 0.5) * bars;
    if (bench.frost > 0.0) { c = frost_at(p, low, c); }
  }
  // Flanges with screws.
  for (var k = 0; k < 2; k++) {
    let from_ = select(vec2f(-shell - 8.5, top - wall - 2.5), vec2f(mouth - 1.0, top - wall - 2.5), k == 1);
    let to = select(vec2f(-shell, low + wall + 2.5), vec2f(mouth + 5.0, low + wall + 2.5), k == 1);
    let t = (p.y - from_.y) / (to.y - from_.y); let d = box(p, from_, to, 0.8);
    let hole = select(1e5, abs(p.y - middle) - rod - 0.5, k == 1);
    var m = aluminium(t, p.x * 5.0) + GLOW * 0.35 * glow_at(p);
    let u = (p.x - from_.x) / (to.x - from_.x);
    m *= 0.72 + 0.45 * bell(u, 0.2, 0.25) - 0.35 * bell(u, 0.62, 0.04);
    let x = mix(from_.x, to.x, 0.36);
    for (var j = 0; j < 4; j++) { m = screw(p, vec2f(x, mix(from_.y, to.y, 0.07 + 0.2867 * f32(j))), 1.3, m); }
    c = mix(c, m, inside(d) * (1.0 - inside(hole)));
  }
  c = gauge_at(p, c);
  c = thermometer_at(p, c);
  c = heater_at(p, c);

  // The handle: a bar with a black grip.
  let q = p - vec2f(rod_end, middle);
  let grip = box(q, vec2f(0.0, -15.0), vec2f(9.0, 15.0), 2.5);
  c *= 1.0 - 0.4 * soft(box(q - vec2f(9.0, 13.0), vec2f(0.0, -15.0), vec2f(9.0, 15.0), 2.5), 5.0) * (1.0 - inside(grip));
  let t = sat(q.x / 9.0);
  var hold = vec3f(0.020, 0.021, 0.023) + SUN * (0.16 * bell(t, 0.24, 0.10) + 0.03 * bell(t, 0.6, 0.2));
  hold *= 1.0 - 0.45 * smoothstep(0.25, 0.45, abs(fract(q.y / 1.6) - 0.5)) * step(abs(q.y), 11.0);
  c = mix(c, hold, inside(grip));
  let ferrule = box(q, vec2f(-4.0, -4.0), vec2f(0.6, 4.0), 0.3);
  c = mix(c, aluminium((q.y + 4.0) / 8.0, p.x), inside(ferrule));
  return c;
}

// Bright light rolls off softly.
fn finish(c: vec3f) -> vec3f { return c / (1.0 + 0.28 * c); }

// One atom: a bead of the vapour, hardly to be seen in the liquid. `at` in its radii.
fn bead(at: vec2f, p: vec2f, wet: f32, speed: f32) -> vec4f {
  let r = length(at); let cover = sat((1.0 - r) * BEAD * bench.scale + 0.5);
  let n = vec3f(at, sqrt(max(0.0, 1.0 - r * r)));
  let lit = max(0.0, dot(n, normalize(vec3f(-0.55, -0.62, 0.56))));
  let base = mix(vec3f(0.3, 0.66, 0.92), vec3f(1.0, 0.33, 0.05), smoothstep(1.0, 2.0, speed));
  let c = base * (0.4 + 0.75 * lit) + vec3f(1.0, 0.95, 0.85) * 0.7 * pow(lit, 20.0) + GLOW * glow_at(p) * sat(0.4 + n.y);
  let a = cover * mix(0.95, 0.05, smoothstep(0.1, 0.55, wet));
  return vec4f(finish(c) * a, a);
}

@group(0) @binding(1) var<storage, read> atoms: array<vec4f>;
@group(0) @binding(2) var layer: texture_2d<f32>;
@group(0) @binding(3) var smooth_: sampler;

// The liquid of an atom reaches past its neighbours, so that they make one round body; the haze of the vapour far.
const WET_REACH = 3.0;
const HAZE_REACH = 9.0;

fn layer_at(p: vec2f) -> vec2f {
  return textureSampleLevel(layer, smooth_, (bench.corner + p.x * bench.along + p.y * bench.down) / bench.raster, 0.0).rg;
}
fn place(id: u32) -> vec2f {
  let body = atoms[2u * id];
  return (body.xy - body.zw * bench.behind - bench.first) / bench.sigma;
}
fn clip(p: vec2f) -> vec4f {
  let at = (bench.corner + p.x * bench.along + p.y * bench.down) / bench.raster * 2.0 - 1.0;
  return vec4f(at.x, -at.y, 0.0, 1.0);
}
fn wetness(id: u32) -> f32 { return f32(u32(atoms[2u * id + 1u].w) >> 14u) / 1023.0; }

struct Splat {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) gives: vec2f,
}
// Two for each atom: first all of the liquid's, then all of the haze's.
@vertex
fn piston_splat_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) id: u32) -> Splat {
  let at = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  let count = u32(bench.atoms);
  let atom = id % count;
  let wet = wetness(atom);
  if (id < count) { return Splat(clip(place(atom) + WET_REACH * at), at, vec2f(0.6 * wet, 0.0)); }
  return Splat(clip(place(atom) + HAZE_REACH * at), at, vec2f(0.0, 1.0 - wet));
}
@fragment
fn piston_splat(in: Splat) -> @location(0) vec4f {
  let fall = max(0.0, 1.0 - dot(in.at, in.at));
  return vec4f(in.gives * fall * fall, 0.0, 1.0);
}

@vertex
fn piston_cover(@builtin(vertex_index) corner: u32) -> @builtin(position) vec4f {
  return vec4f(f32(corner & 1u) * 4.0 - 1.0, f32(corner >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment
fn piston_picture(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let away = position.xy - bench.corner;
  let across = bench.along.x * bench.down.y - bench.along.y * bench.down.x;
  let p = vec2f(away.x * bench.down.y - away.y * bench.down.x, away.y * bench.along.x - away.x * bench.along.y) / across;
  // Too fine to see, the grain keeps wide soft light from banding.
  let c = finish(picture(p)) * (1.0 + 0.012 * (hash(position.xy) - 0.5));
  return vec4f(max(c, vec3f(0.0)), 1.0);
}

struct Bead {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) place: vec2f,
  @location(2) @interpolate(flat) state: vec2f,
}
@vertex
fn piston_bead_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) id: u32) -> Bead {
  let at = (vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0) * (1.0 + 1.0 / (BEAD * bench.scale));
  let p = place(id);
  let energy = f32(u32(atoms[2u * id + 1u].w) & 16383u) / 16383.0 * 4.0;
  return Bead(clip(p + BEAD * at), at, p, vec2f(wetness(id), sqrt(energy / MIDDLING)));
}
@fragment
fn piston_bead(in: Bead) -> @location(0) vec4f { return bead(in.at, in.place, in.state.x, in.state.y); }
