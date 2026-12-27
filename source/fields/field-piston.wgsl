// A lecture bench in the late sun: a glass cylinder with a brass piston on mahogany stands, a spirit lamp and a tray of ice to
// slide under it, a gauge, and a blackboard behind (runtime/field-piston.ts). The liquid and the haze of the vapour come from
// a small layer into which every atom is splatted; one pass over the picture draws all but the atoms, which follow as beads.
// The chart on the board is app/piston-instrument.tsx.
// Lengths are atom sizes from where the atoms' centres begin, x from the closed end along the cylinder, y down.
struct Bench {
  // Device pixels of that corner, then of one atom size along and down.
  corner: vec2f, along: vec2f, down: vec2f,
  raster: vec2f,
  // An atom size and the corner in cells, and how far the picture lags an atom, in cells per unit of velocity.
  sigma: f32, first: f32, behind: f32,
  height: f32, longest: f32, length: f32,
  thick: f32, rod: f32,
  // Where the lamp and the ice stand, how much frost the ice has grown, the gauge's pressure, and scene seconds.
  lamp: f32, ice: f32, frost: f32, pressure: f32, time: f32,
  // Pixels of an atom size.
  scale: f32,
  atoms: f32,
}
@group(0) @binding(0) var<uniform> bench: Bench;

const SUN = vec3f(1.0, 0.74, 0.43);
const FIRE = vec3f(1.0, 0.5, 0.14);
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
fn wood(p: vec2f, dark: vec3f, pale: vec3f, seed: f32) -> vec3f {
  let wave = noise(vec2f(p.x * 0.012 + seed, p.y * 0.09));
  let ring = pow(0.5 + 0.5 * sin(6.2832 * (p.y * 0.16 + 3.0 * wave + 0.4 * noise(p * vec2f(0.05, 0.6)))), 2.0);
  let fine = noise(vec2f(p.x * 0.11 + seed, p.y * 3.1)) * 0.6 + noise(vec2f(p.x * 0.4, p.y * 7.0)) * 0.4;
  return mix(dark, pale, sat(0.25 + 0.55 * fine + 0.35 * wave - 0.3 * ring));
}
// Turned brass or steel: t from its lit edge to the far one.
fn bar(t: f32, base: vec3f, along: f32) -> vec3f {
  let brushed = 0.9 + 0.2 * noise(vec2f(along * 0.05, t * 90.0));
  let body = 0.10 + 0.55 * bell(t, 0.27, 0.17) + 0.16 * bell(t, 0.62, 0.12) + 0.2 * bell(t, 0.93, 0.06);
  return base * body * brushed + SUN * (0.95 * bell(t, 0.22, 0.035) + 0.12 * bell(t, 0.36, 0.02));
}
fn brass(t: f32, along: f32) -> vec3f { return bar(t, vec3f(0.78, 0.45, 0.13), along); }
fn steel(t: f32, along: f32) -> vec3f { return bar(t, vec3f(0.52, 0.5, 0.48), along); }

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
  let gloom = 0.55 + 0.45 * smoothstep(240.0, 20.0, length(p - vec2f(60.0, -10.0)));
  var c = vec3f(0.125, 0.082, 0.05) * (0.9 + 0.2 * noise(p * 0.12)) * gloom;
  c += SUN * vec3f(0.52, 0.43, 0.32) * 0.75 * sun;
  // The blackboard in its oak frame.
  let board = box(p, vec2f(72.0, -76.0), vec2f(274.0, 74.0), 1.0);
  c *= 1.0 - 0.55 * soft(box(p - vec2f(3.0, 5.0), vec2f(70.0, -78.0), vec2f(278.0, 78.0), 2.0), 5.0);
  let frame = wood(select(p, p.yx, p.x < 74.0 || p.x > 273.0), vec3f(0.1, 0.045, 0.016), vec3f(0.3, 0.15, 0.06), 4.0) * (0.55 * gloom + 1.6 * sun);
  c = mix(c, frame + SUN * 0.12 * bell(board, 3.6, 0.35), inside(board - 4.0));
  let wiped = noise(p * vec2f(0.035, 0.06) + 7.0) * 0.6 + noise(p * vec2f(0.4, 0.05)) * 0.4;
  var slate = mix(vec3f(0.012, 0.024, 0.02), vec3f(0.032, 0.05, 0.043), wiped) * (0.8 * gloom + 0.3);
  slate += SUN * vec3f(0.075, 0.095, 0.075) * sun * (0.7 + 0.6 * wiped);
  c = mix(c, slate * (0.6 + 0.4 * smoothstep(0.0, 3.0, -board)), inside(board));
  return c;
}
// Bench: from its far edge down to the picture's lower edge, planks running along.
fn bench_at(p: vec2f) -> vec3f {
  let far = sat((p.y - TABLE) / 40.0);
  let q = vec2f((p.x - 100.0) / (0.75 + 0.55 * far), 14.0 * log(1.0 + 3.0 * far) * 2.2);
  let plank = floor(q.y / 15.0);
  var c = wood(vec2f(q.x + 71.0 * plank, q.y * 1.4), vec3f(0.11, 0.042, 0.014), vec3f(0.36, 0.165, 0.062), plank);
  c *= 1.0 - 0.7 * bell(fract(q.y / 15.0), 0.0, 0.03);
  let slant = p.x - 1.5 * (p.y - TABLE);
  let light = smoothstep(34.0, 60.0, slant) * smoothstep(236.0, 190.0, slant) * (0.35 + 0.65 * smoothstep(1.5, 5.0, abs(fract((slant - 40.0) / 52.0) * 52.0 - 26.0)));
  c *= vec3f(0.42, 0.38, 0.36) + SUN * 1.7 * light;
  // Varnish: the bright wall lies on the far part.
  c += SUN * 0.1 * (1.0 - far) * (0.5 + 0.5 * noise(vec2f(q.x * 0.08, q.y * 2.0)));
  return c;
}
fn lamp_light(p: vec2f) -> f32 {
  let d = length((p - vec2f(bench.lamp, 97.0)) * vec2f(1.0, 0.9));
  return (0.55 * exp(-d / 13.0) + 0.3 * exp(-d / 42.0));
}
fn room_at(p: vec2f) -> vec3f {
  var c = wall_at(p);
  if (p.y > TABLE) {
    c = bench_at(p);
  }
  c *= 1.0 - 0.5 * bell(p.y, TABLE, 5.0) * smoothstep(-2.0, 0.5, TABLE - p.y);
  c += c * FIRE * 9.0 * lamp_light(p) + FIRE * 0.05 * lamp_light(p);
  return c;
}

fn gauge_at(p: vec2f, under: vec3f) -> vec3f {
  let at = vec2f(15.0, -29.0);
  var c = under;
  // Its pipe down into the glass.
  let pipe = box(p, vec2f(at.x - 1.7, at.y), vec2f(at.x + 1.7, -3.0), 0.3);
  c = mix(c, brass((p.x - at.x + 1.7) / 3.4, p.y), inside(pipe));
  let nut = box(p, vec2f(at.x - 3.6, -9.5), vec2f(at.x + 3.6, -4.0), 0.6);
  c = mix(c, brass((p.x - at.x + 3.6) / 7.2, p.y) * (0.75 + 0.35 * step(0.5, fract((p.x - at.x) / 2.4))), inside(nut));
  let q = p - at; let r = length(q);
  c *= 1.0 - 0.5 * soft(length(q - vec2f(1.5, 2.5)) - 16.0, 3.0);
  let out = q / max(r, 0.01);
  let lit = dot(out, vec2f(-0.6, -0.8));
  let rim = (r - 13.2) / 2.8;
  let ring = vec3f(0.78, 0.45, 0.13) * (0.28 + 0.4 * sat(lit * (1.0 - 2.0 * rim) * 1.4 + 0.2)) + SUN * 0.8 * pow(sat(lit), 6.0) * bell(rim, 0.3, 0.16) + SUN * 0.35 * pow(sat(-lit), 6.0) * bell(rim, 0.8, 0.12);
  c = mix(c, ring, inside(r - 16.0));
  var face = vec3f(0.62, 0.53, 0.38) * (0.78 + 0.22 * dot(q, vec2f(-0.6, -0.8)) / 13.0) * (0.96 + 0.08 * noise(p * 0.8));
  face *= 1.0 - 0.6 * smoothstep(11.0, 13.4, r) - 0.25 * soft(length(q - vec2f(2.0, 3.0)) - 14.0, 3.0) * smoothstep(9.0, 13.0, r) * sat(lit);
  // Marks over three quarters of a turn, a red end, and the needle.
  let turn = atan2(q.x, -q.y);
  let sweep = turn / 2.356;
  if (abs(sweep) < 1.02) {
    let tick = abs(fract(sweep * 10.0 + 0.5) - 0.5) / 10.0 * 2.356 * r;
    let big = abs(fract(sweep * 5.0 + 0.5) - 0.5) / 5.0 * 2.356 * r;
    face = mix(face, vec3f(0.03, 0.02, 0.015), 0.9 * inside(tick - 0.12) * inside(abs(r - 11.0) - 0.8));
    face = mix(face, vec3f(0.03, 0.02, 0.015), 0.95 * inside(big - 0.22) * inside(abs(r - 10.5) - 1.4));
    face = mix(face, vec3f(0.5, 0.05, 0.02), step(0.62, sweep) * inside(abs(r - 8.4) - 0.45));
  }
  let angle = 2.356 * clamp(bench.pressure / 0.04 - 1.0, -1.0, 1.05);
  let way = vec2f(sin(angle), -cos(angle));
  let needle = segment(p, at - 3.2 * way, at + 9.8 * way);
  face *= 1.0 - 0.4 * soft(segment(p - vec2f(0.5, 0.8), at - 3.2 * way, at + 9.8 * way) - 0.4, 0.5);
  face = mix(face, vec3f(0.02, 0.02, 0.025), inside(needle - 0.42 * (1.1 - 0.06 * max(dot(q, way), 0.0))));
  face = mix(face, brass(0.25 + (q.x + q.y) * 0.1, 0.0), inside(r - 1.4));
  face += SUN * 0.13 * soft(box(p, at + vec2f(-9.0, -9.5), at + vec2f(-1.5, -3.5), 1.5), 1.2) * inside(r - 12.0);
  return mix(c, face, inside(r - 13.2));
}
fn lamp_at(p: vec2f, under: vec3f) -> vec3f {
  var c = under;
  let q = p - vec2f(bench.lamp, 9.0); let foot = 139.0;
  c *= 1.0 - 0.6 * soft(length((q - vec2f(7.0, foot + 0.5)) * vec2f(0.3, 1.5)) - 5.0, 3.0);
  // The bowl of spirit: glass, half full, the flame shining through.
  let bowl = max(length((q - vec2f(0.0, 126.0)) * vec2f(0.78, 1.0)) - 12.2, q.y - foot);
  if (bowl < px()) {
    let n = (q - vec2f(0.0, 126.0)) * vec2f(0.78, 1.0) / 12.2;
    let r = length(n);
    var g = room_at(p + n * r * r * 12.0) * 0.8;
    let line = 124.0 + 0.4 * n.x * n.x;
    if (q.y > line) { g = g * vec3f(0.62, 0.5, 0.82) + vec3f(0.04, 0.02, 0.09) + FIRE * 0.18 * bell(n.x, 0.1, 0.5) * sat(1.3 - n.y); }
    g += vec3f(0.7, 0.55, 0.6) * 0.5 * bell(q.y, line, 0.35) * (1.0 - r);
    g += SUN * (0.85 * bell(length(n - vec2f(-0.45, -0.42)), 0.0, 0.13) + 0.22 * smoothstep(0.82, 0.97, r) * sat(dot(n, vec2f(-0.7, -0.5)) + 0.3));
    g += FIRE * 0.35 * smoothstep(0.75, 1.0, r) * sat(-n.y);
    g *= 1.0 - 0.45 * smoothstep(0.9, 1.0, r);
    c = mix(c, g, inside(bowl));
  }
  let wick = box(q, vec2f(-1.6, 108.0), vec2f(1.6, 114.0), 0.4);
  c = mix(c, vec3f(0.55, 0.42, 0.3) * (0.5 + 0.5 * noise(q * vec2f(4.0, 1.0))), inside(wick));
  let neck = box(q, vec2f(-5.2, 112.2), vec2f(5.2, 116.4), 0.6);
  c = mix(c, brass((q.x + 5.2) / 10.4, p.y) * (0.8 + 0.3 * step(0.45, fract(q.x * 0.9))), inside(neck));
  // The flame bends over the glass it licks.
  if (q.y > 82.0 && q.y < 113.0) {
    let up = (111.0 - q.y) / 25.0;
    let sway = 0.8 * sin(bench.time * 7.0 + up * 4.0) * up;
    let w = 5.4 * pow(sat(up * 3.0 + 0.12), 0.5) * pow(sat(1.12 - up), 0.75);
    let x = (q.x - sway) / max(w, 0.05);
    let core = exp(-1.7 * x * x) * smoothstep(0.0, 0.1, up) * smoothstep(1.1, 0.75, up);
    let blue = exp(-1.2 * x * x) * bell(up, 0.05, 0.13);
    c += (vec3f(2.4, 1.15, 0.28) * core * smoothstep(0.1, 0.4, up) + vec3f(0.12, 0.25, 0.9) * blue);
  }
  return c;
}
fn tray_at(p: vec2f, under: vec3f) -> vec3f {
  var c = under;
  let q = p - vec2f(bench.ice, 9.0); let top = select(121.0, 101.0, bench.ice < 90.0);
  c *= 1.0 - 0.55 * soft(length((q - vec2f(8.0, 139.5)) * vec2f(0.22, 1.6)) - 7.5, 3.0);
  if (top < 110.0) {
    let block = box(q, vec2f(-22.0, top + 17.0), vec2f(22.0, 139.0), 0.5);
    c = mix(c, wood(q, vec3f(0.12, 0.05, 0.018), vec3f(0.34, 0.17, 0.07), 9.0) * (0.55 + SUN * 0.7 * sat(0.6 - q.x / 40.0)), inside(block));
  }
  // Cloudy blocks of ice, light caught in their edges.
  for (var k = 0; k < 6; k++) {
    let f = f32(k); let middle = vec2f(-20.0 + 8.0 * f, top + 1.5 + 2.6 * hash(vec2f(f, 3.0)));
    let turn = 0.5 * (hash(vec2f(f, 9.0)) - 0.5); let e = q - middle;
    let r = vec2f(e.x * cos(turn) + e.y * sin(turn), e.y * cos(turn) - e.x * sin(turn));
    let d = box(r, vec2f(-5.2, -4.6), vec2f(5.2, 6.0), 1.3);
    if (d < px()) {
      let cloud = noise(r * vec2f(0.5, 0.35) + f * 5.0) * 0.6 + noise(r * 1.3 + f) * 0.4;
      var ice = mix(room_at(p + r * 2.5) * vec3f(0.6, 0.85, 1.0), vec3f(0.42, 0.56, 0.64), 0.3 + 0.35 * cloud);
      ice += vec3f(0.55, 0.62, 0.62) * bell(d, -0.9, 0.5) * sat(0.5 - 0.1 * (r.x + r.y)) + SUN * 0.7 * bell(length(r - vec2f(-3.0, -2.8)), 0.0, 0.9);
      ice += vec3f(0.3) * smoothstep(0.72, 0.8, cloud) * 0.4;
      c = mix(c, ice, inside(d));
    }
  }
  let side = box(q, vec2f(-26.0, top + 3.5), vec2f(26.0, top + 18.0), 3.0);
  let tin = (q.y - top - 3.5) / 14.5;
  var enamel = vec3f(0.56, 0.52, 0.44) * (0.42 + 0.5 * bell(tin, 0.25, 0.4)) * (0.75 + 0.35 * sat(0.6 - q.x / 60.0));
  enamel += SUN * 0.3 * bell(tin, 0.2, 0.06);
  enamel = mix(enamel, vec3f(0.02, 0.05, 0.13) + SUN * 0.3 * bell(tin, 0.03, 0.04), inside(abs(q.y - top - 4.4) - 1.0));
  return mix(c, enamel, inside(side));
}
fn matches_at(p: vec2f, under: vec3f) -> vec3f {
  let q = p - vec2f(100.0, 145.0);
  var c = under * (1.0 - 0.55 * soft(length((q - vec2f(4.0, 6.0)) * vec2f(0.4, 1.6)) - 4.5, 2.5));
  let d = box(q, vec2f(-10.0, -4.0), vec2f(10.0, 5.5), 0.3);
  var card = mix(vec3f(0.5, 0.08, 0.03), vec3f(0.62, 0.46, 0.2), inside(box(q, vec2f(-7.0, -2.4), vec2f(7.0, 1.6), 0.4)));
  card = mix(card, vec3f(0.5, 0.08, 0.03), inside(length(q - vec2f(0.0, -0.4)) - 1.3));
  card = mix(card, vec3f(0.07, 0.035, 0.025), step(2.8, q.y));
  c = mix(c, card * (0.5 + 0.9 * SUN * sat(0.75 - q.x / 30.0)), inside(d));
  let stick = segment(q, vec2f(-19.0, 7.5), vec2f(-33.0, 5.0));
  c *= 1.0 - 0.4 * soft(segment(q - vec2f(0.6, 0.9), vec2f(-19.0, 7.5), vec2f(-33.0, 5.0)) - 0.4, 0.6);
  c = mix(c, vec3f(0.62, 0.42, 0.2), inside(stick - 0.5));
  return mix(c, vec3f(0.42, 0.04, 0.02), inside(length((q - vec2f(-33.0, 5.0)) * vec2f(0.7, 1.0)) - 0.85));
}

// Ice flowers on the glass over the ice: ferns that grow up from its lower edge, over a breath of white.
fn frost_at(p: vec2f, low: f32, under: vec3f) -> vec3f {
  let up = low - p.y; let q = p.x - bench.ice;
  if (up > 20.0 || abs(q) > 42.0) { return under; }
  var ink = 0.0;
  for (var k = 0; k < 9; k++) {
    let f = f32(k); let tall = bench.frost * (8.0 + 9.0 * hash(vec2f(f, 1.0))) * (1.0 - 0.09 * abs(f - 4.0));
    let bend = 1.3 * (hash(vec2f(f, 2.0)) - 0.5);
    let x = q - (f - 4.0) * 7.6 - 3.0 * (hash(vec2f(f, 4.0)) - 0.5) - bend * up * (0.35 + 0.075 * up);
    let left = tall - up;
    if (left < 0.0) { continue; }
    let side = abs(x); let wide = 0.75 * left * smoothstep(-2.0, 6.0, up) * (0.6 + 0.6 * noise(vec2f(up * 0.9, f * 9.0 + sign(x))));
    let fade = smoothstep(0.0, 2.0, left);
    // The stem, its needles at a slant, and finer ones on those.
    ink = max(ink, fade * 0.8 * bell(side, 0.0, 0.2));
    let v = up - 0.8 * side + 0.02 * side * side + 0.35 * f;
    let needle = abs(fract(v / 1.5) - 0.5) * 1.5;
    ink = max(ink, fade * 0.8 * bell(needle, 0.0, 0.14) * smoothstep(wide, 0.55 * wide, side));
    let w = side - 0.35 * up; let fine = abs(fract(w / 0.7) - 0.5) * 0.7;
    ink = max(ink, fade * 0.35 * bell(fine, 0.0, 0.12) * bell(needle, 0.0, 0.38) * smoothstep(0.8 * wide, 0.4 * wide, side));
  }
  let breath = bench.frost * 0.4 * exp(-up / 4.0) * smoothstep(40.0, 18.0, abs(q)) * (0.7 + 0.5 * noise(p * 0.5));
  return mix(under, vec3f(0.62, 0.72, 0.78), sat(0.62 * ink + breath));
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
  c *= 1.0 - 0.5 * soft(length((p - vec2f(66.0, 150.0)) * vec2f(0.09, 1.0)) - 7.5, 4.0) * step(TABLE, p.y);

  // Stands: turned mahogany under the closed end and under the collar.
  for (var k = 0; k < 2; k++) {
    let x = select(-5.0, mouth + 1.0, k == 1); let q = p - vec2f(x, 9.0);
    let turned = 4.2 + 1.7 * bell(q.y, 109.0, 2.2) + 1.2 * bell(q.y, 128.0, 2.0) - 1.2 * bell(q.y, 118.0, 6.0);
    let post = max(abs(q.x) - turned, max(97.0 - q.y, q.y - 134.0));
    let t = (q.x / turned + 1.0) * 0.5;
    let grain = wood(q.yx * vec2f(1.0, 0.7), vec3f(0.12, 0.03, 0.012), vec3f(0.42, 0.13, 0.045), 2.0 + f32(k));
    c = mix(c, grain * (0.16 + 0.85 * bell(t, 0.28, 0.25)) + SUN * 0.45 * bell(t, 0.24, 0.05) + FIRE * 0.25 * lamp_light(p) * select(sat(t - 0.5), sat(0.6 - t), k == 1), inside(post));
    let foot = box(q, vec2f(-13.0, 133.0), vec2f(13.0, 139.5), 1.5);
    let ft = (q.y - 133.0) / 6.5;
    c = mix(c, wood(q, vec3f(0.12, 0.03, 0.012), vec3f(0.4, 0.13, 0.045), 5.0) * (0.35 + 0.5 * bell(ft, 0.35, 0.3)) + SUN * 0.4 * bell(ft, 0.16, 0.08), inside(foot));
  }
  c = tray_at(p, c);
  c = matches_at(p, c);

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
      g = mix(g, vec3f(0.36, 0.33, 0.27) * (0.35 + 0.9 * SUN * beam) + FIRE * 1.9 * lamp_light(p), 0.55 * veil);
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
        water += FIRE * (1.6 * lean * sat(out.y)) * lamp_light(p) * 1.5;
        g = mix(g, water, body);
      }
    }
    // Behind the piston only air.
    c = mix(c, g, inside(within));
  }
  // The rod.
  let rd = box(p, vec2f(face + bench.thick - 1.0, middle - rod), vec2f(rod_end, middle + rod), 0.2);
  c = mix(c, steel((p.y - middle + rod) / (2.0 * rod), p.x), inside(rd));
  // The piston: brass with leather rings.
  let plug = box(p, vec2f(face, top + 0.2), vec2f(face + bench.thick, low - 0.2), 0.7);
  if (plug < px()) {
    let t = (p.y - top) / (low - top); let u = p.x - face;
    var m = brass(t, p.x * 5.0) * 0.9 + FIRE * 0.3 * lamp_light(p);
    let ring = min(abs(u - 3.2), abs(u - 6.8)) - 0.95;
    let leather = vec3f(0.13, 0.055, 0.022) * (0.3 + 1.1 * bell(t, 0.27, 0.2)) * (0.8 + 0.4 * noise(p * vec2f(1.0, 2.0)));
    m = mix(m, leather, inside(ring));
    m *= 1.0 - 0.5 * bell(ring, 0.25, 0.25);
    m += SUN * 0.35 * bell(u, 0.35, 0.3) * bell(t, 0.3, 0.35);
    c = mix(c, m, inside(plug));
  }
  // The glass itself: thick walls above and below, long lights along it.
  let above = p.y < middle; let into = select(p.y - low, top - p.y, above) / wall;
  if (into > -0.05 && into < 1.05 && p.x > -6.0 && p.x < mouth + 2.0) {
    var g = room_at(p + vec2f(0.0, select(9.0, -9.0, above))) * vec3f(0.62, 0.72, 0.66) + vec3f(0.01, 0.022, 0.018);
    g += SUN * select(0.5, 1.0, above) * (0.75 * bell(into, 0.78, 0.09) + 0.28 * bell(into, 0.1, 0.07)) * (0.55 + 0.45 * noise(vec2f(p.x * 0.03, 2.0)));
    g += FIRE * 2.2 * lamp_light(p) * bell(into, 0.45, 0.4);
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
  // Brass ends.
  for (var k = 0; k < 2; k++) {
    let from_ = select(vec2f(-shell - 8.5, top - wall - 2.5), vec2f(mouth - 1.0, top - wall - 2.5), k == 1);
    let to = select(vec2f(-shell, low + wall + 2.5), vec2f(mouth + 5.0, low + wall + 2.5), k == 1);
    let t = (p.y - from_.y) / (to.y - from_.y); let d = box(p, from_, to, 1.6);
    let hole = select(1e5, abs(p.y - middle) - rod - 0.5, k == 1);
    var m = brass(t, p.x * 5.0) + FIRE * 0.35 * lamp_light(p);
    let u = (p.x - from_.x) / (to.x - from_.x);
    m *= 0.72 + 0.5 * bell(u, 0.25, 0.25) - 0.45 * bell(u, 0.62, 0.05);
    m += SUN * 0.3 * bell(u, 0.08, 0.05) * bell(t, 0.3, 0.35);
    c = mix(c, m, inside(d) * (1.0 - inside(hole)));
  }
  c = gauge_at(p, c);
  c = lamp_at(p, c);

  // The handle: turned beech, worn smooth.
  let q = p - vec2f(rod_end, middle);
  let half_ = 15.0 - 0.0 * q.x;
  let round_ = 4.6 + 0.9 * bell(q.y, 0.0, 6.0) - 0.7 * bell(abs(q.y), 9.0, 2.5);
  let grip = select(abs(q.x - 4.5) - round_, length(vec2f(q.x - 4.5, abs(q.y) - half_ + round_)) - round_, abs(q.y) > half_ - round_);
  let t = sat((q.x - 4.5 + round_) / (2.0 * round_));
  c *= 1.0 - 0.4 * soft(box(q - vec2f(9.0, 13.0), vec2f(0.0, -15.0), vec2f(9.0, 15.0), 4.0), 5.0) * (1.0 - inside(grip));
  let beech = wood(q.yx * vec2f(1.6, 1.5), vec3f(0.34, 0.13, 0.035), vec3f(0.78, 0.42, 0.16), 3.0);
  c = mix(c, beech * (0.22 + 1.05 * bell(t, 0.3, 0.3)) + SUN * 0.5 * bell(t, 0.25, 0.055) * bell(q.y, -2.0, 11.0), inside(grip));
  let ferrule = box(q, vec2f(-4.0, -4.0), vec2f(0.6, 4.0), 0.5);
  c = mix(c, brass((q.y + 4.0) / 8.0, p.x), inside(ferrule));

  // Dust in the window's light.
  let air = p + vec2f(0.7 * bench.time, 0.35 * bench.time);
  let cell = floor(air / 9.0); let mote = (cell + 0.2 + 0.6 * vec2f(hash(cell), hash(cell + 31.0))) * 9.0;
  let glow = bell(length(air - mote), 0.0, 0.22 + 0.3 * hash(cell + 3.0)) * step(0.72, hash(cell + 8.0));
  c += SUN * 0.22 * glow * smoothstep(0.0, 1.0, sunlit(p * vec2f(1.0, 1.0) + vec2f(-14.0, 12.0)));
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
  let c = base * (0.4 + 0.75 * lit) + vec3f(1.0, 0.95, 0.85) * 0.7 * pow(lit, 20.0) + FIRE * lamp_light(p) * sat(0.4 + n.y);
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
