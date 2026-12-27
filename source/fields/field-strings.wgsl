// Two strings on a cello that lies on a table (runtime/field-strings.ts). Metres from the middle of the picture, y up; the
// light comes from the upper left. Colours are mixed as the eye sees them and leave through `light_of`.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the middle
  bow: vec2f, on: f32, peg: f32, // the bow's middle, the string it lies on or -1; how far the upper string's peg is turned
  pull: vec2f, pulls: f32, finger: f32, // where a hand pulls, and whether; where a finger lies across, or -9
}
@group(0) @binding(0) var<uniform> view: View;
/** By point from the nut to the bridge: metres aside of both strings, then how far they swing there. */
@group(0) @binding(1) var<storage, read> line: array<vec4f>;
/** Metres to the rim of the body and to its sound holes, and how high its top stands (model/cello.ts). */
@group(0) @binding(2) var<storage, read> map: array<vec4f>;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
/** Metres a pixel is wide. */
fn pixel() -> f32 { return 1.0 / length(view.across); }
/** How much of a pixel lies inside, from the metres to the rim. */
fn inside(rim: f32) -> f32 { return clamp(0.5 - rim / pixel(), 0.0, 1.0); }
fn soft(rim: f32, blur: f32) -> f32 { return 1.0 - smoothstep(-blur, blur, rim); }
fn box(p: vec2f, half: vec2f) -> f32 {
  let d = abs(p) - half;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
fn capsule(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}

fn mapped(p: vec2f) -> vec3f {
  let q = vec2f((p.x - MAP_X) / MAP_CELL, abs(p.y) / MAP_CELL);
  let held = clamp(q, vec2f(0.0), vec2f(MAP) - 1.001);
  let i = vec2i(held);
  let f = held - vec2f(i);
  let k = i.y * MAP.x + i.x;
  let d = mix(mix(map[k], map[k + 1], f.x), mix(map[k + MAP.x], map[k + MAP.x + 1], f.x), f.y);
  return vec3f(d.xy + length(q - held) * MAP_CELL, d.z);
}
/** The fingerboard's rim. */
fn board(p: vec2f) -> f32 {
  let half = 0.047 + 0.012 * (p.x - NUT) / 0.55;
  return max(abs(p.y) - half, box(p - vec2f(NUT + 0.272, 0.0), vec2f(0.272, 0.1)));
}
fn tailpiece(p: vec2f) -> f32 {
  let half = 0.031 + 0.10 * (p.x - 0.425) * step(0.425, p.x) * 0.9;
  return max(abs(p.y) - half, box(p - vec2f(0.53, 0.0), vec2f(0.108, 0.2)));
}
fn pegbox(p: vec2f) -> f32 {
  let half = mix(0.022, 0.049, smoothstep(-0.66, NUT, p.x));
  // It ends in the scroll.
  return min(max(abs(p.y) - half, max(p.x - NUT, -0.68 - p.x)), length(p - vec2f(-0.685, 0.0)) - 0.036);
}
/** Ebony: black with a brown breath and a soft sheen along its middle. */
fn ebony(p: vec2f, half: f32, round: f32) -> vec3f {
  let grain = noise(p * vec2f(14.0, 900.0)) * 0.5 + noise(p * vec2f(40.0, 300.0)) * 0.5;
  let v = p.y / half;
  let sheen = exp(-pow((v - 0.42) / 0.3, 2.0)) * round;
  return vec3f(0.115, 0.095, 0.088) * (0.75 + 0.5 * grain) + vec3f(0.15, 0.145, 0.15) * sheen * (0.8 + 0.4 * grain);
}
/** Spruce under varnish, with the arch of the top lit from the upper left. */
fn top(p: vec2f, d: vec3f) -> vec3f {
  let e = 0.004;
  let right = mapped(p + vec2f(e, 0.0));
  let left = mapped(p - vec2f(e, 0.0));
  let above = mapped(p + vec2f(0.0, e));
  let under = mapped(p - vec2f(0.0, e));
  let slope = vec2f(right.x - left.x, above.x - under.x) / (2.0 * e);
  let deep = -d.x;
  let normal = normalize(vec3f(-2.2 * vec2f(right.z - left.z, above.z - under.z) / (2.0 * e), 1.0));
  let light = normalize(vec3f(-0.45, 0.62, 0.72));
  let lit = max(0.0, dot(normal, light));
  // Year rings run along the strings, closer near the middle joint.
  let bent = p.y + 0.0011 * sin(p.x * 9.0 + 2.0) + 0.0007 * noise(vec2f(p.x * 14.0, p.y * 40.0));
  let far = abs(bent);
  let ring = pow(0.5 + 0.5 * sin(6.2832 * (far * 330.0 + 12.0 * far * far * 60.0 + 1.6 * noise(vec2f(far * 160.0, 3.0)))), 3.0);
  let fine = clamp(0.0022 / pixel() - 1.0, 0.0, 1.0);
  let silk = noise(vec2f(p.x * 90.0, p.y * 1100.0));
  var c = mix(vec3f(0.80, 0.42, 0.155), vec3f(0.60, 0.255, 0.085), smoothstep(0.075, 0.0, deep));
  c = mix(c, vec3f(0.86, 0.50, 0.20), 0.5 * smoothstep(0.05, 0.12, deep));
  c *= 0.93 + 0.14 * noise(p * vec2f(5.0, 26.0));
  c *= 1.0 - 0.20 * ring * fine - 0.05 * silk;
  c *= 0.42 + 0.80 * lit;
  let shine = pow(max(0.0, dot(normalize(light + vec3f(0.0, 0.0, 1.0)), normal)), 90.0);
  c += vec3f(1.0, 0.86, 0.66) * 0.22 * shine;
  // A window lies on the varnish.
  let glass = soft(box((p - vec2f(0.46, 0.118)) * mat2x2f(0.98, 0.2, -0.2, 0.98), vec2f(0.075, 0.018)), 0.02);
  c += vec3f(0.95, 0.9, 0.85) * 0.09 * glass;
  // Two black lines with a light one between are let into the rim.
  let purfling = abs(deep - 0.0062);
  c = mix(c, vec3f(0.12, 0.07, 0.05), 0.85 * inside(purfling - 0.0013));
  c = mix(c, vec3f(0.80, 0.60, 0.36), 0.8 * inside(purfling - 0.00045));
  c *= 1.0 - 0.45 * smoothstep(0.0035, 0.0, deep);
  c += vec3f(0.55, 0.32, 0.15) * smoothstep(0.0016, 0.0, abs(deep - 0.0022)) * max(0.0, dot(slope, light.xy)) * 0.7;
  return c;
}
/** A planed table of dark oak. */
fn table(p: vec2f) -> vec3f {
  let plank = floor((p.y + 0.052) / 0.17);
  let into = fract((p.y + 0.052) / 0.17);
  let q = p + vec2f(plank * 0.37, plank * 1.3);
  let wave = noise(q * vec2f(2.2, 11.0));
  let grain = noise(vec2f(q.x * 7.0, q.y * 210.0 + 9.0 * wave)) * 0.6 + noise(vec2f(q.x * 30.0, q.y * 620.0)) * 0.4;
  var c = mix(vec3f(0.150, 0.125, 0.120), vec3f(0.250, 0.200, 0.175), grain * (0.55 + 0.45 * wave));
  c *= 0.85 + 0.3 * hash(vec2f(plank, 5.0));
  c *= 1.0 - 0.75 * smoothstep(0.010, 0.0, min(into, 1.0 - into));
  return c * (1.12 - 0.85 * smoothstep(0.1, 0.95, length((p - vec2f(-0.1, 0.12)) * vec2f(0.8, 1.15))));
}
/** Where a string runs at `x`, metres on the table, with its slope. */
struct Run { y: f32, slope: f32, reach: f32, }
fn run(k: u32, x: f32) -> Run {
  let home = select(LOW, HIGH, k == 1u);
  if (x < NUT) {
    // To its peg.
    let peg = select(-0.545, -0.475, k == 1u);
    let t = clamp((NUT - x) / (NUT - peg), 0.0, 1.0);
    return Run(mix(home, 0.3 * home, t), select(0.0, home * 0.7 / (NUT - peg), x > peg), 0.0);
  }
  if (x > BRIDGE) {
    let t = clamp((x - BRIDGE) / (0.435 - BRIDGE), 0.0, 1.0);
    return Run(mix(home, 0.62 * home, t), -0.38 * home / (0.435 - BRIDGE), 0.0);
  }
  let at = clamp((x - NUT) / (BRIDGE - NUT), 0.0, 1.0) * f32(POINTS - 1u);
  let i = min(u32(at), POINTS - 2u);
  let a = line[i];
  let b = line[i + 1u];
  let f = at - f32(i);
  let each = (BRIDGE - NUT) / f32(POINTS - 1u);
  return Run(home + WIDE * mix(a[k], b[k], f), WIDE * (b[k] - a[k]) / each, WIDE * mix(a[k + 2u], b[k + 2u], f));
}
fn string_ends(k: u32) -> vec2f { return vec2f(select(-0.545, -0.475, k == 1u), 0.435); }
fn to_string(k: u32, p: vec2f) -> f32 {
  let r = run(k, p.x);
  let ends = string_ends(k);
  return max(abs(p.y - r.y) / sqrt(1.0 + r.slope * r.slope), max(ends.x - p.x, p.x - ends.y));
}
/** The bow seen from above: metres to its hair, stick, frog and tip, from its middle. */
struct Bow { hair: f32, stick: f32, frog: f32, tip: f32, }
fn bow_at(p: vec2f) -> Bow {
  let q = p - view.bow;
  let bend = 0.0165 - 0.006 * (1.0 - pow(q.y / HAIR, 2.0));
  let thick = 0.0046 - 0.0011 * (q.y / HAIR);
  return Bow(
    box(q, vec2f(0.0062, HAIR)),
    max(abs(q.x - bend) - thick, abs(q.y + 0.017) - HAIR - 0.045),
    box(q - vec2f(0.0065, -HAIR - 0.004), vec2f(0.0125, 0.026)) - 0.002,
    box(q - vec2f(0.0065, HAIR + 0.008), vec2f(0.0115, 0.012)) - 0.002);
}
fn bow_shadow(p: vec2f, blur: f32) -> f32 {
  let b = bow_at(p);
  return max(0.8 * soft(b.hair, blur), max(soft(b.stick, blur), max(soft(b.frog, blur), soft(b.tip, blur))));
}
fn peg(p: vec2f, c: vec3f, x: f32, side: f32, turned: f32) -> vec3f {
  let q = vec2f(p.x - x, p.y * side);
  var o = c;
  let shaft = box(q - vec2f(0.0, 0.03), vec2f(0.0052, 0.055));
  // The flat head shows its face or its edge.
  let face = 0.007 + 0.013 * abs(cos(turned));
  let head = length((q - vec2f(0.0, 0.102)) * vec2f(0.021 / face, 1.0)) - 0.021;
  let rim = min(shaft, head * face / 0.021);
  o *= 1.0 - 0.5 * soft(min(box(q - vec2f(0.007, 0.03 - 0.012 * side), vec2f(0.0052, 0.055)), length((q - vec2f(0.007, 0.102 - 0.012 * side)) * vec2f(0.021 / face, 1.0)) - 0.021), 0.008);
  let round = clamp(q.x / select(0.0052, face, head < shaft), -1.0, 1.0);
  let lit = 0.35 + 0.65 * exp(-pow((round + 0.4) / 0.35, 2.0));
  o = mix(o, vec3f(0.30, 0.165, 0.10) * (0.5 + lit), inside(rim));
  return mix(o, vec3f(0.95, 0.90, 0.80), 0.9 * inside(length(q - vec2f(0.0, 0.102)) - 0.0035 * abs(cos(turned))));
}

@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let d = mapped(p);
  let neck = pegbox(p);
  let wood = board(p);
  let tail = tailpiece(p);
  // The table, dark under the body.
  let below = p + vec2f(-0.016, 0.026);
  var c = table(p);
  c *= 1.0 - 0.72 * max(soft(mapped(below).x, 0.035), 0.8 * max(soft(board(below), 0.022), soft(pegbox(below), 0.022)));
  // Ribs that show under the rim, then the top.
  c = mix(c, vec3f(0.30, 0.13, 0.055), inside(mapped(p + vec2f(-0.003, 0.006)).x));
  let body = inside(d.x);
  if (body > 0.0) {
    var t = top(p, d);
    t = mix(t, vec3f(0.045, 0.022, 0.016), inside(d.y));
    t += vec3f(0.42, 0.22, 0.10) * (1.0 - inside(d.y)) * smoothstep(0.0016, 0.0, d.y) * step(0.0, p.y - 0.0) * 0.5;
    // What stands on it throws its shadow to the lower right.
    let s = p + vec2f(-0.012, 0.018);
    var dark = 0.62 * soft(board(s), 0.010);
    dark = max(dark, 0.55 * soft(tailpiece(s), 0.009));
    dark = max(dark, 0.62 * soft(box(p - vec2f(BRIDGE + 0.014, -0.012), vec2f(0.014, 0.053)), 0.010));
    t *= 1.0 - dark;
    c = mix(c, t, body);
  }
  // Head and fingerboard.
  if (neck < 0.01) {
    var t = vec3f(0.55, 0.255, 0.095) * (0.72 + 0.35 * noise(p * vec2f(60.0, 14.0))) * (0.62 + 0.55 * smoothstep(-0.05, 0.04, p.y));
    t = mix(t, vec3f(0.05, 0.03, 0.025), inside(box(p - vec2f(-0.505, 0.0), vec2f(0.075, 0.019)) - 0.006));
    let curl = p - vec2f(-0.685, 0.0);
    let far = length(curl);
    let turn = fract(far / 0.0145 + atan2(curl.y, curl.x) / 6.2832);
    let groove = smoothstep(0.0, 0.25, turn) * smoothstep(1.0, 0.75, turn);
    t *= mix(1.0, 0.45 + 0.75 * groove, smoothstep(0.037, 0.034, far) * smoothstep(0.004, 0.007, far));
    c = mix(c, t, inside(neck));
  }
  c = peg(p, c, -0.545, -1.0, 0.5);
  c = peg(p, c, -0.475, 1.0, view.peg);
  if (wood < 0.004) {
    let half = 0.047 + 0.012 * (p.x - NUT) / 0.55;
    var t = ebony(p, half, 1.0);
    t += vec3f(0.22, 0.19, 0.17) * smoothstep(0.0022, 0.0, abs(wood + 0.0016)) * step(0.0, p.y);
    // Under a finger, mother of pearl marks the places that then stand still.
    if (view.finger > -1.0) {
      let each = view.finger - NUT;
      let k = clamp(round((p.x - NUT) / each), 1.0, round((BRIDGE - NUT) / each) - 1.0);
      let away = length(p - vec2f(NUT + k * each, 0.0)) - 0.0062;
      let pearl = mix(vec3f(0.80, 0.90, 0.92), vec3f(0.96, 0.86, 0.90), noise(p * 330.0));
      t = mix(t, pearl * (0.82 + 0.25 * noise(p * 900.0)), inside(away));
    }
    c = mix(c, t, inside(wood));
  }
  let nut = box(p - vec2f(NUT, 0.0), vec2f(0.0045, 0.049)) - 0.001;
  c = mix(c, vec3f(0.93, 0.87, 0.74) * (0.78 + 0.25 * smoothstep(0.005, -0.005, p.x - NUT)), inside(nut));
  if (tail < 0.004) {
    var t = ebony(p, 0.045, 1.0);
    t += vec3f(0.30, 0.27, 0.25) * smoothstep(0.002, 0.0, abs(tail + 0.0016)) * step(0.0, p.y);
    c = mix(c, t, inside(tail));
  }
  // The strings' shadows, then how far they swing, then the bridge, then they.
  let on_board = step(wood, 0.0);
  let lift = select(vec2f(-0.010, 0.017), vec2f(-0.004, 0.0065), on_board > 0.5);
  for (var k = 0u; k < 2u; k++) {
    let shade = soft(to_string(k, p + lift) - 0.0012, select(0.0032, 0.0018, on_board > 0.5));
    c *= 1.0 - select(0.42, 0.65, on_board > 0.5) * shade * step(-0.42, p.x);
    let r = run(k, p.x);
    let home = select(LOW, HIGH, k == 1u);
    let away = abs(p.y - home) - r.reach;
    let band = inside(away) * smoothstep(0.0012, 0.005, r.reach);
    let edge = smoothstep(0.0022, 0.0, abs(away)) * smoothstep(0.0012, 0.005, r.reach);
    let glow = select(vec3f(0.55, 0.80, 1.0), vec3f(1.0, 0.86, 0.50), k == 0u);
    c = mix(c, glow, 0.17 * band + 0.30 * edge);
  }
  let saddle = box(p - vec2f(BRIDGE, 0.0), vec2f(0.0058, 0.052)) - 0.0012;
  if (saddle < 0.004) {
    let across = (p.x - BRIDGE) / 0.0065;
    var t = vec3f(0.90, 0.69, 0.42) * (0.80 + 0.22 * noise(p * vec2f(900.0, 60.0)) + 0.16 * noise(p * vec2f(300.0, 25.0)));
    t *= 0.98 - 0.30 * smoothstep(-0.2, 1.0, across);
    c = mix(c, t, inside(saddle));
    c += vec3f(0.25, 0.2, 0.14) * smoothstep(0.0014, 0.0, abs(across + 0.72) * 0.0065) * inside(saddle);
  }
  for (var k = 0u; k < 2u; k++) {
    let r = run(k, p.x);
    let rim = to_string(k, p);
    let thick = max(0.00165, 0.9 * pixel());
    let v = clamp((p.y - r.y) / sqrt(1.0 + r.slope * r.slope) / thick, -1.0, 1.0);
    // Wound with flat steel: a light line along its upper left.
    let wind = 0.88 + 0.12 * sin(p.x * 5200.0) * clamp(0.0012 / pixel() - 1.0, 0.0, 1.0);
    let metal = mix(vec3f(0.34, 0.33, 0.35), vec3f(1.0, 0.97, 0.92), exp(-pow((v - 0.3) / 0.42, 2.0))) * wind;
    c = mix(c, metal, inside(rim - thick));
  }
  for (var k = 0u; k < 2u; k++) {
    let y = 0.62 * select(LOW, HIGH, k == 1u);
    c = mix(c, vec3f(0.80, 0.78, 0.74) * (0.7 + 40.0 * (p.y - y)), inside(length(p - vec2f(0.437, y)) - 0.0052));
  }
  // A finger that lies across both strings, from above.
  if (view.finger > -1.0) {
    let tip = vec2f(view.finger, LOW - 0.006);
    let end = vec2f(view.finger + 0.022, 0.3);
    let fades = 1.0 - smoothstep(0.055, 0.15, p.y);
    let middle = mix(tip.x, end.x, (p.y - tip.y) / (end.y - tip.y));
    let wide = 0.0115 + 0.0022 * smoothstep(LOW, 0.05, p.y);
    let rim = capsule(p, tip, end) - wide;
    c *= 1.0 - 0.55 * fades * soft(capsule(p + vec2f(-0.008, 0.010), tip, end) - wide, 0.008);
    let v = (p.x - middle) / wide;
    var skin = vec3f(0.90, 0.63, 0.49) * (0.70 + 0.42 * exp(-pow((v + 0.28) / 0.62, 2.0)));
    skin = mix(skin, vec3f(0.62, 0.33, 0.26), 0.35 * smoothstep(0.55, 1.0, abs(v)));
    for (var k = 0; k < 2; k++) {
      let crease = p.y - 0.020 - 0.0036 * f32(k) + 5.0 * (p.x - middle) * (p.x - middle);
      skin *= 1.0 - 0.20 * smoothstep(0.0012, 0.0, abs(crease)) * smoothstep(1.0, 0.5, abs(v));
    }
    let q = p - vec2f(middle, LOW + 0.0005);
    let nail = max(length(q * vec2f(1.0, 0.8)) - 0.0083, abs(q.x) - 0.0072);
    skin = mix(skin, vec3f(0.96, 0.74, 0.66) + 0.14 * smoothstep(0.004, -0.004, q.x + 0.3 * q.y), 0.8 * inside(nail));
    c = mix(c, skin, fades * inside(rim));
  }
  // The bow, higher while no string carries it.
  let high = select(vec2f(-0.026, 0.036), vec2f(-0.009, 0.013), view.on >= 0.0);
  c *= 1.0 - select(0.36, 0.55, view.on >= 0.0) * bow_shadow(p + high, select(0.015, 0.006, view.on >= 0.0));
  let bow = bow_at(p);
  let q = p - view.bow;
  let strand = noise(vec2f(q.x * 2600.0, q.y * 9.0));
  c = mix(c, vec3f(0.95, 0.92, 0.83) * (0.74 + 0.30 * strand), 0.96 * inside(bow.hair));
  let round = (q.x - (0.0165 - 0.006 * (1.0 - pow(q.y / HAIR, 2.0)))) / 0.0046;
  let stick = vec3f(0.48, 0.17, 0.075) * (0.45 + 0.35 * noise(vec2f(q.x * 700.0, q.y * 30.0))) + vec3f(0.85, 0.55, 0.38) * 0.75 * exp(-pow((round + 0.35) / 0.28, 2.0));
  c = mix(c, stick, inside(bow.stick));
  // Its grip: silver thread and leather.
  let grip = inside(box(q - vec2f(0.0125, -HAIR + 0.075), vec2f(0.0058, 0.045)));
  c = mix(c, mix(vec3f(0.30), vec3f(0.92, 0.92, 0.95), 0.5 + 0.5 * sin(q.y * 2600.0)) * (0.55 + 0.6 * exp(-pow((round + 0.3) / 0.5, 2.0))), grip);
  c = mix(c, vec3f(0.085, 0.075, 0.075) + 0.16 * smoothstep(0.004, -0.016, q.x) * vec3f(1.0), inside(bow.frog));
  c = mix(c, vec3f(0.88, 0.93, 0.95) * (0.8 + 0.25 * noise(q * 700.0)), inside(length(q - vec2f(0.0065, -HAIR - 0.006)) - 0.0062));
  c = mix(c, vec3f(0.80, 0.80, 0.83) * (0.8 + 0.3 * smoothstep(0.008, -0.008, q.x)), inside(box(q - vec2f(0.001, -HAIR + 0.024), vec2f(0.0085, 0.004))));
  c = mix(c, vec3f(0.93, 0.88, 0.78), inside(bow.tip));
  if (view.on >= 0.0) {
    // Where it holds the string.
    let y = run(u32(view.on), view.bow.x).y;
    c += vec3f(1.0, 0.80, 0.45) * 0.55 * exp(-dot(p - vec2f(view.bow.x, y), p - vec2f(view.bow.x, y)) / 0.00016);
  }
  if (view.pulls > 0.5) {
    let away = length(p - view.pull);
    c = mix(c, vec3f(1.0, 0.95, 0.85), 0.9 * inside(abs(away - 0.0105) - 0.0011));
    c += vec3f(1.0, 0.82, 0.5) * 0.25 * exp(-away * away / 0.0002);
  }
  return vec4f(light_of(c), 1.0);
}
