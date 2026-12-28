// Where water, steam, fire and smoke are in the locomotive, in the plane it is cut along: q.x from the rear buffers to the
// right, q.y up from the rail, in metres and tilted with the track. runtime/field-steam.ts puts the sizes, `Machine`,
// steam-shapes.wgsl and the colours in front.
struct View { time: f32, heat: f32 } // s; 1 shows temperatures
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> machine: Machine;
@group(0) @binding(2) var<storage, read> seen: array<vec4f>;
@group(0) @binding(3) var<storage, read> film: array<vec2f>;
@group(0) @binding(4) var<storage, read> puffs: array<vec4f>;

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
const FEEDER = 7.80;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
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

// ---- Steam in the air

/** A jet of steam that leaves a valve along `way` and spreads. */
fn vent(p: vec2f, from_: vec2f, way: vec2f, long: f32, much: f32) -> f32 {
  let d = p - from_;
  let up = dot(d, way) / long;
  if (much <= 0.0 || up < 0.0 || up > 1.0) { return 0.0; }
  let aside = (d.x * way.y - d.y * way.x) / (0.03 + 0.24 * long * up);
  let rolls = noise(vec2f(aside * 1.5, up * 5.0 - 9.0 * view.time)) * 0.6 + noise(vec2f(aside * 4.0 + 7.0, up * 13.0 - 16.0 * view.time)) * 0.4;
  return clamp(much * exp(-1.8 * aside * aside) * (1.0 - up) * (0.45 + 1.1 * rolls), 0.0, 0.9);
}

// ---- The near cylinder, cut open. Cells of the model run from right to left here.
fn column(x: f32) -> f32 { return 45.0 - (x - NEAR_AT) / CELL; }
const CHEST_FOOT = 0.925;
const CHEST_TOP = 1.125;
fn cell_bar(i: i32, j: i32) -> f32 { return seen[clamp(j, 0, ROWS - 1) * COLUMNS + clamp(i, 0, COLUMNS - 1)].w; }
fn bar_in(c: f32, row: i32, low: f32, high: f32) -> f32 {
  let x = clamp(c - 0.5, low, high);
  let i = floor(x);
  return mix(cell_bar(i32(i), row), cell_bar(i32(min(i + 1.0, high)), row), x - i);
}
fn metal_heat(c: f32) -> f32 { return film[i32(clamp(c, 17.0, 72.0))].x; }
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

fn at_pin(x: f32, r: f32, a: f32) -> vec2f { return vec2f(x + r * cos(a), AXIS - r * sin(a)); }
