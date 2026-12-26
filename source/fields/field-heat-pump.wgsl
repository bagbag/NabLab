// A cooling circuit cut open (runtime/field-heat-pump.ts). The machine's own units, y down. Colours are mixed as the eye
// sees them and leave through `light_of`, as the picture is linear.
struct View {
  across: vec2f, down: vec2f, origin: vec2f, raster: vec2f, // pixels: a unit right, a unit down, the machine's corner
  turn: f32, packed: f32, spray: f32, opening: f32, // turns of the piston; how far its gas is squeezed; the valve
  suction: f32, squeezed: f32, discharge: f32, liquid: f32, // °C in the compressor's rooms; share of liquid drawn
  drop: vec2f, flash: f32, supply: f32, // °C behind and before the valve
  kind: f32, circled: f32, tight: f32, crown: f32, // which compressor: rolling, piston, scroll, turbo; the angle its scroll has come to; how much denser the gas leaves; the piston's crown
  flaps: vec2f, apart: vec2f, // the inlet's and the outlet's, 0 shut to 1 open
  fill: vec4f, // how much of the pipes is liquid: from the compressor, to the valve, from the valve, to the compressor
  cells: array<vec4f, CELLS>, // °C, vapour, kW from the air, °C of the metal; the warm coil first
  rise: array<vec4f, RISES>, // how far the heat of each cell has come, 0 to 1
}
struct Grain { at: vec2f, way: vec2f, size: f32, kind: f32, celsius: f32, seen: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> grains: array<Grain>;
@group(0) @binding(2) var<storage, read> levels: array<f32>; // the liquid over each coil's floor, by column

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn over(c: vec3f, a: f32) -> vec4f { return vec4f(light_of(c) * a, a); }
fn square(x: f32) -> f32 { return x * x; }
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
fn placed(at: vec2f) -> vec4f {
  let pixel = view.origin + at.x * view.across + at.y * view.down;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
/** Units a pixel is wide. */
fn pixel() -> f32 { return 1.0 / length(view.across); }
/** How much of a pixel lies inside, for a distance to the edge. */
fn within(d: f32) -> f32 { return clamp(0.5 - d / pixel(), 0.0, 1.0); }
fn box(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
fn heat_colour(celsius: f32) -> vec3f {
  for (var k = 1; k < HEAT_COUNT; k++) {
    if (celsius < HEAT[k].x) {
      return mix(HEAT[k - 1].yzw, HEAT[k].yzw, clamp((celsius - HEAT[k - 1].x) / (HEAT[k].x - HEAT[k - 1].x), 0.0, 1.0));
    }
  }
  return HEAT[HEAT_COUNT - 1].yzw;
}
fn gas_of(celsius: f32) -> vec3f { return mix(vec3f(0.03, 0.045, 0.06), heat_colour(celsius), 0.36); }
fn liquid_of(celsius: f32) -> vec3f { return heat_colour(celsius) * vec3f(0.84, 0.78, 0.82); }
/** Dark metal, lit from the upper left: `d` is the distance to its edge, `n` the way out there. */
fn metal(base: vec3f, d: f32, n: vec2f, wide: f32, p: vec2f) -> vec3f {
  let lit = dot(n, vec2f(-0.45, -0.89));
  let rim = smoothstep(-wide, 0.0, d);
  let brushed = 0.94 + 0.12 * noise(p * vec2f(0.05, 1.3));
  return base * brushed * (1.0 + 0.75 * rim * lit) + 0.20 * pow(max(rim * lit, 0.0), 3.0);
}
const STEEL = vec3f(0.27, 0.315, 0.355);
const DARK = vec3f(0.155, 0.185, 0.215);
fn bolt(p: vec2f, r: f32, under: vec3f) -> vec3f {
  let d = length(p) - r;
  let n = p / max(length(p), 0.001);
  var c = mix(under, under * 0.45, within(length(p - vec2f(0.8, 1.6)) - r - 1.4));
  c = mix(c, metal(vec3f(0.42, 0.47, 0.51), d, n, r * 0.6, p * 7.0), within(d));
  let hex = max(abs(p.x), max(abs(0.5 * p.x + 0.866 * p.y), abs(0.5 * p.x - 0.866 * p.y))) - 0.5 * r;
  return mix(c, vec3f(0.10, 0.12, 0.14), within(hex));
}
fn coil_state(x: f32, coil: i32) -> vec4f {
  let at = clamp((COIL.y - x) / (COIL.y - COIL.x) * PIECES - 0.5, 0.0, PIECES - 1.0);
  let k = min(i32(at), i32(PIECES) - 2);
  let first = k + coil * i32(PIECES);
  return mix(view.cells[first], view.cells[first + 1], at - f32(k));
}
fn level_at(x: f32, coil: i32) -> f32 {
  let at = clamp((x - COIL.x) / (COIL.y - COIL.x) * f32(COLUMNS) - 0.5, 0.0, f32(COLUMNS) - 1.0);
  let k = min(i32(at), COLUMNS - 2);
  let first = coil * COLUMNS + k;
  return mix(levels[first], levels[first + 1], smoothstep(0.0, 1.0, at - f32(k)));
}
/** How far out of the pipes' middle line on one side of the loop. */
fn loop_edge(p: vec2f, left: bool) -> f32 {
  return box(p - vec2f(select(PORT - 400.0, VALVE.x + 400.0, left), 500.0), vec2f(400.0, COLD - 500.0), PIPE.z);
}

struct Sheet { @builtin(position) at: vec4f, @location(0) p: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.down.y - view.across.y * view.down.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.down.y - away.y * view.down.x, away.y * view.across.x - away.x * view.across.y) / area);
}
/** A dark wall, a little warm above and cold below. */
@fragment fn sheet_fragment(s: Sheet) -> @location(0) vec4f {
  let p = s.p;
  let away = (p - vec2f(800.0, 500.0)) / vec2f(1500.0, 950.0);
  var c = mix(vec3f(0.115, 0.14, 0.175), vec3f(0.045, 0.06, 0.085), smoothstep(0.1, 1.0, length(away)));
  let side = vec2f((p.x - 785.0) / 900.0, 0.0);
  let warm = exp(-dot(side, side) * 2.0 - square((p.y - 110.0) / 190.0));
  let cold = exp(-dot(side, side) * 2.0 - square((p.y - 890.0) / 190.0));
  c += warm * vec3f(0.13, 0.055, 0.01) + cold * vec3f(0.0, 0.045, 0.115);
  c += (hash(s.at.xy) - 0.5) * 0.012;
  // The shadow the machine throws on it.
  let q = p - vec2f(8.0, 20.0);
  let coils = min(box(q - vec2f(785.0, WARM), vec2f(556.0, 104.0), 20.0), box(q - vec2f(785.0, COLD), vec2f(556.0, 104.0), 20.0));
  let round = min(length(q - COMPRESSOR) - 134.0, box(q - VALVE, vec2f(64.0, 64.0), 14.0));
  let tubes = min(abs(box(q - vec2f(VALVE.x + 400.0, 500.0), vec2f(400.0, COLD - 500.0), 46.0)) - 28.0 + 1000.0 * step(COIL.x, q.x),
    abs(box(q - vec2f(PORT - 400.0, 500.0), vec2f(400.0, COLD - 500.0), 46.0)) - 28.0 + 1000.0 * step(q.x, COIL.y));
  c *= 1.0 - 0.5 * smoothstep(26.0, -22.0, min(min(coils, round), tubes));
  return vec4f(light_of(c), 1.0);
}

struct Part { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) which: u32, }
fn corner(k: u32) -> vec2f { return vec2f(f32(k & 1u), f32(k >> 1u)); }
fn quad(k: u32, low: vec2f, high: vec2f, which: u32) -> Part {
  let p = mix(low, high, corner(k));
  return Part(placed(p), p, which);
}

@vertex fn pipe_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  return quad(k, vec2f(select(COIL.y - 4.0, VALVE.x - 50.0, i == 0u), WARM - 50.0), vec2f(select(PORT + 50.0, COIL.x + 4.0, i == 0u), COLD + 50.0), i);
}
@fragment fn pipe_fragment(s: Part) -> @location(0) vec4f {
  let left = s.which == 0u;
  let middle = vec2f(select(PORT - 400.0, VALVE.x + 400.0, left), 500.0);
  let round = vec2f(400.0, COLD - 500.0);
  let q = s.p - middle;
  let d = box(q, round, PIPE.z);
  // Which way out of the bend is, for its light.
  let e = 0.5;
  let n = normalize(vec2f(box(q + vec2f(e, 0.0), round, PIPE.z) - d, box(q + vec2f(0.0, e), round, PIPE.z) - d) + 1e-5);
  let upper = s.p.y < 500.0;
  let half = select(PIPE.y, PIPE.x, upper);
  let away = abs(d);
  let collar = min(abs(s.p.y - 345.0), abs(s.p.y - 655.0)) - 11.0;
  let outer = half + 10.0 + select(0.0, 6.0, collar < 0.0);
  let cover = within(away - outer);
  var c = metal(STEEL, away - outer, n * sign(d), 9.0, s.p.yx);
  if (collar < 0.0) { c = c * 1.15 - 0.10 * within(abs(collar + 11.0) - 1.0); }
  // Inside: what streams there.
  let inside = within(away - half);
  let celsius = select(select(view.suction, view.discharge, upper), select(view.flash, view.supply, upper), left);
  let fill = select(select(view.fill.w, view.fill.x, upper), select(view.fill.z, view.fill.y, upper), left);
  var stuff = mix(gas_of(celsius), liquid_of(celsius), fill);
  let t = d / half;
  stuff *= 1.0 - 0.55 * t * t * t * t;
  stuff += 0.16 * exp(-square((dot(n, vec2f(-0.6, -0.8)) * t - 0.55) / 0.16));
  c = mix(c, stuff, inside);
  c *= 1.0 - 0.55 * within(abs(away - half) - 1.1);
  return over(c, cover);
}

@vertex fn coil_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  let y = select(COLD, WARM, i == 0u);
  return quad(k, vec2f(COIL.x - 34.0, y - 116.0), vec2f(COIL.y + 34.0, y + 116.0), i);
}
@fragment fn coil_fragment(s: Part) -> @location(0) vec4f {
  let cold = s.which == 1u;
  let p = s.p - vec2f(0.5 * (COIL.x + COIL.y), select(WARM, COLD, cold));
  let state = coil_state(s.p.x, i32(s.which));
  let long = 0.5 * (COIL.y - COIL.x);
  var c = vec3f(0.0);
  var a = 0.0;
  // Fins, which carry the heat between the air and the pipe.
  let spacing = 21.0;
  let f = (fract(p.x / spacing) - 0.5) * spacing;
  let fin = box(vec2f(f, abs(p.y) - HALF - WALL - 0.5 * FIN + 6.0), vec2f(4.0, 0.5 * FIN + 6.0), 2.0);
  if (abs(p.x) < long - 17.0) {
    a = within(fin);
    c = STEEL * (0.62 + 0.55 * smoothstep(4.0, -4.0, f));
    let warmth = clamp(abs(state.z) * 5.0, 0.0, 1.0);
    c = mix(c, heat_colour(state.w) * (0.55 + 0.3 * smoothstep(4.0, -4.0, f)), 0.42 * warmth);
    // Frost where the metal is below 0 °C.
    let frost = select(0.0, smoothstep(0.0, -7.0, state.w), cold);
    c = mix(c, vec3f(0.80, 0.90, 0.97) * (0.72 + 0.4 * noise(s.p * 0.35)), frost * smoothstep(0.25, 0.7, noise(s.p * 0.16) + 0.35 * frost));
    c *= 0.72 + 0.28 * smoothstep(0.0, FIN, abs(p.y) - HALF - WALL);
  }
  // The pipe's wall.
  let outer = box(p, vec2f(long + 10.0, HALF + WALL), 18.0);
  let wall_n = normalize(vec2f(select(0.0, sign(p.x), abs(p.x) > long - 6.0), sign(p.y)));
  let wall = metal(STEEL * 1.05, outer, wall_n, 10.0, s.p);
  c = mix(c, wall, within(outer));
  a = max(a, within(outer));
  let inner = box(p, vec2f(long, HALF), 10.0);
  if (inner < 1.0) {
    let height = level_at(s.p.x, i32(s.which));
    let t = p.y / HALF;
    var stuff = gas_of(state.x) * (1.12 - 0.5 * t * t);
    let depth = p.y - HALF + height;
    var liquid = liquid_of(state.x) * (0.94 - 0.42 * smoothstep(0.0, 90.0, depth));
    liquid += 0.10 * exp(-max(depth, 0.0) / 7.0);
    // Light from above, which its waves gather and spread.
    let spot = s.p.x + 0.35 * depth;
    let bent = level_at(spot - 24.0, i32(s.which)) - 2.0 * level_at(spot, i32(s.which)) + level_at(spot + 24.0, i32(s.which));
    liquid *= 1.0 + clamp(-0.03 * bent, -0.06, 0.14) * exp(-max(depth, 0.0) / 45.0);
    let there = smoothstep(0.4, 3.0, height);
    stuff = mix(stuff, liquid, within(-depth) * there);
    // Its surface, unless the pipe is full.
    stuff = mix(stuff, mix(heat_colour(state.x), vec3f(1.0), 0.55), 0.8 * within(abs(depth) - 1.3) * there * step(height, 2.0 * HALF - 1.5));
    stuff *= 0.72 + 0.28 * smoothstep(0.0, 14.0, -inner);
    c = mix(c, stuff, within(inner));
  }
  c *= 1.0 - 0.6 * within(abs(inner) - 1.2);
  return over(c, a);
}
/** What lies in front of the propane in a coil: the light on its glass, and the flanges with their bolts at its ends. */
@fragment fn glass_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p - vec2f(0.5 * (COIL.x + COIL.y), select(WARM, COLD, s.which == 1u));
  let long = 0.5 * (COIL.y - COIL.x);
  let ends = vec2f(abs(p.x) - long - 9.0, p.y);
  let flange = box(ends, vec2f(15.0, HALF + WALL + 14.0), 5.0);
  if (flange < 1.0) {
    var plate = metal(STEEL * 1.12, flange, normalize(vec2f(sign(p.x) * step(abs(p.y), HALF + WALL + 8.0), sign(p.y) * step(HALF + WALL + 6.0, abs(p.y))) + 1e-4), 5.0, s.p.yx);
    plate = bolt(vec2f(ends.x, abs(p.y) - HALF - 8.0), 6.5, plate);
    plate = bolt(vec2f(ends.x, abs(p.y) - 44.0), 6.5, plate);
    return over(plate, within(flange));
  }
  let inner = box(p, vec2f(long - 5.0, HALF - 4.0), 8.0);
  let t = p.y / HALF;
  let shine = 0.15 * exp(-square((t + 0.72) / 0.085)) + 0.05 * smoothstep(-0.2, -0.85, t) + 0.05 * exp(-square((t - 0.86) / 0.06));
  return vec4f(vec3f(1.0), 0.0) * shine * within(inner) * (0.75 + 0.25 * sin(s.p.x * 0.006 + 1.0));
}

@vertex fn valve_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, VALVE - vec2f(146.0, 90.0), VALVE + vec2f(80.0, 90.0), 0u);
}
@fragment fn valve_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p - VALVE;
  let open = sqrt(view.opening);
  var c = vec3f(0.0);
  var a = 0.0;
  // Stem and wheel, which turns seen from its edge.
  let stem = abs(p.y) - 7.0;
  let shift = 30.0 * open;
  if (p.x > -88.0 - shift && p.x < -40.0) {
    c = vec3f(0.52, 0.57, 0.61) * (0.55 + 0.6 * sqrt(max(0.0, 1.0 - p.y * p.y / 49.0))) * (0.86 + 0.14 * cos((p.x + shift + p.y * 0.35) * 1.5));
    a = within(stem);
  }
  let w = p + vec2f(92.0 + shift, 0.0);
  let wheel = box(w, vec2f(17.0, 48.0), 7.0);
  let round = sqrt(max(0.02, 1.0 - square(p.y / 49.0)));
  let angle = asin(clamp(p.y / 49.0, -1.0, 1.0)) + 7.0 * log2(max(view.opening, 0.01));
  let ridge = 0.5 + 0.5 * cos(angle * 14.0);
  let brass = mix(vec3f(0.40, 0.28, 0.13), vec3f(0.93, 0.72, 0.38), 0.25 + 0.6 * ridge) * (0.35 + 0.75 * round) * (1.0 - 0.25 * smoothstep(8.0, 17.0, abs(w.x)));
  c = mix(c, brass, within(wheel));
  a = max(a, within(wheel));
  // The body, with nuts where the pipes come in.
  let nuts = box(vec2f(p.x, abs(p.y) - 64.0), vec2f(40.0, 15.0), 4.0);
  let facet = 0.8 + 0.25 * step(abs(p.x), 18.0) - 0.12 * step(18.0, p.x);
  c = mix(c, metal(STEEL * facet, nuts, vec2f(0.0, sign(p.y)), 4.0, s.p), within(nuts));
  a = max(a, within(nuts));
  let gland = box(p - vec2f(-60.0, 0.0), vec2f(16.0, 21.0), 4.0);
  c = mix(c, metal(STEEL * 1.2, gland, vec2f(0.0, sign(p.y)), 8.0, s.p), within(gland));
  a = max(a, within(gland));
  let body = box(p, vec2f(56.0, 54.0), 14.0);
  let bn = normalize(vec2f(sign(p.x) * step(abs(p.y), abs(p.x)), sign(p.y) * step(abs(p.x), abs(p.y))) + 1e-4);
  c = mix(c, metal(STEEL * 1.12, body, bn, 11.0, s.p), within(body));
  a = max(a, within(body));
  // The channel, its seat from the right and the needle from the left.
  let half = mix(PIPE.x, PIPE.y, smoothstep(-8.0, 12.0, p.y));
  let throat = smoothstep(17.0, 7.0, abs(p.y));
  let to = mix(half, 12.0, throat);
  let channel = max(max(-half - p.x, p.x - to), abs(p.y) - 79.0);
  let tip = 12.0 - 1.5 - 32.0 * open;
  let below = smoothstep(-4.0, 6.0, p.y);
  var stuff = mix(liquid_of(view.supply), mix(gas_of(view.flash), liquid_of(view.flash), 0.45), below);
  stuff *= 1.0 - 0.45 * pow(abs(p.x) / half, 4.0);
  // The jet through the gap.
  let gap = 0.5 * (tip + 12.0);
  let jet = exp(-square((p.x - gap * (1.0 - 0.6 * smoothstep(0.0, 60.0, p.y))) / (4.0 + 6.0 * open + 0.3 * max(p.y, 0.0))));
  stuff += view.spray * jet * step(-6.0, p.y) * exp(-max(p.y, 0.0) / 46.0) * vec3f(0.62, 0.70, 0.76);
  c = mix(c, stuff, within(channel));
  c *= 1.0 - 0.5 * within(abs(channel) - 1.1);
  let cone = 9.0 * smoothstep(0.0, 15.0, tip - p.x);
  let needle = max(abs(p.y) - cone, max(p.x - tip, -56.0 - p.x));
  c = mix(c, vec3f(0.70, 0.75, 0.79) * (0.42 + 0.7 * sqrt(max(0.0, 1.0 - square(p.y / 9.5)))) , within(needle));
  c = bolt(vec2f(p.x - 40.0, abs(p.y) - 38.0), 6.0, c);
  return over(c, a);
}

@vertex fn compressor_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, COMPRESSOR - vec2f(HOUSING + 6.0, HOUSING + 6.0), COMPRESSOR + vec2f(HOUSING + 6.0, HOUSING + 6.0), 0u);
}
const ROUND = 6.2831853;
/** Gas in a room, brighter the more it is squeezed. */
fn squeezed_gas(way: f32) -> vec3f {
  let celsius = mix(view.suction, view.discharge, way);
  return gas_of(celsius) * 1.1 + heat_colour(celsius) * 0.34 * way;
}
/** The liquid that it draws lies at the bottom. */
fn drawn_liquid(stuff: vec3f, y: f32, floor_at: f32, high: f32) -> vec3f {
  if (view.liquid <= 0.02) { return stuff; }
  let level = floor_at - high * sqrt(view.liquid);
  let wet = mix(stuff, liquid_of(view.suction), within(level - y));
  return mix(wet, vec3f(0.85, 0.93, 1.0), 0.7 * within(abs(y - level) - 1.3));
}
/** A pipe behind the machine between its middle and the pipe at its edge, `up` to the outlet or down to the inlet. */
fn duct_behind(p: vec2f, under: vec3f, up: bool) -> vec3f {
  let to = vec2f(PORT - COMPRESSOR.x, select(66.0, -66.0, up));
  let away = length(p - to * clamp(dot(p, to) / dot(to, to), 0.0, 1.0)) - 13.0;
  let hue = heat_colour(select(view.suction, view.discharge, up));
  let c = mix(under, hue, 0.30 * within(away));
  return mix(c, hue, 0.6 * within(abs(away) - 0.8));
}
fn rolling_piston(p: vec2f, housing: vec3f) -> vec3f {
  var c = housing;
  let r = length(p);
  let n = p / max(r, 0.001);
  let chamber = r - CHAMBER;
  let touch = ROUND * view.turn;
  let angle = atan2(p.y, p.x);
  let around = select(angle, angle + ROUND, angle < 0.0);
  // Gas comes in behind the piston and is squeezed ahead of it.
  let centre = (CHAMBER - PISTON) * vec2f(cos(touch), sin(touch));
    let ahead = around > touch;
    let celsius = select(view.suction, view.squeezed, ahead);
    var stuff = gas_of(celsius) * (1.25 - 0.35 * r / CHAMBER);
    if (ahead) { stuff += heat_colour(celsius) * 0.34 * view.packed; }
    stuff = drawn_liquid(stuff, p.y, CHAMBER, 70.0);
    stuff *= 0.7 + 0.3 * smoothstep(0.0, 14.0, -chamber);
    c = mix(c, stuff, within(chamber));
    // The vane that parts the two rooms: it slides on the piston.
    let edge = centre.x + sqrt(max(0.0, PISTON * PISTON - centre.y * centre.y));
    let vane = max(abs(p.y) - 6.0, edge - 2.0 - p.x);
    c = mix(c, vec3f(0.62, 0.67, 0.71) * (1.0 - 0.05 * p.y), within(vane));
    // The piston rolls along the wall.
    let q = p - centre;
    let away_from = length(q);
    let pd = away_from - PISTON;
    let pn = q / max(away_from, 0.001);
    c = mix(c, c * 0.45, within(length(q - vec2f(2.0, 5.0)) - PISTON - 1.0) * (1.0 - within(pd)));
    var steel = metal(vec3f(0.40, 0.45, 0.49), pd, pn, 9.0, vec2f(atan2(q.y, q.x) * 40.0, away_from));
    steel *= 1.0 + 0.16 * cos(2.0 * atan2(q.y, q.x) + 1.1);
    steel *= 1.0 - 0.5 * within(abs(away_from - 45.0) - 1.0);
    steel = mix(steel, DARK * 1.1, within(away_from - 44.0));
    // The shaft turns in the middle and carries it with an eccentric disc.
    let cam = away_from - 40.0;
    steel = mix(steel, metal(vec3f(0.33, 0.37, 0.41), cam, pn, 7.0, q * 3.0), within(cam));
    c = mix(c, steel, within(pd));
    let shaft = r - 17.0;
    c = mix(c, c * 0.5, within(shaft - 2.5));
    c = mix(c, metal(vec3f(0.60, 0.65, 0.69), shaft, n, 6.0, p * 4.0), within(shaft));
    let spoke = vec2f(cos(touch), sin(touch));
    let key = box(vec2f(dot(p, spoke) - 13.0, p.x * spoke.y - p.y * spoke.x), vec2f(5.0, 3.5), 1.0);
    c = mix(c, vec3f(0.13, 0.15, 0.17), within(key));
  return c;
}
fn piston_machine(p: vec2f, housing: vec3f) -> vec3f {
  let round = length(p) - CHAMBER;
  let touch = ROUND * view.turn;
  // The crank's room, and behind the head the two rooms of the pipes.
  var stuff = DARK * (0.55 + 0.25 * smoothstep(0.0, -60.0, round));
  let upper = p.y < 0.0;
  if (p.x > HEAD) { stuff = select(drawn_liquid(squeezed_gas(0.0), p.y, CHAMBER, 50.0), squeezed_gas(1.0), upper); }
  if (p.x > view.crown && p.x < HEAD && abs(p.y) < BORE) {
    stuff = drawn_liquid(squeezed_gas(view.packed), p.y, BORE, 60.0);
  }
  // The cylinder's walls and its head.
  let sleeve = box(vec2f(p.x - 18.0, abs(p.y) - BORE - 5.0), vec2f(HEAD - 14.0, 5.0), 2.0);
  stuff = mix(stuff, metal(STEEL * 1.1, sleeve, vec2f(0.0, sign(p.y)), 5.0, p), within(sleeve));
  let part = max(max(HEAD - p.x, p.x - HEAD - 8.0), -200.0);
  let holes = 9.0 - abs(abs(p.y) - 24.0);
  let head = max(part, holes);
  stuff = mix(stuff, metal(STEEL * 1.25, head, vec2f(-1.0, 0.0), 4.0, p.yx), within(head));
  let parts = max(abs(p.y) - 4.0, HEAD + 4.0 - p.x);
  stuff = mix(stuff, metal(STEEL * 1.2, parts, vec2f(0.0, sign(p.y)), 4.0, p), within(parts));
  // Flaps of spring steel, each held at one end: the inlet's bends into the cylinder, the outlet's away from it.
  let bend_in = p.x - (HEAD - 2.0 - 12.0 * view.flaps.x * square(clamp((p.y - 12.0) / 26.0, 0.0, 1.0)));
  let bend_out = p.x - (HEAD + 10.0 + 12.0 * view.flaps.y * square(clamp((-p.y - 12.0) / 26.0, 0.0, 1.0)));
  stuff = mix(stuff, vec3f(0.93, 0.80, 0.48), within(max(abs(bend_in) - 1.7, abs(p.y - 25.0) - 13.0)));
  stuff = mix(stuff, vec3f(0.93, 0.80, 0.48), within(max(abs(bend_out) - 1.7, abs(p.y + 25.0) - 13.0)));
  // The piston, its rod and the crank.
  let q = p - vec2f(view.crown - 14.0, 0.0);
  let body = box(q, vec2f(14.0, BORE - 1.5), 3.0);
  var steel = metal(vec3f(0.42, 0.47, 0.51), body, select(vec2f(0.0, sign(q.y)), vec2f(sign(q.x), 0.0), 14.0 - abs(q.x) < BORE - 1.5 - abs(q.y)), 5.0, p.yx);
  steel *= 1.0 - 0.5 * within(abs(abs(q.x - 5.0) - 3.0) - 0.8);
  stuff = mix(stuff, steel, within(body));
  let shaft = vec2f(CRANK, 0.0);
  let big = shaft + THROW * vec2f(cos(touch), sin(touch));
  let small = vec2f(view.crown - 14.0, 0.0);
  let long = small - big;
  let along = clamp(dot(p - big, long) / dot(long, long), 0.0, 1.0);
  let web = length(p - shaft) - 36.0;
  stuff = mix(stuff, metal(vec3f(0.26, 0.30, 0.34), web, (p - shaft) / max(1.0, length(p - shaft)), 7.0, p), within(web));
  let side = p - big - along * long;
  let rod = length(side) - mix(8.0, 5.5, along);
  stuff = mix(stuff, stuff * 0.45, within(rod - 2.0));
  stuff = mix(stuff, metal(vec3f(0.56, 0.61, 0.65), rod, side / max(0.1, length(side)), 5.0, p), within(rod));
  for (var k = 0; k < 3; k++) {
    let at = select(select(shaft, big, k == 1), small, k == 2);
    let pin = length(p - at) - select(6.0, 11.0, k == 0);
    if (k == 0 && length(p - big) < 14.0) { continue; }
    stuff = mix(stuff, metal(vec3f(0.62, 0.67, 0.71), pin, (p - at) / max(0.1, length(p - at)), 5.0, p), within(pin));
  }
  return mix(housing, stuff, within(round));
}
/** Where a point lies by a spiral that is wound off a circle: the angle of the nearest place on it, and how far outside. */
fn by_spiral(p: vec2f) -> vec2f {
  let wound = sqrt(max(0.0, dot(p, p) / (BASE * BASE) - 1.0));
  let off = atan2(p.y, p.x) + atan(wound) - wound;
  let turned = off - ROUND * round(off / ROUND);
  return vec2f(wound + turned, -BASE * turned);
}
fn spiral_wall(s: vec2f) -> f32 {
  return max(abs(s.y) - 0.5 * THICK, BASE * max(s.x, 1.0) * max(FIRST - s.x, s.x - LAST));
}
fn scroll_machine(p: vec2f, housing: vec3f) -> vec3f {
  let round = length(p) - CHAMBER;
  let circle = (0.5 * ROUND * BASE - THICK) * vec2f(cos(view.circled), sin(view.circled));
  let still = by_spiral(p);
  let moving = by_spiral(circle - p);
  // The pocket between two places where the spirals touch, and how much smaller it is than when it closed.
  // Between two turns of the standing one runs the moving wall: gas on its near side is outside the inner turn.
  let near = select(vec2f(still.x - ROUND, still.y + ROUND * BASE), still, still.y > 0.0);
  let beyond = near.y > THICK + (0.5 * ROUND * BASE - THICK) * (1.0 + sin(near.x - view.circled));
  let winds = near.x + select(0.0, ROUND, beyond);
  let touch = view.circled + select(-0.25, 0.25, beyond) * ROUND;
  let middle = touch + ROUND * (floor((winds - touch) / ROUND) + 0.5);
  var way = clamp(log((LAST - 0.5 * ROUND) / max(middle, 0.1)) / log(view.tight), 0.0, 1.0);
  if (middle - 0.5 * ROUND < FIRST || length(p) < BASE * FIRST) { way = 1.0; }
  if (middle + 0.5 * ROUND > LAST) { way = 0.0; }
  var stuff = squeezed_gas(way);
  if (way == 0.0) { stuff = drawn_liquid(stuff, p.y, CHAMBER, 50.0); }
  let port = length(p) - 8.0;
  stuff = mix(stuff, heat_colour(view.discharge) * 0.35, within(port));
  stuff = mix(stuff, heat_colour(view.discharge), within(abs(port) - 1.2));
  for (var k = 0; k < 2; k++) {
    let s = select(still, moving, k == 1);
    let d = spiral_wall(s);
    let lean = select(1.0, -1.0, k == 1) * sign(s.y) * vec2f(sin(s.x), -cos(s.x));
    stuff = mix(stuff, stuff * 0.5, within(d - 1.6));
    stuff = mix(stuff, metal(select(vec3f(0.44, 0.49, 0.53), vec3f(0.72, 0.55, 0.30), k == 1), d, lean, 3.0, p * 2.0), within(d));
  }
  return mix(housing, duct_behind(p, stuff, true), within(round));
}
fn turbo_machine(p: vec2f, housing: vec3f) -> vec3f {
  let r = length(p);
  let angle = atan2(p.y, p.x);
  // The housing widens round the wheel to the outlet.
  let turned = fract((LEAVES - angle) / ROUND);
  let wall = r - mix(ROOM.x, ROOM.y, turned);
  let outlet = max(max(abs(p.x - (PORT - COMPRESSOR.x)) - PIPE.x, p.y + 50.0), r - CHAMBER);
  let inside = min(wall, outlet);
  let way = select(0.5 * square(max(0.0, (r - EYE) / (RIM - EYE))), 0.5 + 0.5 * min(1.0, (r - RIM) / 18.0), r > RIM);
  var stuff = drawn_liquid(squeezed_gas(way), p.y, 96.0, 40.0);
  stuff *= 0.75 + 0.25 * smoothstep(0.0, 10.0, -inside);
  // The wheel: its disc, and blades that lean back against the way it turns.
  let disc = r - RIM;
  stuff = mix(stuff, stuff * 0.7 + vec3f(0.07, 0.08, 0.09), within(disc));
  let lies = angle + ROUND * view.turn - LEAN * log(max(r, 1.0) / EYE);
  let step_of = ROUND / BLADES;
  let off = (fract(lies / step_of + 0.5) - 0.5) * step_of * r / sqrt(1.0 + LEAN * LEAN);
  let blade = max(abs(off) - 2.3, max(r - RIM, EYE - r));
  stuff = mix(stuff, stuff * 0.5, within(blade - 1.5));
  stuff = mix(stuff, metal(vec3f(0.60, 0.65, 0.69), blade, sign(off) * vec2f(-p.y, p.x) / max(r, 1.0), 2.5, p * 2.0), within(blade));
  stuff = mix(stuff, vec3f(0.7, 0.75, 0.8), 0.5 * within(abs(disc) - 1.0));
  let hub = r - 8.0;
  stuff = duct_behind(p, stuff, false);
  stuff = mix(stuff, metal(vec3f(0.60, 0.65, 0.69), hub, p / max(r, 0.1), 5.0, p * 4.0), within(hub));
  let edge = metal(STEEL * 0.95, inside, p / max(r, 0.1), 5.0, p);
  return mix(housing, mix(edge, stuff, within(inside)), within(r - CHAMBER));
}
@fragment fn compressor_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p - COMPRESSOR;
  let r = length(p);
  let n = p / max(r, 0.001);
  let port = PORT - COMPRESSOR.x;
  let angle = atan2(p.y, p.x);
  let around = select(angle, angle + ROUND, angle < 0.0);
  let d = r - HOUSING;
  let a = within(d);
  var c = metal(STEEL * 1.05, d, n, 12.0, vec2f(around * 60.0, r));
  c *= 1.0 - 0.35 * within(abs(r - CHAMBER - 9.0) - 1.0);
  for (var k = 0; k < 8; k++) {
    let at = (f32(k) + 0.5) * ROUND / 8.0;
    // No bolt where a pipe comes in.
    if (k != 0 && k != 7) { c = bolt(p - 121.0 * vec2f(cos(at), sin(at)), 6.5, c); }
  }
  // The pipes through the housing.
  let half = select(PIPE.y, PIPE.x, p.y < 0.0);
  let through = max(max(abs(p.x - port) - half, CHAMBER - 6.0 - r), 50.0 - abs(p.y));
  let duct_gas = select(mix(gas_of(view.suction), liquid_of(view.suction), view.liquid), gas_of(view.discharge), p.y < 0.0);
  c = mix(c, duct_gas * (1.0 - 0.5 * pow(abs(p.x - port) / half, 4.0)), within(through) * step(0.0, p.x));
  c *= 1.0 - 0.5 * within(abs(through) - 1.1) * step(CHAMBER, r) * step(0.0, p.x);
  let chamber = r - CHAMBER;
  if (chamber < 1.0) {
    if (view.kind < 0.5) { c = rolling_piston(p, c); }
    else if (view.kind < 1.5) { c = piston_machine(p, c); }
    else if (view.kind < 2.5) { c = scroll_machine(p, c); }
    else { c = turbo_machine(p, c); }
  }
  c *= 1.0 - 0.55 * within(abs(chamber) - 1.3) * (1.0 - within(through) * step(0.0, p.x));
  return over(c, a);
}

struct Rise { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) heat: f32, @location(2) @interpolate(flat) coil: u32, @location(3) @interpolate(flat) far: f32, }
@vertex fn heat_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Rise {
  let coil = i / u32(PIECES);
  let state = view.cells[i];
  let wide = (COIL.y - COIL.x) / PIECES;
  let x = COIL.y - (f32(i % u32(PIECES)) + 0.5) * wide;
  let low = select(COLD + 112.0, WARM - 184.0, coil == 0u);
  let q = corner(k);
  // p runs along the way the heat goes, 0 to 1.
  let into = state.z > 0.0;
  let up = (coil == 1u) == into;
  return Rise(placed(vec2f(x + (q.x - 0.5) * 0.8 * wide, low + 72.0 * q.y)), vec2f(q.x - 0.5, select(q.y, 1.0 - q.y, up)), abs(state.z), coil, view.rise[i / 4u][i % 4u]);
}
/** Heat on its way between the air and the coil: each arrow is as much of it, so more of them come where more passes. */
@fragment fn heat_fragment(s: Rise) -> @location(0) vec4f {
  let there = smoothstep(0.004, 0.03, s.heat);
  if (there <= 0.0) { discard; }
  var alpha = 0.0;
  for (var k = 0; k < 2; k++) {
    let at = fract(s.far + f32(k) * 0.5);
    let along = s.p.y - at * 1.25 + 0.12;
    let bend = along + abs(s.p.x) * 0.62;
    let chevron = smoothstep(0.02, -0.02, bend) * smoothstep(-0.30, -0.02, bend) * smoothstep(0.34, 0.29, abs(s.p.x));
    alpha = max(alpha, chevron * smoothstep(0.0, 0.25, at) * smoothstep(1.0, 0.7, at));
  }
  let tint = select(vec3f(0.42, 0.72, 1.0), vec3f(1.0, 0.62, 0.30), s.coil == 0u);
  let ends = smoothstep(0.0, 0.2, s.p.y) * smoothstep(1.0, 0.8, s.p.y);
  return over(tint, 0.8 * alpha * ends * there);
}

struct Speck { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) long: f32, @location(2) @interpolate(flat) i: u32, @location(3) p: vec2f, }
@vertex fn grain_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Speck {
  let grain = grains[i];
  let speed = length(grain.way);
  let soft = grain.kind < 0.5 || abs(grain.kind - 3.0) < 0.5;
  let way = select(vec2f(0.0, 1.0), grain.way / max(speed, 0.001), speed > 0.01);
  // What streams is blurred along its way, a running droplet has a short tail.
  let long = select(min(speed, 2.4 * grain.size), speed, soft);
  let q = (corner(k) - 0.5) * 2.0;
  let size = grain.size * select(1.0, 1.5, soft) + 2.0;
  let local = q * vec2f(size + 0.5 * long, size);
  let at = grain.at - way * 0.5 * long + way * local.x + vec2f(-way.y, way.x) * local.y;
  return Speck(placed(at), local, 0.5 * long, i, at);
}
/** Gas in the gas and liquid in the liquid, each only where it is. */
fn soft_grain(s: Speck, grain: Grain, off: f32) -> vec4f {
  let gas = grain.kind < 0.5;
  let upper = s.p.y < 500.0;
  let middle = select(COLD, WARM, upper);
  var there = 0.0;
  if (s.p.x > COIL.x && s.p.x < COIL.y) {
    let y = s.p.y - middle;
    let depth = y - HALF + level_at(s.p.x, select(1, 0, upper));
    there = within(abs(y) - HALF + 2.0) * select(smoothstep(0.0, 5.0, depth), smoothstep(3.0, -3.0, depth), gas);
  } else {
    let half = select(PIPE.y, PIPE.x, upper);
    there = smoothstep(half, half - 6.0, abs(loop_edge(s.p, s.p.x < 500.0)));
  }
  let hue = heat_colour(grain.celsius);
  if (gas) {
    let tail = smoothstep(-s.long - grain.size, s.long, s.q.x);
    return over(mix(hue, vec3f(1.0), 0.5), grain.seen * there * within(off - grain.size) * (0.1 + 0.9 * tail) * smoothstep(s.long + grain.size, 0.5 * s.long, s.q.x));
  }
  // A few threads show how the liquid moves.
  let ends = 1.0 - square(s.q.x / (s.long + grain.size));
  return over(mix(hue, vec3f(1.0), 0.5), 0.13 * max(0.0, ends) * exp(-1.6 * square(off / grain.size)) * there);
}
@fragment fn grain_fragment(s: Speck) -> @location(0) vec4f {
  let grain = grains[s.i];
  let hue = heat_colour(grain.celsius);
  let along = clamp(s.q.x, -s.long, s.long);
  let off = length(s.q - vec2f(along, 0.0));
  if (grain.kind < 0.5 || abs(grain.kind - 3.0) < 0.5) { return soft_grain(s, grain, off); }
  if (grain.kind > 3.5) { return over(mix(hue, vec3f(1.0), 0.45), grain.seen * within(off - grain.size)); }
  if (grain.kind < 1.5) {
    // Gas in liquid: bright at its rim, with the light of the upper left in it.
    let d = off - grain.size;
    let rim = smoothstep(-0.55 * grain.size, 0.0, d);
    let shine = within(length(s.q.yx * vec2f(-1.0, 1.0) - vec2f(-0.34, -0.38) * grain.size) - 0.2 * grain.size);
    let c = mix(mix(hue, vec3f(1.0), 0.30), vec3f(0.96, 0.99, 1.0), max(rim, shine));
    return over(c, grain.seen * within(d) * (0.28 + 0.62 * max(rim, shine)));
  }
  // Liquid in gas: full, darker below.
  // Spray flies in the pipe behind the valve, white as it breaks the light.
  let spray = s.p.x < COIL.x;
  let head = grain.size * mix(0.45, 1.0, smoothstep(-s.long - grain.size, s.long, s.q.x));
  let d = off - head;
  let ball = s.q - vec2f(s.long, 0.0);
  let shine = within(length(ball - vec2f(-0.35, 0.3) * grain.size) - 0.22 * grain.size);
  var c = liquid_of(grain.celsius) * (1.15 - 0.35 * smoothstep(-grain.size, grain.size, ball.x));
  c = mix(c, vec3f(1.0), 0.85 * shine + 0.22 * smoothstep(-2.0, 0.0, d));
  if (spray) { c = mix(c, vec3f(0.92, 0.97, 1.0), 0.7); }
  return over(c, grain.seen * within(d) * 0.95);
}

@vertex fn drop_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, view.drop - 46.0, view.drop + 46.0, 0u);
}
/** The drop to follow. */
@fragment fn drop_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p - view.drop;
  let r = length(p);
  let glow = 0.5 * exp(-square(r / 19.0));
  let ring = within(abs(r - 15.0) - 1.7);
  let bead = within(r - 7.5);
  let a = max(max(glow, ring), bead);
  let c = mix(vec3f(1.0, 0.93, 0.72), vec3f(1.0), max(bead, ring));
  return over(c, a);
}
