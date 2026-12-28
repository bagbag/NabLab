// The locomotive cut open: boiler and firebox along the middle, the near cylinder and its valve; wheels and rods whole.
// runtime/field-steam.ts puts the sizes, `Machine`, steam-shapes.wgsl and the colours in front. Metres in the engine's own
// frame: q.x from the rear buffers to the right, q.y up from the rail, both tilted with the track. Colours are as the eye
// sees them, times their cover, until `shown`.
//
// Drawn one over the other: the valley (field-steam-land.wgsl) with the steam in the air, what lives inside the engine, the engine's still
// parts (kept as a texture, with holes where that shows through), handles, wheels with rods and the cylinder, the ground.
struct View {
  size: vec2f, dense: f32, scale: f32, // of the picture in pixels; pixels a CSS pixel and a metre
  origin: vec2f, time: f32, heat: f32, // where the rail is under PIVOT; s; 1 shows temperatures
  close: vec4f, // the near cylinder once more, larger: left, top, right and bottom, all 0 where there is none
  look: vec4f, // its middle in metres and pixels a metre; how many times smaller the air is kept
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> machine: Machine;
@group(0) @binding(2) var<storage, read> seen: array<vec4f>;
@group(0) @binding(3) var<storage, read> film: array<vec2f>;
@group(0) @binding(4) var<storage, read> puffs: array<vec4f>;
@group(0) @binding(5) var kept: texture_2d<f32>;
@group(0) @binding(6) var air: texture_2d<f32>;
@group(0) @binding(7) var smooth_: sampler;
@group(0) @binding(8) var land: texture_2d_array<f32>; // field-steam-land.wgsl
@group(0) @binding(9) var round_: sampler; // goes round along x
var<private> px: f32; // pixels a metre now
var<private> css: f32; // metres a CSS pixel: how wide outlines are

const AXIS = 0.59;
const REAR = 1.64;
const FIRST = 3.7125;
const SECOND = 5.125;
const THIRD = 6.5375;
const FRONT = 9.29;
const NEAR_AT = 7.52; // middle of the cylinder
const CENTRE = 2.50; // of the boiler
const DRUM = 0.65;
const PLATE = 0.030; // drawn twice as thick as they are
const CEILING = 2.72;
const BACK = 2.62;
const THROAT = 4.72;
const TUBE_A = 4.62;
const TUBE_B = 8.42;
const NOSE = 10.02;
const STACK = 9.36;
const DOME = 5.66;
const SANDER = 6.72;
const FEEDER = 7.80;
const WHISTLE_AT = vec2f(3.40, 3.42);
const STEEL = vec3f(0.60, 0.63, 0.65);
const IRON = vec3f(0.215, 0.245, 0.265);
const COPPER = vec3f(0.72, 0.43, 0.30);
const BRASS = vec3f(0.74, 0.62, 0.36);

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn shown(c: vec4f) -> vec4f { return vec4f(light_of(c.rgb / max(c.a, 1e-4)) * c.a, c.a); }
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
fn fbm(p: vec2f) -> f32 { return 0.52 * noise(p) + 0.27 * noise(p * 2.07 + 7.3) + 0.14 * noise(p * 4.3 + 1.9) + 0.07 * noise(p * 8.9 + 4.4); }
fn within(d: f32) -> f32 { return clamp(0.5 - d * px, 0.0, 1.0); }
fn box(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
/** A box by its edges: left, right, lower, upper. */
fn block(p: vec2f, e: vec4f, r: f32) -> f32 { return box(p - 0.5 * vec2f(e.x + e.y, e.z + e.w), 0.5 * vec2f(e.y - e.x, e.w - e.z), r); }
fn line(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let way = b - a;
  return length(p - a - way * clamp(dot(p - a, way) / dot(way, way), 0.0, 1.0));
}
fn over(under: vec4f, c: vec3f, d: f32) -> vec4f { return mix(under, vec4f(c, 1.0), within(d)); }
fn tint(under: vec4f, c: vec3f, much: f32) -> vec4f { return mix(under, vec4f(c, 1.0), much); }
/** Nothing here: what lives inside shows. */
fn hole(under: vec4f, d: f32) -> vec4f { return under * (1.0 - within(d)); }
/** A round bar from a to b, lit from above. */
fn bar_(under: vec4f, p: vec2f, a: vec2f, b: vec2f, r: f32, c: vec3f) -> vec4f {
  let d = line(p, a, b) - r;
  if (d > 1.0 * css + 0.6 / px) { return under; }
  let way = normalize(b - a);
  var n = vec2f(-way.y, way.x);
  if (n.y < 0.0) { n = -n; }
  let t = clamp(dot(p - a, n) / r, -1.0, 1.0);
  let lit = 0.62 + 0.34 * t + 0.42 * exp(-14.0 * (t - 0.45) * (t - 0.45));
  return over(over(under, vec3f(0.045, 0.055, 0.065), d - 0.7 * css), c * lit, d);
}
/** A flat rod with eyes at its ends. */
fn rod(under: vec4f, p: vec2f, a: vec2f, b: vec2f, w: f32, ra: f32, rb: f32, c: vec3f) -> vec4f {
  let d = min(line(p, a, b) - w, min(length(p - a) - ra, length(p - b) - rb));
  if (d > 2.0 * css + 0.6 / px) { return under; }
  let way = normalize(b - a);
  let n = vec2f(-way.y, way.x) * sign(way.x + 0.0001);
  let t = dot(p - a, n) / w;
  var col = vec4f(c * (0.80 + 0.16 * clamp(t, -1.0, 1.0)), 1.0);
  col = tint(col, c * 0.55, (1.0 - smoothstep(0.30, 0.44, abs(t))) * step(ra * 1.2, dot(p - a, way)) * step(rb * 1.2, dot(b - p, way)) * 0.7);
  col = over(col, c * 1.12, length(p - a) - ra * 0.52);
  col = over(col, c * 0.45, abs(length(p - a) - ra * 0.52) - 0.4 * css);
  col = over(col, c * 1.12, length(p - b) - rb * 0.52);
  col = over(col, c * 0.45, abs(length(p - b) - rb * 0.52) - 0.4 * css);
  return over(over(under, vec3f(0.04, 0.05, 0.06), d - 0.9 * css), col.rgb, d);
}
/** Metal cut through: hatched. */
fn cut(p: vec2f, c: vec3f) -> vec3f {
  let wide = 5.5 * css;
  let s = abs(fract((p.x + p.y) / wide) - 0.5) * 2.0;
  return c * mix(0.70, 1.06, smoothstep(0.28, 0.52, s));
}
fn section(under: vec4f, p: vec2f, d: f32, c: vec3f) -> vec4f { return over(over(under, vec3f(0.05, 0.06, 0.07), d - 0.8 * css), cut(p, c), d); }


fn steam_at(bar: f32) -> vec3f { return mix(by_pressure(bar), by_heat(boiling_at(max(bar, 0.5))), view.heat); }
/** The fire's gas on its way through the tubes, °C: the boiler's own exchange with walls as hot as the water. */
fn gas_at(x: f32) -> f32 {
  let t = clamp((x - TUBE_A) / (TUBE_B - TUBE_A), 0.0, 1.0);
  let flows = max(0.02, machine.draught + machine.burns);
  return machine.boiler_celsius + (machine.fire - machine.boiler_celsius) * exp(-TUBES * pow(flows, -0.2) / 1150.0 * t);
}
// ---- Where the moving parts stand, from the solver's cells
fn tilt() -> f32 { return slope_at(machine.place - STANDS[0]); }
/** m that the water stands over the firebox's top, there. */
fn water_up() -> f32 { return machine.level * GLASS + BEHIND * tilt(); }
fn at_cell(c: f32) -> f32 { return NEAR_AT - (c - MIDDLE) * CELL; }
fn piston_mid() -> f32 { return at_cell(machine.piston + 0.5 * THICK); }
fn valve_mid() -> f32 { return at_cell(machine.valve + 0.5 * HOLLOW); }
/** The pin in the crosshead: a rod's length from the crank's with the piston half way. */
fn cross_at() -> f32 { return piston_mid() - (NEAR_AT - FIRST - ROD); }
/** How far the radius rod's end is from its middle. The valve stands where that and the crosshead put it. */
fn block_at() -> f32 {
  let up = 0.076 / 0.609;
  return ((valve_mid() - NEAR_AT) + (piston_mid() - NEAR_AT) * up) / (1.0 + up);
}

/** In the temperature view what is not measured steps back. */
fn paint(c: vec3f) -> vec3f { return mix(c, vec3f(0.115, 0.135, 0.155) + 0.55 * dot(c, vec3f(0.30, 0.55, 0.15)), 0.75 * view.heat); }


// ---- Steam in the air

/** Steam once it is out in the air: what the chimney let go in the last seconds, each puff where it was let go. */
fn plume(q: vec2f) -> vec4f {
  if (q.y < 3.7) { return vec4f(0.0); }
  var thick = 0.0;
  var lit = 0.0;
  var dark = 0.0;
  let newest = i32(machine.head);
  let runs = clamp(abs(machine.speed) / 3.5, 0.0, 1.0);
  for (var k = 0; k < 48; k++) {
    // By their place in the ring, so that each keeps its shape.
    let slot = ((newest >> 1u) - k + PUFFS / 2) % (PUFFS / 2) * 2;
    let left_ = 0.5 * (puffs[slot] + puffs[slot + 1]);
    if (left_.x < 0.05) { continue; }
    let age = f32((newest - slot + PUFFS) % PUFFS) * PUFF_TIME + machine.mark;
    let chance = hash(vec2f(f32(slot), 3.0)) - 0.5;
    var back = machine.place - puffs[slot].w;
    back -= HILL_LONG * round(back / HILL_LONG);
    let at = vec2f(STACK - 0.85 * back - 0.2 * age * age + 0.35 * chance * age,
      4.0 + (1.15 * (1.0 - exp(-age / 0.35)) + 0.1 * age) * mix(0.75, 0.32, runs) * (1.0 + 0.3 * chance));
    let wide = (0.20 + 0.50 * (1.0 - exp(-age / 0.9)) + 0.10 * age) * mix(1.0, 0.75, runs);
    let d = (q - at) / wide;
    let far = dot(d, d);
    if (far > 6.0) { continue; }
    let w = min(2.4, 1.8 * left_.x) * exp(-age / mix(1.3, 0.9, runs)) * min(1.0, 0.4 + age * 6.0) * exp(-1.6 * far);
    thick += w;
    lit += w * clamp(0.5 + 0.45 * d.y + 0.15 * d.x, 0.0, 1.0);
    dark += w * min(1.0, left_.z / 8.0);
  }
  if (thick < 0.004) { return vec4f(0.0); }
  let lumps = fbm(vec2f(q.x + machine.gone * 0.4, q.y) * 3.1) * 0.6 + fbm(vec2f(q.x + machine.gone * 0.4, q.y + 5.0) * 7.5) * 0.4;
  let a = clamp(1.0 - exp(-thick * (0.10 + 1.5 * smoothstep(0.25, 0.75, lumps))), 0.0, 1.0);
  // Grey where it is thick, and lit through its edges by the sun behind it.
  var c = mix(vec3f(0.60, 0.62, 0.65), vec3f(0.96, 0.93, 0.88), clamp(lit / thick + 0.5 * (lumps - 0.5), 0.0, 1.0));
  c = mix(c, vec3f(1.0, 0.93, 0.80), 0.45 * (1.0 - a) * exp(-0.35 * abs(q.x - SUN.x)));
  c = mix(c, vec3f(0.22, 0.22, 0.23), 0.75 * dark / thick);
  return vec4f(mix(c, c * 0.7, view.heat), 1.0) * (0.80 * a);
}
/** A jet of steam that leaves a valve along `way` and spreads. */
fn vent(p: vec2f, from_: vec2f, way: vec2f, long: f32, much: f32) -> f32 {
  let d = p - from_;
  let up = dot(d, way) / long;
  if (much <= 0.0 || up < 0.0 || up > 1.0) { return 0.0; }
  let aside = (d.x * way.y - d.y * way.x) / (0.03 + 0.24 * long * up);
  let rolls = noise(vec2f(aside * 1.5, up * 5.0 - 9.0 * view.time)) * 0.6 + noise(vec2f(aside * 4.0 + 7.0, up * 13.0 - 16.0 * view.time)) * 0.4;
  return clamp(much * exp(-1.8 * aside * aside) * (1.0 - up) * (0.45 + 1.1 * rolls), 0.0, 0.9);
}

// ---- Rolling parts
fn wheel(under: vec4f, q: vec2f, at: vec2f, r: f32, spokes: f32, weight: f32, driven: f32) -> vec4f {
  let p = q - at;
  let far = length(p);
  if (far > r + 0.05) { return under; }
  var c = under;
  let a = atan2(p.y, p.x) + select(machine.gone / r, machine.angle, driven > 0.5); // those that nothing drives roll with the train
  let spins = abs(select(machine.speed / r, machine.turning, driven > 0.5));
  let sunny = (1.0 - view.heat) * smoothstep(0.55, 1.0, dot(p, SUN_WAY) / max(far, 0.01));
  let tread = STEEL * (0.66 + 0.18 * p.y / max(far, 0.01)) + vec3f(0.42, 0.32, 0.18) * sunny;
  let step_ = 6.2831853 / spokes;
  let s = abs(fract(a / step_ + 0.5) - 0.5) * step_ * far;
  let green = paint(vec3f(0.225, 0.270, 0.285));
  // A spoke smears over the way that it goes in a sixtieth of a second.
  let half = mix(0.030, 0.018, far / r);
  let smears = max(1.0 / px, spins * far / 60.0);
  let arms = clamp(0.5 - (s - half) / smears, 0.0, 1.0) * min(1.0, 2.0 * half / smears) * within(far - r + 0.07);
  c = tint(c, vec3f(0.0), 0.36 * within(far - r + 0.02));
  c = tint(c, green * (1.05 + 0.35 * smoothstep(0.02, 0.0, s)), arms);
  if (weight > 0.0) {
    let b = abs(fract((a - 3.14159) / 6.2831853 + 0.5) - 0.5) * 6.2831853;
    let bob = max(max(b - weight, far - r + 0.08), 0.50 * r - far * cos(min(b, 1.5)));
    c = over(over(c, green * 0.6, bob - 0.006), green * 1.12, bob);
  }
  c = over(c, green * 1.15, abs(far - r + 0.078) - 0.022);
  c = over(c, paint(tread), abs(far - r + 0.030) - 0.030);
  c = over(c, vec3f(0.06, 0.07, 0.08), abs(far - r + 0.060) - 0.5 * css);
  c = over(over(c, green * 0.6, far - 0.118), green * 1.25, far - 0.110);
  return over(over(c, vec3f(0.07, 0.08, 0.09), far - 0.068), paint(STEEL) * 0.86, far - 0.062);
}


// ---- The near cylinder, cut open. Cells of the model run from right to left here.
fn column(x: f32) -> f32 { return 45.0 - (x - NEAR_AT) / CELL; }
const BORE_TOP = 0.795;
const CHEST_FOOT = 0.925;
const LID = 1.045;
const CHEST_TOP = 1.125;
fn cell_bar(i: i32, j: i32) -> f32 { return seen[clamp(j, 0, ROWS - 1) * COLUMNS + clamp(i, 0, COLUMNS - 1)].w; }
fn bar_in(c: f32, row: i32, low: f32, high: f32) -> f32 {
  let x = clamp(c - 0.5, low, high);
  let i = floor(x);
  return mix(cell_bar(i32(i), row), cell_bar(i32(min(i + 1.0, high)), row), x - i);
}
fn metal_heat(c: f32) -> f32 { return film[i32(clamp(c, 17.0, 72.0))].x; }
fn cylinder(under: vec4f, p: vec2f) -> vec4f {
  if (p.x < 6.55 || p.x > 8.40 || p.y < 0.24 || p.y > 1.30) { return under; }
  var c = under;
  let k = column(p.x);
  let iron_ = mix(vec3f(0.66, 0.69, 0.71), by_heat(metal_heat(k)), 0.92 * view.heat);
  // The casting with its two covers and the lid of the chest.
  let body = min(block(p, vec4f(7.110, 7.930, 0.330, 0.940), 0.012), block(p, vec4f(6.930, 8.110, 0.880, 1.170), 0.012));
  let covers = min(block(p, vec4f(7.060, 7.125, 0.300, 0.880), 0.010), block(p, vec4f(7.915, 7.980, 0.300, 0.880), 0.010));
  c = section(c, p, body, iron_);
  c = section(c, p, covers, iron_ * 0.92);
  // Bore and steam on both sides of the piston.
  let bore = block(p, vec4f(7.1575, 7.8825, AXIS - 0.205, AXIS + 0.205), 0.0);
  let face = piston_mid(); // middle of the piston
  let gap = 0.004;
  if (bore < 0.01) {
    let right = p.x > face;
    let edge = column(face);
    let bar = select(bar_in(k, 8, edge + 3.6, 73.0), bar_in(k, 8, 16.0, edge - 4.4), right);
    var s = steam_at(bar);
    s *= 0.97 + 0.06 * fbm(p * 22.0 + vec2f(view.time, 0.0));
    c = over(c, s, bore);
    c = over(c, mix(vec3f(0.10, 0.12, 0.14), s, 0.55), abs(bore) - 0.7 * css);
  }
  // Ports from the valve's seat into the ends of the bore, and the exhaust's between them.
  for (var side = -1.0; side < 2.0; side += 2.0) {
    let x0 = NEAR_AT + side * 0.3875;
    let port = min(block(p, vec4f(x0 - 0.026, x0 + 0.026, AXIS + 0.150, CHEST_FOOT + 0.002), 0.0), 9.0);
    let bar = cell_bar(i32(45.0 - side * 31.0), 17);
    c = over(c, steam_at(bar), port);
  }
  c = over(c, steam_at(machine.pipe), block(p, vec4f(NEAR_AT - 0.055, NEAR_AT + 0.055, 0.845, CHEST_FOOT + 0.002), 0.012));
  // The chest full of live steam, the D of the valve on its seat, steam going out under it.
  let chest = block(p, vec4f(NEAR_AT - 0.5500, NEAR_AT + 0.5500, CHEST_FOOT, CHEST_TOP), 0.006);
  c = over(c, steam_at(machine.chest_bar), chest);
  let v = p - vec2f(valve_mid(), CHEST_FOOT);
  let shell = block(v, vec4f(-0.4460, 0.4460, 0.0, LID - CHEST_FOOT), 0.022);
  let hollow = block(v, vec4f(-0.3705, 0.3705, -0.02, 0.072), 0.020);
  c = section(c, p, max(shell, -hollow), mix(vec3f(0.78, 0.74, 0.62), by_heat(boiling_at(0.5 * (machine.chest_bar + machine.pipe))), 0.8 * view.heat));
  if (hollow < 0.01 && v.y > 0.0) { c = over(c, steam_at(machine.pipe), max(hollow, -v.y)); }
  // The spindle, the piston with two rings and its rod, glands.
  c = bar_(c, p, vec2f(6.55, 0.985), vec2f(valve_mid() - 0.40, 0.985), 0.013, paint(STEEL));
  c = bar_(c, p, vec2f(6.55, AXIS), vec2f(face, AXIS), 0.035, paint(STEEL));
  let slab = block(p, vec4f(face - 0.0375, face + 0.0375, AXIS - 0.200, AXIS + 0.200), 0.006);
  c = section(c, p, slab, mix(vec3f(0.80, 0.82, 0.83), by_heat(0.5 * (film[COLUMNS + 1].x + film[COLUMNS + 2].x)), 0.92 * view.heat));
  for (var r = -1.0; r < 2.0; r += 2.0) {
    c = over(c, vec3f(0.12, 0.13, 0.14), block(p, vec4f(face + r * 0.018 - 0.005, face + r * 0.018 + 0.005, AXIS - 0.204, AXIS - 0.178), 0.0));
    c = over(c, vec3f(0.12, 0.13, 0.14), block(p, vec4f(face + r * 0.018 - 0.005, face + r * 0.018 + 0.005, AXIS + 0.178, AXIS + 0.204), 0.0));
  }
  c = over(c, paint(BRASS), block(p, vec4f(7.020, 7.070, AXIS - 0.070, AXIS + 0.070), 0.006) );
  c = over(c, paint(BRASS), block(p, vec4f(6.900, 6.945, 0.945, 1.025), 0.006));
  // Bolts of the covers, cocks below.
  for (var j = 0; j < 2; j++) {
    let x = select(7.048, 7.992, j == 1);
    c = over(c, paint(STEEL) * 0.8, block(p, vec4f(x - 0.014, x + 0.014, 0.335, 0.355), 0.004));
    c = over(c, paint(STEEL) * 0.8, block(p, vec4f(x - 0.014, x + 0.014, 0.825, 0.845), 0.004));
    let y = select(7.185, 7.855, j == 1);
    c = over(c, paint(BRASS), min(block(p, vec4f(y - 0.012, y + 0.012, 0.268, 0.332), 0.003), block(p, vec4f(y - 0.034, y + 0.034, 0.296, 0.310), 0.004)));
  }
  return c;
}


// ---- Boiler, firebox and smokebox along the middle
fn coals(p: vec2f) -> vec3f {
  let g = p * 17.0;
  let i = floor(g);
  var best = 9.0;
  var next = 9.0;
  var who = vec2f(0.0);
  for (var k = 0; k < 9; k++) {
    let n = i + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
    let at = n + 0.5 + 0.36 * vec2f(hash(n) - 0.5, hash(n + 31.0) - 0.5) * 2.0;
    let d = length((g - at) * vec2f(1.0, 1.15));
    if (d < best) { next = best; best = d; who = n; } else { next = min(next, d); }
  }
  return vec3f(0.62 - 1.5 * (next - best), hash(who + 5.0), hash(who + 77.0));
}
fn glow(t: f32) -> vec3f { // coal and flame, as the eye sees them
  let s = clamp((t - 650.0) / 700.0, 0.0, 1.0);
  return mix(mix(vec3f(0.42, 0.09, 0.05), vec3f(0.98, 0.42, 0.10), smoothstep(0.0, 0.55, s)), vec3f(1.0, 0.86, 0.52), smoothstep(0.5, 1.0, s));
}
fn grate(x: f32) -> f32 { return mix(1.455, 1.360, (x - 2.75) / 1.85); }
// The spaces inside, shared by their walls (`boiler`) and what is in them (`inside`): below 0 within.
fn room_of(p: vec2f) -> f32 { return block(p, vec4f(2.750, 4.590, 1.28, CEILING - PLATE), 0.07); }
fn shell_of(p: vec2f) -> f32 {
  return min(block(p, vec4f(THROAT - 0.10, TUBE_B, CENTRE - DRUM, CENTRE + DRUM), 0.0), block(p, vec4f(BACK, THROAT, 1.28, CENTRE + DRUM), 0.09));
}
/** The steam dome and that where the feed water comes in. */
fn domes_of(p: vec2f) -> f32 { return min(block(p, vec4f(DOME - 0.31, DOME + 0.31, 3.00, 3.80), 0.10), block(p, vec4f(FEEDER - 0.32, FEEDER + 0.32, 3.00, 3.80), 0.10)); }
fn nest_of(p: vec2f) -> f32 { return block(p, vec4f(TUBE_A - 0.03, TUBE_B + 0.03, 1.925, 2.665), 0.0); }
fn row_of(p: vec2f) -> f32 { return abs(fract((p.y - 1.960) / 0.067 + 0.5) - 0.5) * 0.067; }
fn smoke_of(p: vec2f) -> f32 {
  let bulge = max(max(length(p - vec2f(8.80, CENTRE)) - 1.384, NOSE - p.x), abs(p.y - CENTRE) - 0.68);
  return min(block(p, vec4f(TUBE_B + 0.020, NOSE + 0.04, CENTRE - 0.70, CENTRE + 0.70), 0.0), bulge);
}
fn stack_of(p: vec2f) -> f32 {
  let far = abs(p.x - STACK);
  let bore = max(far - mix(0.200, 0.255, clamp((p.y - 3.13) / 0.87, 0.0, 1.0)), max(2.86 - p.y, p.y - 4.0));
  return min(bore, max(far - (0.200 + 0.48 * max(0.0, 2.98 - p.y)), max(2.86 - p.y, p.y - 3.2)));
}
/** From the middle line of the pipe that takes the exhaust to the nozzle, and of the one that brings live steam to the chest. */
fn blast_of(p: vec2f) -> f32 {
  return min(min(line(p, vec2f(7.90, 1.03), vec2f(8.34, 1.06)), line(p, vec2f(8.34, 1.06), vec2f(9.14, 1.46))),
    min(line(p, vec2f(9.14, 1.46), vec2f(STACK, 1.80)), line(p, vec2f(STACK, 1.80), vec2f(STACK, 2.10))));
}
fn nozzle_of(p: vec2f) -> f32 { return max(abs(p.x - STACK) - 0.055, max(2.0 - p.y, p.y - 2.18)); }
fn live_of(p: vec2f) -> f32 {
  let high = min(line(p, vec2f(DOME, 3.50), vec2f(DOME, 3.06)), min(line(p, vec2f(DOME, 3.06), vec2f(8.52, 3.02)), line(p, vec2f(8.52, 3.02), vec2f(8.70, 2.86))));
  let low = min(line(p, vec2f(8.70, 2.86), vec2f(8.70, 1.76)), min(line(p, vec2f(8.70, 1.76), vec2f(8.36, 1.46)),
    min(line(p, vec2f(8.36, 1.46), vec2f(7.86, 1.42)), line(p, vec2f(7.86, 1.42), vec2f(7.86, 1.13)))));
  return min(high, low);
}
fn mouth_of(p: vec2f) -> f32 { return block(p, vec4f(DOME - 0.046, DOME + 0.046, 3.40, 3.592), 0.0); }
fn tank_of(p: vec2f) -> f32 { return max(block(p, vec4f(0.41, 1.30, 1.27, 2.0), 0.0), p.y - 1.94 + 0.52 * (p.x - 0.40)); }

/** The fire: coal on its bars, flames that lean to the tubes round the end of the brick arch. */
fn fire_at(p: vec2f) -> vec3f {
  let foot = grate(p.x);
  let deep = 0.13 + 0.0022 * (machine.bed + machine.fresh) + 0.025 * sin(p.x * 5.0 + 1.0);
  let top = foot + deep + 0.022 * (noise(vec2f(p.x * 16.0, 3.0)) - 0.5);
  if (p.y < foot) { return mix(vec3f(0.15, 0.085, 0.065), vec3f(0.105, 0.115, 0.125), view.heat); }
  let up = (p.y - top) / (CEILING - top);
  let lean = vec2f(p.x - 0.55 * up * (0.4 + 0.25 * machine.draught) - 0.18 * sin(3.0 * up), p.y);
  let lick = fbm(vec2f(lean.x * 5.5 + 2.0, lean.y * 2.1 - 1.9 * view.time)) * 0.65 + 0.35 * fbm(vec2f(lean.x * 12.0, lean.y * 4.4 - 3.1 * view.time));
  let rise = smoothstep(0.25, 0.72, lick + 0.34 - 0.52 * up);
  var c = mix(vec3f(0.225, 0.085, 0.060), vec3f(0.93, 0.45, 0.13), rise);
  c = mix(c, vec3f(1.0, 0.80, 0.44), smoothstep(0.55, 1.0, rise * (1.15 - 0.75 * up)));
  c *= mix(0.25, 1.0, smoothstep(500.0, 1150.0, machine.fire));
  // The molten plug puts it out.
  c = mix(c, vec3f(0.62, 0.66, 0.68) * (0.7 + 0.5 * lick), 0.85 * machine.plug * f32(machine.bar > 1.1));
  c = mix(c, by_heat(mix(machine.fire, gas_at(p.x), 0.5) - 70.0 * up * (1.0 - rise) + 40.0 * (lick - 0.5)), view.heat);
  if (p.y > top + 0.01) { return c; }
  let v = coals(p);
  let lump = smoothstep(0.62, 0.20, v.x);
  let dark = step(v.y, 0.10 * machine.fresh / max(1.0, 0.25 * machine.bed) + smoothstep(top - 0.055, top, p.y) * machine.fresh * 0.10);
  var coal = glow(machine.fire + 190.0 * (v.z - 0.5) - 260.0 * lump * smoothstep(foot, top, p.y) + 90.0) * smoothstep(250.0, 700.0, machine.fire);
  coal *= 1.0 - 0.45 * lump * (0.4 + 0.6 * v.y);
  coal = mix(coal, vec3f(0.10, 0.09, 0.09) + 0.12 * lump, dark);
  return mix(c, mix(coal, by_heat(machine.fire + 120.0 * (v.z - 0.5)), view.heat), within(p.y - top));
}
/** Steam above, water below: its level stays level while the engine tilts. */
fn kettle_at(p: vec2f) -> vec3f {
  let surface = CEILING + water_up() - tilt() * (p.x - 3.70) + 0.006 * sin(p.x * 23.0 + 3.0 * view.time) * sin(p.x * 7.0);
  let steam = steam_at(machine.bar) * (0.96 + 0.08 * noise(p * 5.0));
  let under_ = surface - p.y;
  var w = mix(vec3f(0.235, 0.455, 0.590), vec3f(0.120, 0.275, 0.400), clamp(under_ / 1.2, 0.0, 1.0));
  w = mix(w, by_heat(machine.boiler_celsius), view.heat);
  if (under_ > 0.0) {
    // Bubbles rise from the hot walls, most of them over the firebox, the more the fire is drawn.
    let much = (0.35 + 0.65 * smoothstep(5.6, 4.6, p.x)) * clamp(0.35 + 0.4 * machine.draught, 0.0, 1.0);
    for (var k = 0; k < 2; k++) {
      let g = p * (15.0 + 11.0 * f32(k)) + vec2f(0.6 * sin(p.y * 6.0 + f32(k)), -2.6 * view.time * (1.0 + 0.4 * f32(k)));
      let i = floor(g);
      let r = 0.10 + 0.20 * hash(i + 9.0);
      let d = length(g - i - 0.5 - 0.30 * vec2f(hash(i) - 0.5, hash(i + 3.0) - 0.5));
      w += vec3f(0.30, 0.34, 0.34) * smoothstep(0.10, 0.0, abs(d - r)) * step(hash(i + 21.0), 0.42 * much) * (0.55 - 0.25 * view.heat);
    }
  }
  return mix(mix(steam, w, within(-under_)), vec3f(0.80, 0.92, 0.96), within(abs(under_) - 0.007) * 0.9);
}
/** What is in the engine's spaces: it reaches a little into the walls, which come over it. */
fn inside(p: vec2f) -> vec4f {
  var c = vec4f(0.0);
  let edge = 0.012;
  if (p.x < 2.0) {
    // The bunker's water.
    let level = 1.66 - tilt() * (p.x - 0.8);
    c = over(c, paint(vec3f(0.230, 0.270, 0.290)) * 0.55, tank_of(p) - edge);
    c = over(c, mix(vec3f(0.150, 0.300, 0.420), by_heat(15.0), view.heat), max(tank_of(p) - edge, p.y - level));
    return over(c, vec3f(0.60, 0.78, 0.86), max(tank_of(p), abs(p.y - level) - 0.005));
  }
  let kettle = min(shell_of(p), max(domes_of(p) + PLATE, 2.9 - p.y)) - edge;
  if (kettle < 0.02) { c = over(c, kettle_at(p), kettle); }
  let room = room_of(p) - edge;
  if (room < 0.02) { c = over(c, fire_at(p), room); }
  if (nest_of(p) < 0.0 && row_of(p) < 0.03) {
    let t = gas_at(p.x);
    let glows = mix(mix(vec3f(0.150, 0.125, 0.125), vec3f(0.93, 0.47, 0.16), smoothstep(450.0, 1150.0, t)), by_heat(t), view.heat);
    c = vec4f(glows * (0.93 + 0.14 * noise(vec2f(p.x * 5.0 - 5.0 * machine.draught * view.time, floor((p.y - 1.960) / 0.067 + 0.5) * 9.0))), 1.0);
  }
  let smoke = min(smoke_of(p), stack_of(p)) - edge;
  if (smoke < 0.02) {
    // Hot gas on its way up, and the jet that draws it.
    let t = gas_at(9.0);
    let swirl = fbm(vec2f(p.x * 3.0 - 1.5 * view.time, p.y * 3.0 + 0.8 * noise(p * 2.0)));
    var g = mix(vec3f(0.130, 0.128, 0.135) + 0.10 * swirl, by_heat(t + 60.0 * (swirl - 0.5)), view.heat);
    let along_ = (p.y - 2.18) / 1.82;
    if (along_ > 0.0) {
      let a = (p.x - STACK) / (0.050 + 0.150 * along_);
      let blows = clamp(max(6.0 * machine.pipe - 6.05, 0.0) + 0.7 * machine.puff + 0.25 * machine.blower, 0.0, 1.0);
      let j = exp(-1.6 * a * a) * (0.55 + 0.6 * fbm(vec2f(p.x * 9.0, p.y * 3.0 - 9.0 * view.time))) * blows;
      g = mix(g, mix(vec3f(0.80, 0.84, 0.86), by_heat(105.0 + (t - 105.0) * 0.55 * along_), view.heat), clamp(j, 0.0, 0.92));
    }
    c = over(c, g, smoke);
  }
  c = over(c, steam_at(machine.pipe), min(max(blast_of(p) - 0.070, p.y - 2.10), nozzle_of(p)) - edge);
  return over(c, steam_at(machine.chest_bar), min(live_of(p) - 0.046, mouth_of(p)) - edge);
}

/** Boiler, firebox and smokebox cut through: their walls. */
fn boiler(under: vec4f, p: vec2f) -> vec4f {
  var c = under;
  if (p.x < 2.3 || p.x > 10.30 || p.y < 0.70 || p.y > 4.10) { return c; }
  let lagged = paint(vec3f(0.135, 0.165, 0.180));
  let plate = mix(vec3f(0.70, 0.73, 0.75), by_heat(machine.boiler_celsius), 0.88 * view.heat);
  let cu = mix(COPPER, by_heat(machine.boiler_celsius + 30.0), 0.88 * view.heat);
  // Ash pan, behind the wheels.
  let pan = block(p, vec4f(2.72, 4.62, 0.86, 1.32), 0.02);
  c = section(c, p, abs(pan + 0.008) - 0.008, plate * 0.8);
  c = over(c, mix(vec3f(0.105, 0.080, 0.075), vec3f(0.105, 0.115, 0.125), view.heat), pan + 0.018);
  // Lagging, shell of barrel and firebox, smokebox.
  let shell = shell_of(p);
  c = over(c, lagged, max(shell - PLATE - 0.040, 3.15 - p.x));
  c = section(c, p, shell - PLATE, plate);
  let bow = max(abs(length(p - vec2f(8.80, CENTRE)) - 1.400) - 0.016, max(NOSE - p.x, abs(p.y - CENTRE) - 0.68));
  let smoky = by_heat(gas_at(9.0) * 0.8);
  c = section(c, p, min(block(p, vec4f(TUBE_B, NOSE, CENTRE - 0.70, CENTRE + 0.70), 0.0) - PLATE, bow), mix(vec3f(0.62, 0.65, 0.67), smoky, 0.88 * view.heat));
  // Domes: steam, sand and feed water.
  let domes = domes_of(p);
  let sandy = block(p, vec4f(SANDER - 0.27, SANDER + 0.27, 3.215, 3.74), 0.10);
  c = over(c, lagged, max(domes - 0.030, 3.19 - p.y));
  c = section(c, p, max(domes, 3.12 - p.y), plate);
  c = section(c, p, max(sandy, 3.215 - p.y), paint(vec3f(0.62, 0.65, 0.67)));
  c = hole(c, min(shell, max(domes + PLATE, 2.9 - p.y)));
  let bin = max(sandy + PLATE, 3.245 - p.y);
  c = over(c, vec3f(0.10, 0.115, 0.125), bin);
  c = over(c, paint(vec3f(0.70, 0.62, 0.45) * (0.82 + 0.3 * noise(p * 90.0))), max(bin, p.y - 3.52 + 1.4 * (p.x - SANDER) * (p.x - SANDER)));
  // Firebox: copper, stays through the water, foundation ring.
  let room = room_of(p);
  for (var k = 0; k < 10; k++) {
    let x = 2.90 + 0.175 * f32(k);
    c = over(c, plate * 0.72, block(p, vec4f(x - 0.007, x + 0.007, CEILING, CENTRE + DRUM + 0.01), 0.0));
  }
  for (var k = 0; k < 6; k++) {
    let y = 1.50 + 0.20 * f32(k);
    c = over(c, plate * 0.72, block(p, vec4f(BACK, 2.75, y - 0.007, y + 0.007), 0.0));
    if (k < 2) { c = over(c, plate * 0.72, block(p, vec4f(4.60, THROAT, y - 0.007, y + 0.007), 0.0)); }
  }
  c = section(c, p, max(room - PLATE, 1.28 - p.y), cu);
  c = section(c, p, min(block(p, vec4f(BACK - 0.01, 2.75, 1.26, 1.34), 0.0), block(p, vec4f(4.59, THROAT + 0.01, 1.26, 1.34), 0.0)), plate);
  c = hole(c, room);
  // The brick arch, the bars under the fire and the fire door.
  let brick = vec3f(0.60, 0.40, 0.29) * (0.80 + 0.25 * noise(p * vec2f(40.0, 60.0)));
  c = section(c, p, max(line(p, vec2f(4.56, 1.86), vec2f(3.72, 2.14)) - 0.045, room), mix(brick, by_heat(machine.fire * 0.8), view.heat));
  let bars = max(abs(p.y - grate(p.x) + 0.020) - 0.020, abs(fract(p.x / 0.056) - 0.5) * 0.056 - 0.019);
  c = over(c, vec3f(0.30, 0.22, 0.19), max(room, bars));
  c = section(c, p, max(block(p, vec4f(BACK - 0.05, 2.765, 1.83, 2.11), 0.01), -block(p, vec4f(2.0, 3.0, 1.865, 2.075), 0.0)), plate);
  // Tubes: 153 of 46.5 by 52 mm in the real one, eleven rows of them meet the middle.
  let nest = nest_of(p);
  c = over(c, plate * 0.80, max(nest, row_of(p) - 0.0260));
  c = section(c, p, max(block(p, vec4f(TUBE_B - 0.015, TUBE_B + 0.020, CENTRE - 0.66, CENTRE + 0.66), 0.0), -max(row_of(p) - 0.0205, block(p, vec4f(0.0, 20.0, 1.925, 2.665), 0.0))), plate);
  c = hole(c, max(nest - 0.01, row_of(p) - 0.0205));
  c = hole(c, smoke_of(p));
  // Chimney with its skirt, rim and base.
  let stack = stack_of(p);
  let rim = block(p, vec4f(STACK - 0.31, STACK + 0.31, 3.93, 4.0), 0.02);
  let base = max(abs(p.x - STACK) - 0.235 - 0.16 * pow(clamp((3.33 - p.y) / 0.13, 0.0, 1.0), 2.0), max(3.19 - p.y, p.y - 3.34));
  c = section(c, p, min(min(max(stack - 0.030, 2.86 - p.y), rim), base), mix(vec3f(0.62, 0.65, 0.67), smoky, 0.88 * view.heat));
  c = hole(c, stack);
  // Blast pipe and live steam's pipe.
  c = section(c, p, max(blast_of(p) - 0.092, p.y - 2.16), mix(vec3f(0.58, 0.61, 0.63), by_heat(105.0), 0.85 * view.heat));
  c = hole(c, min(max(blast_of(p) - 0.070, p.y - 2.10), nozzle_of(p)));
  c = section(c, p, live_of(p) - 0.066, plate * 0.92);
  c = hole(c, live_of(p) - 0.046);
  c = section(c, p, block(p, vec4f(DOME - 0.105, DOME + 0.105, 3.47, 3.62), 0.012), paint(BRASS));
  c = hole(c, mouth_of(p));
  c = bar_(c, p, vec2f(2.30, 2.975), vec2f(DOME, 2.975), 0.011, paint(STEEL) * 0.95);
  // Feed water: through the clack valve, over trays down into the boiler.
  for (var k = 0; k < 3; k++) {
    let y = 3.52 - 0.13 * f32(k);
    let s = select(-1.0, 1.0, k % 2 == 0);
    c = over(c, plate, line(p, vec2f(FEEDER - 0.22 * s, y - 0.012), vec2f(FEEDER + 0.16 * s, y + 0.012)) - 0.009);
  }
  let clack = block(p, vec4f(FEEDER + 0.27, FEEDER + 0.50, 3.545, 3.625), 0.02);
  return over(over(c, vec3f(0.05), clack - 0.008), paint(BRASS), clack);
}

// ---- What is seen whole: frame, cab, bunker, buffers, brakes
/** The first carriage, calm. */
fn carriage(q: vec2f) -> vec4f {
  var c = vec4f(0.0);
  let dark = paint(vec3f(0.200, 0.235, 0.255));
  let body = block(q, vec4f(-10.6, -0.62, 1.12, 3.42), 0.05);
  let tone = paint(vec3f(0.185, 0.225, 0.240));
  c = over(c, tone * 0.72, block(q, vec4f(-10.6, -0.50, 0.94, 1.14), 0.0));
  c = over(over(c, tone * 0.55, body - 0.012), tone * (0.90 + 0.10 * step(0.5, fract(q.x * 6.5)) * step(q.y, 2.0)), body);
  c = over(c, tone * 0.62, block(q, vec4f(-10.6, -0.50, 3.38, 3.52), 0.06));
  let pane = block(vec2f(fract((q.x + 0.35) / 1.05) * 1.05, q.y), vec4f(0.10, 0.74, 2.14, 2.92), 0.05);
  c = over(over(c, tone * 0.6, max(body, pane - 0.025)), paint(vec3f(0.32, 0.39, 0.42)) * (0.9 + 0.2 * q.y - 0.4), max(body + 0.06, pane));
  c = bar_(c, q, vec2f(-0.50, 1.06), vec2f(-0.13, 1.06), 0.055, dark * 1.5);
  c = over(c, dark * 1.9, block(q, vec4f(-0.14, -0.09, 0.86, 1.26), 0.02));
  c = bar_(c, q, vec2f(-0.50, 0.96), vec2f(0.35, 0.96), 0.022, STEEL * 0.6);
  return c;
}
fn plain(under: vec4f, q: vec2f) -> vec4f {
  var c = under;
  if (q.y < 0.1 || q.y > 1.9) { return c; }
  let dark = paint(vec3f(0.200, 0.235, 0.255));
  let edge = paint(vec3f(0.330, 0.375, 0.400));
  // Frame, a plate behind the wheels.
  let frame = max(block(q, vec4f(0.36, 10.42, 0.74, 1.24), 0.03), -min(min(block(q, vec4f(2.05, 3.0, 0.60, 0.98), 0.08), block(q, vec4f(4.12, 4.72, 0.60, 0.96), 0.08)), min(block(q, vec4f(5.53, 6.13, 0.60, 0.96), 0.08), block(q, vec4f(7.95, 8.75, 0.60, 0.90), 0.08))));
  c = over(over(c, edge * 0.8, frame - 0.006), dark * 0.80, frame);
  c = over(over(c, edge, block(q, vec4f(7.95, 10.46, 1.235, 1.275), 0.0)), dark, block(q, vec4f(8.0, 10.42, 1.24, 1.262), 0.0));
  // Saddle under the smokebox.
  let saddle = max(max(1.26 - q.y, q.y - 1.79), max(8.62 + 0.0 * q.y - q.x, q.x - 9.98));
  c = over(over(c, edge * 0.8, saddle), dark * 0.92, saddle + 0.010);
  // Springs over the carrying axles, rows of rivets, guard irons, a lamp.
  for (var k = 0; k < 2; k++) {
    let p = q - vec2f(select(REAR, FRONT, k == 1), 1.13);
    for (var j = 0; j < 4; j++) {
      let long_ = 0.42 - 0.09 * f32(j);
      let y = 0.10 * p.x * p.x / 0.17 - 0.032 * f32(j);
      let leaf = max(abs(p.y - y) - 0.012, abs(p.x) - long_);
      c = over(over(c, vec3f(0.05, 0.06, 0.07), leaf - 0.005), edge * 1.05, leaf);
    }
    c = over(over(c, vec3f(0.05), box(p + vec2f(0.0, 0.06), vec2f(0.045, 0.085), 0.01) - 0.006), edge * 0.9, box(p + vec2f(0.0, 0.06), vec2f(0.045, 0.085), 0.01));
  }
  let row = min(abs(q.y - 1.205), abs(q.y - 0.785));
  let rivet = length(vec2f((fract(q.x / 0.11) - 0.5) * 0.11, row)) - 0.010;
  c = over(c, edge * 0.85, max(rivet, frame + 0.012));
  let seam = length(vec2f((fract(q.y / 0.085) - 0.5) * 0.085, min(abs(q.x - 8.70), abs(q.x - 9.90)))) - 0.009;
  c = over(c, edge * 0.85, max(seam, saddle + 0.03));
  c = bar_(c, q, vec2f(9.93, 0.80), vec2f(9.99, 0.14), 0.022, edge);
  c = bar_(c, q, vec2f(0.98, 0.80), vec2f(0.94, 0.14), 0.022, edge);
  c = bar_(c, q, vec2f(10.30, 1.26), vec2f(10.30, 1.42), 0.014, edge);
  c = over(over(c, vec3f(0.05), block(q, vec4f(10.20, 10.38, 1.40, 1.64), 0.03) - 0.006), dark * 1.15, block(q, vec4f(10.20, 10.38, 1.40, 1.64), 0.03));
  c = over(c, vec3f(0.66, 0.72, 0.74), block(q, vec4f(10.375, 10.405, 1.43, 1.59), 0.01));
  // Beams and buffers.
  for (var k = 0; k < 2; k++) {
    let s = select(1.0, -1.0, k == 1);
    let x = select(q.x, 10.93 - q.x, k == 1);
    let p = vec2f(x, q.y);
    c = over(over(c, edge * 0.7, block(p, vec4f(0.34, 0.45, 0.80, 1.28), 0.01)), paint(vec3f(0.38, 0.17, 0.14)), block(p, vec4f(0.35, 0.44, 0.81, 1.27), 0.01));
    c = bar_(c, p, vec2f(0.34, 1.06), vec2f(0.08, 1.06), 0.075, dark * 1.6);
    c = bar_(c, p, vec2f(0.12, 1.06), vec2f(0.04, 1.06), 0.045, paint(STEEL));
    c = over(over(c, vec3f(0.05), block(p, vec4f(-0.005, 0.045, 0.855, 1.265), 0.02)), paint(STEEL) * (0.6 + 0.4 * smoothstep(0.86, 1.25, q.y)), block(p, vec4f(0.0, 0.040, 0.86, 1.26), 0.02));
  }
  return c;
}
/** The far wall of the cab with its window. */
fn cab_far(under: vec4f, q: vec2f) -> vec4f {
  var c = under;
  if (q.x < 0.2 || q.x > 3.6 || q.y < 1.1 || q.y > 4.0) { return c; }
  let far = paint(vec3f(0.230, 0.270, 0.290));
  let plate = paint(vec3f(0.68, 0.71, 0.73));
  let roof = 3.70 - 0.050 * (q.x - 2.0) * (q.x - 2.0);
  // Far wall with its window, floor.
  let room = max(block(q, vec4f(1.10, 3.16, 1.44, 3.9), 0.0), q.y - roof);
  let seam = min(abs(q.x - 1.30), min(abs(q.x - 2.32), abs(q.y - 2.46)));
  let rivet = length(vec2f(select(abs(q.x - 2.32), abs(q.x - 1.30), q.x < 1.8), (fract(q.y / 0.075) - 0.5) * 0.075)) - 0.008;
  c = over(c, far * (0.74 + 0.10 * (q.y - 1.5)), room);
  c = over(c, far * 0.62, max(room, seam - 0.004));
  c = over(c, far * 1.15, max(room, rivet));
  let pane = block(q, vec4f(1.42, 2.20, 2.55, 3.28), 0.10);
  c = over(over(c, far * 1.5, pane - 0.030), mix(vec3f(0.36, 0.43, 0.47), vec3f(0.25, 0.32, 0.37), clamp((q.y - 2.5) / 0.8, 0.0, 1.0)) * (1.0 - 0.4 * view.heat), pane);
  return c;
}
/** Bunker, floor and roof, cut open where the near wall was. */
fn cab(under: vec4f, q: vec2f) -> vec4f {
  var c = under;
  if (q.x < 0.2 || q.x > 3.6 || q.y < 1.1 || q.y > 4.0) { return c; }
  let far = paint(vec3f(0.230, 0.270, 0.290));
  let plate = paint(vec3f(0.68, 0.71, 0.73));
  let roof = 3.70 - 0.050 * (q.x - 2.0) * (q.x - 2.0);
  // Bunker: coal over a sloping floor, water below it.
  let hold = block(q, vec4f(0.40, 1.10, 1.24, 2.62), 0.02);
  c = over(c, far * 0.7, hold);
  let heap = 2.78 - 0.55 * (q.x - 0.62) * (q.x - 0.62) + 0.05 * (noise(vec2f(q.x * 17.0, 2.0)) - 0.5);
  let v = coals(q * 0.92 + 3.0);
  let coal = paint(vec3f(0.060, 0.065, 0.075) + 0.15 * smoothstep(0.60, 0.05, v.x) * v.y + 0.10 * smoothstep(0.26, 0.0, v.x) * step(0.6, v.z));
  c = over(c, coal, max(max(q.y - heap, 0.41 - q.x), max(q.x - 1.10 - 0.42 * clamp((1.95 - q.y) / 0.45, 0.0, 1.0), 1.98 - 0.52 * (q.x - 0.40) - q.y)));
  c = hole(c, tank_of(q));
  c = section(c, q, max(abs(q.y - 1.96 + 0.52 * (q.x - 0.40)) - 0.013, max(0.40 - q.x, q.x - 1.52)), plate);
  c = section(c, q, min(block(q, vec4f(0.385, 0.415, 1.24, 2.66), 0.0), block(q, vec4f(1.085, 1.115, 1.98, 2.62), 0.0)), plate);
  c = section(c, q, block(q, vec4f(0.385, 3.18, 1.225, 1.255), 0.0), plate);
  c = section(c, q, block(q, vec4f(1.36, 2.60, 1.425, 1.455), 0.0), paint(vec3f(0.62, 0.52, 0.38)));
  // Roof, front and back wall.
  c = section(c, q, max(abs(q.y - roof) - 0.016, max(0.96 - q.x, q.x - 3.30)), plate);
  c = section(c, q, max(min(block(q, vec4f(1.085, 1.115, 3.12, 3.8), 0.0), block(q, vec4f(3.145, 3.175, 3.22, 3.8), 0.0)), q.y - roof), plate);
  return c;
}
/** On the back of the boiler and round it: what hands take hold of. */
fn fittings(under: vec4f, q: vec2f) -> vec4f {
  var c = under;
  let steel = paint(STEEL);
  let brass = paint(BRASS);
  if (q.x < 3.3 && q.y > 1.2) {
    // Pressure gauge, water glass, reverser with its wheel, brake valve, fire door.
    c = bar_(c, q, vec2f(2.36, 2.975), vec2f(2.62, 2.975), 0.020, brass);
    c = over(over(c, vec3f(0.05), length(q - vec2f(2.44, 3.30)) - 0.098), brass, length(q - vec2f(2.44, 3.30)) - 0.092);
    c = over(c, vec3f(0.88, 0.90, 0.88), length(q - vec2f(2.44, 3.30)) - 0.074);
    c = bar_(c, q, vec2f(2.44, 3.21), vec2f(2.56, 3.10), 0.010, brass);
    let glass = block(q, vec4f(2.520, 2.560, CEILING - 0.01, CEILING + 0.26), 0.012);
    c = over(over(c, brass, block(q, vec4f(2.500, 2.625, CEILING - 0.045, CEILING - 0.005), 0.008)), brass, block(q, vec4f(2.500, 2.625, CEILING + 0.255, CEILING + 0.295), 0.008));
    c = over(over(c, vec3f(0.05), glass - 0.007), vec3f(0.80, 0.86, 0.88), glass);
    let post = vec2f(1.86, 2.05);
    c = bar_(c, q, vec2f(1.86, 1.45), post, 0.026, steel * 0.7);
    c = bar_(c, q, post, vec2f(2.52, 2.04), 0.013, steel * 0.9);
    let w = q - post;
    let rim = abs(length(w * vec2f(2.3, 1.0)) - 0.20) - 0.018;
    c = over(over(c, vec3f(0.04), rim - 0.008), steel * (0.9 + 0.5 * w.y), rim);
    c = bar_(c, q, post - vec2f(0.0, 0.19), post + vec2f(0.0, 0.19), 0.009, steel);
    c = bar_(c, q, vec2f(2.20, 1.45), vec2f(2.20, 2.42), 0.016, brass * 0.85);
    c = over(c, brass, box(q - vec2f(2.20, 2.44), vec2f(0.050, 0.045), 0.015));
    c = over(over(c, vec3f(0.05), block(q, vec4f(2.535, 2.575, 1.80, 2.14), 0.01)), steel * 0.75, block(q, vec4f(2.542, 2.568, 1.81, 2.13), 0.01));
  }
  // Whistle with its lever, safety valve.
  c = bar_(c, q, WHISTLE_AT - vec2f(0.10, 0.0), WHISTLE_AT, 0.010, steel);
  c = bar_(c, q, vec2f(3.40, 3.20), vec2f(3.40, 3.42), 0.012, brass);
  c = bar_(c, q, vec2f(3.40, 3.40), vec2f(3.40, 3.58), 0.034, brass);
  c = bar_(c, q, vec2f(DOME - 0.12, 3.82), vec2f(DOME - 0.12, 3.93), 0.036, brass);
  c = bar_(c, q, vec2f(DOME + 0.12, 3.82), vec2f(DOME + 0.12, 3.93), 0.036, brass);
  // Injector under the cab and its pipe to the front dome; sand pipes; blower pipe.
  let feed_ = mix(COPPER, by_heat(90.0), 0.8 * view.heat);
  c = bar_(c, q, vec2f(2.30, 1.02), vec2f(2.62, 1.02), 0.045, brass);
  c = bar_(c, q, vec2f(2.05, 1.02), vec2f(2.30, 1.02), 0.022, feed_);
  c = bar_(c, q, vec2f(2.05, 1.02), vec2f(2.05, 1.24), 0.022, feed_);
  c = bar_(c, q, vec2f(2.62, 1.02), vec2f(3.02, 1.10), 0.022, feed_);
  return c;
}
/** What hands and the boiler move there, and the regulator in its dome with the feed water beyond it. */
fn handles(q: vec2f) -> vec4f {
  var c = vec4f(0.0);
  let red = vec3f(0.82, 0.32, 0.22);
  if (q.x < 3.5) {
    // The whistle's cord hangs under the roof, its handle by the driver.
    let pulled = 0.10 * machine.whistle;
    let cord = vec3f(0.80, 0.74, 0.60);
    c = bar_(c, q, vec2f(2.02, 3.40), WHISTLE_AT - vec2f(0.10, 0.02 * machine.whistle), 0.004, cord);
    c = bar_(c, q, vec2f(2.02, 3.40), vec2f(2.02, 3.22 - pulled), 0.004, cord);
    c = bar_(c, q, vec2f(1.96, 3.20 - pulled), vec2f(2.08, 3.20 - pulled), 0.014, red);
    let a = 1.30 - 1.15 * machine.throttle;
    let b = 2.5 - 1.3 * machine.brake;
    let g = 3.93 - 4.71 * (machine.bar - 1.0) / 16.0;
    c = bar_(c, q, vec2f(2.42, 2.975), vec2f(2.42, 2.975) - 0.40 * vec2f(sin(a), cos(a)), 0.014, red);
    c = bar_(c, q, vec2f(2.20, 2.47), vec2f(2.20, 2.47) + 0.20 * vec2f(cos(b), 0.35 + 0.2 * sin(b)), 0.012, red);
    c = over(c, vec3f(0.10), line(q, vec2f(2.44, 3.30), vec2f(2.44, 3.30) + 0.060 * vec2f(cos(g), sin(g))) - 0.006);
    return over(c, vec3f(0.20, 0.48, 0.66), max(block(q, vec4f(2.520, 2.560, CEILING - 0.01, CEILING + 0.26), 0.012) + 0.004, q.y - CEILING - water_up() - tilt() * 1.16));
  }
  if (q.x < 7.0) {
    // A flap over the pipe's mouth, moved by a rod from the cab.
    let open_ = 0.16 * machine.throttle;
    c = over(c, steam_at(machine.bar), block(q, vec4f(DOME + 0.040, DOME + 0.115, 3.555 - 0.09 * machine.throttle, 3.558), 0.0));
    c = bar_(c, q, vec2f(DOME + 0.081, 2.975), vec2f(DOME + 0.081, 3.45 - open_), 0.008, paint(STEEL) * 0.95);
    return over(c, vec3f(0.93, 0.94, 0.94), block(q, vec4f(DOME + 0.066, DOME + 0.096, 3.445 - open_, 3.565 - open_), 0.004));
  }
  if (machine.feeds > 0.0) {
    for (var k = 0; k < 3; k++) {
      let y = 3.52 - 0.13 * f32(k);
      let s = select(-1.0, 1.0, k % 2 == 0);
      c = over(c, mix(vec3f(0.42, 0.68, 0.82), by_heat(95.0), view.heat), line(q, vec2f(FEEDER - 0.20 * s, y + 0.008), vec2f(FEEDER + 0.16 * s, y + 0.030)) - 0.008);
    }
  }
  return c;
}
fn brakes(under: vec4f, q: vec2f) -> vec4f {
  var c = under;
  if (q.y > 1.3 || q.x < 4.0 || q.x > 7.4) { return c; }
  let near = 0.012 * (1.0 - machine.brake);
  for (var k = 0; k < 3; k++) {
    let x = FIRST + 1.4125 * f32(k);
    let d = q - vec2f(x, AXIS);
    let far = length(d);
    let a = atan2(d.y, d.x);
    let shoe = max(abs(far - 0.59 - near - 0.030) - 0.028, abs(a + 0.10) * 0.6 - 0.12);
    c = bar_(c, q, vec2f(x + 0.665, 1.16), vec2f(x + 0.655, 0.46), 0.014, paint(STEEL) * 0.7);
    c = over(over(c, vec3f(0.05), shoe - 0.005), paint(vec3f(0.48, 0.38, 0.34)), shoe);
  }
  return c;
}
fn at_pin(x: f32, r: f32, a: f32) -> vec2f { return vec2f(x + r * cos(a), AXIS - r * sin(a)); }
/** Rods and valve gear (E. Walschaerts), at the places that the model gives. */
fn gear(under: vec4f, q: vec2f) -> vec4f {
  var c = under;
  if (q.x < 3.1 || q.x > 7.2 || q.y < 0.15 || q.y > 1.40) { return c; }
  let steel = paint(vec3f(0.86, 0.89, 0.90));
  let pin = at_pin(FIRST, CRANK, machine.angle);
  let cross = vec2f(cross_at(), AXIS);
  // Slide bars and crosshead.
  c = bar_(c, q, vec2f(6.10, AXIS + 0.125), vec2f(7.05, AXIS + 0.125), 0.020, steel * 0.8);
  c = bar_(c, q, vec2f(6.10, AXIS - 0.125), vec2f(7.05, AXIS - 0.125), 0.020, steel * 0.8);
  c = bar_(c, q, vec2f(6.10, AXIS + 0.125), vec2f(6.10, 1.15), 0.024, paint(IRON) * 1.4);
  c = bar_(c, q, cross, vec2f(7.05, AXIS), 0.035, steel);
  // Coupling rods.
  let p2 = at_pin(SECOND, CRANK, machine.angle);
  let p3 = at_pin(THIRD, CRANK, machine.angle);
  c = rod(c, q, pin, p2, 0.036, 0.085, 0.075, steel * 0.86);
  c = rod(c, q, p2, p3, 0.036, 0.075, 0.070, steel * 0.86);
  c = over(over(c, vec3f(0.04), block(q, vec4f(cross.x - 0.115, cross.x + 0.125, AXIS - 0.105, AXIS + 0.105), 0.02) - 0.006), steel * 0.92, block(q, vec4f(cross.x - 0.115, cross.x + 0.125, AXIS - 0.105, AXIS + 0.105), 0.02));
  c = rod(c, q, pin, cross, 0.042, 0.095, 0.062, steel);
  // The arm on the pin holds the eccentric a quarter turn off the crank.
  let ecc = at_pin(FIRST, 0.135, machine.angle + 1.5707963);
  c = rod(c, q, pin, ecc, 0.030, 0.055, 0.045, steel * 0.75);
  // Link, eccentric rod, radius rod, combination lever, union link.
  let hang = vec2f(5.84, 0.985);
  let lean = clamp((ecc.x - FIRST) / 0.33, -0.6, 0.6);
  let down = vec2f(sin(lean), -cos(lean));
  let tail = hang + 0.33 * down;
  c = rod(c, q, ecc, tail, 0.022, 0.045, 0.038, steel * 0.92);
  let mid = q - hang;
  let along = dot(mid, down);
  let aside = mid.x * down.y - mid.y * down.x;
  let curved = abs(aside + 0.12 * (along * along - 0.02)) ;
  let link = max(curved - 0.040, abs(along) - 0.215);
  let slot = max(curved - 0.019, abs(along) - 0.185);
  c = bar_(c, q, hang + 0.20 * down, tail, 0.020, steel * 0.8);
  c = over(over(c, vec3f(0.04), link - 0.006), steel * 0.88, link);
  c = over(c, vec3f(0.07, 0.085, 0.095), slot);
  let die = hang + 0.150 * machine.gear * down;
  let r_ = vec2f(6.93 + block_at(), 0.985 - 0.076);
  let v_ = vec2f(valve_mid() - 0.59, 0.985);
  let f_ = vec2f(6.93 + piston_mid() - NEAR_AT, 0.300);
  c = rod(c, q, cross + vec2f(0.02, 0.0), vec2f(cross.x + 0.02, 0.300), 0.020, 0.03, 0.030, steel * 0.74);
  c = rod(c, q, vec2f(cross.x + 0.02, 0.300), f_, 0.016, 0.030, 0.030, steel * 0.9);
  c = bar_(c, q, v_, vec2f(7.0, 0.985), 0.013, steel);
  c = rod(c, q, f_, v_, 0.021, 0.032, 0.030, steel * 0.95);
  c = rod(c, q, die, r_, 0.019, 0.034, 0.030, steel);
  c = over(over(c, vec3f(0.04), box(q - die, vec2f(0.036, 0.040), 0.008)), paint(BRASS), box(q - die, vec2f(0.030, 0.034), 0.008));
  // The rod from the cab lifts the radius rod.
  let lift = vec2f(5.40, 1.21 - 0.05 * machine.gear);
  c = bar_(c, q, vec2f(3.1, 1.215), vec2f(5.42, 1.215), 0.013, steel * 0.75);
  c = bar_(c, q, vec2f(5.42, 1.215), vec2f(6.12, 1.24 - 0.06 * machine.gear), 0.016, steel * 0.75);
  c = bar_(c, q, vec2f(6.12, 1.24 - 0.06 * machine.gear), mix(die, r_, 0.26), 0.012, steel * 0.75);
  return c;
}


// ---- Track and ground
fn ground(q: vec2f) -> vec4f {
  let x = q.x + machine.gone;
  // What flies past too fast to see one by one.
  let calm = 1.0 - min(0.75, 0.16 * abs(machine.speed));
  // Grass grows up into the stones.
  let bed = -0.44 - 0.05 * noise(vec2f(x * 3.0, 1.0)) - 0.05 * noise(vec2f(x * 19.0, 4.0));
  if (q.y < bed - 0.01) { return vec4f(bank(q), 1.0); }
  var c = over(vec4f(0.0), vec3f(0.090, 0.095, 0.085), q.y + 0.14);
  if (q.y < -0.14) {
    let stones = coals(vec2f(x, q.y) * 0.95);
    let lit = mix(0.36, stones.y * smoothstep(0.62, 0.1, stones.x), calm);
    c = over(c, paint(vec3f(0.250, 0.240, 0.225)) * (0.62 + 0.55 * lit) * mix(1.0, 0.55, smoothstep(-0.18, -0.52, q.y)), max(q.y + 0.17 - 0.012 * noise(vec2f(x * 22.0, 3.0)), bed - q.y));
    c = over(c, bank(q), q.y - bed);
    let tie = box(vec2f((fract(x / 0.62) - 0.5) * 0.62, q.y + 0.235), vec2f(0.12, 0.075), 0.008);
    c = over(over(c, vec3f(0.05, 0.06, 0.065), tie - 0.007), paint(vec3f(0.335, 0.285, 0.235)) * (0.97 + 0.25 * calm * (noise(vec2f(x * 50.0, q.y * 90.0)) - 0.5)), tie);
  }
  // The rail: head bright, web, foot.
  c = over(c, vec3f(0.235, 0.265, 0.280), max(q.y, -0.160 - q.y));
  c = over(c, vec3f(0.150, 0.175, 0.185), max(q.y + 0.045, -0.138 - q.y));
  // The sun runs along its polished top.
  c = over(c, mix(vec3f(0.62, 0.62, 0.61), vec3f(1.0, 0.90, 0.70), (1.0 - view.heat) * smoothstep(3.0, 13.0, q.x)), max(q.y, -0.022 - q.y));
  // Sand lies where the wheels have been.
  return over(c, vec3f(0.70, 0.62, 0.45), max(max(abs(q.y) - 0.007, 0.5 - machine.sand), q.x - THIRD - 0.55));
}

// ---- The passes ----
/** In metres, still level. */
fn level_at(at: vec2f) -> vec2f { return vec2f(PIVOT + (at.x - view.origin.x) / view.scale, (view.origin.y - at.y) / view.scale); }
fn tilted(p: vec2f) -> vec2f {
  let t = tilt();
  let a = p - vec2f(PIVOT, 0.0);
  return vec2f(a.x + t * a.y, a.y - t * a.x) / sqrt(1.0 + t * t) + vec2f(PIVOT, 0.0);
}
fn look_with(scale: f32) {
  px = scale;
  css = view.dense / view.scale;
}
/** The engine's parts by the box that they need: left, right, lower, upper. */
const KEPT = vec4f(-0.10, 11.10, 0.05, 4.10);
const BOXES = array<vec4f, 8>(
  KEPT,
  vec4f(2.55, 10.25, 1.00, 4.02), // what is in the boiler
  vec4f(0.38, 1.34, 1.24, 2.00), // and in the bunker
  vec4f(1.90, 3.45, 2.00, 3.50), // handles
  vec4f(5.62, 5.86, 2.95, 3.62), // the regulator
  vec4f(7.50, 8.10, 3.15, 3.60), // feed water
  vec4f(-10.7, 0.40, 0.05, 3.60), // the carriage
  vec4f(-2.40, 9.85, -0.02, 1.42), // all that rolls
);
struct Spot { @builtin(position) at: vec4f, @location(0) q: vec2f, }
@vertex
fn part_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Spot {
  let b = BOXES[k];
  let q = vec2f(select(b.x, b.y, (i & 1u) == 1u), select(b.z, b.w, i > 1u));
  let t = tilt();
  let a = vec2f(q.x - PIVOT, q.y);
  let p = vec2f(a.x - t * a.y, a.y + t * a.x) / sqrt(1.0 + t * t);
  let at = view.origin + view.scale * vec2f(p.x, -p.y);
  return Spot(vec4f(2.0 * at.x / view.size.x - 1.0, 1.0 - 2.0 * at.y / view.size.y, 0.0, 1.0), q);
}
@vertex
fn whole_vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

/** The still parts, once for a size and a view. */
@fragment
fn keep_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let scale = view.size.x / (KEPT.y - KEPT.x);
  look_with(scale);
  let q = vec2f(KEPT.x + at.x / scale, KEPT.w - at.y / scale);
  var c = plain(vec4f(0.0), q);
  // The sand's pipes run down on the far side of the boiler.
  let sand_ = paint(vec3f(0.50, 0.46, 0.38));
  c = bar_(c, q, vec2f(SANDER + 0.10, 2.0), vec2f(SANDER + 0.10, 1.24), 0.017, sand_);
  c = bar_(c, q, vec2f(SANDER + 0.10, 1.24), vec2f(THIRD + 0.60, 0.13), 0.017, sand_);
  c = cab_far(c, q);
  c = boiler(c, q);
  c = cab(c, q);
  return fittings(c, q);
}
/** The steam in the air, with its cover: all soft, so a small picture does. */
@fragment
fn air_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let q = tilted(level_at(at.xy * view.look.w));
  let blows = max(vent(q, vec2f(DOME, 3.90), vec2f(0.0, 1.0), 1.6, machine.safety),
    vent(q, WHISTLE_AT + vec2f(0.0, 0.17), vec2f(-0.12, 0.99), 1.3, 0.9 * machine.whistle * smoothstep(1.0, 6.0, machine.bar)));
  return vec4f(0.95, 0.94, 0.91, 1.0) * blows + plume(q) * (1.0 - blows);
}
@fragment
fn sky_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  look_with(view.scale);
  let p = level_at(at.xy);
  let q = tilted(p);
  if (q.y < -0.05) { return vec4f(0.0, 0.0, 0.0, 1.0); } // under `ground`
  let steam = textureSampleLevel(air, smooth_, at.xy / view.look.w / vec2f(textureDimensions(air)), 0.0);
  return vec4f(light_of(valley(p, q) * (1.0 - steam.a) + steam.rgb), 1.0);
}
@fragment
fn inside_fragment(spot: Spot) -> @location(0) vec4f {
  look_with(view.scale);
  return shown(inside(spot.q));
}
@fragment
fn kept_fragment(spot: Spot) -> @location(0) vec4f {
  let q = spot.q;
  var c = kept_at(q);
  // Edges that look towards the low sun shine: there is nothing before them on that side, nor a space of the engine's own.
  let rim = c.a * (1.0 - kept_at(q + 0.020 * SUN_WAY).a) * (1.0 - view.heat);
  if (rim > 0.02 && min(min(min(shell_of(q), domes_of(q)), min(smoke_of(q), stack_of(q))), tank_of(q)) > 0.0) {
    c = vec4f(c.rgb + vec3f(0.62, 0.46, 0.26) * rim, c.a);
  }
  return shown(c);
}
fn kept_at(q: vec2f) -> vec4f {
  return textureSampleLevel(kept, smooth_, vec2f(q.x - KEPT.x, KEPT.w - q.y) / vec2f(KEPT.y - KEPT.x, KEPT.w - KEPT.z), 0.0);
}
@fragment
fn handles_fragment(spot: Spot) -> @location(0) vec4f {
  look_with(view.scale);
  return shown(handles(spot.q));
}
@fragment
fn carriage_fragment(spot: Spot) -> @location(0) vec4f {
  look_with(view.scale);
  return shown(carriage(spot.q));
}
@fragment
fn rolls_fragment(spot: Spot) -> @location(0) vec4f {
  look_with(view.scale);
  let q = spot.q;
  var c = brakes(vec4f(0.0), q);
  c = wheel(c, q, vec2f(REAR, 0.475), 0.475, 9.0, 0.0, 0.0);
  c = wheel(c, q, vec2f(FRONT, 0.475), 0.475, 9.0, 0.0, 0.0);
  c = wheel(c, q, vec2f(-1.75, 0.475), 0.475, 9.0, 0.0, 0.0);
  c = wheel(c, q, vec2f(FIRST, AXIS), 0.59, 11.0, 0.95, 1.0);
  c = wheel(c, q, vec2f(SECOND, AXIS), 0.59, 11.0, 0.62, 1.0);
  c = wheel(c, q, vec2f(THIRD, AXIS), 0.59, 11.0, 0.62, 1.0);
  c = gear(c, q);
  c = cylinder(c, q);
  if (machine.sand > 0.5) { c = over(c, vec3f(0.70, 0.62, 0.45), line(q, vec2f(THIRD + 0.60, 0.13), vec2f(THIRD + 0.52, 0.0)) - 0.008); }
  // Steam and water out of the open cocks.
  let drips = clamp(12.0 * machine.cocks, 0.0, 0.9);
  if (drips > 0.02 && q.y < 0.30) {
    c = tint(c, vec3f(0.84, 0.87, 0.88), max(vent(q, vec2f(7.185, 0.28), vec2f(-0.6, -0.8), 0.55, drips), vent(q, vec2f(7.855, 0.28), vec2f(0.6, -0.8), 0.55, drips)));
  }
  return shown(c);
}
@fragment
fn ground_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let q = tilted(level_at(at.xy));
  if (q.y > 0.02) { discard; }
  look_with(view.scale);
  return shown(ground(q));
}
@vertex
fn close_vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let at = vec2f(select(view.close.x, view.close.z, (i & 1u) == 1u), select(view.close.y, view.close.w, i > 1u));
  return vec4f(2.0 * at.x / view.size.x - 1.0, 1.0 - 2.0 * at.y / view.size.y, 0.0, 1.0);
}
@fragment
fn close_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let mid = 0.5 * (view.close.xy + view.close.zw);
  px = view.look.z;
  css = view.dense / px;
  let q = view.look.xy + (at.xy - mid) * vec2f(1.0, -1.0) / px;
  let c = cylinder(vec4f(0.070, 0.090, 0.104, 1.0), q);
  return shown(c * clamp(0.5 - box(at.xy - mid, 0.5 * (view.close.zw - view.close.xy), 14.0 * view.dense), 0.0, 1.0));
}
